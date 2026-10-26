/** The shape of .cache/<dip>/result.json — what scripts/run.mts writes and the app reads. Types only. */

import type { Tally } from "./cache.ts";
import type { Claim } from "./steps/argument.ts";
import type { Point } from "./steps/bundesrat.ts";
import type { Passage, SectionSummary } from "./steps/changes.ts";
import type { NkrFinding } from "./steps/nkr.ts";
import type { KeyNumber } from "./steps/numbers.ts";
import type { Pressure } from "./steps/pressure.ts";

export interface LawUnit {
  loc: string;
  text: string;
  /** id of the change that produced this sentence (substantive or editorial), null if unchanged */
  change: string | null;
}

export interface Result {
  made: string;
  dip: string;
  url: string;
  title: string;
  lawName: string;
  drs: string;
  timeline: { date: string; what: string; doc?: string }[];
  vote: { for: string[]; against: string[]; abstain: string[] } | null;
  committee: string;
  argument: { claims: Claim[]; dropped: { label: string; zitat: string }[] };
  nkr: { findings: NkrFinding[]; dropped: number };
  bundesrat: { date: string | null; session: string | null; points: Point[] };
  bundesratFinal: { date: string | null; session: string | null; text: string };
  changes: SectionSummary[];
  numbers: KeyNumber[];
  pressure: Pressure[];
  law: { id: string; title: string; part: string; units: LawUnit[] }[];
  passages: Passage[];
  statements: { org: string; type: string; invited: boolean }[];
  documents: { kind: string; filename: string; url: string }[];
  tally: Tally;
}
