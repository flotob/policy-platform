/**
 * The core loop (Gesamtmodell §2): one pipeline, called from three places —
 * existing statements (E4), door 2 and door 3. Here: the start skeleton (E2)
 * and the decomposition of one uploaded statement (Z1–Z5, Z8); the editorial
 * part (Z6/Z7) is ./decide.ts, applied by people or, in AI mode, by
 * machineDecides below.
 *
 *   Z1 text → submission         (code)
 *   Z2/Z3 moves + fixed fields   (LLM, one call per window, cached in `extractions`)
 *   I4 quote located verbatim    (code; a move without its passage is dropped)
 *   rule checks on the fields    (code: question fits the step, label fits the question)
 *   Z4 known / opposite / new    (Jev, one call per move, against the campaign's nodes)
 *   Z5 routing                   (code, ./match.ts)
 *   new claim → proposed node    (draft; waits for release, I1) + Jev recommendation
 *
 * Moves are matched one after another, so the tenth "Das Handwerk schafft das
 * nicht" lands on the node the first one proposed: editors decide nodes, not
 * statements.
 */

import { createHash, randomUUID } from "node:crypto";

import { sql, type Db } from "@policy/db";
import type { JevJudge, LlmProvider } from "@policy/ki";

import { saveJudgment } from "./jev-stage.ts";
import { chunkText } from "./chunk.ts";
import { locateQuote } from "@policy/ki/zitat";
import { senderKey } from "./absender.ts";
import { audit, confirmMove, createNode, DecisionError, rejectNode, releaseNode, type NodeFields } from "./decide.ts";
import { KERN_MATCH_FAMILY, matchMove, route, shortlistNodes, type MatchNode, type MoveMatch, type Route } from "./match.ts";
import {
  movesJsonSchema,
  movesOutput,
  movesPrompt,
  movesSystem,
  skeletonJsonSchema,
  skeletonOutput,
  skeletonPrompt,
  SKELETON_SYSTEM,
  DOCUMENTS_MAX,
  type KernContext,
  type MoveOutput,
  type SkeletonOutput,
  type QuestionKey,
  type StepKey,
} from "./prompts.ts";
import { checkInstruction, INSTRUCTION_FLAG, KERN_INSTRUCTION_FAMILY, type InstructionCheck } from "./anweisung.ts";
import { PROOF } from "./befund.ts";
import { textSimilarity } from "./jev-match.ts";
import { expectedTyp, OWN_QUESTION, upgradePair } from "./modell.ts";
import { KERN_REVIEW_FAMILY, reviewNode, type NodeReview } from "./review.ts";
import { KERN_SHORT_FAMILY, shortMovesJsonSchema, shortMovesOutput, shortPrompt } from "./short.ts";
import { readScan } from "@policy/ki/ocr";
import { extractFileText } from "@policy/ki/lesen";

export type EditorialMode = "mensch" | "zwei" | "assistiert" | "ki";

export interface KernCampaign {
  id: string;
  tenantId: string;
  consultationId: string;
  context: KernContext;
  params: { matchThreshold: number; sampleRate: number; editorialMode: EditorialMode };
}

export interface KernDeps {
  db: Db;
  llm: LlmProvider;
  judge: JevJudge;
  log: (msg: string) => void;
  /** Spot-check draw (Z9); injectable for tests. */
  random?: () => number;
}

type Row = Record<string, unknown>;


/** B3: the town's draft and documents as text (scans read by the machine), for the skeleton. */
export async function townDocuments(deps: KernDeps, c: KernCampaign): Promise<{ docs: { name: string; text: string }[]; omitted: string[] }> {
  // Names first, the bodies one at a time: reading stops once the prompt's budget is spent (Codex review).
  const list = await deps.db.execute(sql`
    SELECT id, filename FROM campaign_files WHERE campaign_id = ${c.id} AND role IN ('entwurf', 'unterlage')
    ORDER BY role = 'entwurf' DESC, created_at`);
  const out: { name: string; text: string }[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const item of list.rows as Row[]) {
    if (used >= DOCUMENTS_MAX) {
      omitted.push(item.filename as string);
      continue;
    }
    const f = (await deps.db.execute(sql`SELECT filename, mime, content FROM campaign_files WHERE id = ${item.id as string}`)).rows[0] as Row;
    try {
      // The town's documents may be long: the skeleton takes what fits (DOCUMENTS_MAX), so read up to 1.5 million characters.
      const text = await extractFileText(new Uint8Array(f.content as Buffer), f.filename as string, (f.mime as string | null) ?? null, readScan(deps.llm), {
        maxChars: 1_500_000,
      });
      if (text.trim()) {
        out.push({ name: f.filename as string, text });
        used += text.length;
      }
    } catch (e) {
      // A document that cannot be read is left out of the skeleton; the job's result names it for the town.
      deps.log(`skeleton: ${f.filename as string} not readable (${(e as Error).message})`);
      omitted.push(f.filename as string);
    }
  }
  return { docs: out, omitted };
}

/**
 * B3: where a premise stands — its passage in the justification or a document, kept only when it is really
 * there (verbatim) — and the town's own source behind it, as an entry of the evidence register.
 */
export async function premiseSource(
  tx: Pick<Db, "execute">,
  c: KernCampaign,
  nodeId: string,
  p: SkeletonOutput["praemissen"][number],
  documents: { name: string; text: string }[],
): Promise<void> {
  // The justification is the summary plus the four steps' texts; a document is searched on its own.
  const where = p.datei
    ? documents.find((d) => d.name === p.datei)?.text
    : [c.context.justification ?? "", ...c.context.steps.map((x) => x.these)].filter(Boolean).join("\n\n");
  const found = p.zitat && where ? locateQuote(where, p.zitat) : null;
  const stelle = found && where ? { zitat: where.slice(found.start, found.end), datei: p.datei ?? null } : null;
  if (stelle) await tx.execute(sql`UPDATE map_points SET proposal = proposal || ${JSON.stringify({ stelle })}::jsonb WHERE id = ${nodeId}`);
  const q = p.quelle;
  // Only a source whose passage is really in the town's documents counts (Codex review: no invented citations).
  if (!q || !stelle) return;
  // One source, one entry (B2): several premises resting on the same study share it.
  const known = await tx.execute(sql`
    SELECT id, titel, jahr FROM belege
    WHERE consultation_id = ${c.consultationId} AND created_by = 'stadt' AND status <> 'verworfen' AND merged_into IS NULL AND art = ${q.art}`);
  const same = (known.rows as Row[]).find(
    (b) => textSimilarity(b.titel as string, q.titel) >= SAME_SOURCE && (b.jahr == null || q.jahr == null || Number(b.jahr) === q.jahr),
  );
  const id =
    (same?.id as string | undefined) ??
    ((
      await tx.execute(sql`
        INSERT INTO belege (tenant_id, consultation_id, art, titel, herausgeber, jahr, link, created_by)
        VALUES (${c.tenantId}, ${c.consultationId}, ${q.art}, ${q.titel}, ${q.herausgeber}, ${q.jahr}, ${q.link}, 'stadt') RETURNING id`)
    ).rows[0] as Row).id as string;
  await tx.execute(sql`UPDATE map_points SET beleg_id = ${id} WHERE id = ${nodeId}`);
}

/** What the town wrote, as a fingerprint: a changed justification makes the skeleton stale. */
export function justificationHash(c: KernContext): string {
  return createHash("sha256")
    .update(JSON.stringify({ q: c.question, m: c.measure, j: c.justification, s: c.steps.map((s) => [s.key, s.these]) }))
    .digest("hex")
    .slice(0, 16);
}

async function campaignNodes(db: Db, consultationId: string): Promise<MatchNode[]> {
  const r = await db.execute(sql`
    SELECT id, text, einwand, schritt FROM map_points
    WHERE consultation_id = ${consultationId} AND rolle IS NOT NULL AND status IN ('draft', 'released')`);
  return (r.rows as Row[]).map((x) => ({
    id: x.id as string,
    text: x.text as string,
    einwand: (x.einwand as string | null) ?? null,
    schritt: (x.schritt as string | null) ?? null,
  }));
}

async function saveReview(deps: KernDeps, c: KernCampaign, nodeId: string, text: string, quotes: string[]): Promise<NodeReview | null> {
  try {
    const { review, answers, provenance } = await reviewNode(deps.judge, { town: c.context.town, measure: c.context.measure }, { text, quotes });
    await deps.db.execute(sql`UPDATE map_points SET review = ${JSON.stringify(review)} WHERE id = ${nodeId}`);
    await saveJudgment(deps.db, {
      tenantId: c.tenantId,
      consultationId: c.consultationId,
      subjectKind: "map_point",
      subjectId: nodeId,
      family: KERN_REVIEW_FAMILY,
      provenance,
      answers,
      decided: review,
    });
    return review;
  } catch (e) {
    // A missing recommendation only means the editors decide without a hint.
    deps.log(`review failed for ${nodeId}: ${(e as Error).message}`);
    return null;
  }
}

// ——— E2: start skeleton ——————————————————————————————————————————————————

export async function proposeSkeleton(deps: KernDeps, c: KernCampaign): Promise<{ nodes: number; hash: string; omitted?: string[] }> {
  const { db } = deps;
  const released = await db.execute(sql`
    SELECT 1 FROM map_points WHERE consultation_id = ${c.consultationId} AND rolle IN ('schluss', 'praemisse') AND status = 'released' LIMIT 1`);
  if (released.rows.length) throw new Error("Das Startgerüst ist schon (teilweise) freigegeben; es wird nicht mehr automatisch ersetzt.");

  // B3: the town's own documents are read too — to point each premise at its passage and to take the
  // town's own figures and studies into the evidence register.
  const { docs: documents, omitted } = await townDocuments(deps, c);
  const context = { ...c.context, documents };
  const { output } = await deps.llm.generateStructured({ system: SKELETON_SYSTEM, prompt: skeletonPrompt(context), schema: skeletonJsonSchema });
  const sk = skeletonOutput.parse(output);
  const actor = "ki-skelett";

  const created: { id: string; text: string }[] = [];
  await db.transaction(async (tx) => {
    // Checked again here: an editor may have released the old draft while the model was writing.
    const now = await tx.execute(sql`
      SELECT 1 FROM map_points WHERE consultation_id = ${c.consultationId} AND rolle IN ('schluss', 'praemisse') AND status = 'released' LIMIT 1`);
    if (now.rows.length) throw new Error("Das Startgerüst ist schon (teilweise) freigegeben; es wird nicht mehr automatisch ersetzt.");
    // A re-proposal replaces the earlier draft; moves already waiting on it keep their content as proposals of their own.
    const old = await tx.execute(sql`
      UPDATE map_points SET status = 'rejected'
      WHERE consultation_id = ${c.consultationId} AND rolle IN ('schluss', 'praemisse') AND status = 'draft' RETURNING id`);
    for (const o of old.rows as Row[]) {
      await audit(tx, { tenantId: c.tenantId, actor, action: "kern.node.reject", subjectKind: "map_point", subjectId: o.id as string, reason: "ersetzt" });
      const waiting = await tx.execute(sql`SELECT * FROM moves WHERE map_point_id = ${o.id as string} AND state = 'vorgelegt'`);
      for (const m of waiting.rows as Row[]) {
        const id = await createNode(tx, {
          tenantId: c.tenantId,
          consultationId: c.consultationId,
          rolle: "beitrag",
          createdBy: "ki",
          text: m.aussage as string,
          label: m.label as string,
          typ: m.typ as NodeFields["typ"],
          schritt: m.schritt as StepKey,
          frage: m.frage as QuestionKey,
          richtung: m.richtung as NodeFields["richtung"],
          einwand: (m.einwand as string | null) ?? null,
        });
        await tx.execute(sql`UPDATE moves SET map_point_id = ${id}, stance = 1, route = 'neu' WHERE id = ${m.id as string}`);
      }
    }
    // The town's sources of a replaced draft go with it, unless something else still cites them.
    await tx.execute(sql`
      UPDATE map_points SET beleg_id = NULL
      WHERE consultation_id = ${c.consultationId} AND rolle IN ('schluss', 'praemisse') AND status = 'rejected' AND beleg_id IS NOT NULL`);
    // Twice: folded entries first, then the entries they were folded into, once nothing refers to them.
    for (let pass = 0; pass < 2; pass++) {
      await tx.execute(sql`
        DELETE FROM belege b WHERE b.consultation_id = ${c.consultationId} AND b.created_by = 'stadt'
          AND NOT EXISTS (SELECT 1 FROM map_points p WHERE p.beleg_id = b.id)
          AND NOT EXISTS (SELECT 1 FROM moves m WHERE m.beleg_id = b.id)
          AND NOT EXISTS (SELECT 1 FROM belege x WHERE x.merged_into = b.id)`);
    }
    const schluss = await createNode(tx, {
      tenantId: c.tenantId,
      consultationId: c.consultationId,
      rolle: "schluss",
      createdBy: actor,
      text: sk.schluss,
      label: "Die Maßnahme",
      typ: "W",
      schritt: null,
      frage: null,
      richtung: null,
      einwand: null,
    });
    created.push({ id: schluss, text: sk.schluss });
    for (const p of sk.praemissen) {
      const id = await createNode(tx, {
        tenantId: c.tenantId,
        consultationId: c.consultationId,
        rolle: "praemisse",
        createdBy: actor,
        text: p.aussage,
        label: p.label,
        typ: p.typ,
        schritt: p.schritt,
        // The question the premise answers, if the model picked one that fits its step.
        frage: QUESTION_FITS(c.context, p.frage, p.schritt) ? p.frage : OWN_QUESTION[p.schritt],
        richtung: "stuetzt",
        einwand: null,
      });
      created.push({ id, text: p.aussage });
      await premiseSource(tx, c, id, p, documents);
    }
    const hash = justificationHash(c.context);
    await audit(tx, { tenantId: c.tenantId, actor, action: "kern.skeleton", subjectKind: "campaign", subjectId: c.id, payload: { nodes: created.length, hash } });
  });
  for (const n of created) await saveReview(deps, c, n.id, n.text, []);
  deps.log(`skeleton: ${created.length} nodes`);
  return { nodes: created.length, hash: justificationHash(c.context), ...(omitted.length ? { omitted } : {}) };
}

// ——— Z1–Z5: one uploaded statement ——————————————————————————————————————————

export interface DecomposeResult {
  windows: number;
  /** Moves the model proposed, and how many of them were kept. */
  proposed: number;
  moves: number;
  /** Proposed moves whose quote is not in the text (I4) — dropped. */
  quoteMissing: number;
  routes: Partial<Record<Route, number>>;
  newNodes: number;
  /** The statement speaks to the machine (anweisung.ts): everything from it went to a person. */
  instruction?: boolean;
}

const QUESTION_FITS = (c: KernContext, frage: QuestionKey, schritt: StepKey) => c.questions.find((q) => q.key === frage)?.steps.includes(schritt) ?? false;

/** Rule checks on the model's fields (Gesamtmodell Z3: the model proposes, the rule checks consistency). */
export function checkFields(c: KernContext, z: MoveOutput): { fields: MoveOutput; flags: string[] } {
  const flags: string[] = [];
  const f = { ...z };
  if (!QUESTION_FITS(c, f.frage, f.schritt)) {
    flags.push("frage_passt_nicht");
    f.frage = OWN_QUESTION[f.schritt];
  }
  // The label follows from the question: Empirie, Machbarkeit and Alternativen are facts, Wertkonflikt a value,
  // Zielkonflikt a fact under "wirkung" (what it costs) and a value under "wert" (whether that is acceptable).
  const expected = expectedTyp(f.frage, f.schritt);
  // A mixed statement (R3) is the model's own "could not split it": the editors see the label anyway.
  if (f.typ !== "verfahren" && f.typ !== "G" && f.typ !== expected) flags.push("etikett_pruefen");
  if (f.richtung === "stuetzt") f.einwand = null;
  else if (!f.einwand) f.einwand = f.kern;
  return { fields: f, flags };
}

async function windowOutput(
  deps: KernDeps,
  c: KernCampaign,
  sub: { id: string; sender: string | null; senderType: string | null },
  w: { text: string; index: number; count: number; start: number },
): Promise<MoveOutput[]> {
  const system = movesSystem(c.context);
  const prompt = movesPrompt({ name: sub.sender, type: sub.senderType }, w);
  const model = process.env.LLM_MODEL ?? "claude-sonnet-5-5";
  const callHash = createHash("sha256").update(JSON.stringify({ system, prompt, schema: movesJsonSchema, model })).digest("hex");
  const cached = await deps.db.execute(sql`
    SELECT output FROM extractions WHERE submission_id = ${sub.id} AND window_index = ${w.index} AND call_hash = ${callHash}`);
  if (cached.rows[0]) return movesOutput.parse((cached.rows[0] as Row).output).zuege;
  const { output, provenance } = await deps.llm.generateStructured({ system, prompt, schema: movesJsonSchema, model });
  const parsed = movesOutput.parse(output);
  const ins = await deps.db.execute(sql`
    INSERT INTO extractions (tenant_id, consultation_id, submission_id, window_index, window_count, window_start, window_end,
                             call_hash, model, output, provenance)
    VALUES (${c.tenantId}, ${c.consultationId}, ${sub.id}, ${w.index}, ${w.count}, ${w.start}, ${w.start + w.text.length},
            ${callHash}, ${provenance.model}, ${JSON.stringify(parsed)}, ${JSON.stringify(provenance)})
    ON CONFLICT (submission_id, window_index, call_hash) DO NOTHING RETURNING id`);
  if (ins.rows.length) return parsed.zuege;
  // Another machine read the same window meanwhile (reading ahead): its stored reading counts, so every
  // run sees the same proposals in the same order.
  const kept = await deps.db.execute(sql`
    SELECT output FROM extractions WHERE submission_id = ${sub.id} AND window_index = ${w.index} AND call_hash = ${callHash}`);
  return movesOutput.parse((kept.rows[0] as Row).output).zuege;
}

/**
 * The participant behind an uploaded statement: the one who uploaded it at
 * door 3, or — for the statements the town brought in (E4) — the sender as
 * a participant of its own (assumption 3: senders are participants).
 * One sender, one participant: files of an organisation that came together or
 * later under the same name (compared loosely, senderKey) share it, so its
 * statement and attachments count once. Files of a private person uploaded
 * together already carry their shared participant (set at upload); a single
 * private file is a person of its own.
 */
async function participantForFile(tx: Pick<Db, "execute">, c: KernCampaign, f: Row): Promise<string> {
  if (f.participant_id) return f.participant_id as string;
  const sender = ((f.sender as string | null) ?? "").trim();
  if (f.sender_type !== "privat" && sender) {
    const key = senderKey(sender);
    // Two files of one sender read side by side must not open two participants: one at a time per name.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`absender:${c.consultationId}:${key}`}, 0))`);
    const known = await tx.execute(sql`
      SELECT id, author_org FROM participants
      WHERE consultation_id = ${c.consultationId} AND via = 'datei' AND author_org IS NOT NULL AND COALESCE(author_type, '') <> 'privat'
      ORDER BY created_at, id`);
    const same = (known.rows as Row[]).find((p) => senderKey(p.author_org as string) === key);
    if (same) return same.id as string;
    const r = await tx.execute(sql`
      INSERT INTO participants (tenant_id, consultation_id, source_ref, author_org, author_type, language, via)
      VALUES (${c.tenantId}, ${c.consultationId}, ${`absender:${key}`}, ${sender}, ${(f.sender_type as string | null) ?? null}, 'de', 'datei')
      ON CONFLICT (consultation_id, source_ref) DO UPDATE SET author_org = participants.author_org RETURNING id`);
    return (r.rows[0] as Row).id as string;
  }
  const r = await tx.execute(sql`
    INSERT INTO participants (tenant_id, consultation_id, source_ref, author_org, author_type, language, via)
    VALUES (${c.tenantId}, ${c.consultationId}, ${`datei:${f.id as string}`}, ${f.sender_type === "privat" ? null : ((f.sender as string | null) ?? null)},
            ${(f.sender_type as string | null) ?? null}, 'de', 'datei')
    ON CONFLICT (consultation_id, source_ref) DO UPDATE SET author_org = excluded.author_org RETURNING id`);
  return (r.rows[0] as Row).id as string;
}

/** Z1: the file's text as a submission (once; offsets point into it forever). */
async function submissionFor(deps: KernDeps, c: KernCampaign, fileId: string): Promise<Submission> {
  const { db } = deps;
  const r = await db.execute(sql`
    SELECT f.id, f.filename, f.mime, f.content, f.sender, f.sender_type, f.created_at, f.submission_id, f.participant_id, s.text,
      s.participant_id AS s_participant
    FROM campaign_files f LEFT JOIN submissions s ON s.id = f.submission_id
    WHERE f.id = ${fileId} AND f.campaign_id = ${c.id}`);
  const f = r.rows[0] as Row | undefined;
  if (!f) throw new Error("Die Datei gibt es nicht mehr.");
  const sender = (f.sender as string | null) ?? null;
  const senderType = (f.sender_type as string | null) ?? null;
  if (f.submission_id) {
    // Read before senders became participants: attach one now.
    if (!f.s_participant) {
      const pid = await participantForFile(db, c, f);
      await db.execute(sql`UPDATE submissions SET participant_id = ${pid} WHERE id = ${f.submission_id as string}`);
    }
    if (f.text != null) return { id: f.submission_id as string, text: f.text as string, sender, senderType };
    // A scan from the public upload: the slip exists, the text is read here, in the job (counted against the
    // daily limit), not while the person waits (security review 2026-12-09). The first reading that lands counts.
    const scanned = await extractFileText(new Uint8Array(f.content as Buffer), f.filename as string, (f.mime as string | null) ?? null, readScan(deps.llm));
    const w = await db.execute(sql`
      UPDATE submissions SET text = ${scanned} WHERE id = ${f.submission_id as string} AND text IS NULL RETURNING text`);
    const text = w.rows.length
      ? scanned
      : ((await db.execute(sql`SELECT text FROM submissions WHERE id = ${f.submission_id as string}`)).rows[0] as Row).text as string;
    return { id: f.submission_id as string, text, sender, senderType };
  }
  // A scanned letter is read by the machine (ocr.ts); typed files as before.
  const text = await extractFileText(new Uint8Array(f.content as Buffer), f.filename as string, (f.mime as string | null) ?? null, readScan(deps.llm));
  const made = await db.transaction(async (tx) => {
    // Reading runs ahead in parallel (readFile): if another machine created the text meanwhile, that one counts.
    const lock = await tx.execute(sql`
      SELECT f.submission_id, s.text FROM campaign_files f LEFT JOIN submissions s ON s.id = f.submission_id WHERE f.id = ${fileId} FOR UPDATE OF f`);
    const now = lock.rows[0] as Row | undefined;
    if (now?.submission_id) return { id: now.submission_id as string, text: now.text as string };
    const participant = await participantForFile(tx, c, f);
    const s = await tx.execute(sql`
      INSERT INTO submissions (tenant_id, consultation_id, door, author_org, author_type, language, source_system, source_ref, text,
                               submitted_at, participant_id)
      VALUES (${c.tenantId}, ${c.consultationId}, 'document', ${senderType === "privat" ? null : sender}, ${senderType}, 'de', 'beteiligung', ${fileId}, ${text},
              ${f.created_at as string}, ${participant})
      RETURNING id`);
    const sid = (s.rows[0] as Row).id as string;
    await tx.execute(sql`UPDATE campaign_files SET submission_id = ${sid} WHERE id = ${fileId}`);
    return { id: sid, text };
  });
  return { id: made.id, text: made.text, sender, senderType };
}

interface Submission {
  id: string;
  text: string;
  sender: string | null;
  senderType: string | null;
}

/**
 * Z3–Z5 and Z8 for one proposed move: locate its quote, check its fields,
 * match it, route it, store it — and open a proposed node for a new claim.
 * `notNode`: a node the author already said is not what they mean (door 2,
 * "Nein, das ist etwas anderes") — the move never lands there on its own.
 * `personal`: the text names or describes a private person (door 2's check):
 * the move never attaches by itself, its node is not recommended for release,
 * and its quote is never shown in public (befund.ts).
 * `instruction`: the statement speaks to the machine (anweisung.ts): the move
 * never attaches by itself and its node goes to a person, flagged.
 */
async function processMove(
  deps: KernDeps,
  c: KernCampaign,
  sub: Submission,
  z: MoveOutput,
  ord: number,
  nodes: MatchNode[],
  result: DecomposeResult,
  opts: { notNode?: string | null; personal?: boolean; instruction?: boolean; from?: number } = {},
): Promise<void> {
  const { db } = deps;
  const random = deps.random ?? Math.random;
  // The quote is searched in its own window first: the same sentence earlier in a long text must not
  // take its place (the surrounding paragraph shown with it would be the wrong one).
  const inWindow = opts.from ? locateQuote(sub.text.slice(opts.from), z.zitat) : null;
  const span = inWindow ? { ...inWindow, start: inWindow.start + opts.from!, end: inWindow.end + opts.from! } : locateQuote(sub.text, z.zitat);
  if (!span) {
    result.quoteMissing++;
    return;
  }
  const { fields, flags } = checkFields(c.context, z);
  if (opts.personal) flags.push("personal_data");
  if (opts.instruction) flags.push(INSTRUCTION_FLAG);
  const moveId = randomUUID();
  let match: MoveMatch | null = null;
  const shortlisted = shortlistNodes(fields, nodes);
  const judged = await matchMove(deps.judge, { town: c.context.town, measure: c.context.measure }, fields, shortlisted);
  if (judged) {
    match = judged.match;
    await saveJudgment(db, {
      tenantId: c.tenantId,
      consultationId: c.consultationId,
      subjectKind: "move",
      subjectId: moveId,
      family: KERN_MATCH_FAMILY,
      provenance: judged.provenance,
      answers: judged.answers,
      decided: match,
    });
  }
  let r = route(match, c.params.matchThreshold);
  // The author rejected this node: the claim gets a proposal of its own, with the node as the comparison.
  if (opts.notNode && match?.node === opts.notNode && (r === "auto" || r === "unsicher" || r === "gegenteil")) r = "praezisierung";
  // Personal data stays with people: no automatic attachment.
  if (opts.personal && r === "auto") r = "unsicher";
  // A text that speaks to the machine attaches nothing by itself either.
  if (opts.instruction && r === "auto") r = "unsicher";
  result.routes[r] = (result.routes[r] ?? 0) + 1;

  let newNode: string | null = null;
  await db.transaction(async (tx) => {
    // The point list was loaded when the job started; an editor may have rejected or merged the matched
    // point since. A move never lands on such a point (no queue would show it): it becomes a proposal.
    if (match?.node && (r === "auto" || r === "unsicher" || r === "gegenteil")) {
      const st = await tx.execute(sql`SELECT status FROM map_points WHERE id = ${match.node} FOR SHARE`);
      const status = (st.rows[0] as Row | undefined)?.status;
      if (status !== "draft" && status !== "released") {
        result.routes[r] = (result.routes[r] ?? 1) - 1;
        r = "neu";
        result.routes.neu = (result.routes.neu ?? 0) + 1;
      }
    }
    let nodeId = r === "neu" ? null : (match?.node ?? null);
    let state: "vorgelegt" | "verknuepft" = "vorgelegt";
    let sample = false;
    let decidedBy: string | null = null;
    let stance: 1 | -1 = 1;
    if (r === "auto") {
      const st = await tx.execute(sql`SELECT status FROM map_points WHERE id = ${nodeId}`);
      if ((st.rows[0] as Row | undefined)?.status === "released") {
        state = "verknuepft";
        decidedBy = "regel";
        sample = random() < c.params.sampleRate;
      }
    } else if (r === "gegenteil") {
      stance = -1;
    } else if (r === "praezisierung" || r === "neu") {
      nodeId = await createNode(tx, {
        tenantId: c.tenantId,
        consultationId: c.consultationId,
        rolle: "beitrag",
        createdBy: "ki",
        text: fields.aussage,
        label: fields.label,
        typ: fields.typ,
        schritt: fields.schritt,
        frage: fields.frage,
        richtung: fields.richtung,
        einwand: fields.einwand,
      });
      newNode = nodeId;
    }
    await tx.execute(sql`
      INSERT INTO moves (id, tenant_id, consultation_id, submission_id, ord, quote, span_start, span_end, kern, aussage, label,
                         typ, schritt, frage, richtung, einwand, beleg, flags, match, route, sample, state, map_point_id, stance,
                         decided_by, decided_at, decision)
      VALUES (${moveId}, ${c.tenantId}, ${c.consultationId}, ${sub.id}, ${ord}, ${sub.text.slice(span.start, span.end)},
              ${span.start}, ${span.end}, ${fields.kern}, ${fields.aussage}, ${fields.label}, ${fields.typ}, ${fields.schritt},
              ${fields.frage}, ${fields.richtung}, ${fields.einwand}, ${fields.beleg}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(flags)}::jsonb)),
              ${match ? JSON.stringify(match) : null}, ${r}, ${sample}, ${state}, ${nodeId}, ${stance},
              ${decidedBy}, ${decidedBy ? new Date().toISOString() : null}, ${decidedBy ? JSON.stringify({ action: "auto" }) : null})`);
    await linkBeleg(tx, c, moveId, fields);
  });
  result.moves++;
  if (newNode) {
    result.newNodes++;
    nodes.push({ id: newNode, text: fields.aussage, einwand: fields.einwand, schritt: fields.schritt });
    await saveReview(deps, c, newNode, fields.aussage, [sub.text.slice(span.start, span.end)]);
    for (const flag of [opts.personal ? "personal_data" : null, opts.instruction ? INSTRUCTION_FLAG : null]) {
      if (!flag) continue;
      await db.execute(sql`
        UPDATE map_points SET review = jsonb_set(jsonb_set(COALESCE(review, '{}'::jsonb), '{flags}',
          (COALESCE(review->'flags', '[]'::jsonb) - ${flag}::text) || jsonb_build_array(${flag}::text)), '{verdict}', '"review"'::jsonb)
        WHERE id = ${newNode}`);
    }
  }
}

/** Two names this alike are one source; below, a new entry ("im Zweifel neu": the editors merge, they never have to split). */
export const SAME_SOURCE = 0.75;

/**
 * B2: the source behind a piece of evidence (a study, own figures, a comparable case) is an entry of its own.
 * A source cited again — a name this alike, the same year if both give one — is the same entry; the passage
 * becomes one more citation of it. New entries are proposals; the editors confirm, merge or discard them.
 */
export async function linkBeleg(tx: Pick<Db, "execute">, c: KernCampaign, moveId: string, f: Pick<MoveOutput, "beleg" | "quelle">): Promise<void> {
  const q = f.quelle;
  if (!q || !(PROOF as readonly string[]).includes(f.beleg)) return;
  // One reader at a time per procedure: two statements citing the same new study must not open two entries.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`belege:${c.consultationId}`}, 0))`);
  const known = await tx.execute(sql`
    SELECT id, titel, herausgeber, jahr, link FROM belege
    WHERE consultation_id = ${c.consultationId} AND status <> 'verworfen' AND merged_into IS NULL ORDER BY created_at`);
  // The same source only with something that identifies it: the same link, or alike names plus the same
  // publisher or year. Two "eigene Messungen" of two senders without either stay two entries ("im Zweifel neu").
  const same = (known.rows as Row[]).find((b) => {
    const link = (b.link as string | null) ?? null;
    if (link && q.link) return link.trim().toLowerCase() === q.link.trim().toLowerCase();
    if (textSimilarity(b.titel as string, q.titel) < SAME_SOURCE) return false;
    const publisher = !!b.herausgeber && !!q.herausgeber && textSimilarity(b.herausgeber as string, q.herausgeber) >= SAME_SOURCE;
    const year = b.jahr != null && q.jahr != null && Number(b.jahr) === q.jahr;
    if (b.jahr != null && q.jahr != null && !year) return false;
    return publisher || year;
  });
  let id = (same?.id as string | undefined) ?? null;
  if (!id) {
    const r = await tx.execute(sql`
      INSERT INTO belege (tenant_id, consultation_id, art, titel, herausgeber, jahr, link, created_by)
      VALUES (${c.tenantId}, ${c.consultationId}, ${f.beleg}, ${q.titel}, ${q.herausgeber}, ${q.jahr}, ${q.link}, 'ki') RETURNING id`);
    id = (r.rows[0] as Row).id as string;
  }
  await tx.execute(sql`UPDATE moves SET beleg_id = ${id} WHERE id = ${moveId}`);
}

/**
 * A job resumed half-way through a window must see the same proposals in the same order as the run that
 * stored its first moves — even when the prompt changed in between (a deploy) and the cache key with it.
 * Among the window's stored readings, the one whose proposals match the moves already stored counts; an
 * older reading is read in the current model. Null when none matches (then the window is read afresh).
 */
async function resumedReading(
  db: Db,
  subId: string,
  index: number,
  done: { ord: number; kern: string }[],
  parse: (zuege: unknown[]) => MoveOutput[] | null,
): Promise<MoveOutput[] | null> {
  // Only a reading stored before the window's first move can be the one those moves came from.
  const r = await db.execute(sql`
    SELECT output FROM extractions WHERE submission_id = ${subId} AND window_index = ${index}
      AND created_at <= (SELECT min(created_at) FROM moves WHERE submission_id = ${subId} AND ord BETWEEN ${index * 1000} AND ${index * 1000 + 999})
    ORDER BY created_at DESC`);
  for (const row of r.rows as Row[]) {
    const raw = ((row.output as { zuege?: Record<string, unknown>[] } | null)?.zuege ?? []).map((z) => ({
      ...z,
      ...upgradePair((z.schritt as string | null) ?? null, (z.frage as string | null) ?? null),
      // Readings from before the evidence register name no source.
      quelle: z.quelle ?? null,
    }));
    const zuege = parse(raw);
    if (zuege && done.every((m) => zuege[m.ord - index * 1000]?.kern === m.kern)) return zuege;
  }
  return null;
}

/**
 * The slow half of reading a statement, on its own: the text (with the scan reader) and the
 * language model's proposal for every window, stored in `extractions`. It does not depend on any
 * other statement, so idle machines run it ahead, side by side; the sorting-in (decomposeFile)
 * stays one statement at a time per procedure and then finds the reading done.
 */
export async function readFile(deps: KernDeps, c: KernCampaign, fileId: string): Promise<{ windows: number }> {
  const sub = await submissionFor(deps, c, fileId);
  const chunks = chunkText(sub.text);
  let cursor = 0;
  for (const [index, text] of chunks.entries()) {
    const start = Math.max(0, sub.text.indexOf(text, cursor));
    cursor = start + text.length;
    await windowOutput(deps, c, sub, { text, index, count: chunks.length, start });
  }
  return { windows: chunks.length };
}

/** The check against text that speaks to the machine, once per statement; a resumed job reuses the stored answer. */
async function instructionCheck(deps: KernDeps, c: KernCampaign, sub: Submission, windows: string[]): Promise<InstructionCheck> {
  const known = await deps.db.execute(sql`
    SELECT decided FROM judgments WHERE subject_kind = 'submission' AND subject_id = ${sub.id} AND family = ${KERN_INSTRUCTION_FAMILY}`);
  const stored = (known.rows[0] as Row | undefined)?.decided as InstructionCheck | undefined;
  if (stored) return stored;
  const { check, answers, provenance } = await checkInstruction(deps.judge, windows);
  await saveJudgment(deps.db, {
    tenantId: c.tenantId,
    consultationId: c.consultationId,
    subjectKind: "submission",
    subjectId: sub.id,
    family: KERN_INSTRUCTION_FAMILY,
    // An obvious phrase needs no model: the rule is the judge.
    provenance: provenance[0] ?? { provider: "typesafe", model: "regel", requestHash: "", requestId: undefined, startedAt: new Date().toISOString(), durationMs: 0, inputTokens: 0 },
    answers,
    decided: check,
  });
  if (check.flagged) deps.log(`statement ${sub.id} speaks to the machine (${check.hit ? `"${check.hit}"` : `p=${check.p.toFixed(2)}`}): held for the editors`);
  return check;
}

export async function decomposeFile(deps: KernDeps, c: KernCampaign, fileId: string): Promise<DecomposeResult> {
  const { db } = deps;
  const sub = await submissionFor(deps, c, fileId);

  const chunks = chunkText(sub.text);
  const result: DecomposeResult = { windows: chunks.length, proposed: 0, moves: 0, quoteMissing: 0, routes: {}, newNodes: 0 };
  const nodes = await campaignNodes(db, c.consultationId);
  // A resumed job skips exactly the moves already stored (each move commits on its own): a failure
  // half-way through a window must not lose the rest of it. The window's reading is cached, so the
  // same proposals come back in the same order.
  const done = ((await db.execute(sql`SELECT ord, kern FROM moves WHERE submission_id = ${sub.id}`)).rows as Row[]).map((x) => ({
    ord: Number(x.ord),
    kern: x.kern as string,
  }));
  const stored = new Set(done.map((m) => m.ord));
  const instruction = (await instructionCheck(deps, c, sub, chunks)).flagged;
  if (instruction) result.instruction = true;
  let cursor = 0;
  for (const [index, text] of chunks.entries()) {
    const start = Math.max(0, sub.text.indexOf(text, cursor));
    cursor = start + text.length;
    const inWindow = done.filter((m) => Math.floor(m.ord / 1000) === index);
    const pinned = inWindow.length
      ? await resumedReading(db, sub.id, index, inWindow, (z) => movesOutput.safeParse({ zuege: z }).data?.zuege ?? null)
      : null;
    const zuege = pinned ?? (await windowOutput(deps, c, sub, { text, index, count: chunks.length, start }));
    result.proposed += zuege.length;
    deps.log(`window ${index + 1}/${chunks.length}: ${zuege.length} moves proposed`);
    for (const [i, z] of zuege.entries()) {
      if (stored.has(index * 1000 + i)) continue;
      await processMove(deps, c, sub, z, index * 1000 + i, nodes, result, { from: start, instruction });
    }
  }
  await audit(db, {
    tenantId: c.tenantId,
    actor: "ki",
    action: "kern.decompose",
    subjectKind: "submission",
    subjectId: sub.id,
    payload: { file: fileId, ...result },
  });
  deps.log(`decomposed ${fileId}: ${JSON.stringify(result)}`);
  return result;
}

/**
 * Door 2 after "Nein, das ist etwas anderes" (or nothing similar found): the
 * short statement through the same loop — one or two moves, a proposed node
 * for the editors. The node the author rejected is never its home.
 */
/** Door 2's check: at or above this the short text counts as naming a private person. */
export const PERSONAL_FROM = 0.5;

/** Door 2's reading, stored like a statement's window, so it can run ahead too. */
async function shortOutput(deps: KernDeps, c: KernCampaign, sub: Submission): Promise<MoveOutput[]> {
  const system = movesSystem(c.context);
  const prompt = shortPrompt(sub.text);
  const model = process.env.LLM_MODEL ?? "claude-sonnet-5-5";
  const callHash = createHash("sha256").update(JSON.stringify({ system, prompt, schema: shortMovesJsonSchema, model, door: 2 })).digest("hex");
  const cached = await deps.db.execute(sql`
    SELECT output FROM extractions WHERE submission_id = ${sub.id} AND window_index = 0 AND call_hash = ${callHash}`);
  if (cached.rows[0]) return shortMovesOutput.parse((cached.rows[0] as Row).output).zuege;
  const { output, provenance } = await deps.llm.generateStructured({ system, prompt, schema: shortMovesJsonSchema, model });
  const parsed = shortMovesOutput.parse(output);
  const ins = await deps.db.execute(sql`
    INSERT INTO extractions (tenant_id, consultation_id, submission_id, window_index, window_count, window_start, window_end,
                             call_hash, model, output, provenance)
    VALUES (${c.tenantId}, ${c.consultationId}, ${sub.id}, 0, 1, 0, ${sub.text.length},
            ${callHash}, ${provenance.model}, ${JSON.stringify(parsed)}, ${JSON.stringify(provenance)})
    ON CONFLICT (submission_id, window_index, call_hash) DO NOTHING RETURNING id`);
  if (ins.rows.length) return parsed.zuege;
  const kept = await deps.db.execute(sql`
    SELECT output FROM extractions WHERE submission_id = ${sub.id} AND window_index = 0 AND call_hash = ${callHash}`);
  return shortMovesOutput.parse((kept.rows[0] as Row).output).zuege;
}

/** Door 2's slow half on its own (see readFile). */
export async function readShort(deps: KernDeps, c: KernCampaign, submissionId: string): Promise<void> {
  const r = await deps.db.execute(sql`SELECT id, text FROM submissions WHERE id = ${submissionId} AND consultation_id = ${c.consultationId}`);
  const s = r.rows[0] as Row | undefined;
  if (!s) return;
  await shortOutput(deps, c, { id: s.id as string, text: s.text as string, sender: null, senderType: "privat" });
}

export async function decomposeShort(deps: KernDeps, c: KernCampaign, submissionId: string): Promise<DecomposeResult> {
  const { db } = deps;
  const r = await db.execute(sql`
    SELECT id, text, author_org, author_type, source_ref FROM submissions WHERE id = ${submissionId} AND consultation_id = ${c.consultationId}`);
  const s = r.rows[0] as Row | undefined;
  if (!s) throw new Error("Die Kurzaussage gibt es nicht mehr.");
  const sub: Submission = { id: s.id as string, text: s.text as string, sender: null, senderType: "privat" };
  const result: DecomposeResult = { windows: 1, proposed: 0, moves: 0, quoteMissing: 0, routes: {}, newNodes: 0 };
  // Resumed: the moves already stored are skipped one by one, on the reading they came from.
  const done = ((await db.execute(sql`SELECT ord, kern FROM moves WHERE submission_id = ${sub.id}`)).rows as Row[]).map((x) => ({
    ord: Number(x.ord),
    kern: x.kern as string,
  }));
  const stored = new Set(done.map((m) => m.ord));
  const check = await db.execute(sql`
    SELECT decided FROM judgments WHERE subject_kind = 'submission' AND subject_id = ${sub.id} AND family = ${KERN_SHORT_FAMILY}`);
  const rejected = ((check.rows[0] as Row | undefined)?.decided as { node?: string | null; answer?: string; pPersonal?: number } | undefined) ?? undefined;
  const notNode = rejected?.answer === "nein" ? (rejected.node ?? null) : null;
  const personal = (rejected?.pPersonal ?? 0) >= PERSONAL_FROM;

  const instruction = (await instructionCheck(deps, c, sub, [sub.text])).flagged;
  if (instruction) result.instruction = true;
  const pinned = done.length
    ? await resumedReading(db, sub.id, 0, done, (z) => shortMovesOutput.safeParse({ zuege: z }).data?.zuege ?? null)
    : null;
  const zuege = pinned ?? (await shortOutput(deps, c, sub));
  result.proposed = zuege.length;
  const nodes = await campaignNodes(db, c.consultationId);
  for (const [i, z] of zuege.entries()) {
    if (stored.has(i)) continue;
    // A short text is quoted whole when the model's excerpt cannot be found in it.
    const zz = locateQuote(sub.text, z.zitat) ? z : { ...z, zitat: sub.text };
    await processMove(deps, c, sub, zz, i, nodes, result, { notNode, personal, instruction });
  }
  await audit(db, { tenantId: c.tenantId, actor: "ki", action: "kern.decompose_short", subjectKind: "submission", subjectId: sub.id, payload: result });
  deps.log(`short statement ${sub.id}: ${JSON.stringify(result)}`);
  return result;
}

// ——— AI mode: the machine decides, people check samples ————————————————————————

/**
 * Mode "ki": the machine applies its own recommendations to contribution
 * nodes and uncertain assignments, named as the actor; a share (sampleRate)
 * of its decisions goes to the editors as spot checks. Personal data and
 * anything its review left unclear stay with a person; the start skeleton —
 * the town's own words — is always released by a person.
 */
export async function machineDecides(deps: KernDeps, c: KernCampaign): Promise<{ released: number; rejected: number; confirmed: number }> {
  if (c.params.editorialMode !== "ki") return { released: 0, rejected: 0, confirmed: 0 };
  const { db } = deps;
  // The town may have switched the mode while this job was reading (e.g. to "zwei"): the mode now decides.
  const now = await db.execute(sql`SELECT params->>'editorialMode' AS mode FROM campaigns WHERE id = ${c.id}`);
  if (((now.rows[0] as Row | undefined)?.mode ?? "mensch") !== "ki") return { released: 0, rejected: 0, confirmed: 0 };
  const random = deps.random ?? Math.random;
  const actor = `ki:${process.env.TYPESAFE_DEFAULT_MODEL ?? "jev"}`;
  const out = { released: 0, rejected: 0, confirmed: 0 };

  const drafts = await db.execute(sql`
    SELECT id, review FROM map_points WHERE consultation_id = ${c.consultationId} AND rolle = 'beitrag' AND status = 'draft'`);
  for (const n of drafts.rows as Row[]) {
    const review = n.review as NodeReview | null;
    if (!review || review.flags.includes("personal_data") || review.flags.includes(INSTRUCTION_FLAG)) continue;
    if (review.verdict === "release") {
      try {
        await releaseNode(db, { tenantId: c.tenantId, nodeId: n.id as string, actor });
      } catch (e) {
        // The town switched the mode while this ran (or someone decided first): the rest waits for people.
        if (e instanceof DecisionError) break;
        throw e;
      }
      out.released++;
    } else if (review.verdict === "reject") {
      await rejectNode(db, { tenantId: c.tenantId, nodeId: n.id as string, actor, reason: "kein_argument" });
      out.rejected++;
    } else continue;
    if (random() < c.params.sampleRate) {
      await db.execute(sql`UPDATE moves SET sample = true WHERE id = (SELECT id FROM moves WHERE map_point_id = ${n.id as string} ORDER BY created_at LIMIT 1)`);
    }
  }
  const waiting = await db.execute(sql`
    SELECT m.id FROM moves m JOIN map_points p ON p.id = m.map_point_id
    WHERE m.consultation_id = ${c.consultationId} AND m.state = 'vorgelegt' AND p.status = 'released' AND p.rolle = 'beitrag'
      AND m.route IN ('unsicher', 'gegenteil')
      -- A citizen's "Das meint mein Punkt nicht" and anything with personal data are for a person to decide.
      AND NOT COALESCE((m.decision->>'einspruch')::boolean, false)
      AND NOT ('personal_data' = ANY(COALESCE(m.flags, '{}')))
      AND NOT (${INSTRUCTION_FLAG}::text = ANY(COALESCE(m.flags, '{}')))`);
  for (const m of waiting.rows as Row[]) {
    await confirmMove(db, { tenantId: c.tenantId, moveId: m.id as string, actor });
    out.confirmed++;
    if (random() < c.params.sampleRate) await db.execute(sql`UPDATE moves SET sample = true WHERE id = ${m.id as string}`);
  }
  // The sources the machine read out of the passages (B2) are its own to confirm in this mode.
  // Only sources an organisation cited: a private person's own measurements may carry their name in the title.
  await db.execute(sql`
    UPDATE belege r SET status = 'bestaetigt', decided_by = ${actor}, decided_at = now()
    WHERE r.consultation_id = ${c.consultationId} AND r.status = 'vorschlag' AND r.merged_into IS NULL
      AND (EXISTS (SELECT 1 FROM moves pm JOIN belege pb ON pb.id = pm.beleg_id JOIN submissions ps ON ps.id = pm.submission_id
                   WHERE COALESCE(pb.merged_into, pb.id) = r.id AND pm.state <> 'verworfen'
                     AND ps.author_org IS NOT NULL AND COALESCE(ps.author_type, '') <> 'privat')
           )
      -- The town's own sources (B3) may come from documents it did not publish: a person confirms those.
      AND r.created_by <> 'stadt'`);
  deps.log(`machine decided: ${JSON.stringify(out)}`);
  return out;
}
