import type { RowKey } from "./rows.ts";

export interface Voice1Row {
  zeile: RowKey;
  /** what the government says, or "" when it says nothing (a gap) */
  text: string;
  luecke: boolean;
  zitate: string[];
}
export interface Voice1 {
  kurz: string;
  ziel: string;
  rows: Voice1Row[];
  dropped: string[];
}

export interface Source {
  id: string;
  url: string;
  /** how the machine came to it */
  weg: "amtlich" | "suche";
  lanes: string[];
  warum: string[];
  titel: string;
  herausgeber: string;
  datum: string | null;
  fetchedAt: string;
  sha256: string;
  text: string;
}

export interface Finding {
  id: string;
  source: string;
  zeile: RowKey;
  richtung: "stuetzt" | "widerspricht" | "ergaenzt";
  aussage: string;
  zitat: string;
  wer: string;
  sprecher: string;
  art: string;
  bezug: string;
  /** the second model's verdict */
  urteil: "gedeckt" | "korrigiert";
}

export interface KernSatz {
  satz: string;
  art: "befund" | "luecke" | "einschaetzung";
  ids: string[];
}
export interface Punkt {
  titel: string;
  aussage: string;
  richtung: "dafuer" | "dagegen" | "offen";
  ids: string[];
}
export interface Voice2Row {
  zeile: RowKey;
  kern: KernSatz[];
  punkte: Punkt[];
}

export interface TuevResult {
  drs: string;
  title: string;
  url: string;
  createdAt: string;
  /** the day the research was done "as of" (part of the search request) */
  stand?: string;
  voice1: Voice1;
  voice2: Voice2Row[];
  sources: Omit<Source, "text">[];
  findings: Finding[];
  log: Record<string, unknown>;
}
