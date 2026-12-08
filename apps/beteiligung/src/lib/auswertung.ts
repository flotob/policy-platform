/**
 * The evaluation of a campaign (Gesamtmodell W1–W9): the data from the
 * database, the rules from @policy/pipeline/kern (befund.ts). While the
 * participation runs, the result is computed live for the municipality's
 * preview; when it closes (B13) it is computed once more and stored,
 * unchangeable (W9) — the published page and the report read only that.
 */

import { createHash } from "node:crypto";

import { sql } from "@policy/db";
import { evaluate, upgradeErgebnis, type Angaben, type BelegKey, type Ergebnis, type EvaluateInput, type MoveIn, type NodeIn, type SourceIn } from "@policy/pipeline/kern";

import { townSenders } from "./absender";
import type { CampNaming } from "./bericht";
import type { Campaign } from "./campaigns";
import { PUBLIC_SOURCE } from "./belege";
import { getDb } from "./db";
import { QUESTIONS, STEPS } from "./params";
import { paragraphAround } from "./redaktion";

type Row = Record<string, unknown>;
const rows = async (q: ReturnType<typeof sql>) => (await getDb().execute(q)).rows as Row[];

/**
 * Z10/B11: inputs in the order they came (door 2, door 3, the town's own
 * uploads) and whether each brought a point that was not there before (a
 * released node opened from one of its moves). Saturation = the latest run
 * of inputs without a new point, against the campaign's window.
 */
export async function saturation(c: Campaign) {
  const r = await rows(sql`
    SELECT s.id, s.created_at,
      EXISTS (SELECT 1 FROM moves m JOIN map_points p ON p.id = m.map_point_id
              WHERE m.submission_id = s.id AND m.route IN ('neu', 'praezisierung') AND p.status = 'released'
                AND p.proposal->>'text' = m.aussage) AS brought_new,
      EXISTS (SELECT 1 FROM moves m WHERE m.submission_id = s.id AND m.state = 'vorgelegt') AS open,
      -- Not read yet: the machine still has a job on it, or a scan whose text it could not read so far (its
      -- content was never seen, so it says nothing about the debate being exhausted; Codex review 2026-12-09).
      (s.text IS NULL OR EXISTS (SELECT 1 FROM campaign_jobs j LEFT JOIN campaign_files f ON f.id = j.file_id
              WHERE (j.submission_id = s.id OR f.submission_id = s.id) AND j.state IN ('wartet', 'laeuft'))) AS unread
    FROM submissions s WHERE s.consultation_id = ${c.consultationId} AND s.door IN ('statement', 'document')
    ORDER BY s.created_at`);
  const inputs = r.map((x) => ({ new: x.brought_new as boolean, open: x.open as boolean, unread: x.unread as boolean, at: new Date(String(x.created_at)) }));
  // An input still being read or decided may yet bring something new: it neither extends the quiet run nor
  // allows the recommendation to close (Codex review 2026-12-07).
  let streak = 0;
  let pending = 0;
  for (let i = inputs.length - 1; i >= 0 && !inputs[i]!.new; i--) {
    if (inputs[i]!.open || inputs[i]!.unread) pending++;
    else streak++;
  }
  // How long nothing new has come in: since the last input that brought a point, or since the first input.
  const lastNew = [...inputs].reverse().find((x) => x.new) ?? inputs[0];
  const quietDays = lastNew && streak ? Math.max(0, Math.floor((Date.now() - lastNew.at.getTime()) / 86_400_000)) : 0;
  const lastN = inputs.slice(-Math.max(1, c.params.saturationWindow));
  return {
    inputs: inputs.length,
    newPoints: inputs.filter((x) => x.new).length,
    streak,
    quietDays,
    window: c.params.saturationWindow,
    recentNew: lastN.filter((x) => x.new).length,
    open: inputs.filter((x) => x.open).length,
    series: inputs.map((x) => x.new),
    pending,
    saturated: streak >= c.params.saturationWindow && pending === 0,
  };
}

/** A private person is never named and never shown with the paragraph around the quote — whatever name staff typed as sender. */
const isPrivate = (m: Row) => !m.author_org || m.author_type === "privat";

const dateDe = (d: unknown) => (d ? new Date(String(d)).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" }) : "");

/** T1: the voluntary details of those who voted (simulated people left out). */
function angabenOf(c: Campaign, participants: Row[], votes: Row[]): Angaben | null {
  const voted = new Set(votes.map((v) => v.participant_id as string));
  const real = participants.filter((p) => voted.has(p.id as string) && p.via !== "simulation");
  const given = real.map((p) => p.angaben as { stadtteil?: string | null; alter?: string | null } | null).filter((a) => a && (a.stadtteil || a.alter));
  if (!given.length && !c.params.stadtteile.length) return null;
  const count = (k: "stadtteil" | "alter") =>
    given.reduce<Record<string, number>>((o, a) => (a![k] ? { ...o, [a![k]!]: (o[a![k]!] ?? 0) + 1 } : o), {});
  const stadtteile = count("stadtteil");
  return { von: real.length, gemacht: given.length, stadtteile, alter: count("alter"), fehlen: given.length ? c.params.stadtteile.filter((x) => !stadtteile[x]) : [] };
}

async function loadInput(c: Campaign): Promise<EvaluateInput> {
  const [nodes, moves, votes, participants, sat, counts, senders, belege] = await Promise.all([
    rows(sql`
      SELECT id, ord, text, typ, rolle, schritt, frage, richtung, version,
        -- B3: the town's own source for a premise (merges are flat; a discarded one is none).
        (SELECT r.id FROM belege b JOIN belege r ON r.id = COALESCE(b.merged_into, b.id) WHERE b.id = map_points.beleg_id AND r.status <> 'verworfen') AS beleg_root
      FROM map_points
      WHERE consultation_id = ${c.consultationId} AND rolle IS NOT NULL AND status = 'released'`),
    rows(sql`
      SELECT m.id, m.map_point_id, m.stance, m.richtung, m.schritt, m.frage, m.beleg, m.aussage, m.quote, m.span_start, m.span_end, m.flags, m.decided_by,
             -- The source it cites (B2): a merged entry stands for the one it was folded into (merges are flat).
             (SELECT r.id FROM belege b JOIN belege r ON r.id = COALESCE(b.merged_into, b.id) WHERE b.id = m.beleg_id) AS beleg_root,
             (SELECT r.status FROM belege b JOIN belege r ON r.id = COALESCE(b.merged_into, b.id) WHERE b.id = m.beleg_id) AS beleg_status,
             (SELECT r.art FROM belege b JOIN belege r ON r.id = COALESCE(b.merged_into, b.id) WHERE b.id = m.beleg_id) AS beleg_art,
             s.participant_id, s.door, s.author_org, s.author_type, s.text AS source_text, COALESCE(s.submitted_at, s.created_at) AS at, f.filename
      FROM moves m JOIN map_points p ON p.id = m.map_point_id AND p.status = 'released'
      JOIN submissions s ON s.id = m.submission_id LEFT JOIN campaign_files f ON f.submission_id = s.id
      WHERE m.consultation_id = ${c.consultationId} AND m.state = 'verknuepft' ORDER BY m.created_at`),
    rows(sql`
      SELECT v.participant_id, v.map_point_id, v.value, v.method FROM map_point_votes v
      JOIN map_points p ON p.id = v.map_point_id AND p.version = v.version
      WHERE p.consultation_id = ${c.consultationId} AND p.status = 'released' AND p.rolle IS NOT NULL`),
    rows(sql`
      SELECT p.id, p.via, p.angaben, EXISTS (SELECT 1 FROM campaign_invites i WHERE i.participant_id = p.id AND i.kind = 'gelost') AS drawn,
        EXISTS (SELECT 1 FROM campaign_invite_uses u WHERE u.participant_id = p.id) AS confirmed
      FROM participants p WHERE p.consultation_id = ${c.consultationId}`),
    saturation(c),
    // Statements are counted by sender, not by file: a statement with its attachments is one (lib/absender.ts).
    // Citizens' uploads (door 3) are the files with a participant and no staff member behind them.
    rows(sql`
      SELECT (SELECT count(*) FROM submissions WHERE consultation_id = ${c.consultationId} AND door = 'statement')::int AS short_points,
             (SELECT count(DISTINCT participant_id) FROM campaign_files
               WHERE campaign_id = ${c.id} AND participant_id IS NOT NULL AND uploaded_by IS NULL)::int AS uploads`),
    townSenders(c.id),
    // Named in public only when confirmed and cited by an organisation (lib/belege.ts PUBLIC_SOURCE).
    rows(sql`
      SELECT r.id, r.art, r.titel, r.herausgeber, r.jahr, r.link, r.status, ${PUBLIC_SOURCE} AS nameable FROM belege r
      WHERE r.consultation_id = ${c.consultationId} AND r.merged_into IS NULL AND r.status <> 'verworfen'`),
  ]);

  const source = (m: Row): SourceIn => {
    if (m.door === "statement") return { kind: "kurzaussage", title: "Eigener Punkt aus der Beteiligung", date: dateDe(m.at), before: "", after: "" };
    // Private persons: only the quoted words, never the paragraph around them (it may name them or their neighbours).
    if (isPrivate(m)) return { kind: "privat", title: "Stellungnahme einer Privatperson", date: dateDe(m.at), before: "", after: "" };
    const ctx = paragraphAround((m.source_text as string | null) ?? "", Number(m.span_start), Number(m.span_end));
    return { kind: "organisation", title: `Stellungnahme: ${m.author_org as string}`, date: dateDe(m.at), before: ctx.before, after: ctx.after };
  };
  const sender = (m: Row) => (!isPrivate(m) ? (m.author_org as string) : m.door === "statement" ? "Eigener Punkt aus der Beteiligung" : "Privatperson");

  const basis = new Set(participants.filter((p) => p.drawn === true || p.confirmed === true).map((p) => p.id as string));
  const x = counts[0]!;
  return {
    nodes: nodes.map(
      (n): NodeIn => ({
        id: n.id as string,
        ord: Number(n.ord),
        text: n.text as string,
        typ: n.typ as NodeIn["typ"],
        rolle: n.rolle as NodeIn["rolle"],
        schritt: (n.schritt as NodeIn["schritt"]) ?? null,
        frage: (n.frage as string | null) ?? null,
        richtung: (n.richtung as NodeIn["richtung"]) ?? null,
        version: Number(n.version),
        belegId: (n.beleg_root as string | null) ?? null,
      }),
    ),
    moves: moves.map(
      (m): MoveIn => ({
        id: m.id as string,
        node: m.map_point_id as string,
        stance: Number(m.stance) === -1 ? -1 : 1,
        richtung: (m.richtung as MoveIn["richtung"]) ?? null,
        schritt: (m.schritt as MoveIn["schritt"]) ?? null,
        frage: (m.frage as string | null) ?? null,
        // The editors decide what the source is: a discarded one leaves a plain claim, a corrected class counts as corrected.
        beleg: m.beleg_status === "verworfen" ? "behauptung" : m.beleg_root ? (m.beleg_art as BelegKey) : ((m.beleg as BelegKey | null) ?? null),
        aussage: (m.aussage as string | null) ?? "",
        quote: (m.quote as string | null) ?? "",
        participant: (m.participant_id as string | null) ?? null,
        sender: sender(m),
        source: source(m),
        // A quote the editors hid after a report counts like personal data: the vote stays, the words go.
        personal: ((m.flags as string[] | null) ?? []).some((f) => f === "personal_data" || f === "versteckt"),
        decidedBy: (m.decided_by as string | null) ?? null,
        belegId: m.beleg_status && m.beleg_status !== "verworfen" ? (m.beleg_root as string) : null,
      }),
    ),
    belege: belege.map((b) => ({
      id: b.id as string,
      art: b.art as BelegKey,
      titel: b.titel as string,
      herausgeber: (b.herausgeber as string | null) ?? null,
      jahr: b.jahr == null ? null : Number(b.jahr),
      link: (b.link as string | null) ?? null,
      confirmed: b.status === "bestaetigt" && b.nameable === true,
    })),
    // T4: with the emergency brake pulled, only the drawn and the household-confirmed participants' votes count.
    votes: votes
      .filter((v) => !c.params.notbremse || basis.has(v.participant_id as string))
      .map((v) => ({
      participant: v.participant_id as string,
      node: v.map_point_id as string,
      value: Number(v.value) as -1 | 0 | 1,
      method: (v.method as string | null) ?? null,
    })),
    participants: participants.map((p) => ({
      id: p.id as string,
      via: (p.via as string | null) ?? null,
      drawn: p.drawn === true,
      confirmed: p.confirmed === true,
    })),
    notbremse: c.params.notbremse ?? null,
    angaben: angabenOf(c, participants, c.params.notbremse ? votes.filter((v) => basis.has(v.participant_id as string)) : votes),
    context: {
      steps: STEPS.map((s) => ({ key: s.key, label: s.label, these: c.steps[s.key] ?? "" })),
      questions: QUESTIONS.map((q) => ({ key: q.key, label: q.label, steps: q.steps })),
    },
    params: { bridgeThreshold: c.params.bridgeThreshold, minParticipants: c.params.minParticipants },
    saturation: { inputs: sat.inputs, newPoints: sat.newPoints, streak: sat.streak, quietDays: sat.quietDays, window: sat.window, saturated: sat.saturated, series: sat.series },
    inputs: { shortPoints: Number(x.short_points), uploads: Number(x.uploads), files: senders },
  };
}

const live = new Map<string, { key: string; value: Ergebnis }>();

/** The result as it stands now — the municipality's preview while citizens take part. */
export async function liveResult(c: Campaign): Promise<Ergebnis> {
  const input = await loadInput(c);
  // The key covers every input (votes, wording, quotes and their flags, drawn codes, parameters): a count
  // or a sum could stay equal while the matrix changed. Hashing is cheap next to the evaluation.
  const key = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const hit = live.get(c.id);
  if (hit && hit.key === key) return hit.value;
  const value = evaluate(input);
  live.set(c.id, { key, value });
  return value;
}

export interface SavedResult {
  id: string;
  version: number;
  result: Ergebnis;
  /** The stored camp naming (see bericht.ts, namingOf). */
  campNames: unknown;
  createdAt: string;
}

const toSaved = (r: Row): SavedResult => ({
  id: r.id as string,
  version: Number(r.version),
  // Stored results are frozen; one from before the model switch is read in the current model.
  result: upgradeErgebnis(r.result as Ergebnis),
  campNames: r.camp_names ?? null,
  createdAt: String(r.created_at),
});

/** W9: compute once more on the frozen matrix and store it. Returns the new version. */
export async function saveResult(c: Campaign, actor: string): Promise<SavedResult> {
  const result = evaluate(await loadInput(c));
  const r = await rows(sql`
    INSERT INTO campaign_results (tenant_id, campaign_id, version, matrix_hash, graph_hash, result, created_by)
    SELECT ${c.tenantId}, ${c.id}, COALESCE(max(version), 0) + 1, ${result.matrixHash}, ${result.graphHash}, ${JSON.stringify(result)}, ${actor}
    FROM campaign_results WHERE campaign_id = ${c.id}
    RETURNING *`);
  return toSaved(r[0]!);
}

export async function latestResult(campaignId: string): Promise<SavedResult | null> {
  const r = await rows(sql`SELECT * FROM campaign_results WHERE campaign_id = ${campaignId} ORDER BY version DESC LIMIT 1`);
  return r[0] ? toSaved(r[0]) : null;
}

export async function getResult(campaignId: string, id: string): Promise<SavedResult | null> {
  const r = await rows(sql`SELECT * FROM campaign_results WHERE campaign_id = ${campaignId} AND id = ${id}`);
  return r[0] ? toSaved(r[0]) : null;
}

/** Camp names stay editable until a report on this result is released. */
export async function namesLocked(resultId: string): Promise<boolean> {
  const r = await rows(sql`SELECT 1 FROM campaign_reports WHERE result_id = ${resultId} AND state IN ('freigegeben', 'veroeffentlicht') LIMIT 1`);
  return r.length > 0;
}

export async function setCampNames(resultId: string, naming: CampNaming): Promise<void> {
  await getDb().execute(sql`UPDATE campaign_results SET camp_names = ${JSON.stringify(naming)} WHERE id = ${resultId}`);
}
