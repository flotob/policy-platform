/**
 * Stephan's argument model (steps and critical questions) lives in the toolbox (@policy/ki/modell); this file
 * adds what only streit.bar needs: reading results stored in the model before December 2026.
 * Pure, no Node modules: the results page runs this in the browser.
 */

import { type QuestionKey, type StepKey } from "@policy/ki/modell";

export { expectedTyp, OWN_QUESTION, QUESTION_KEYS, QUESTION_STEPS, STEP_KEYS, type QuestionKey, type StepKey } from "@policy/ki/modell";

// ——— The model before December 2026 ——————————————————————————————————————————
// Steps Lage · Wirkung · Weg · Eingriff; questions lage, wirkung, weg, nebenfolgen, wert. Stored results
// (published ones are never rewritten) are read through upgradeErgebnis; migration 0024 maps the tables.
// Machbarkeit did not exist: old feasibility objections stay where they were (mostly under "weg" →
// alternativen) until a statement is read again.

const OLD_STEP: Record<string, StepKey> = { weg: "ziel", eingriff: "wert" };
const OLD_QUESTION: Record<string, QuestionKey> = {
  lage: "empirie",
  wirkung: "empirie",
  weg: "alternativen",
  nebenfolgen: "zielkonflikt",
  wert: "wertkonflikt",
};

/**
 * An old (step, question) pair in the new model. Steps are only renamed, never moved: a stored contribution
 * stays on the step it was counted under. A side effect stated as a fact under "lage" ("Die Mehrkosten liegen
 * bei 3 Prozent") is an empirical claim about the situation, so it becomes Empirie there — Zielkonflikt may
 * not sit on "lage".
 */
export function upgradePair<S extends string | null, Q extends string | null>(schritt: S, frage: Q): { schritt: S; frage: Q } {
  const s = schritt == null ? schritt : ((OLD_STEP[schritt] ?? schritt) as S);
  const q = frage == null ? frage : ((frage === "nebenfolgen" && schritt === "lage" ? "empirie" : (OLD_QUESTION[frage] ?? frage)) as Q);
  return { schritt: s, frage: q };
}

/** A stored result is in the old model when its steps still carry the old keys. */
export function isLegacyModel(steps: { key: string }[]): boolean {
  return steps.some((s) => s.key === "weg" || s.key === "eingriff");
}

/**
 * A stored result in the current model. Results are frozen when a participation closes (W9), so an old
 * one is translated on reading, never rewritten: step and question keys, the gaps and the per-step lists.
 * Labels stored with the result (steps[].label) are kept as they were written.
 */
export function upgradeErgebnis<R extends LegacyShape>(r: R): R {
  if (!r || !Array.isArray(r.steps) || !isLegacyModel(r.steps)) return r;
  return {
    ...r,
    statements: r.statements.map((s) => ({
      ...s,
      ...upgradePair(s.schritt, s.frage),
      entries: s.entries.map((e) => ({ ...e, ...renamed(e.step, e.question) })),
    })),
    steps: r.steps.map((s) => ({ ...s, key: OLD_STEP[s.key] ?? s.key, unasked: [...new Set(s.unasked.map((x) => upgradePair(s.key, x).frage))] })),
    gaps: {
      ...r.gaps,
      unasked: r.gaps.unasked.map((g) => ({ ...g, ...renamed(g.step, g.question) })),
      oneSided: r.gaps.oneSided.map((g) => ({ ...g, ...renamed(g.step, g.question) })),
    },
  };
}

const renamed = <Q extends string | null>(step: string, question: Q) => {
  const p = upgradePair(step, question);
  return { step: p.schritt, question: p.frage };
};

/** The parts of a result that carry model keys (structurally the Ergebnis of befund.ts). */
interface LegacyShape {
  statements: { schritt: string | null; frage: string | null; entries: { step: string; question: string | null }[] }[];
  steps: { key: string; unasked: string[] }[];
  gaps: { unasked: { step: string; question: string }[]; oneSided: { step: string; question: string }[] };
}
