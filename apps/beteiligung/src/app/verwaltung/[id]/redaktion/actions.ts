"use server";

import {
  confirmMove,
  syncDerivedVotes,
  DecisionError,
  discardMove,
  editNode,
  mergeNode,
  reassignMove,
  rejectNode,
  releaseNode,
  OWN_QUESTION,
  type NodeFields,
} from "@policy/pipeline/kern";
import { sql } from "@policy/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCampaign } from "@/lib/campaigns";
import { getDb } from "@/lib/db";
import { enqueue } from "@/lib/kern";
import { QUESTIONS, STEPS } from "@/lib/params";
import { decideReport } from "@/lib/meldungen";
import { getNode, skeletonRecommended } from "@/lib/redaktion";
import { requireEditor } from "@/lib/session";
import { secondStep, type SecondStep } from "@/lib/zwei";
import { REJECT, type RejectKey } from "@/lib/vocab";

/** The editor's own campaign, or back to the list: never another municipality's. */
async function ctx(id: string) {
  const staff = await requireEditor();
  const campaign = await getCampaign(staff.tenant.id, id);
  if (!campaign) redirect("/verwaltung");
  return { staff, campaign, actor: `user:${staff.user.id}`, db: getDb(), base: `/verwaltung/${id}/redaktion` };
}

type Ctx = Awaited<ReturnType<typeof ctx>>;

/** Mode "zwei": one step of the two-person rule; a refused decision comes back as a message on the item. */
async function zweiStep(x: Ctx, back: string, run: () => Promise<SecondStep>): Promise<SecondStep> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof DecisionError) redirect(`${x.base}?${back}&fehler=${encodeURIComponent(e.message)}`);
    throw e;
  }
}

/** One person's half of a two-person decision, in the log (the completed decision logs itself). */
async function log(x: Ctx, action: string, nodeId: string, payload: unknown) {
  await x.db.execute(sql`
    INSERT INTO audit_log (tenant_id, actor, action, subject_kind, subject_id, payload)
    VALUES (${x.staff.tenant.id}, ${x.actor}, ${action}, 'map_point', ${nodeId}, ${JSON.stringify(payload)})`);
}

/** Run a decision; a refused one comes back as a message on the same item. Votes that follow from the moves are recounted. */
async function decide(x: Ctx, back: string, run: () => Promise<unknown>, next?: string): Promise<never> {
  try {
    await run();
  } catch (e) {
    if (e instanceof DecisionError) redirect(`${x.base}?${back}&fehler=${encodeURIComponent(e.message)}`);
    throw e;
  }
  await syncDerivedVotes(x.db, x.campaign.consultationId);
  await queueLeichtIfNeeded(x);
  revalidatePath(x.base.replace(/\/redaktion$/, ""), "layout");
  redirect(next ?? x.base);
}

/** T3: statements released or reworded under vote get their version in Leichte Sprache (the job skips the rest). */
async function queueLeichtIfNeeded(x: Ctx) {
  if (x.campaign.params.leichteSprache && x.campaign.state === "offen") await enqueue(x.campaign.tenantId, x.campaign.id, "leicht");
}

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** The fields of the release form, checked against the step model (a question must fit its step). */
function fieldsFrom(form: FormData, rolle: string): Partial<NodeFields> | string {
  const text = field(form, "text");
  const label = field(form, "label");
  if (text.length < 8) return "Die Aussage ist zu kurz.";
  if (!label) return "Bitte geben Sie ein Stichwort an.";
  if (rolle === "schluss") return { text, label };
  const typ = field(form, "typ");
  if (!["T", "W", "G", "verfahren"].includes(typ)) return "Bitte wählen Sie: Tatsache, Wertung oder Ausgestaltung.";
  const schritt = field(form, "schritt") as NodeFields["schritt"];
  if (!STEPS.some((s) => s.key === schritt)) return "Bitte wählen Sie den Schritt der Begründung.";
  if (rolle === "praemisse") {
    // A premise answers one of the objections that fit its step; a step moved without a fitting answer takes the step's default.
    const asked = field(form, "frage");
    const fits = QUESTIONS.some((x) => x.key === asked && (x.steps as readonly string[]).includes(schritt!));
    return { text, label, typ: typ as NodeFields["typ"], schritt, frage: (fits ? asked : OWN_QUESTION[schritt!]) as NodeFields["frage"] };
  }
  const richtung = field(form, "richtung") === "greift_an" ? "greift_an" : "stuetzt";
  const frage = field(form, "frage") as NodeFields["frage"];
  const q = QUESTIONS.find((x) => x.key === frage);
  if (!q) return "Bitte wählen Sie den Einwand.";
  if (!(q.steps as readonly string[]).includes(schritt!)) {
    return `Der Einwand „${q.label}“ passt nicht zu diesem Schritt.`;
  }
  const einwand = richtung === "greift_an" ? field(form, "einwand") || null : null;
  return { text, label, typ: typ as NodeFields["typ"], schritt, frage, richtung, einwand };
}

export async function releaseNodeAction(id: string, nodeId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  const node = await getNode(campaign.consultationId, nodeId);
  if (!node) redirect(base);
  const edits = fieldsFrom(form, node.rolle);
  const back = `punkt=${nodeId}`;
  if (typeof edits === "string") redirect(`${base}?${back}&fehler=${encodeURIComponent(edits)}`);
  // Mode "zwei": the first person's release waits for a second, different person with the same wording.
  if (campaign.params.editorialMode === "zwei" && node.status === "draft") {
    const s = await zweiStep(x, back, () =>
      secondStep(nodeId, actor, "freigabe", edits, (tx) => releaseNode(tx, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId, actor, edits, second: true })),
    );
    if (s.step !== "zweite") {
      await log(x, "kern.node.release_first", nodeId, { step: s.step, edits });
      revalidatePath(`/verwaltung/${id}`, "layout");
      redirect(`${base}?${back}&zwei=${s.step === "erste" ? "erste" : s.step === "gegenvorschlag" ? "gegen" : "selbst"}`);
    }
    await syncDerivedVotes(db, campaign.consultationId);
    await queueLeichtIfNeeded(x);
    revalidatePath(`/verwaltung/${id}`, "layout");
    redirect(base);
  }
  await decide(x, back, () => releaseNode(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId, actor, edits }));
}

/**
 * The start skeleton in one click: every claim of the town the machine finds
 * clean (recommendation "release", no personal data) is released by the person
 * clicking — the skeleton speaks for the town, so a person releases it, but
 * need not click seventeen times. What the machine doubts stays for one by one.
 * Only where the machine's recommendation counts (assistiert, ki).
 */
export async function releaseRecommendedSkeleton(id: string): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  // One click for many releases fits only where the machine's recommendation counts; never with two persons.
  if (campaign.params.editorialMode === "mensch" || campaign.params.editorialMode === "zwei") redirect(base);
  const nodes = await skeletonRecommended(campaign.consultationId);
  await decide(x, "", async () => {
    for (const n of nodes) {
      // A mode switched to "zwei" meanwhile stops the one-click release at once.
      const mode = await db.execute(sql`SELECT params->>'editorialMode' AS mode FROM campaigns WHERE id = ${campaign.id}`);
      if ((mode.rows[0] as { mode?: string } | undefined)?.mode !== campaign.params.editorialMode) break;
      try {
        await releaseNode(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId: n, actor });
      } catch (e) {
        // Decided meanwhile by a colleague: skip, keep going.
        if (!(e instanceof DecisionError)) throw e;
      }
    }
  });
}

export async function editNodeAction(id: string, nodeId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db } = x;
  const base = `/verwaltung/${id}/punkte`;
  const node = await getNode(campaign.consultationId, nodeId);
  if (!node) redirect(base);
  if (campaign.state !== "vorbereitung" && campaign.state !== "offen") redirect(`${base}?fehler=${encodeURIComponent("Nach der Beteiligung bleiben die Aussagen, wie sie abgestimmt wurden.")}`);
  const edits = fieldsFrom(form, node.rolle);
  if (typeof edits === "string") redirect(`${base}?bearbeiten=${nodeId}&fehler=${encodeURIComponent(edits)}#p-${nodeId}`);
  // Mode "zwei": a change to a statement waits for a second person who agrees with the same change.
  if (campaign.params.editorialMode === "zwei" && node.status === "released") {
    const s = await zweiStep({ ...x, base }, `bearbeiten=${nodeId}`, () =>
      secondStep(nodeId, actor, "aenderung", edits, (tx) =>
        editNode(tx, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId, actor, edits, newVersion: campaign.state === "offen", second: true }),
      ),
    );
    if (s.step !== "zweite") {
      await log(x, "kern.node.edit_first", nodeId, { step: s.step, edits });
      revalidatePath(`/verwaltung/${id}`, "layout");
      redirect(`${base}?fehler=${encodeURIComponent(s.message)}#p-${nodeId}`);
    }
    await syncDerivedVotes(db, campaign.consultationId);
    await queueLeichtIfNeeded(x);
    revalidatePath(`/verwaltung/${id}`, "layout");
    redirect(`${base}#p-${nodeId}`);
  }
  try {
    await editNode(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId, actor, edits, newVersion: campaign.state === "offen" });
    await syncDerivedVotes(db, campaign.consultationId);
  } catch (e) {
    if (e instanceof DecisionError) redirect(`${base}?fehler=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath(`/verwaltung/${id}`, "layout");
  redirect(`${base}#p-${nodeId}`);
}

export async function rejectNodeAction(id: string, nodeId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  const reason = field(form, "reason") as RejectKey;
  await decide(x, `punkt=${nodeId}`, () =>
    rejectNode(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId, actor, reason: reason in REJECT ? reason : "kein_argument" }),
  );
}

export async function mergeNodeAction(id: string, nodeId: string, intoId: string, stance: 1 | -1): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  await decide(x, `punkt=${nodeId}`, () => mergeNode(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, nodeId, intoId, actor, stance }));
}

/** A move inside a node's card: open it as a proposal of its own, or drop it — the card stays open. */
export async function detachMoveAction(id: string, nodeId: string, moveId: string): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  await decide(x, `punkt=${nodeId}`, () => reassignMove(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, moveId, actor, to: "neu" }), `${base}?punkt=${nodeId}`);
}

export async function discardMoveAction(id: string, back: string, moveId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  const reason = field(form, "reason") as RejectKey;
  await decide(x,
    back,
    () => discardMove(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, moveId, actor, reason: reason in REJECT ? reason : "kein_argument" }),
    back.startsWith("punkt=") ? `${base}?${back}` : base,
  );
}

export async function confirmMoveAction(id: string, moveId: string): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  await decide(x, `beitrag=${moveId}`, () => confirmMove(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, moveId, actor }));
}

export async function newNodeFromMoveAction(id: string, moveId: string): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  let target: string;
  try {
    target = await reassignMove(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, moveId, actor, to: "neu" });
  } catch (e) {
    if (e instanceof DecisionError) redirect(`${base}?beitrag=${moveId}&fehler=${encodeURIComponent(e.message)}`);
    throw e;
  }
  await syncDerivedVotes(db, campaign.consultationId);
  revalidatePath(`/verwaltung/${id}`, "layout");
  // The new proposal opens next: it still needs a wording and a release.
  redirect(`${base}?punkt=${target}`);
}

/** Move a move to another point; `back` keeps the editor on the card it was moved from (a node's card or the move itself). */
export async function reassignMoveAction(id: string, back: string, moveId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const { campaign, actor, db, base } = x;
  const node = field(form, "node");
  const stance = field(form, "stance") === "-1" ? -1 : 1;
  if (!/^[0-9a-f-]{36}$/.test(node)) redirect(`${base}?${back}&fehler=${encodeURIComponent("Bitte wählen Sie einen Punkt.")}`);
  await decide(x,
    back,
    () => reassignMove(db, { tenantId: campaign.tenantId, consultationId: campaign.consultationId, moveId, actor, to: { node, stance } }),
    back.startsWith("punkt=") ? `${base}?${back}` : base,
  );
}

/** A citizen's report: hide the item (reason required, logged) or let it stand. */
export async function decideReportAction(id: string, kind: "node" | "move", subjectId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const hide = String(form.get("entscheidung") ?? "") === "ausblenden";
  const err = await decideReport(x.campaign, kind, subjectId, hide, String(form.get("grund") ?? ""), x.staff.user.id);
  if (!err && hide) await syncDerivedVotes(x.db, x.campaign.consultationId);
  revalidatePath(`/verwaltung/${id}`, "layout");
  redirect(err ? `${x.base}?meldung=${encodeURIComponent(err)}#meldungen` : `${x.base}#meldungen`);
}

/** T3: the editors release (and may correct) a statement's version in Leichte Sprache. It must say the same. */
export async function releaseLeichtAction(id: string, nodeId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const text = field(form, "leicht").slice(0, 400);
  if (text.length >= 5) {
    // Only for the wording it was written for: a statement changed meanwhile keeps none (Codex review).
    const r = await x.db.execute(sql`
      UPDATE map_points SET leicht = ${text}, leicht_status = 'frei'
      WHERE id = ${nodeId} AND consultation_id = ${x.campaign.consultationId} AND status = 'released' AND md5(text) = ${field(form, "fuer")}
      RETURNING id`);
    if (r.rows.length) await log(x, "kern.node.leicht", nodeId, { text });
    else redirect(`/verwaltung/${id}/punkte?fehler=${encodeURIComponent("Die Aussage wurde inzwischen geändert. Die Leichte Sprache wird neu geschrieben.")}#p-${nodeId}`);
  }
  revalidatePath(`/verwaltung/${id}`, "layout");
  redirect(`/verwaltung/${id}/punkte#p-${nodeId}`);
}
