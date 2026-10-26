/**
 * Where the government's argument is under pressure: for each of its claims,
 * which Bundesrat points and which passages of the experts' statements
 * dispute it, and which back it (Stephan's attack model, applied to a bill).
 * Code shortlists the contributions that share the claim's words; Jev decides
 * per contribution: disputes / supports / neither.
 */

import { choice } from "@policy/llm";

import { pool, type Choice, type Store } from "../cache.ts";
import { contentWords, overlap } from "../text.ts";
import type { Claim } from "./argument.ts";
import type { Point } from "./bundesrat.ts";
import type { Passage } from "./changes.ts";

export interface Stance {
  /** "br:7" or a passage id */
  ref: string;
  from: string;
  text: string;
  stance: "greift_an" | "stuetzt";
  p: number;
}

export interface Pressure {
  claim: string;
  stances: Stance[];
}

const PASSAGES = 8;
const POINTS = 3;

function stanceQ(key: string) {
  return choice(
    {
      task: `\`beitraege.${key}.text\` comes from a statement on the government's draft law. How does it relate to the government's claim in \`aussage\` (quoted in \`zitat\`)?`,
    },
    {
      greift_an: `\`beitraege.${key}.text\` disputes \`aussage\`: it says the claim is wrong, overstated, unproven, or does not hold (for example: the facts are different, the measure will not have this effect, the means will not reach the goal, the burden is not justified). Criticising the draft for doing too little toward the claim's own goal does NOT dispute the claim.`,
      stuetzt: `\`beitraege.${key}.text\` agrees with \`aussage\` or gives further facts, figures, or reasons for it.`,
      anderes: `\`beitraege.${key}.text\` is about something else, or mentions the topic without taking a position on \`aussage\` itself.`,
    },
  );
}

export async function analysePressure(store: Store, title: string, claims: Claim[], points: Point[], passages: Passage[]): Promise<Pressure[]> {
  const pw = passages.map((p) => contentWords(p.text));
  const bw = points.map((p) => contentWords(`${p.will} ${p.proposal} ${p.reason}`));
  const { results, failed } = await pool(claims, 4, async (c) => {
    const words = contentWords(`${c.aussage} ${c.quote}`);
    const cands = [
      ...points
        .map((p, i) => ({ p, s: overlap(words, bw[i]!) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, POINTS)
        .map(({ p }) => ({ ref: `br:${p.nr}`, from: `Bundesrat, Punkt ${p.nr}`, text: `${p.will} ${p.reason}`.slice(0, 1500) })),
      ...passages
        .map((p, i) => ({ p, s: overlap(words, pw[i]!) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, PASSAGES)
        .map(({ p }) => ({ ref: p.id, from: p.org, text: p.text })),
    ];
    const state = {
      gesetzentwurf: title,
      aussage: c.aussage,
      zitat: c.quote,
      beitraege: Object.fromEntries(cands.map((d, k) => [`b${k + 1}`, { von: d.from, text: d.text }])),
    };
    const questions = Object.fromEntries(cands.map((_, k) => [`b${k + 1}`, stanceQ(`b${k + 1}`)]));
    const { answers } = (await store.ask("pressure", state, questions)) as { answers: Record<string, unknown> };
    const stances: Stance[] = [];
    cands.forEach((d, k) => {
      const a = answers[`b${k + 1}`] as Choice;
      const attack = a.probabilities.greift_an ?? 0;
      const support = a.probabilities.stuetzt ?? 0;
      if (attack >= 0.5) stances.push({ ...d, stance: "greift_an", p: Number(attack.toFixed(3)) });
      else if (support >= 0.5) stances.push({ ...d, stance: "stuetzt", p: Number(support.toFixed(3)) });
    });
    return { claim: c.id, stances: stances.sort((a, b) => b.p - a.p) };
  });
  if (failed.length) throw new Error(`pressure: ${failed.length} failed (${failed[0]!.error})`);
  return results.filter((r): r is Pressure => !!r);
}
