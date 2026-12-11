/**
 * The argument model: four steps of a practical justification and five critical questions
 * (objections) that attack them. Stephan's paper v10/v12; on the platform since December 2026.
 * Keys only — each product keeps its own labels (streit.bar: apps/beteiligung/src/lib/params.ts).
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

