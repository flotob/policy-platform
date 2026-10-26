/**
 * Plain-text helpers for printed Drucksachen: the PDF text keeps hard line
 * breaks, page numbers ("– 12 –"), letter-spaced headings ("T e i l  2") and
 * words hyphenated across lines. Everything here is deterministic.
 */

const PAGE_MARK = /^\s*[–-]\s*\d+\s*[–-]\s*$/;
const LETTER_SPACED = /^\s*(?:\S {1,2}){3,}\S\s*$/;

export function lines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/­/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => !PAGE_MARK.test(l));
}

export const isLetterSpaced = (line: string) => LETTER_SPACED.test(line) && !/\S{2}/.test(line.trim());

/** "T e i l  2" → "Teil 2" (one space inside a word, two between words). */
export function unspace(line: string): string {
  return line
    .trim()
    .split(/\s{2,}/)
    .map((w) => w.replace(/ /g, ""))
    .join(" ");
}

const KEEP_HYPHEN_BEFORE = /^(und|oder|bzw\.?|sowie|bis)\b/;

/** Join printed lines into running text, repairing words hyphenated across a line break. */
export function join(ls: string[]): string {
  let out = "";
  for (const raw of ls) {
    const l = raw.trim();
    if (!l) continue;
    if (!out) {
      out = l;
      continue;
    }
    if (/[a-zäöüß]-$/.test(out) && /^[a-zäöüß]/.test(l) && !KEEP_HYPHEN_BEFORE.test(l)) out = out.slice(0, -1) + l;
    else out += " " + l;
  }
  return out.replace(/\s+/g, " ").trim();
}

/** For comparing two versions of a text: typography and spacing do not count as a change. */
export function canon(s: string): string {
  return s
    .replace(/[„“”«»]/g, '"')
    .replace(/[‚‘’`]/g, "'")
    .replace(/[–—‑‐]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:)])/g, "$1")
    .replace(/\( /g, "(")
    .trim();
}

export function words(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}

const STOP = new Set(
  "der die das den dem des ein eine einer eines einem einen und oder nicht zu zur zum im in ist sind wird werden wurde nach von vom mit für auf als bei aus an auch sich es so dass daß sowie bzw durch über unter diese dieser dieses dieses kann können soll sollen muss müssen hat haben wie wenn nur noch mehr oder des absatz satz nummer buchstabe artikel gesetz gesetzes wpg".split(
    " ",
  ),
);

/** Content words (lower case, no stop words, no numbers) for a rough overlap score. */
export function contentWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !STOP.has(w) && !/^\d/.test(w)),
  );
}

export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.min(a.size, b.size);
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
}

/** The text around [start, end), widened to sentence boundaries, at most `room` characters on each side. */
export function around(text: string, start: number, end: number, room = 500): string {
  let a = Math.max(0, start - room);
  let b = Math.min(text.length, end + room);
  const before = text.slice(a, start);
  const cut = before.search(/[.!?:]\s+[A-ZÄÖÜ„(][^.!?]*$/);
  if (cut >= 0 && a > 0) a += cut + 1;
  const after = text.slice(end, b);
  const stop = after.search(/[.!?](\s|$)[^.!?]*$/);
  if (stop >= 0 && b < text.length) b = end + stop + 1;
  return text.slice(a, b).replace(/\s+/g, " ").trim();
}

export function plainDate(german: string): string | null {
  const m = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4}|\d{2})(?!\d)/.exec(german);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  return `${y}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

const MONTHS = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];

/** "29. September 2023" → "2023-09-29" */
export function longDate(german: string): string | null {
  const m = /(\d{1,2})\.\s*([A-Za-zäÄ]+)\s+(\d{4})/.exec(german);
  if (!m) return null;
  const mo = MONTHS.indexOf(m[2]!.toLowerCase());
  return mo < 0 ? null : `${m[3]}-${String(mo + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}
