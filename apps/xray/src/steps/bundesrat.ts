/**
 * The first dispute about a bill is printed with it: the Bundesrat's
 * numbered points and the government's reply to each. Code pairs them by
 * number; the LLM writes one plain line per point ("Der Bundesrat will …");
 * Jev says how the government answered.
 */

import { choice } from "@policy/llm";
import { z } from "zod";

import { pool, type Choice, type Store } from "../cache.ts";
import type { BundesratPoint } from "../parse.ts";
import { jsonSchema } from "./schema.ts";

export const REPLY = {
  zustimmung: "stimmt zu",
  teilweise: "stimmt teilweise zu",
  anders: "anders gelöst",
  pruefung: "will prüfen",
  ablehnung: "lehnt ab",
  kenntnis: "nimmt Stellung",
} as const;
export type Reply = keyof typeof REPLY;

const labelOut = z
  .object({
    punkte: z.array(
      z
        .object({
          nr: z.number().int(),
          will: z.string().min(10).max(260),
          label: z.string().min(2).max(60),
        })
        .strict(),
    ),
  })
  .strict();

const SYSTEM = `Du liest Punkte aus der Stellungnahme des Bundesrates zu einem Gesetzentwurf der Bundesregierung. Schreibe zu jedem Punkt:
- will: in einem Satz, was der Bundesrat will, in einfachem Deutsch für Leser ohne juristische Vorbildung, beginnend mit „Der Bundesrat will …“ oder „Der Bundesrat bittet …“. Was er ändern will und, wenn es dasteht, wozu. Paragrafen nur nennen, wenn es ohne sie nicht verständlich ist.
- label: ein Stichwort, höchstens 45 Zeichen.
Nichts bewerten, nichts hinzufügen, was nicht im Punkt steht.`;

const replyQ = choice(
  {
    task: "The Bundesrat made the proposal in `bundesrat`; `antwort` is the federal government's reply to it. How does the government answer?",
  },
  {
    zustimmung: "The government agrees to the proposal as a whole and will take it up.",
    teilweise: "The government agrees to part of the proposal (or to some of its lettered sub-points) and rejects or leaves open the rest, or agrees only with changes.",
    anders: "The government shares the aim but says it is already met, or will be met, in another way — in another provision, another law, or a funding programme.",
    pruefung: "The government promises to examine the proposal in the further procedure, without deciding now.",
    ablehnung: "The government rejects the proposal.",
    kenntnis: "The government only comments, explains, or takes note, without accepting, rejecting, or promising to examine anything.",
  },
);

export interface Point extends BundesratPoint {
  will: string;
  label: string;
  reply: string;
  replyKind: Reply;
  replyConfidence: number;
}

export async function analyseBundesrat(store: Store, title: string, points: BundesratPoint[], replies: Map<number, string>): Promise<Point[]> {
  const labels = new Map<number, { will: string; label: string }>();
  for (let o = 0; o < points.length; o += 12) {
    const batch = points.slice(o, o + 12);
    const prompt =
      `Gesetzentwurf: ${title}\n\n` +
      batch.map((p) => `Punkt ${p.nr}. ${p.ref}\n${p.proposal.slice(0, 2200)}${p.reason ? `\nBegründung des Bundesrates: ${p.reason.slice(0, 1400)}` : ""}`).join("\n\n---\n\n") +
      `\n\nSchreibe zu jedem der Punkte ${batch.map((p) => p.nr).join(", ")} will und label.`;
    const { output } = await store.generate<unknown>(`bundesrat ${batch[0]!.nr}–${batch.at(-1)!.nr}`, { system: SYSTEM, prompt, schema: jsonSchema(labelOut) });
    for (const x of labelOut.parse(output).punkte) labels.set(x.nr, { will: x.will, label: x.label });
  }
  const missing = points.filter((p) => !labels.has(p.nr)).map((p) => p.nr);
  if (missing.length) throw new Error(`bundesrat: no label for points ${missing.join(", ")}`);

  const { results, failed } = await pool(points, 4, async (p) => {
    const reply = replies.get(p.nr) ?? "";
    if (!reply) return null;
    const { answers } = await store.ask(
      "bundesrat-reply",
      { bundesrat: { stelle: p.ref, will: labels.get(p.nr)!.will, vorschlag: p.proposal.slice(0, 1800) }, antwort: reply.slice(0, 3500) },
      { antwort: replyQ },
    );
    return answers.antwort as Choice;
  });
  if (failed.length) throw new Error(`bundesrat-reply: ${failed.length} failed (${failed[0]!.error})`);
  return points.map((p, k) => {
    const a = results[k];
    return {
      ...p,
      ...labels.get(p.nr)!,
      reply: replies.get(p.nr) ?? "",
      replyKind: (a?.choice ?? "kenntnis") as Reply,
      replyConfidence: Number((a?.confidence ?? 0).toFixed(3)),
    };
  });
}
