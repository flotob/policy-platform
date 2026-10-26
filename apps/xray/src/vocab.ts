/**
 * The words the page uses for the machine's categories — no dependencies, so
 * the web app can import them without pulling in the model clients.
 */

export const STEPS = {
  lage: "Die Lage",
  wirkung: "Das soll das Gesetz bewirken",
  weg: "So soll es wirken",
  eingriff: "Darum lohnt sich der Eingriff",
} as const;
export type Step = keyof typeof STEPS;

export const EVIDENCE: Record<string, string> = {
  daten: "Zahlen mit Quelle",
  studie: "Studie genannt",
  recht: "Rechtsgrundlage genannt",
  fall: "Erfahrung aus der Praxis",
  rechnung: "Im Kostenteil hergeleitet",
  keine: "Keine Quelle im Text",
};

export const REPLY = {
  zustimmung: "stimmt zu",
  teilweise: "stimmt teilweise zu",
  anders: "anders gelöst",
  pruefung: "will prüfen",
  ablehnung: "lehnt ab",
  kenntnis: "nimmt Stellung",
} as const;
export type Reply = keyof typeof REPLY;

export const NKR_ARTS = ["beanstandung", "zweifel", "fehlt", "empfehlung", "anerkennung"] as const;
export type NkrArt = (typeof NKR_ARTS)[number];
export const NKR_ART: Record<NkrArt, string> = {
  beanstandung: "Beanstandet",
  zweifel: "Bezweifelt",
  fehlt: "Fehlt",
  empfehlung: "Empfiehlt",
  anerkennung: "Erkennt an",
};

export const NUMBER_KINDS = {
  anteil: "Anteil",
  frist: "Frist",
  schwelle: "Schwelle",
  grenze: "Obergrenze",
  betrag: "Betrag",
  dauer: "Dauer",
  sonstiges: "Sonstiges",
} as const;
export type NumberKind = keyof typeof NUMBER_KINDS;
