/**
 * The rows of the Gesetzes-TÜV table: the four steps of a justification and the five objections. Nothing here
 * may be about one particular bill — the same words are used for every law.
 */

export interface Row {
  key: RowKey;
  art: "schritt" | "einwand";
  titel: string;
  /** what the government's own justification says here */
  regierung: string;
  /** what the second column checks */
  pruefung: string;
}

export const ROW_KEYS = ["lage", "wirkung", "ziel", "wert", "empirie", "machbarkeit", "alternativen", "zielkonflikt", "wertkonflikt"] as const;
export type RowKey = (typeof ROW_KEYS)[number];

export const ROWS: Row[] = [
  {
    key: "lage",
    art: "schritt",
    titel: "Lage",
    regierung: "Wie ist es heute, und warum ist das ein Problem?",
    pruefung: "Stimmt diese Beschreibung? Was gehört zur Lage und steht nicht in der Begründung?",
  },
  {
    key: "wirkung",
    art: "schritt",
    titel: "Wirkung",
    regierung: "Was soll das Gesetz bewirken, auch in Zahlen?",
    pruefung: "Was sagen Berechnungen, Studien und Erfahrungen dazu, ob und wie stark diese Wirkungen eintreten? Welche Wirkungen nennt die Begründung nicht?",
  },
  {
    key: "ziel",
    art: "schritt",
    titel: "Ziel",
    regierung: "Mit welchen Mitteln will das Gesetz sein Ziel erreichen, und wie begründet es, dass gerade diese Mittel in dieser Ausgestaltung zum Ziel führen?",
    pruefung: "Führen diese Mittel zum Ziel? Wie tragfähig ist ihre Ausgestaltung?",
  },
  {
    key: "wert",
    art: "schritt",
    titel: "Wert",
    regierung: "Welche Werte stehen hinter dem Gesetz, und welcher hat Vorrang?",
    pruefung: "Wird offen gesagt, was Vorrang vor wem oder was bekommt? Wie wurde früher oder anderswo abgewogen?",
  },
  {
    key: "empirie",
    art: "einwand",
    titel: "Einwand: Empirie",
    regierung: "Welche Daten, Studien oder Rechnungen nennt der Entwurf für seine Tatsachenbehauptungen?",
    pruefung: "Welche Daten, Messungen oder Studien stützen die Tatsachenbehauptungen des Entwurfs, welche widersprechen ihnen?",
  },
  {
    key: "machbarkeit",
    art: "einwand",
    titel: "Einwand: Machbarkeit",
    regierung: "Was sagt der Entwurf dazu, ob sich das Gesetz umsetzen lässt (Personal, Material, Technik, Verwaltung, Zeit, Recht)?",
    pruefung: "Was spricht dafür und dagegen, dass es sich so umsetzen lässt?",
  },
  {
    key: "alternativen",
    art: "einwand",
    titel: "Einwand: Alternativen",
    regierung: "Welche anderen Wege nennt der Entwurf, und warum verwirft er sie?",
    pruefung: "Welche anderen Instrumente verfolgen dasselbe Ziel, im Inland und in anderen Ländern, und was kam dabei heraus?",
  },
  {
    key: "zielkonflikt",
    art: "einwand",
    titel: "Einwand: Zielkonflikt",
    regierung: "Was sagt der Entwurf dazu, welches andere Ziel oder welche Gruppe unter dem Gesetz leidet, und wie er das auffängt?",
    pruefung: "Welches andere Ziel leidet, wer trägt die Last, und hält der vorgesehene Ausgleich?",
  },
  {
    key: "wertkonflikt",
    art: "einwand",
    titel: "Einwand: Wertkonflikt",
    regierung: "Was sagt der Entwurf dazu, warum der verfolgte Wert schwerer wiegt als das, was er kostet?",
    pruefung: "Wer gewichtet anders, und mit welchem Grund?",
  },
];

export const rowOf = (key: string) => ROWS.find((r) => r.key === key)!;

/** What one research run looks for. Each row gets its sources from several of them. */
export const LANES: { key: string; titel: string; auftrag: string }[] = [
  { key: "lage", titel: "Die Lage", auftrag: "Prüfe, wie die Begründung die Lage beschreibt: amtliche Statistiken, Berichte von Sachverständigenräten und Behörden, Untersuchungen zum Zustand, den das Gesetz ändern will. Suche auch, was zur Lage gehört, aber in der Begründung nicht vorkommt." },
  { key: "wirkung", titel: "Die Wirkung", auftrag: "Suche Berechnungen, Gutachten, Studien und Schätzungen zur Wirkung dieses Gesetzes oder seiner Eckpunkte: auf das Ziel, dem es dient, auf Kosten und auf alles, was die Begründung nicht beziffert." },
  { key: "mittel", titel: "Die Mittel", auftrag: "Suche, was Fachleute dazu sagen, ob die Mittel des Gesetzes zu seinem Ziel führen und wie tragfähig ihre Ausgestaltung ist." },
  { key: "machbarkeit", titel: "Die Umsetzung", auftrag: "Suche, was dafür und dagegen spricht, dass sich das Gesetz so umsetzen lässt: Verfügbarkeit, Technik, Personal, Verwaltung, Zeit, Vereinbarkeit mit Verfassung und EU-Recht." },
  { key: "lasten", titel: "Wer trägt die Last", auftrag: "Suche, welche Gruppen oder anderen Ziele unter dem Gesetz leiden oder davon profitieren, und ob der vorgesehene Ausgleich hält." },
  { key: "wert", titel: "Die Abwägung", auftrag: "Suche, wie in der Debatte, von Gerichten, Sachverständigen und in Vorgängergesetzen abgewogen wurde: welche Werte gegeneinander stehen und wer was für vorrangig hält." },
  { key: "instrumente", titel: "Andere Instrumente", auftrag: "Suche, welche anderen Instrumente dasselbe Ziel verfolgen (auch solche, die es hier schon gab oder die vorgeschlagen wurden), und was Vergleiche, Evaluationen oder Gutachten über sie sagen." },
  { key: "ausland", titel: "Andere Länder", auftrag: "Suche, wie mindestens vier andere Länder dasselbe Ziel verfolgen, seit wann, mit welchem Gesetz, und was dort messbar herauskam. Bevorzuge amtliche Quellen der Länder und Auswertungen internationaler Organisationen, auch auf Englisch." },
  { key: "verfahren", titel: "Das Verfahren", auftrag: "Suche, was im Gesetzgebungsverfahren zu diesem Entwurf gesagt wurde: öffentliche Anhörung und ihre Sachverständigen, schriftliche Stellungnahmen, Verbände für und gegen den Entwurf, Bundesrat, Normenkontrollrat, Berichte der Ausschüsse, spätere Bewertungen." },
];
