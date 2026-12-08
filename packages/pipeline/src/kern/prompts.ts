/**
 * The two generative calls of the core loop, in German like the procedure:
 * E2 (start skeleton from the town's justification) and Z2/Z3/A1 (a
 * statement into moves with fixed fields and a votable sentence each). The
 * model fills fixed fields with finite domains (I2); the free-text fields
 * (kern, aussage) go through the editors.
 */

import { z } from "zod";

import { QUESTION_KEYS, STEP_KEYS, type QuestionKey, type StepKey } from "./modell.ts";

export { QUESTION_KEYS, STEP_KEYS, type QuestionKey, type StepKey };
export const TYP_KEYS = ["T", "W", "G", "verfahren"] as const;
export const BELEG_KEYS = ["keine", "behauptung", "vergleichsfall", "studie", "messdaten"] as const;

export type Typ = (typeof TYP_KEYS)[number];
export type Beleg = (typeof BELEG_KEYS)[number];
export type Richtung = "stuetzt" | "greift_an";

/** The campaign as the machine sees it: the measure and its four-step justification. */
export interface KernContext {
  /** "Stadt Musterstadt" */
  town: string;
  question: string;
  measure: string;
  justification: string | null;
  steps: { key: StepKey; label: string; hint?: string; these: string }[];
  /** The five critical questions and the steps each may attack (a campaign parameter). */
  questions: { key: QuestionKey; label: string; hint?: string; steps: readonly StepKey[] }[];
  /** The town's own documents (draft, reports), read for the start skeleton (B3). */
  documents?: { name: string; text: string }[];
}

function toProviderSchema(schema: z.ZodType): Record<string, unknown> {
  // The Claude Code CLI's validator rejects the external $schema meta-ref.
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown> & { $schema?: string };
  return rest;
}

// ——— E2: start skeleton ——————————————————————————————————————————————————

export const skeletonOutput = z
  .object({
    schluss: z.string().min(10).max(300),
    praemissen: z
      .array(
        z
          .object({
            schritt: z.enum(STEP_KEYS),
            frage: z.enum(QUESTION_KEYS),
            aussage: z.string().min(10).max(300),
            label: z.string().min(2).max(60),
            typ: z.enum(["T", "W"]),
            // B3: where the claim stands, verbatim, in the justification or one of the town's documents.
            zitat: z.string().max(1500).nullable(),
            datei: z.string().max(200).nullable(),
            // B3: the source the town rests the claim on, if it names one.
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
      .min(4)
      .max(16),
  })
  .strict();
export type SkeletonOutput = z.infer<typeof skeletonOutput>;
export const skeletonJsonSchema = toProviderSchema(skeletonOutput);

export const SKELETON_SYSTEM = `Du bereitest ein kommunales Beteiligungsverfahren vor. Eine Gemeinde stellt eine Maßnahme zur Diskussion und begründet sie in vier Schritten. Du zerlegst diese Begründung in einzelne abstimmbare Aussagen: das Startgerüst, auf das sich später jeder Beitrag aus der Beteiligung bezieht.

Regeln:
1. Jede Aussage enthält genau eine Behauptung aus der Begründung, so dass man ihr als Ganzes zustimmen oder sie ablehnen kann. Keine Begründungsnebensätze („…, weil …“, „…, sodass …“), keine Und-Ketten.
2. Nichts hinzuerfinden: nur, was die Gemeinde selbst schreibt. Zahlen, Fristen und Orte so übernehmen, wie sie dastehen.
3. Ein neutraler Aussagesatz ohne „Die Stadt meint“, konkret auf die Gemeinde bezogen.
4. Je Schritt eine bis vier Aussagen: das Tragende, nicht jede Nebenbemerkung.
5. typ: „T“ (Tatsache), wenn Daten, Studien oder Erfahrung die Aussage prüfen können; „W“ (Wertung), wenn es darum geht, was richtig, gerecht, zumutbar oder den Preis wert ist.
6. label: ein Stichwort für die Übersicht, höchstens 45 Zeichen.
7. frage: welchen der möglichen Einwände die Aussage vorwegnimmt und beantwortet, nur einer, der zu ihrem Schritt passt (Liste unten). „Die Satzung regelt Härtefälle“ beantwortet „machbarkeit“, „Förderung allein hat nicht gereicht“ beantwortet „alternativen“.
8. schluss: die Entscheidung selbst als Aussagesatz („Musterstadt soll …“), abstimmbar wie die anderen.
9. zitat und datei: die Stelle, auf der die Aussage beruht, WÖRTLICH kopiert (ein bis drei zusammenhängende Sätze, nichts umformuliert), aus der Begründung oder aus einer der Unterlagen; datei ist der Dateiname der Unterlage, bei der Begründung null. Gibt es keine solche Stelle, beide null.
10. quelle: nur wenn die Gemeinde die Aussage mit eigenen Zahlen (messdaten), einer Studie oder einem Gutachten (studie) oder einem Vergleichsfall belegt: art, titel (die Bezeichnung, wie sie dasteht), herausgeber, jahr und link, soweit sie dastehen; sonst null. Nichts ergänzen.`;

/** The skeleton is one call: the town's documents go in whole up to this many characters, then cut at a paragraph and marked. */
export const DOCUMENTS_MAX = 120_000;

export function documentsBlock(docs: KernContext["documents"]): string {
  if (!docs?.length) return "";
  let left = DOCUMENTS_MAX;
  const parts: string[] = [];
  for (const d of docs) {
    if (left <= 0) {
      parts.push(`[Unterlage „${d.name}“: nicht mehr aufgenommen, die Unterlagen sind zu lang]`);
      continue;
    }
    let text = d.text;
    if (text.length > left) {
      const cut = text.lastIndexOf("\n\n", left);
      text = `${text.slice(0, cut > left / 2 ? cut : left)}\n[… gekürzt]`;
    }
    left -= text.length;
    parts.push(`[Unterlage „${d.name}“]\n<<<\n${text}\n>>>`);
  }
  return `Unterlagen der Gemeinde (zum Nachweis der Aussagen; neue Aussagen nur aus der Begründung in vier Schritten):\n\n${parts.join("\n\n")}\n\n`;
}

export function skeletonPrompt(c: KernContext): string {
  const steps = c.steps.map((s) => `[${s.key}] ${s.label}${s.hint ? ` (${s.hint})` : ""}:\n${s.these}`).join("\n\n");
  return (
    `Gemeinde: ${c.town}\nEntscheidungsfrage: ${c.question}\nMaßnahme: ${c.measure}\n\n` +
    (c.justification ? `Begründung der Gemeinde im Zusammenhang:\n${c.justification}\n\n` : "") +
    `Die Begründung in vier Schritten:\n\n${steps}\n\n` +
    `Die möglichen Einwände (frage) und die Schritte, zu denen sie passen:\n${c.questions.map((q) => `- „${q.key}“: ${q.label}. Schritte: ${q.steps.join(", ")}`).join("\n")}\n\n` +
    documentsBlock(c.documents) +
    `Zerlege die vier Schritte in abstimmbare Aussagen und formuliere den Schluss.`
  );
}

// ——— Z2/Z3/A1: a statement into moves ———————————————————————————————————————

export const moveOutput = z
  .object({
    zitat: z.string().min(10).max(1500),
    kern: z.string().min(5).max(400),
    aussage: z.string().min(5).max(300),
    label: z.string().min(2).max(60),
    typ: z.enum(TYP_KEYS),
    schritt: z.enum(STEP_KEYS),
    frage: z.enum(QUESTION_KEYS),
    richtung: z.enum(["stuetzt", "greift_an"]),
    einwand: z.string().max(240).nullable(),
    beleg: z.enum(BELEG_KEYS),
    // The source behind a "studie", "messdaten" or "vergleichsfall", as far as the text names it (B2).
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
  .strict();
export const movesOutput = z.object({ zuege: z.array(moveOutput).max(30) }).strict();
export type MoveOutput = z.infer<typeof moveOutput>;
export const movesJsonSchema = toProviderSchema(movesOutput);

export function movesSystem(c: KernContext): string {
  const steps = c.steps.map((s) => `- „${s.key}“ (${s.label}${s.hint ? `: ${s.hint}` : ""}) Die Gemeinde sagt: ${s.these}`).join("\n");
  const questions = c.questions
    .map((q) => `- „${q.key}“: ${q.label}.${q.hint ? ` ${q.hint}` : ""} Erlaubte Schritte: ${q.steps.map((s) => `„${s}“`).join(" oder ")}.`)
    .join("\n");
  return `Du liest eine Stellungnahme zu einer Maßnahme, die eine Gemeinde zur Diskussion stellt, und zerlegst sie in Züge. Ein Zug ist eine einzelne Behauptung, der man für sich zustimmen oder die man bestreiten kann.

Gemeinde: ${c.town}
Entscheidungsfrage: ${c.question}
Maßnahme: ${c.measure}

Die Gemeinde begründet die Maßnahme in vier Schritten (schritt):
${steps}

Jeder Zug stützt einen dieser Schritte oder greift ihn an. Dabei stellt oder beantwortet er eine von fünf Prüffragen (frage):
${questions}

Regeln:
1. Nur Sachargumente. Begrüßung, Dank, Floskeln, reine Kritik am Verfahren und Wiederholungen derselben Behauptung im selben Text sind keine Züge.
2. zitat: die Textstelle, aus der der Zug stammt, WÖRTLICH kopiert: ein bis drei zusammenhängende Sätze, nichts umformuliert, nichts ausgelassen, keine Auslassungszeichen.
3. kern: die Behauptung so, wie der Verfasser sie aufstellt, in einem Satz, mit abgestreiftem Ton („Ökodiktatur“ wird „Die Pflicht greift unverhältnismäßig ins Eigentum ein“).
4. aussage: der Satz, über den Bürgerinnen und Bürger abstimmen. Ein neutraler Aussagesatz mit genau einer Behauptung, ohne Begründungsnebensatz („…, weil …“), in der Richtung des Verfassers: Wer ihm zustimmt, teilt dessen Position. Zahlen und Orte wie im Text.
5. label: ein Stichwort für die Übersicht, höchstens 45 Zeichen.
6. typ: „T“ (Tatsache: Daten, Studien oder Erfahrung können es prüfen), „W“ (Wertung: was richtig, gerecht, zumutbar oder den Preis wert ist), „verfahren“ (ein Vorschlag, wie die Maßnahme auszugestalten ist: Frist, Ausnahme, Förderung, Härtefallregel). Stecken Tatsache und Wertung in einer Behauptung („bezahlbar“, „ausreichend“, „zumutbar“), zerlege sie in zwei Züge: die Tatsache („Die Pflicht kostet einen Haushalt 3 Prozent der Bausumme“) und die Wertung („Diese Last ist gerechtfertigt“). Nur wenn das nicht geht: „G“ (gemischt).
7. schritt und richtung: welchen Schritt der Begründung der Zug stützt („stuetzt“) oder angreift („greift_an“). Ein Ausgestaltungsvorschlag, der einen Einwand auffängt, stützt den Schritt, den der Einwand angreift.
8. frage: welche Prüffrage der Zug stellt (bei einem Angriff) oder beantwortet (bei einer Stütze). Nur die Paare aus der Liste oben sind erlaubt.
   - „empirie“: Tatsachen über die Lage, die Wirkung oder darüber, ob die Wirkung dem Ziel dient („Der Strom kommt gar nicht ins Netz“).
   - „machbarkeit“: ob sich die Maßnahme überhaupt umsetzen lässt: Personal, Material, Zeit, Geld, Zuständigkeit („Das Handwerk schafft die Menge nicht“), immer mit schritt „wirkung“.
   - „alternativen“: ein anderes Mittel erreicht dasselbe Ziel billiger oder schonender („Ausschreibungen statt Pflicht“), immer mit schritt „ziel“.
   - „zielkonflikt“: die Maßnahme verletzt nebenbei einen anderen Wert oder belastet bestimmte Gruppen (Kosten, Mieten, Wartung): als Tatsache („Die Mehrkosten liegen bei 3 Prozent“) mit schritt „wirkung“, als Wertung („Das ist für Familien nicht zumutbar“) mit schritt „wert“.
   - „wertkonflikt“: der Wert hinter dem Ziel wiegt nicht schwer genug für das, was er kostet, immer mit schritt „wert“.
9. einwand: bei einem Angriff der Einwand in einem kurzen Satz, so wie er erhoben wird („Das Handwerk schafft die Menge nicht.“); bei einer Stütze null.
10. beleg: was der Verfasser für die Behauptung anführt: „keine“ (nichts, etwa bei Wertungen), „behauptung“ (eine Tatsache ohne Quelle), „vergleichsfall“ (eine andere Stadt, ein Präzedenzfall), „studie“ (eine benannte Studie oder ein Gutachten), „messdaten“ (eigene Zahlen oder Messungen mit Herkunft).
11. quelle: nur bei beleg „studie“, „messdaten“ oder „vergleichsfall“, sonst null. Was der Text über die Quelle sagt: titel = die Bezeichnung, wie sie im Text steht, kurz („Bedarfsanalyse des Planungsbüros Wasserwerk“, „Solarpflicht in Baden-Württemberg“, „eigene Messungen der Stadtwerke“); herausgeber, jahr und link nur, wenn sie im Text stehen, sonst null. Nichts ergänzen, nichts erfinden.`;
}

export function movesPrompt(sender: { name: string | null; type: string | null }, window: { text: string; index: number; count: number }): string {
  const who = [sender.name, sender.type].filter(Boolean).join(", ") || "unbekannt";
  const part = window.count > 1 ? ` (Abschnitt ${window.index + 1} von ${window.count}; zerlege nur diesen Abschnitt)` : "";
  return `Stellungnahme von: ${who}${part}\n\n<<<\n${window.text}\n>>>\n\nZerlege die Stellungnahme in Züge.`;
}
