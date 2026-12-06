/**
 * Leichte Sprache (roadmap T3): a version of every statement under vote for people with learning
 * difficulties or little German. The machine drafts, the editors release; the vote always counts on the
 * statement itself, so the version must say exactly the same — no more, no less, no softening.
 */
import type { LlmProvider } from "@policy/llm";
import { z } from "zod";

export const leichtOutput = z
  .object({ fassungen: z.array(z.object({ nr: z.number().int(), leicht: z.string().min(5).max(400) }).strict()).max(40) })
  .strict();

function schema(): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(leichtOutput, { target: "draft-2020-12" }) as Record<string, unknown> & { $schema?: string };
  return rest;
}

export const LEICHT_SYSTEM = `Du schreibst Aussagen aus einer Bürgerbeteiligung in Leichte Sprache um. Über jede Aussage stimmen Menschen ab: Zustimmen oder Ablehnen. Die Fassung in Leichter Sprache muss deshalb GENAU dasselbe sagen wie das Original. Nichts weglassen, nichts hinzufügen, nichts abschwächen, keine Meinung.

Regeln der Leichten Sprache:
1. Kurze Sätze. In jedem Satz nur eine Aussage.
2. Einfache, bekannte Wörter. Keine Fremdwörter, keine Fachwörter. Ist ein schweres Wort nötig, erkläre es in einem eigenen Satz.
3. Aktiv schreiben, nicht passiv. Verneinungen vermeiden, wo es geht, ohne den Sinn zu ändern.
4. Zahlen als Ziffern. Keine Abkürzungen.
5. Höchstens drei kurze Sätze. Kein „man“, wenn klar ist, wer etwas tut.
Gib für jede Aussage ihre Nummer (nr) und die Fassung (leicht) zurück.`;

/** Drafts for up to 40 statements in one call. */
export async function draftLeicht(llm: LlmProvider, items: { nr: number; text: string }[], context: { town: string; measure: string }): Promise<Map<number, string>> {
  const prompt =
    `Gemeinde: ${context.town}\nMaßnahme, um die es geht: ${context.measure}\n\nAussagen:\n` +
    items.map((x) => `${x.nr}. ${x.text}`).join("\n") +
    `\n\nSchreibe jede Aussage in Leichte Sprache um.`;
  const { output } = await llm.generateStructured({ system: LEICHT_SYSTEM, prompt, schema: schema() });
  const parsed = leichtOutput.parse(output);
  const known = new Set(items.map((x) => x.nr));
  return new Map(parsed.fassungen.filter((f) => known.has(f.nr)).map((f) => [f.nr, f.leicht.trim()]));
}
