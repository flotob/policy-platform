/**
 * What the Nationaler Normenkontrollrat (the federal body that checks the
 * cost estimates of every draft) found: objections, doubts, missing figures,
 * recommendations. The LLM lists them with their passage word for word; Jev
 * then says which of the government's own claims each one calls into
 * question.
 */

import { noul } from "@policy/llm";
import { locateQuote } from "@policy/pipeline/quote-span";
import { z } from "zod";

import { pool, pYes, type Store } from "../cache.ts";
import type { Claim } from "./argument.ts";
import { jsonSchema } from "./schema.ts";

const ART = ["beanstandung", "zweifel", "fehlt", "empfehlung", "anerkennung"] as const;
export const NKR_ART: Record<(typeof ART)[number], string> = {
  beanstandung: "Beanstandet",
  zweifel: "Bezweifelt",
  fehlt: "Fehlt",
  empfehlung: "Empfiehlt",
  anerkennung: "Erkennt an",
};

const findingOut = z
  .object({
    art: z.enum(ART),
    zitat: z.string().min(10).max(1200),
    aussage: z.string().min(10).max(300),
    label: z.string().min(2).max(60),
  })
  .strict();
const nkrOut = z.object({ befunde: z.array(findingOut).min(1).max(16) }).strict();

const SYSTEM = `Du liest die Stellungnahme des Nationalen Normenkontrollrats (NKR) zu einem Gesetzentwurf der Bundesregierung. Der NKR prüft, ob die Regierung die Kosten und Folgen ihres Entwurfs nachvollziehbar dargestellt hat. Liste seine Befunde einzeln auf.

art:
- „beanstandung“: der NKR beanstandet etwas ausdrücklich (auch das Verfahren, etwa zu knappe Fristen).
- „zweifel“: der NKR hält eine Angabe der Regierung für zu niedrig, zu hoch oder nicht belastbar.
- „fehlt“: eine Angabe, die der NKR als „nicht dargestellt“ oder fehlend nennt (je Angabe ein Befund).
- „empfehlung“: der NKR empfiehlt etwas.
- „anerkennung“: der NKR hält etwas für gelungen oder nachvollziehbar.

Regeln:
1. zitat: die Textstelle WÖRTLICH kopiert, ein bis zwei zusammenhängende Sätze (bei Tabellenzeilen die Zeile), nichts umformuliert, keine Auslassungszeichen.
2. aussage: der Befund als neutraler Satz, mit „Der NKR …“ beginnend, Zahlen wie im Text.
3. label: ein Stichwort, höchstens 45 Zeichen.
4. Wiederholt die Stellungnahme denselben Befund (Zusammenfassung und Ergebnis), nimm ihn einmal.`;

export interface NkrFinding {
  id: string;
  art: (typeof ART)[number];
  quote: string;
  aussage: string;
  label: string;
  /** government claims this finding calls into question, with Jev's probability */
  questions: { claim: string; p: number }[];
}

export async function analyseNkr(store: Store, title: string, nkr: string, claims: Claim[]): Promise<{ findings: NkrFinding[]; dropped: number }> {
  const { output } = await store.generate<unknown>("nkr", {
    system: SYSTEM,
    prompt: `Gesetzentwurf: ${title}\n\nStellungnahme des Nationalen Normenkontrollrats:\n<<<\n${nkr}\n>>>\n\nListe die Befunde des NKR auf.`,
    schema: jsonSchema(nkrOut),
  });
  const raw = nkrOut.parse(output).befunde;
  let dropped = 0;
  const findings: NkrFinding[] = [];
  for (const f of raw) {
    const span = locateQuote(nkr, f.zitat);
    if (!span) {
      dropped++;
      continue;
    }
    findings.push({ id: `n${findings.length + 1}`, art: f.art, quote: nkr.slice(span.start, span.end), aussage: f.aussage, label: f.label, questions: [] });
  }

  // Which of the government's claims does a critical finding call into question?
  const targets = claims.filter((c) => c.schritt === "eingriff" || c.art === "mittel");
  const critical = findings.filter((f) => f.art !== "anerkennung" && f.art !== "empfehlung");
  const { failed } = await pool(critical, 4, async (f) => {
    const state = {
      befund: { aussage: f.aussage, zitat: f.quote },
      regierung: Object.fromEntries(targets.map((c) => [c.id, c.aussage])),
    };
    const questions = Object.fromEntries(
      targets.map((c) => [
        c.id,
        noul(`Does the finding of the Normenkontrollrat in \`befund\` contradict, doubt, or call unsupported the government's claim \`regierung.${c.id}\` — or say that a figure that claim relies on is missing?`, {
          true: `\`befund\` directly concerns what \`regierung.${c.id}\` states and puts it in question.`,
          false: `\`befund\` is about something else, or confirms \`regierung.${c.id}\`.`,
        }),
      ]),
    );
    const { answers } = await store.ask("nkr-claims", state, questions);
    f.questions = targets
      .map((c) => ({ claim: c.id, p: Number(pYes(answers[c.id]).toFixed(3)) }))
      .filter((x) => x.p >= 0.5)
      .sort((a, b) => b.p - a.p);
  });
  if (failed.length) throw new Error(`nkr-claims: ${failed.length} failed (${failed[0]!.error})`);
  return { findings, dropped };
}
