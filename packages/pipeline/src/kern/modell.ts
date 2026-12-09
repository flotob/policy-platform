/**
 * The argument model: four steps of a practical justification and five critical questions
 * (objections) that attack them. Stephan's paper v10/v12; on the platform since December 2026.
 * Keys only — labels and hints live with the procedure parameters (apps/beteiligung/src/lib/params.ts).
 * Pure, no Node modules: the results page runs this in the browser.
 *
 *   P1 lage     „So ist die Lage“                Lagebeschreibung, a fact
 *   P2 wirkung  „Das bewirkt unser Vorhaben“     Wirkungsprognose, a fact
 *   P3 ziel     „So kommen wir ans Ziel“         Zielerreichung, mostly a fact
 *   P4 wert     „Dafür lohnt sich der Eingriff“  Wertung, a value
 *
 *   empirie       attacks lage, wirkung, ziel   the facts are different („Tritt die Wirkung wirklich ein?“)
 *   machbarkeit   attacks wirkung               it cannot be carried out („Wer soll die Anlagen montieren?“)
 *   alternativen  attacks ziel                  another means reaches the goal cheaper or gentler
 *   zielkonflikt  attacks wirkung and wert      a second value suffers: as a fact under wirkung (what it
 *                                               costs), as a value under wert (whether that is acceptable)
 *   wertkonflikt  attacks wert                  the value does not weigh enough for what it costs
 *
 * Where Stephan's text leaves the attachment open, it was decided here (Florian 2026-12-06: "selbst
 * entscheiden"): Empirie on all three fact steps, not only P2; Alternativen on P3, because a step model
 * needs a step and P3 is about reaching the goal; Machbarkeit on P2, because what cannot be carried out
 * has no effect; Zielkonflikt as a fact on P2 (a side effect is an effect), as a value on P4.
 */

export const STEP_KEYS = ["lage", "wirkung", "ziel", "wert"] as const;
export const QUESTION_KEYS = ["empirie", "machbarkeit", "alternativen", "zielkonflikt", "wertkonflikt"] as const;

export type StepKey = (typeof STEP_KEYS)[number];
export type QuestionKey = (typeof QUESTION_KEYS)[number];

/** Which steps each question may attack (or answer). The procedure parameters carry the same table. */
export const QUESTION_STEPS: Record<QuestionKey, readonly StepKey[]> = {
  empirie: ["lage", "wirkung", "ziel"],
  machbarkeit: ["wirkung"],
  alternativen: ["ziel"],
  zielkonflikt: ["wirkung", "wert"],
  wertkonflikt: ["wert"],
};

/** The question a step's own supporting claims answer: the town's premises, and the fallback for a misfit. */
export const OWN_QUESTION: Record<StepKey, QuestionKey> = { lage: "empirie", wirkung: "empirie", ziel: "alternativen", wert: "wertkonflikt" };

/** What a question implies about the label: facts can be checked, values must be decided. */
export function expectedTyp(frage: QuestionKey, schritt: StepKey): "T" | "W" {
  if (frage === "wertkonflikt") return "W";
  if (frage === "zielkonflikt") return schritt === "wert" ? "W" : "T";
  return "T";
}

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
