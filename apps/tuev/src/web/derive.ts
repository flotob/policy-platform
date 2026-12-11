/**
 * Everything the overview says, computed from result.json by code: the heat
 * per section, the players and what became of their demands, and the
 * headline findings. No model is asked here, so every sentence on the
 * overview can be recounted from the data below it.
 */

import type { Result } from "../result.ts";
import type { Claim } from "../steps/argument.ts";
import type { Change } from "../steps/changes.ts";
import { STEPS, type Step } from "../vocab.ts";

export const slug = (section: string) => section.replace(/^§\s*/, "").replace(/^Anlage\s+/, "anlage-").toLowerCase();
export const unslug = (s: string) => (s.startsWith("anlage-") ? `Anlage ${s.slice(7)}` : `§ ${s}`);

/** Short, recognisable names for the senders ("BDEW", "Kommunale Spitzenverbände"). */
export function shortName(org: string): string {
  if (/^Bundesrat\b/.test(org)) return "Bundesrat";
  const paren = /\(([A-ZÄÖÜ]{2,})\)/.exec(org);
  if (paren) return paren[1]!;
  const lead = /^([A-ZÄÖÜ]{3,})\s/.exec(org);
  if (lead) return lead[1]!;
  if (/kommunalen Spitzenverbände/.test(org)) return "Kommunale Spitzenverbände";
  const person = /^(?:Dr\.(?:-Ing\.)?\s+)?([A-ZÄÖÜ][\w-]+\s+[A-ZÄÖÜ][\w-]+)\s*\((Sachverständige?r?)/.exec(org);
  if (person) return `${person[1]} (${person[2]})`;
  return org.replace(/\s+(e\.\s*V\.|GmbH|AG)$/, "").trim();
}

export interface SectionHeat {
  id: string;
  slug: string;
  title: string;
  part: string;
  points: number[];
  passages: number;
  senders: string[];
  changes: number;
  demanded: number;
  numbersChanged: number;
}

export function heat(r: Result): SectionHeat[] {
  const bySection = new Map(r.changes.map((s) => [s.id, s]));
  return r.law.map((s) => {
    const ch = bySection.get(s.id);
    const ps = r.passages.filter((p) => p.sections.includes(s.id));
    return {
      id: s.id,
      slug: slug(s.id),
      title: s.title,
      part: s.part,
      points: r.bundesrat.points.filter((p) => p.sections.includes(s.id)).map((p) => p.nr),
      passages: ps.length,
      senders: [...new Set(ps.map((p) => shortName(p.org)))],
      changes: ch?.changes.length ?? 0,
      demanded: ch?.changes.filter((c) => c.demands.length).length ?? 0,
      numbersChanged: r.numbers.filter((k) => k.section === s.id && k.changed).length,
    };
  });
}

/** How hot a section is: every Bundesrat point, every expert passage naming it, every change of substance. */
export const heatScore = (h: SectionHeat) => h.points.length * 2 + h.passages + h.changes * 2;

export interface Player {
  name: string;
  full: string;
  kind: "bundesrat" | "nkr" | "org";
  invited: boolean;
  /** substantive changes that match one of its demands */
  matched: Change[];
  /** government claims it disputes / backs */
  attacks: string[];
  supports: string[];
  /** passages of its statement that name a section of the law */
  named: number;
}

export function allChanges(r: Result): Change[] {
  return r.changes.flatMap((s) => s.changes);
}

export function players(r: Result): Player[] {
  const changes = allChanges(r);
  const out = new Map<string, Player>();
  const get = (full: string, kind: Player["kind"], invited = true) => {
    const name = shortName(full);
    if (!out.has(name)) out.set(name, { name, full, kind, invited, matched: [], attacks: [], supports: [], named: 0 });
    return out.get(name)!;
  };
  get("Bundesrat", "bundesrat");
  for (const s of r.statements) get(s.org, "org", s.invited);
  for (const c of changes) {
    for (const name of new Set(c.demands.map((d) => shortName(d.from)))) {
      const p = out.get(name);
      if (p && !p.matched.includes(c)) p.matched.push(c);
    }
  }
  for (const pr of r.pressure) {
    for (const s of pr.stances) {
      const p = out.get(shortName(s.from));
      if (!p) continue;
      const list = s.stance === "greift_an" ? p.attacks : p.supports;
      if (!list.includes(pr.claim)) list.push(pr.claim);
    }
  }
  const nkr = { name: "Normenkontrollrat", full: "Nationaler Normenkontrollrat", kind: "nkr" as const, invited: true, matched: [], attacks: [...new Set(r.nkr.findings.flatMap((f) => f.questions.map((q) => q.claim)))], supports: [], named: 0 };
  for (const p of r.passages) {
    const pl = out.get(shortName(p.org));
    if (pl && p.sections.length) pl.named++;
  }
  return [...out.values(), nkr];
}

export interface ClaimPressure {
  claim: Claim;
  attackers: string[];
  supporters: string[];
  nkr: boolean;
}

export function claimPressure(r: Result): ClaimPressure[] {
  const byClaim = new Map(r.pressure.map((p) => [p.claim, p]));
  const doubted = new Set(r.nkr.findings.flatMap((f) => f.questions.map((q) => q.claim)));
  return r.argument.claims.map((c) => {
    const st = byClaim.get(c.id)?.stances ?? [];
    return {
      claim: c,
      attackers: [...new Set(st.filter((s) => s.stance === "greift_an").map((s) => shortName(s.from)))],
      supporters: [...new Set(st.filter((s) => s.stance === "stuetzt").map((s) => shortName(s.from)))],
      nkr: doubted.has(c.id),
    };
  });
}

/** Bundesrat points whose demand a substantive change meets, with those changes' sections. */
export function adoptedPoints(r: Result): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const s of r.changes) for (const c of s.changes) for (const d of c.demands) {
    const m = /^br:(\d+)$/.exec(d.ref);
    if (m) out.set(Number(m[1]), [...new Set([...(out.get(Number(m[1])) ?? []), s.id])]);
  }
  return out;
}

export interface Finding {
  figure: string;
  head: string;
  text: string;
  href: string;
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} und ${xs.at(-1)}`);

export function findings(r: Result, base: string): Finding[] {
  const out: Finding[] = [];
  const claims = r.argument.claims;
  const facts = claims.filter((c) => c.typ === "T");
  const unsourced = facts.filter((c) => c.evidence === "keine");
  const lage = facts.filter((c) => c.schritt === "lage");
  const lageOpen = lage.filter((c) => c.evidence === "keine");
  out.push({
    figure: `${unsourced.length} von ${facts.length}`,
    head: "Tatsachen ohne Quelle",
    text: `So viele Tatsachen und Prognosen in der Begründung nennen keine Quelle${lage.length ? `, darunter ${lageOpen.length} der ${lage.length} Aussagen, mit denen die Regierung die Ausgangslage beschreibt` : ""}.`,
    href: `${base}/argument`,
  });

  const cp = claimPressure(r)
    .map((x) => ({ ...x, n: x.attackers.length + (x.nkr ? 1 : 0) }))
    .sort((a, b) => b.n - a.n);
  const top = cp[0];
  if (top && top.n) {
    const who = [...top.attackers, ...(top.nkr ? ["Normenkontrollrat"] : [])];
    out.push({
      figure: String(cp.filter((x) => x.n).length),
      head: "Aussagen unter Widerspruch",
      text: `So viele Aussagen der Begründung bestreitet mindestens ein Beteiligter. Am meisten Widerspruch: „${top.claim.label}“ (${list(who)}).`,
      href: `${base}/argument#${top.claim.id}`,
    });
  }

  const nkrCritical = r.nkr.findings.filter((f) => f.art === "beanstandung" || f.art === "zweifel" || f.art === "fehlt");
  const firstObjection = r.nkr.findings.find((f) => f.art === "beanstandung");
  if (nkrCritical.length) {
    out.push({
      figure: String(nkrCritical.length),
      head: "Einwände des Normenkontrollrats",
      text: `Beanstandungen, Zweifel und fehlende Angaben, vor allem zu den Kosten.${firstObjection ? ` Unter anderem: ${firstObjection.label}.` : ""}`,
      href: `${base}/argument#nkr`,
    });
  }

  const ps = r.bundesrat.points;
  const adopted = adoptedPoints(r);
  const rejected = ps.filter((p) => p.replyKind === "ablehnung");
  const turned = ps.filter((p) => (p.replyKind === "ablehnung" || p.replyKind === "pruefung") && adopted.has(p.nr));
  out.push({
    figure: `${rejected.length} von ${ps.length}`,
    head: "Bundesrat abgewiesen",
    text: `So viele Punkte des Bundesrates lehnte die Regierung ab.${turned.length ? ` ${n(turned.length, "Punkt, den sie abgelehnt oder nur prüfen wollte, steht", "Punkte, die sie abgelehnt oder nur prüfen wollte, stehen")} am Ende doch im Gesetz.` : ""}`,
    href: `${base}/bundesrat`,
  });

  const changed = r.numbers.filter((k) => k.changed);
  const example = changed.find((k) => k.core && k.draft && k.passed) ?? changed.find((k) => k.core) ?? changed[0];
  if (changed.length) {
    out.push({
      figure: String(changed.length),
      head: "Stellschrauben verändert",
      text: `So viele Zahlen des Gesetzes (Fristen, Schwellen, Obergrenzen) wurden bis zum Beschluss geändert, gestrichen oder neu gesetzt${example ? `, etwa ${example.label}: ${example.draft ?? "neu"} → ${example.passed ?? "gestrichen"}` : ""}.`,
      href: `${base}/stellschrauben`,
    });
  }

  const pl = players(r).filter((p) => p.kind !== "nkr");
  const changes = allChanges(r);
  const ranked = [...pl].sort((a, b) => b.matched.length - a.matched.length);
  const none = pl.filter((p) => p.kind === "org" && !p.matched.length).map((p) => p.name);
  if (ranked[0]?.matched.length) {
    out.push({
      figure: `${ranked[0].matched.length} von ${changes.length}`,
      head: `Änderungen wie gefordert: ${ranked[0].name}`,
      text: `So viele inhaltliche Änderungen decken sich mit Forderungen von ${ranked[0].full}${ranked[1]?.matched.length ? `, vor ${ranked[1].name} (${ranked[1].matched.length})` : ""}.${none.length ? ` Für ${none.length} der ${pl.filter((p) => p.kind === "org").length} Stellungnahmen fand die Maschine keine passende Änderung.` : ""}`,
      href: `${base}/beteiligte`,
    });
  }
  return out;
}

export const stepOrder = Object.keys(STEPS) as Step[];

export function de(iso: string | null | undefined): string {
  return iso ? iso.split("-").reverse().join(".") : "";
}
