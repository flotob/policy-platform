/**
 * The government's own argument, in the four steps of Stephan's model:
 * Lage · Das soll das Gesetz bewirken · So soll es wirken · Darum lohnt sich
 * der Eingriff. The LLM pulls the carrying claims out of the cover sheet and
 * the general explanation, each with its passage word for word (a claim whose
 * passage code cannot find is dropped); Jev then says, for each claim, what
 * the surrounding text offers as evidence.
 */

import { choice } from "@policy/llm";
import { locateQuote } from "@policy/pipeline/quote-span";
import { z } from "zod";

import { pool, type Choice, type Store } from "../cache.ts";
import type { Part } from "../parse.ts";
import { around } from "../text.ts";
import { jsonSchema } from "./schema.ts";

export const STEPS = {
  lage: "Die Lage",
  wirkung: "Das soll das Gesetz bewirken",
  weg: "So soll es wirken",
  eingriff: "Darum lohnt sich der Eingriff",
} as const;
export type Step = keyof typeof STEPS;

const ART = ["problem", "ziel", "wirkung", "mittel", "alternative", "kosten", "abwaegung"] as const;

const claimOut = z
  .object({
    schritt: z.enum(Object.keys(STEPS) as [Step, ...Step[]]),
    art: z.enum(ART),
    typ: z.enum(["T", "W"]),
    teil: z.string().min(1).max(4),
    zitat: z.string().min(10).max(1500),
    aussage: z.string().min(10).max(300),
    label: z.string().min(2).max(60),
  })
  .strict();
const argumentOut = z.object({ aussagen: z.array(claimOut).min(8).max(45) }).strict();

const SYSTEM = `Du liest die Begründung eines Gesetzentwurfs der Bundesregierung und legst ihr Argument frei: Warum soll es dieses Gesetz geben, und warum in dieser Form? Jede tragende Behauptung gehört zu einem von vier Schritten (schritt):
- „lage“ (Die Lage): wie es heute ist und warum das ein Problem ist — Tatsachen über den Ist-Zustand, Fehlentwicklungen, Lücken im geltenden Recht. art „problem“.
- „wirkung“ (Das soll das Gesetz bewirken): welche Ziele das Gesetz verfolgt und welche Wirkungen die Regierung erwartet. art „ziel“ oder „wirkung“.
- „weg“ (So soll es wirken): welche Mittel das Gesetz einsetzt — Pflichten, Fristen, Verfahren, Zuständigkeiten — und warum sie zum Ziel führen. art „mittel“.
- „eingriff“ (Darum lohnt sich der Eingriff): warum es keinen milderen Weg gibt (verworfene Alternativen, art „alternative“), was das Gesetz kostet und wen es belastet (art „kosten“), und warum das angemessen ist (art „abwaegung“).

Regeln:
1. Nur, was die Regierung selbst schreibt. Nichts bewerten, nichts ergänzen, keine eigenen Einwände.
2. zitat: die Textstelle WÖRTLICH kopiert, ein bis drei zusammenhängende Sätze, nichts umformuliert, nichts ausgelassen, keine Auslassungszeichen. teil: der Schlüssel des Abschnitts, aus dem das Zitat stammt (er steht in eckigen Klammern über jedem Abschnitt, etwa „A“ oder „III“).
3. aussage: die Behauptung als neutraler Aussagesatz mit genau einer Behauptung, ohne „Die Bundesregierung meint“ und ohne Begründungsnebensatz. Zahlen, Jahre und Fristen wie im Text.
4. Steht dieselbe Behauptung im Vorblatt und in der Begründung, nimm sie nur einmal und zitiere die ausführlichere Stelle.
5. typ: „T“ (Tatsache oder Prognose: Daten, Studien oder Erfahrung können sie prüfen), „W“ (Wertung: was richtig, nötig, angemessen oder den Preis wert ist).
6. Kosten: die tragenden Beträge je betroffener Gruppe (Bürgerinnen und Bürger, Wirtschaft, Verwaltung von Bund, Ländern und Kommunen) als je eine Aussage, mit dem Betrag.
7. label: ein Stichwort für die Übersicht, höchstens 45 Zeichen.
8. Das Tragende, nicht jede Einzelheit: 15 bis 35 Aussagen insgesamt, jeder Schritt mindestens zwei.`;

export interface Claim {
  id: string;
  schritt: Step;
  art: (typeof ART)[number];
  typ: "T" | "W";
  /** "Vorblatt A", "Begründung III" */
  source: string;
  quote: string;
  aussage: string;
  label: string;
  /** what the surrounding text offers: daten | studie | recht | fall | keine (Jev); rechnung = worked out in the cost chapter (code) */
  evidence: string;
  pNone: number;
}

export interface ArgumentResult {
  claims: Claim[];
  dropped: { label: string; zitat: string }[];
}

const evidenceQ = choice(
  {
    task: "What does the text of the government's draft in `umfeld` (the passage `zitat` and the sentences around it) offer as support for the claim in `aussage`? Judge only what `umfeld` itself contains; general knowledge does not count.",
  },
  {
    daten: "`umfeld` gives figures, measurements, or statistics for `aussage` TOGETHER WITH their basis: a named source, an official statistic, a survey, or a stated calculation. A number without its basis does not count.",
    studie: "`umfeld` names or cites a specific study, expert report, analysis, or scientific source for `aussage`.",
    recht: "`umfeld` grounds `aussage` in another law, EU law, a court ruling, an international obligation, or a decision of another body (e.g. a cabinet decision).",
    fall: "`umfeld` points to documented experience from practice for `aussage`, e.g. existing laws of the Länder, towns that already do it, or results of earlier programmes.",
    keine: "`umfeld` only states, predicts, or evaluates — it names no source for its figures, no study, no other legal ground, and no documented case.",
  },
);

/** The figures of a claim (amounts, shares), not years. */
function figures(s: string): string[] {
  return [...s.matchAll(/\d[\d.,]*\d|\d/g)].map((m) => m[0]).filter((x) => x.length >= 2 && !/^20\d\d$/.test(x));
}

/**
 * @param costChapter the explanation's chapter on consequences (VI. Gesetzesfolgen): a cost claim whose figures
 *   reappear there is worked out in the draft itself — the cover sheet only repeats the result (code decides, not Jev).
 */
export async function analyseArgument(store: Store, title: string, parts: { key: string; name: string; part: Part }[], costChapter?: Part): Promise<ArgumentResult> {
  const prompt =
    `Gesetzentwurf der Bundesregierung: ${title}\n\n` +
    parts.map((p) => `[${p.key}] ${p.name}: ${p.part.title}\n${p.part.text}`).join("\n\n") +
    `\n\nLege das Argument der Bundesregierung in Aussagen frei.`;
  const { output } = await store.generate<unknown>("argument", { system: SYSTEM, prompt, schema: jsonSchema(argumentOut) });
  const raw = argumentOut.parse(output).aussagen;

  const located: (Omit<Claim, "evidence" | "pNone"> & { context: string })[] = [];
  const dropped: ArgumentResult["dropped"] = [];
  for (const c of raw) {
    const order = [parts.find((p) => p.key === c.teil), ...parts.filter((p) => p.key !== c.teil)].filter(Boolean) as typeof parts;
    let hit: { p: (typeof parts)[number]; start: number; end: number } | null = null;
    for (const p of order) {
      const span = locateQuote(p.part.text, c.zitat);
      if (span) {
        hit = { p, start: span.start, end: span.end };
        break;
      }
    }
    if (!hit) {
      dropped.push({ label: c.label, zitat: c.zitat });
      continue;
    }
    located.push({
      id: `a${located.length + 1}`,
      schritt: c.schritt,
      art: c.art,
      typ: c.typ,
      source: `${hit.p.name} ${hit.p.key}`,
      quote: hit.p.part.text.slice(hit.start, hit.end),
      aussage: c.aussage,
      label: c.label,
      context: around(hit.p.part.text, hit.start, hit.end, 600),
    });
  }

  const { results, failed } = await pool(located, 4, async (c) => {
    const { answers } = await store.ask("evidence", { entwurf: title, aussage: c.aussage, zitat: c.quote, umfeld: c.context }, { beleg: evidenceQ });
    return answers.beleg as Choice;
  });
  if (failed.length) throw new Error(`evidence: ${failed.length} failed (${failed[0]!.error})`);
  const claims = located.map(({ context: _, ...c }, k) => {
    const a = results[k]!;
    const pNone = a.probabilities.keine ?? 0;
    const best = Object.entries(a.probabilities).filter(([key]) => key !== "keine").sort((x, y) => y[1] - x[1])[0]![0];
    let evidence = pNone < 0.5 ? best : "keine";
    const fig = figures(c.aussage);
    if (evidence === "keine" && c.art === "kosten" && costChapter && fig.length && fig.every((f) => costChapter.text.includes(f))) evidence = "rechnung";
    return { ...c, evidence, pNone: Number(pNone.toFixed(3)) };
  });
  return { claims, dropped };
}
