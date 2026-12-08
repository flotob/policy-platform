/**
 * Catch-up for procedures read before December 2026 (one-off, Florian 2026-12-08). Three things the
 * machine now does while reading, done afterwards for texts it read earlier:
 *
 *  1. modell — every statement's step, question and label checked against Stephan's model (E4). Migration
 *     0024 only renamed the old keys; "Machbarkeit" did not exist, so feasibility objections stand under
 *     other questions, and no statement is "gemischt" (R3). Changes go through editNode, as an editor's
 *     would: logged, no new version, the votes stay. The town's own statements keep their step.
 *  2. belege — the source behind every passage of an organisation that cites a study, own figures or a
 *     comparable case, as an entry of the evidence register (B2/B4), with the same "one source counts once" rule.
 *  3. stadt — where each of the town's statements stands in its justification or documents, and the
 *     town's own source behind it (B3).
 *
 * Nothing is read anew: statements, quotes and votes stay as they are.
 */
import { sql, type Db } from "@policy/db";
import { z } from "zod";

import { audit, editNode } from "./decide.ts";
import { linkBeleg, premiseSource, townDocuments, type KernCampaign, type KernDeps } from "./loop.ts";
import { QUESTION_KEYS, STEP_KEYS, type QuestionKey, type StepKey } from "./modell.ts";
import { documentsBlock, type MoveOutput, type Typ } from "./prompts.ts";

type Row = Record<string, unknown>;

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown> & { $schema?: string };
  return rest;
}

const fits = (c: KernCampaign, frage: QuestionKey, schritt: StepKey) => c.context.questions.find((q) => q.key === frage)?.steps.includes(schritt) ?? false;

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]!);
  }));
}

// ——— 1. step, question, label ———————————————————————————————————————————————

const recheckOutput = z
  .object({
    aussagen: z
      .array(
        z
          .object({
            nr: z.number().int(),
            // The reason first: the label follows from it, not the other way round.
            begruendung: z.string().max(400),
            schritt: z.enum(STEP_KEYS),
            frage: z.enum(QUESTION_KEYS),
            typ: z.enum(["T", "W", "G", "verfahren"]),
          })
          .strict(),
      )
      .max(40),
  })
  .strict();

function recheckSystem(c: KernCampaign): string {
  const steps = c.context.steps.map((s) => `- „${s.key}“ (${s.label}${s.hint ? `: ${s.hint}` : ""}) Die Gemeinde sagt: ${s.these}`).join("\n");
  const questions = c.context.questions
    .map((q) => `- „${q.key}“: ${q.label}.${q.hint ? ` ${q.hint}` : ""} Erlaubte Schritte: ${q.steps.map((s) => `„${s}“`).join(" oder ")}.`)
    .join("\n");
  return `Du prüfst, wie die Aussagen einer kommunalen Bürgerbeteiligung eingeordnet sind. Das Argumentmodell wurde geändert; die Aussagen stammen aus der Zeit davor und tragen noch die alte Einordnung, nur umbenannt. Die neue Prüffrage „machbarkeit“ gab es vorher nicht: Aussagen dazu stehen bisher unter einer anderen Frage, oft unter „alternativen“ oder „empirie“, und manchmal auf dem falschen Schritt.

Gemeinde: ${c.context.town}
Entscheidungsfrage: ${c.context.question}
Maßnahme: ${c.context.measure}

Die Gemeinde begründet die Maßnahme in vier Schritten (schritt):
${steps}

Jede Aussage stützt einen dieser Schritte oder greift ihn an (die Richtung steht dabei und bleibt). Dabei stellt oder beantwortet sie eine von fünf Prüffragen (frage):
${questions}

Regeln:
1. Behalte die bisherige Einordnung, wenn sie zu den Regeln passt. Ändere nur, was nicht passt. Lieber eine Änderung zu wenig als eine zu viel.
2. frage:
   - „empirie“: Tatsachen über die Lage, die Wirkung oder darüber, ob die Wirkung dem Ziel dient („Der Strom kommt gar nicht ins Netz“).
   - „machbarkeit“: ob sich die Maßnahme überhaupt umsetzen lässt: Personal, Material, Zeit, Geld, Zuständigkeit („Das Handwerk schafft die Menge nicht“, „Bis 2029 ist das nicht zu schaffen“), immer mit schritt „wirkung“.
   - „alternativen“: ein anderes Mittel erreicht dasselbe Ziel billiger oder schonender („Ausschreibungen statt Pflicht“), immer mit schritt „ziel“.
   - „zielkonflikt“: die Maßnahme verletzt nebenbei einen anderen Wert oder belastet bestimmte Gruppen (Kosten, Mieten, Lärm, Natur): als Tatsache („Die Mehrkosten liegen bei 3 Prozent“) mit schritt „wirkung“, als Wertung („Das ist für Familien nicht zumutbar“) mit schritt „wert“.
   - „wertkonflikt“: der Wert hinter dem Ziel wiegt nicht schwer genug für das, was er kostet, immer mit schritt „wert“.
3. schritt: der Schritt, den die Aussage stützt oder angreift, passend zur frage (nur die Paare aus der Liste oben). Aussagen der Gemeinde (rolle „gemeinde“) stehen bei dem Schritt, in dessen Text die Gemeinde sie geschrieben hat; sie wechseln den Schritt nur, wenn die Frage, die sie beantworten, zu ihrem Schritt nicht passt (etwa eine Antwort auf „machbarkeit“, die bisher unter „ziel“ steht).
4. typ: „T“ (Tatsache: Daten, Studien oder Erfahrung können es prüfen), „W“ (Wertung: was richtig, gerecht, zumutbar oder den Preis wert ist), „verfahren“ (ein Vorschlag, wie die Maßnahme auszugestalten ist: Frist, Ausnahme, Förderung, Härtefallregel; bleibt „verfahren“, und keine andere Aussage wird zu „verfahren“). „G“ (gemischt) nur, wenn eine Aussage eine prüfbare Tatsache und eine Wertung untrennbar in einem Satz verbindet („bezahlbar“, „ausreichend“, „zumutbar“ über eine bezifferte Last).
5. begruendung: ein kurzer Satz, warum die Einordnung so ist. Erst die Begründung, dann die Felder.
Gib für jede Aussage ihre Nummer (nr) zurück.`;
}

export interface RecheckChange {
  nr: number;
  id: string;
  text: string;
  before: { schritt: StepKey | null; frage: QuestionKey | null; typ: Typ };
  after: { schritt: StepKey; frage: QuestionKey; typ: Typ };
  begruendung: string;
}

/** Step, question and label of every statement under vote, checked once more (dry unless `apply`). */
export async function recheckModel(
  deps: KernDeps,
  c: KernCampaign,
  opts: { apply: boolean; actor: string; batch?: number; concurrency?: number },
): Promise<{ checked: number; changes: RecheckChange[]; skipped: string[] }> {
  const rows = (
    await deps.db.execute(sql`
      SELECT id, ord, text, rolle, typ, schritt, frage, richtung, einwand FROM map_points
      WHERE consultation_id = ${c.consultationId} AND status = 'released' AND rolle IN ('praemisse', 'beitrag') ORDER BY ord`)
  ).rows as Row[];
  const byNr = new Map(rows.map((r) => [Number(r.ord), r]));
  const batches: Row[][] = [];
  for (let i = 0; i < rows.length; i += opts.batch ?? 30) batches.push(rows.slice(i, i + (opts.batch ?? 30)));
  const changes: RecheckChange[] = [];
  const skipped: string[] = [];
  const system = recheckSystem(c);
  await pool(batches, opts.concurrency ?? 3, async (b) => {
    const prompt =
      `Aussagen (nr · rolle · richtung · bisher schritt/frage/typ · Text):\n` +
      b
        .map(
          (r) =>
            `${r.ord}. ${r.rolle === "praemisse" ? "gemeinde" : "beitrag"} · ${r.richtung === "greift_an" ? "greift an" : "stützt"} · ${r.schritt}/${r.frage}/${r.typ} · ${r.text}` +
            (r.einwand ? ` [Einwand: ${r.einwand}]` : ""),
        )
        .join("\n") +
      `\n\nPrüfe die Einordnung jeder Aussage.`;
    const { output } = await deps.llm.generateStructured({ system, prompt, schema: jsonSchema(recheckOutput) });
    for (const x of recheckOutput.parse(output).aussagen) {
      const r = byNr.get(x.nr);
      if (!r || !b.includes(r)) continue;
      const before = { schritt: (r.schritt as StepKey | null) ?? null, frage: (r.frage as QuestionKey | null) ?? null, typ: r.typ as Typ };
      // The town's statements keep their step unless the question they answer belongs to another one (an
      // answer to "machbarkeit" written under the old step "Weg"); a design proposal stays one, nothing else becomes one.
      const schritt = r.rolle === "praemisse" && before.schritt && fits(c, x.frage, before.schritt) ? before.schritt : x.schritt;
      const typ: Typ = before.typ === "verfahren" || x.typ === "verfahren" ? before.typ : x.typ;
      if (!fits(c, x.frage, schritt)) {
        skipped.push(`${x.nr}: ${x.frage} passt nicht zu ${schritt}`);
        continue;
      }
      if (schritt === before.schritt && x.frage === before.frage && typ === before.typ) continue;
      changes.push({ nr: x.nr, id: r.id as string, text: r.text as string, before, after: { schritt, frage: x.frage, typ }, begruendung: x.begruendung });
    }
  });
  changes.sort((a, b) => a.nr - b.nr);
  if (opts.apply) {
    for (const ch of changes) {
      await editNode(deps.db, { tenantId: c.tenantId, consultationId: c.consultationId, nodeId: ch.id, actor: opts.actor, edits: ch.after });
    }
    await audit(deps.db, {
      tenantId: c.tenantId,
      actor: opts.actor,
      action: "kern.nachtrag.modell",
      subjectKind: "campaign",
      subjectId: c.id,
      payload: { checked: rows.length, changed: changes.map((x) => ({ nr: x.nr, before: x.before, after: x.after, begruendung: x.begruendung })) },
    });
  }
  return { checked: rows.length, changes, skipped };
}

// ——— 2. the sources behind evidence ————————————————————————————————————————

const sourcesOutput = z
  .object({
    stellen: z
      .array(
        z
          .object({
            nr: z.number().int(),
            quelle: z
              .object({
                titel: z.string().min(3).max(200),
                herausgeber: z.string().max(160).nullable(),
                jahr: z.number().int().min(1900).max(2100).nullable(),
                link: z.string().max(400).nullable(),
              })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

const SOURCES_SYSTEM = `Du liest Stellen aus Stellungnahmen zu einer kommunalen Maßnahme. An jeder Stelle stützt der Verfasser eine Behauptung mit einem Beleg: einer Studie oder einem Gutachten (studie), eigenen Zahlen oder Messungen (messdaten) oder einem Vergleichsfall (vergleichsfall). Nenne für jede Stelle die Quelle, so wie der Text sie nennt.

Regeln:
1. titel: die Bezeichnung, wie sie im Text steht, kurz („Sportentwicklungsplan der Stadt“, „Mitgliederbefragung des Unternehmerverbands“, „eigene Zählung des Schwimmvereins“, „Hebesatz der Kreisstadt“). Bei eigenen Zahlen ohne Namen: wessen Zahlen es sind.
2. herausgeber, jahr und link nur, wenn sie an der Stelle oder in ihrem Umfeld stehen, sonst null.
3. Nichts ergänzen, nichts erfinden. Nennt der Text keine erkennbare Quelle, quelle null.
Gib für jede Stelle ihre Nummer (nr) zurück.`;

export interface SourceFound {
  moveId: string;
  sender: string;
  beleg: string;
  quote: string;
  quelle: z.infer<typeof sourcesOutput>["stellen"][number]["quelle"];
}

/** The source behind every passage that cites evidence and has no register entry yet. */
export async function backfillSources(
  deps: KernDeps,
  c: KernCampaign,
  opts: { apply: boolean; batch?: number; concurrency?: number },
): Promise<{ passages: number; found: SourceFound[] }> {
  const rows = (
    await deps.db.execute(sql`
      SELECT m.id, m.beleg, m.quote, m.span_start, m.span_end, s.text AS body, s.author_org, s.author_type
      FROM moves m JOIN submissions s ON s.id = m.submission_id
      WHERE m.consultation_id = ${c.consultationId} AND m.beleg IN ('vergleichsfall', 'studie', 'messdaten') -- PROOF
        AND m.beleg_id IS NULL AND m.state <> 'verworfen'
        -- Organisations only: a private person's "source" may be a neighbour by name and address, and the
        -- register is shown to staff (and in the demo to every visitor of the read-only login).
        AND s.author_org IS NOT NULL AND COALESCE(s.author_type, '') <> 'privat'
      ORDER BY s.created_at, m.ord`)
  ).rows as Row[];
  const items = rows.map((r, i) => {
    const body = (r.body as string | null) ?? "";
    const start = Math.max(0, Number(r.span_start) - 700);
    const end = Math.min(body.length, Number(r.span_end) + 300);
    return { nr: i + 1, r, umfeld: body.slice(start, end) };
  });
  const batches: (typeof items)[] = [];
  for (let i = 0; i < items.length; i += opts.batch ?? 10) batches.push(items.slice(i, i + (opts.batch ?? 10)));
  const found: SourceFound[] = [];
  await pool(batches, opts.concurrency ?? 3, async (b) => {
    const prompt =
      `Maßnahme: ${c.context.measure}\n\n` +
      b
        .map(
          (x) =>
            `[${x.nr}] Von: ${(x.r.author_org as string | null) ?? "Privatperson"} · Beleg: ${x.r.beleg}\nStelle: ${x.r.quote}\nUmfeld:\n<<<\n${x.umfeld}\n>>>`,
        )
        .join("\n\n") +
      `\n\nNenne für jede Stelle die Quelle.`;
    const { output } = await deps.llm.generateStructured({ system: SOURCES_SYSTEM, prompt, schema: jsonSchema(sourcesOutput) });
    for (const s of sourcesOutput.parse(output).stellen) {
      const x = b.find((y) => y.nr === s.nr);
      if (!x) continue;
      found.push({ moveId: x.r.id as string, sender: (x.r.author_org as string | null) ?? "Privatperson", beleg: x.r.beleg as string, quote: x.r.quote as string, quelle: s.quelle });
    }
  });
  if (opts.apply) {
    // One at a time, in reading order: linkBeleg recognises a source cited before (the same rule as reading).
    const order = new Map(rows.map((r, i) => [r.id as string, i]));
    found.sort((a, b) => order.get(a.moveId)! - order.get(b.moveId)!);
    for (const f of found) {
      if (!f.quelle) continue;
      await deps.db.transaction(async (tx) => {
        await linkBeleg(tx, c, f.moveId, { beleg: f.beleg as MoveOutput["beleg"], quelle: f.quelle });
      });
    }
  }
  return { passages: rows.length, found };
}

// ——— 3. the town's passages and sources ——————————————————————————————————————

const townOutput = z
  .object({
    aussagen: z
      .array(
        z
          .object({
            nr: z.number().int(),
            zitat: z.string().max(1500).nullable(),
            datei: z.string().max(200).nullable(),
            quelle: z
              .object({
                art: z.enum(["messdaten", "studie", "vergleichsfall"]),
                titel: z.string().min(3).max(200),
                herausgeber: z.string().max(160).nullable(),
                jahr: z.number().int().min(1900).max(2100).nullable(),
                link: z.string().max(400).nullable(),
              })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

const TOWN_SYSTEM = `Eine Gemeinde hat eine Maßnahme begründet. Aus ihrer Begründung sind einzelne Aussagen geworden. Du suchst für jede Aussage die Stelle, auf der sie beruht, und die Quelle, mit der die Gemeinde sie belegt.

Regeln:
1. zitat und datei: die Stelle, auf der die Aussage beruht, WÖRTLICH kopiert (ein bis drei zusammenhängende Sätze, nichts umformuliert), aus der Begründung oder aus einer der Unterlagen; datei ist der Dateiname der Unterlage, bei der Begründung null. Steht die Aussage in einer Unterlage ausführlicher oder mit Zahlen, nimm die Unterlage. Gibt es keine solche Stelle, beide null.
2. quelle: nur wenn die Gemeinde die Aussage mit eigenen Zahlen (messdaten), einer Studie oder einem Gutachten (studie) oder einem Vergleichsfall belegt: art, titel (die Bezeichnung, wie sie dasteht), herausgeber, jahr und link, soweit sie dastehen; sonst null. Nichts ergänzen.
Gib für jede Aussage ihre Nummer (nr) zurück.`;

export interface TownFound {
  nr: number;
  text: string;
  stelle: boolean;
  datei: string | null;
  quelle: string | null;
}

/** Where each of the town's released statements stands, and the town's own source behind it (B3). */
export async function backfillTown(deps: KernDeps, c: KernCampaign, opts: { apply: boolean }): Promise<{ premises: number; documents: string[]; found: TownFound[] }> {
  const rows = (
    await deps.db.execute(sql`
      SELECT id, ord, text, label, typ, schritt, frage FROM map_points
      WHERE consultation_id = ${c.consultationId} AND rolle = 'praemisse' AND status = 'released'
        AND NOT (COALESCE(proposal, '{}'::jsonb) ? 'stelle') AND beleg_id IS NULL ORDER BY ord`)
  ).rows as Row[];
  const { docs } = await townDocuments(deps, c);
  if (!rows.length) return { premises: 0, documents: docs.map((d) => d.name), found: [] };
  const steps = c.context.steps.map((s) => `[${s.key}] ${s.label}:\n${s.these}`).join("\n\n");
  const prompt =
    `Gemeinde: ${c.context.town}\nMaßnahme: ${c.context.measure}\n\n` +
    (c.context.justification ? `Begründung der Gemeinde im Zusammenhang:\n${c.context.justification}\n\n` : "") +
    `Die Begründung in vier Schritten:\n\n${steps}\n\n` +
    documentsBlock(docs) +
    `Die Aussagen:\n${rows.map((r) => `${r.ord}. [${r.schritt}] ${r.text}`).join("\n")}\n\nSuche für jede Aussage Stelle und Quelle.`;
  const { output } = await deps.llm.generateStructured({ system: TOWN_SYSTEM, prompt, schema: jsonSchema(townOutput) });
  const parsed = townOutput.parse(output).aussagen;
  const found: TownFound[] = [];
  for (const p of parsed) {
    const r = rows.find((x) => Number(x.ord) === p.nr);
    if (!r) continue;
    found.push({ nr: p.nr, text: r.text as string, stelle: !!p.zitat, datei: p.datei, quelle: p.quelle ? `${p.quelle.art}: ${p.quelle.titel}` : null });
    if (!opts.apply) continue;
    await deps.db.transaction(async (tx) => {
      await premiseSource(
        tx,
        c,
        r.id as string,
        {
          schritt: r.schritt as StepKey,
          frage: r.frage as QuestionKey,
          aussage: r.text as string,
          label: r.label as string,
          typ: r.typ === "W" ? "W" : "T",
          zitat: p.zitat,
          datei: p.datei,
          quelle: p.quelle,
        },
        docs,
      );
    });
  }
  return { premises: rows.length, documents: docs.map((d) => d.name), found: found.sort((a, b) => a.nr - b.nr) };
}

/**
 * Confirming the register's proposals, as the editors would: the sources organisations cited (a private
 * person's own measurements may carry their name), and — only when asked — the town's own sources.
 */
export async function confirmSources(db: Db, c: KernCampaign, opts: { actor: string; town: boolean }): Promise<number> {
  const r = await db.execute(sql`
    UPDATE belege r SET status = 'bestaetigt', decided_by = ${opts.actor}, decided_at = now()
    WHERE r.consultation_id = ${c.consultationId} AND r.status = 'vorschlag' AND r.merged_into IS NULL
      AND (
        (r.created_by <> 'stadt' AND EXISTS (
          SELECT 1 FROM moves pm JOIN belege pb ON pb.id = pm.beleg_id JOIN submissions ps ON ps.id = pm.submission_id
          WHERE COALESCE(pb.merged_into, pb.id) = r.id AND pm.state <> 'verworfen'
            AND ps.author_org IS NOT NULL AND COALESCE(ps.author_type, '') <> 'privat'))
        OR (${opts.town} AND r.created_by = 'stadt')
      )
    RETURNING r.id`);
  return r.rows.length;
}

