/**
 * Procedure parameters (Gesamtmodell E3) with their defaults. Stored per
 * campaign in campaigns.params; everything a municipality can tune lives
 * here, never as a constant in the pipeline (invariant I12).
 */

import { QUESTION_STEPS, type QuestionKey as KernQuestionKey, type StepKey as KernStepKey } from "@policy/streitbar/modell";

/** Who decides in the editorial queue (Florian 2026-10-25: a human gate, with an AI mode). */
export type EditorialMode = "mensch" | "zwei" | "assistiert" | "ki";

export interface CampaignParams {
  /** Door 1 vote, door 2 short statement (two sentences), door 3 full statement with attachments. */
  doors: { abstimmen: boolean; kurzaussage: boolean; stellungnahme: boolean };
  /** Planned period; the campaign can also end on saturation. */
  start: string | null;
  end: string | null;
  /** End early when this many inputs in a row brought no new point (B11). */
  saturationWindow: number;
  /** Matches at or above this confidence attach automatically; below go to the editors (Z5). */
  matchThreshold: number;
  /** Share of automatic matches the editors spot-check (Z9). */
  sampleRate: number;
  /** A bridge needs at least this agreement in every camp. */
  bridgeThreshold: number;
  /** Below this many participants no camps are computed. */
  minParticipants: number;
  editorialMode: EditorialMode;
  /** Open to everyone or only with an invite code. */
  access: "offen" | "einladung";
  /** The day the council decided these rules, if it did (T5; shown on the procedure's page). */
  rulesDecided: string | null;
  /** The last time the rules changed after the participation had opened (T5; shown on the page). */
  rulesChangedAt: string | null;
  /** T2: how many persons may use one household code (Florian 2026-12-06: five, the town can change it). */
  householdMax: number;
  /** T1: the town's districts for the voluntary details; empty = only the age group is asked. */
  stadtteile: string[];
  /** T4: the emergency brake, pulled by the town: only drawn and confirmed votes count, with the reason. */
  notbremse: { am: string; grund: string } | null;
  /** T3: every statement also in Leichte Sprache (default on; the town can switch it off). */
  leichteSprache: boolean;
}

export const DEFAULT_PARAMS: CampaignParams = {
  doors: { abstimmen: true, kurzaussage: true, stellungnahme: true },
  start: null,
  end: null,
  saturationWindow: 100,
  matchThreshold: 0.8,
  sampleRate: 0.1,
  bridgeThreshold: 0.6,
  minParticipants: 50,
  editorialMode: "mensch",
  access: "offen",
  rulesDecided: null,
  rulesChangedAt: null,
  householdMax: 5,
  stadtteile: [],
  notbremse: null,
  leichteSprache: true,
};

/** T1: the age groups of the voluntary details. */
export const ALTERSGRUPPEN = ["unter 18", "18 bis 29", "30 bis 44", "45 bis 64", "65 und älter"] as const;

export function paramsOf(stored: unknown): CampaignParams {
  const p = (stored && typeof stored === "object" ? stored : {}) as Partial<CampaignParams>;
  return { ...DEFAULT_PARAMS, ...p, doors: { ...DEFAULT_PARAMS.doors, ...(p.doors ?? {}) } };
}

export const EDITORIAL_MODES: Record<EditorialMode, { label: string; text: string }> = {
  mensch: {
    label: "Redaktion entscheidet",
    text: "Jeder neue Punkt wird von einem Menschen aus Ihrer Verwaltung geprüft und freigegeben. Die Maschine macht Vorschläge.",
  },
  zwei: {
    label: "Zwei Personen geben frei",
    text: "Wie „Redaktion entscheidet“, aber jeder neue Punkt und jede Änderung an einem Punkt braucht die Freigabe von zwei verschiedenen Personen. Dafür braucht Ihre Redaktion mindestens zwei Konten.",
  },
  assistiert: {
    label: "Maschine schlägt vor, Redaktion bestätigt",
    text: "Die Maschine trifft eine vorläufige Entscheidung; die Redaktion bestätigt oder korrigiert sie mit einem Klick.",
  },
  ki: {
    label: "Maschine entscheidet, Redaktion prüft Stichproben",
    text: "Die Maschine entscheidet allein, die Redaktion prüft einen Teil nach. Der Bericht weist aus, dass ohne menschliche Freigabe gearbeitet wurde.",
  },
};

/**
 * The four steps of a justification and the five objections (critical questions) that attack them:
 * Stephan's model (paper v10/v12), on the platform since December 2026. Keys and the question→step
 * table come from @policy/ki/modell (Stephan's model, via @policy/streitbar/modell); labels and hints are here.
 */
export const STEPS = [
  { key: "lage", label: "So ist die Lage", hint: "Die Tatsachen, von denen die Maßnahme ausgeht." },
  { key: "wirkung", label: "Das bewirkt unser Vorhaben", hint: "Was sich ändert, wenn die Stadt sie beschließt, und ob sie sich umsetzen lässt." },
  { key: "ziel", label: "So kommen wir ans Ziel", hint: "Warum diese Wirkung dem Ziel dient und kein anderer Weg besser ist." },
  { key: "wert", label: "Dafür lohnt sich der Eingriff", hint: "Warum das Ziel die Last wert ist, die es den Betroffenen auferlegt." },
] as const satisfies readonly { key: KernStepKey; label: string; hint: string }[];

export type StepKey = (typeof STEPS)[number]["key"];
export type Steps = Partial<Record<StepKey, string>>;

/**
 * The five objections, each with Stephan's name for it, the sentence we show, and the steps it attacks
 * (a parameter in principle; the table itself is QUESTION_STEPS in packages/ki/src/modell.ts).
 */
export const QUESTIONS = [
  { key: "empirie", name: "Empirie", label: "Die Tatsachen sind anders", hint: "Lage, Wirkung oder Zielerreichung sind nicht so, wie die Stadt sagt.", steps: QUESTION_STEPS.empirie },
  { key: "machbarkeit", name: "Machbarkeit", label: "Es lässt sich nicht umsetzen", hint: "Personal, Material, Zeit, Geld oder Zuständigkeit fehlen.", steps: QUESTION_STEPS.machbarkeit },
  { key: "alternativen", name: "Alternativen", label: "Es geht auch anders", hint: "Ein anderes Mittel erreicht dasselbe Ziel billiger oder schonender.", steps: QUESTION_STEPS.alternativen },
  { key: "zielkonflikt", name: "Zielkonflikt", label: "Ein anderer Wert leidet darunter", hint: "Die Maßnahme verletzt nebenbei etwas anderes, das auch zählt.", steps: QUESTION_STEPS.zielkonflikt },
  { key: "wertkonflikt", name: "Wertkonflikt", label: "Das ist es nicht wert", hint: "Das Ziel wiegt nicht schwer genug für das, was es kostet.", steps: QUESTION_STEPS.wertkonflikt },
] as const satisfies readonly { key: KernQuestionKey; name: string; label: string; hint: string; steps: readonly KernStepKey[] }[];

export const STATES = {
  entwurf: { label: "Entwurf", text: "Noch nicht vorbereitet. Nur Ihre Verwaltung sieht das Verfahren." },
  vorbereitung: { label: "Vorbereitung", text: "Die Maschine zerlegt Ihre Begründung in abstimmbare Aussagen, die Redaktion gibt sie frei." },
  offen: { label: "Offen", text: "Bürgerinnen und Bürger beteiligen sich." },
  auswertung: { label: "Auswertung", text: "Die Beteiligung ist geschlossen; Lager und Befunde werden gerechnet." },
  bericht: { label: "Bericht", text: "Der Bericht wird geschrieben und geprüft." },
  veroeffentlicht: { label: "Veröffentlicht", text: "Bericht und Landkarte sind öffentlich." },
} as const;

export type CampaignState = keyof typeof STATES;
