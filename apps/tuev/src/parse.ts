/**
 * Cuts the printed documents of a federal bill into their fixed parts. A
 * government draft (Gesetzentwurf der Bundesregierung, GGO § 42 ff.) always
 * has the same build: cover sheet A–F, the law text by articles, the
 * explanation (general part I–VII, then section by section), the statement
 * of the Normenkontrollrat, the Bundesrat's statement in numbered points and
 * the government's reply point by point. Code only — no model reads here.
 */

import { canon, isLetterSpaced, join, lines, longDate, plainDate, unspace } from "./text.ts";

export interface Part {
  key: string;
  title: string;
  text: string;
}

export interface Unit {
  /** Where in the section: "Absatz 2", "Absatz 1 Nummer 15 Buchstabe e", "Satz 2" … */
  loc: string;
  text: string;
  /** canon(text) without its own enumerator — what a comparison compares */
  key: string;
}

export interface LawSection {
  /** "§ 7" or "Anlage 1" */
  id: string;
  title: string;
  /** "Teil 2 · Abschnitt 4" */
  part: string;
  text: string;
  units: Unit[];
}

export interface Draft {
  vorblatt: Part[];
  law: LawSection[];
  general: Part[];
  special: string;
  nkr: string;
  bundesrat: BundesratStatement;
  replies: Map<number, string>;
}

export interface BundesratPoint {
  nr: number;
  /** "Zu Artikel 1 (§ 2 Absatz 3 – neu – WPG)" */
  ref: string;
  proposal: string;
  reason: string;
  /** Sections of the law the point names, e.g. ["§ 2", "§ 14", "Anlage 1"] */
  sections: string[];
}

export interface BundesratStatement {
  date: string | null;
  session: string | null;
  points: BundesratPoint[];
}

function find(ls: string[], re: RegExp, from = 0): number {
  for (let i = from; i < ls.length; i++) if (re.test(ls[i]!)) return i;
  throw new Error(`not found: ${re}`);
}

/** Lines [from, to) without a trailing "Anlage N" caption that belongs to the next part. */
function slice(ls: string[], from: number, to: number): string[] {
  const out = ls.slice(from, to);
  while (out.length && (/^Anlage \d+\s*$/.test(out.at(-1)!) || !out.at(-1)!.trim())) out.pop();
  return out;
}

function sections(ls: string[], heading: RegExp): Part[] {
  const parts: { key: string; title: string; ls: string[] }[] = [];
  for (const l of ls) {
    const m = heading.exec(l);
    if (m) parts.push({ key: m[1]!, title: m[2]!.trim(), ls: [] });
    else parts.at(-1)?.ls.push(l);
  }
  return parts.map((p) => ({ key: p.key, title: p.title, text: join(p.ls) }));
}

/** Which sections of the law a reference names: "§ 3 Absatz 1 Nummer 10 und Nummer 14, § 14 Absatz 2" → § 3, § 14. */
export function sectionsNamed(ref: string, lawAbbr = "WPG"): string[] {
  const out = new Set<string>();
  // A reference to another law ("§ 1 Absatz 7 – neu – FAG", "§ 246d BauGB") is not a section of this law.
  const other = new RegExp(`\\b(?!${lawAbbr}\\b)(BauGB|FAG|EnWG|GEG|EEG|KWKG|UVPG|KSG|BImSchG|KrWG|ROG|BGB|AVBFernwärmeV)\\b`);
  for (const m of ref.matchAll(/§§?\s*(\d+[a-z]?)((?:[^§;]|§(?!\s*\d))*)/g)) {
    if (!other.test(m[2]!.slice(0, 80))) out.add(`§ ${m[1]}`);
  }
  for (const m of ref.matchAll(/Anlage\s+(\d+)/g)) out.add(`Anlage ${m[1]}`);
  return [...out];
}

const ABBR = /(?:\b(?:Abs|Nr|Art|bzw|vgl|z|B|S|Buchst|Ziff|ca|Dr|e|V|BGBl|ABl|d|h|u|a|i|Ss|sog|insb|gem|Rn)|\b\d{1,2})$/;

/** Sentences of a law text; an abbreviation or a day/number before the period does not end one. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /([.;])\s+(?=[A-ZÄÖÜ„"])/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(start, m.index);
    if (m[1] === "." && ABBR.test(before)) continue;
    out.push(text.slice(start, m.index + 1).trim());
    start = m.index + m[0].length;
  }
  if (start < text.length) out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

const ABSATZ = /^\((\d+[a-z]?)\)\s+/;
const NUMMER = /^(\d+[a-z]?)\.\s+(?=\S)/;
const BUCHSTABE = /^([a-z]{1,2})\)\s+/;

/** A section's body into comparable units: paragraphs, numbered items, lettered items, sentences. */
export function unitsOf(body: string[]): Unit[] {
  const blocks: { loc: string; ls: string[] }[] = [];
  let abs = "";
  let nr = "";
  for (const l of body) {
    const t = l.trim();
    if (!t) continue;
    let m: RegExpExecArray | null;
    if ((m = ABSATZ.exec(t))) {
      abs = m[1]!;
      nr = "";
      blocks.push({ loc: `Absatz ${abs}`, ls: [t.slice(m[0].length)] });
    } else if ((m = NUMMER.exec(t)) && !/^\d+\.\s+(Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\b/.test(t)) {
      nr = m[1]!;
      blocks.push({ loc: [abs && `Absatz ${abs}`, `Nummer ${nr}`].filter(Boolean).join(" "), ls: [t.slice(m[0].length)] });
    } else if ((m = BUCHSTABE.exec(t))) {
      blocks.push({ loc: [abs && `Absatz ${abs}`, nr && `Nummer ${nr}`, `Buchstabe ${m[1]}`].filter(Boolean).join(" "), ls: [t.slice(m[0].length)] });
    } else if (blocks.length) blocks.at(-1)!.ls.push(t);
    else blocks.push({ loc: "", ls: [t] });
  }
  return blocks.flatMap((b) => {
    const s = sentencesOf(join(b.ls));
    return s.map((text, i) => ({
      loc: [b.loc, s.length > 1 ? `Satz ${i + 1}` : ""].filter(Boolean).join(" ") || "Text",
      text,
      key: canon(text),
    }));
  });
}

/** The sections of Artikel 1 (the new law itself) and its annexes. */
export function parseLaw(ls: string[]): LawSection[] {
  const out: { id: string; title: string; part: string; body: string[] }[] = [];
  let teil = "";
  let abschnitt = "";
  let pendingStructure: string[] = [];
  let seenSection = false;
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    const t = l.trim();
    if (isLetterSpaced(l)) {
      pendingStructure.push(unspace(l));
      continue;
    }
    if (pendingStructure.length) {
      const s = pendingStructure.join(" ");
      const mt = /^Teil (\d+)/.exec(s);
      const ma = /^Abschnitt (\d+)/.exec(s);
      if (mt) {
        teil = `Teil ${mt[1]}`;
        abschnitt = "";
      } else if (ma) abschnitt = `Abschnitt ${ma[1]}`;
      pendingStructure = [];
    }
    const sec = /^§\s+(\d+[a-z]?)\s*$/.exec(t);
    const anl = /^Anlage\s+(\d+)\s*$/.exec(t);
    const next = ls[i + 1]?.trim() ?? "";
    if (sec) {
      seenSection = true;
      out.push({ id: `§ ${sec[1]}`, title: next, part: [teil, abschnitt].filter(Boolean).join(" · "), body: [] });
      i++;
      continue;
    }
    if (anl && seenSection && (/^\(zu\b/.test(next) || (/^[A-ZÄÖÜ]/.test(next) && next.length < 140))) {
      // "Anlage 2" / "(zu § 23)" / "Darstellungen im Wärmeplan"
      const skip = /^\(zu\b/.test(next) ? 2 : 1;
      out.push({ id: `Anlage ${anl[1]}`, title: (ls[i + skip] ?? "").trim(), part: "Anlagen", body: [] });
      i += skip;
      continue;
    }
    if (!seenSection) continue;
    const cur = out.at(-1)!;
    // A long title wraps onto a second line before the text starts.
    if (!cur.body.length && cur.title.length > 70 && !ABSATZ.test(t) && t.length < 100 && /^[a-zäöüß]/.test(t)) {
      cur.title += " " + t;
      continue;
    }
    cur.body.push(l);
  }
  return out.map((s) => ({ id: s.id, title: s.title, part: s.part, text: join(s.body), units: unitsOf(s.body) }));
}

function balanced(s: string): boolean {
  return (s.match(/\(/g)?.length ?? 0) <= (s.match(/\)/g)?.length ?? 0);
}

/** The Bundesrat's statement in its numbered points ("1. Zu Artikel 1 (§ 2 Absatz 3 – neu – WPG)"). */
export function parseBundesrat(ls: string[]): BundesratStatement {
  const points: { nr: number; ref: string; body: string[] }[] = [];
  const intro: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const t = ls[i]!.trim();
    const m = /^(\d+)\.\s+((?:Zu|Zum|Zur)\b.*)$/.exec(t);
    if (m && Number(m[1]) === points.length + 1) {
      let ref = m[2]!;
      while (!balanced(ref) && i + 1 < ls.length) ref += " " + ls[++i]!.trim();
      points.push({ nr: Number(m[1]), ref: ref.replace(/\s+/g, " ").trim(), body: [] });
    } else if (points.length) points.at(-1)!.body.push(ls[i]!);
    else intro.push(ls[i]!);
  }
  const head = join(intro);
  return {
    date: longDate(head),
    session: /(\d+)\.\s*Sitzung/.exec(head)?.[1] ?? null,
    points: points.map((p) => {
      const k = p.body.findIndex((l) => /^Begründung:?\s*$/.test(l.trim()));
      return {
        nr: p.nr,
        ref: p.ref,
        proposal: join(k >= 0 ? p.body.slice(0, k) : p.body),
        reason: k >= 0 ? join(p.body.slice(k + 1)) : "",
        sections: sectionsNamed(p.ref),
      };
    }),
  };
}

/** The government's reply ("Gegenäußerung"), by the Bundesrat's point numbers. */
export function parseReplies(ls: string[]): Map<number, string> {
  const out = new Map<number, string[]>();
  let cur: number[] = [];
  for (let i = 0; i < ls.length; i++) {
    const t = ls[i]!.trim();
    const m = /^Zu (?:den )?Ziffern?\s+(\d+)(?:\s*(?:und|bis|,)\s*(\d+))?\b(.*)$/.exec(t);
    if (m) {
      const a = Number(m[1]);
      const b = m[2] ? Number(m[2]) : a;
      cur = Array.from({ length: Math.max(1, b - a + 1) }, (_, k) => a + k);
      let rest = m[3]!;
      while (!balanced(rest) && i + 1 < ls.length) rest += " " + ls[++i]!.trim();
      for (const n of cur) out.set(n, out.get(n) ?? []);
      continue;
    }
    for (const n of cur) out.get(n)!.push(ls[i]!);
  }
  return new Map([...out].map(([n, body]) => [n, join(body)]));
}

export function parseDraft(text: string): Draft {
  const ls = lines(text);
  const iA = find(ls, /^A\. Problem und Ziel/);
  const iArt1 = find(ls, /^Artikel 1\s*$/, iA);
  let iBeg = find(ls, /^Begründung\s*$/, iArt1);
  while (!/^A\. Allgemeiner Teil/.test(ls[iBeg + 1] ?? "")) iBeg = find(ls, /^Begründung\s*$/, iBeg + 1);
  const iBes = find(ls, /^B\. Besonderer Teil/, iBeg);
  const iNkr = find(ls, /^Stellungnahme des Nationalen Normenkontrollrates/, iBes);
  const iBr = find(ls, /^Stellungnahme des Bundesrates\s*$/, iNkr);
  const iGeg = find(ls, /^Gegenäußerung der Bundesregierung/, iBr);
  // The cover letter of the Chancellery sits between the cover sheet and the law text.
  let iLetter = iArt1;
  for (let i = iA; i < iArt1; i++) if (/^Bundesrepublik Deutschland\b|^Der Bundeskanzler\b/.test(ls[i]!.trim())) {
    iLetter = i;
    break;
  }
  const iArt2 = find(ls, /^Artikel 2\s*$/, iArt1 + 1);
  return {
    vorblatt: sections(ls.slice(iA, iLetter), /^([A-F])\.\s+(.+)$/),
    law: parseLaw(ls.slice(iArt1, iArt2)),
    general: sections(ls.slice(iBeg + 2, iBes), /^(I|II|III|IV|V|VI|VII|VIII|IX)\.\s+(.+)$/),
    special: join(slice(ls, iBes + 1, iNkr)),
    nkr: join(slice(ls, iNkr + 1, iBr)),
    bundesrat: parseBundesrat(slice(ls, iBr + 1, iGeg)),
    replies: parseReplies(ls.slice(iGeg + 1)),
  };
}

/** The law as the Bundestag passed it (Gesetzesbeschluss, printed for the Bundesrat's second passage). */
export function parsePassed(text: string): { law: LawSection[]; date: string | null; session: string | null } {
  const ls = lines(text);
  const iStart = find(ls, /^Der Bundestag hat das folgende Gesetz beschlossen/);
  const iArt1 = find(ls, /^Artikel 1\s*$/, iStart);
  const iArt2 = find(ls, /^Artikel 2\s*$/, iArt1 + 1);
  const head = join(ls.slice(0, iStart));
  return {
    law: parseLaw(ls.slice(iArt1, iArt2)),
    date: longDate(/Sitzung am ([^,]+?\d{4})/.exec(head)?.[1] ?? ""),
    session: /(\d+)\.\s*Sitzung/.exec(head)?.[1] ?? null,
  };
}

export interface CommitteeReport {
  date: string | null;
  committee: string;
  vote: { for: string[]; against: string[]; abstain: string[] } | null;
  /** Reasons for the changes to Artikel 1, by the section they name ("§ 7", "Anlage 2", "Inhaltsübersicht") */
  reasons: { ref: string; sections: string[]; text: string }[];
  hearing: string;
  deliberation: string;
}

const parties = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .replace(/^(der )?Fraktion(en)?\s+/, "")
    .split(/,\s*|\s+und\s+(?=der Fraktion|[A-ZÄÖÜ])/)
    .map((p) => p.replace(/^der Fraktion(en)?\s+/, "").replace(/\.$/, "").trim())
    .filter(Boolean);

export function parseCommitteeReport(text: string): CommitteeReport {
  const ls = lines(text);
  const head = join(ls.slice(0, 20));
  const lösung = join(ls.slice(find(ls, /^B\. Lösung/), find(ls, /^C\. Alternativen/)));
  const v = /mit den Stimmen der (.+?) gegen die Stimmen der (.+?)(?: bei Stimmenthaltung der (.+?))?\.(?:\s|$)/.exec(lösung);
  const iVII = find(ls, /^VII\.\s+Begründung zu den Änderungen/);
  const iArt1 = find(ls, /^Zu Artikel 1:?\s*$/, iVII);
  const iArt2 = find(ls, /^Zu Artikel 2:?\s*$/, iArt1 + 1);
  const reasons: { ref: string; ls: string[] }[] = [];
  for (const l of ls.slice(iArt1 + 1, iArt2)) {
    const m = /^(Zu|Zur)\s+(.+?):\s*$/.exec(l.trim());
    if (m) reasons.push({ ref: m[2]!, ls: [] });
    else reasons.at(-1)?.ls.push(l);
  }
  const iV = find(ls, /^V\.\s+Öffentliche Anhörung/);
  const iVI = find(ls, /^VI\.\s+Beratungsverlauf/, iV);
  return {
    date: plainDate(head),
    committee: /des (Ausschusses für [^(]+?)\s*\(/.exec(head)?.[1]?.trim() ?? "",
    vote: v ? { for: parties(v[1]!), against: parties(v[2]!), abstain: v[3] ? parties(v[3]) : [] } : null,
    reasons: reasons.map((r) => ({ ref: r.ref, sections: sectionsNamed(r.ref), text: join(r.ls) })),
    hearing: join(ls.slice(iV + 1, iVI)),
    deliberation: join(ls.slice(iVI + 1, iVII)),
  };
}

/** "Der Bundesrat hat in seiner 1039. Sitzung am 15. Dezember 2023 beschlossen, …" */
export function parseBundesratDecision(text: string): { date: string | null; session: string | null; text: string } {
  const t = join(lines(text));
  const m = /Der Bundesrat hat in seiner (\d+)\.\s*Sitzung am (\d{1,2}\.\s*\S+\s+\d{4})(.{0,600})/.exec(t);
  return { date: m ? longDate(m[2]!) : null, session: m?.[1] ?? null, text: m ? `Der Bundesrat hat in seiner ${m[1]}. Sitzung am ${m[2]}${m[3]}` : "" };
}
