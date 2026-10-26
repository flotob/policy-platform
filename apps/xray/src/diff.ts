/**
 * Draft against passed law, section by section (code only). Units (sentences,
 * numbered and lettered items) are aligned by a longest common subsequence;
 * a unit that only moved (the definitions in § 3 were sorted alphabetically)
 * is not a change; a removed and an added unit that say mostly the same are
 * one changed unit with a word-level difference.
 */

import type { LawSection, Unit } from "./parse.ts";
import { canon, contentWords, jaccard, words } from "./text.ts";

export interface WordOp {
  op: "eq" | "del" | "ins";
  text: string;
}

export interface UnitChange {
  /** stable within a run: "§ 7#3" */
  id: string;
  kind: "geaendert" | "neu" | "gestrichen";
  before: Unit | null;
  after: Unit | null;
  ops: WordOp[];
  /** Only numbers, enumerators, punctuation or hyphenation changed: a follow-up or a typo fix, no change of the rule. */
  numbersOnly: boolean;
}

export interface SectionChange {
  id: string;
  title: string;
  titleBefore: string | null;
  part: string;
  status: "unveraendert" | "geaendert" | "neu" | "gestrichen";
  changes: UnitChange[];
  /** units that only changed place */
  moved: number;
}

function lcs<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean): [number, number][] {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = eq(a[i]!, b[j]!) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (eq(a[i]!, b[j]!)) {
      out.push([i++, j++]);
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

export function wordDiff(before: string, after: string): WordOp[] {
  const a = words(canon(before));
  const b = words(canon(after));
  if (a.length * b.length > 400_000) return [{ op: "del", text: a.join(" ") }, { op: "ins", text: b.join(" ") }];
  const pairs = lcs(a, b, (x, y) => x === y);
  const ops: WordOp[] = [];
  const push = (op: WordOp["op"], t: string) => {
    const last = ops.at(-1);
    if (last?.op === op) last.text += " " + t;
    else ops.push({ op, text: t });
  };
  let i = 0;
  let j = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    while (i < pi) push("del", a[i++]!);
    while (j < pj) push("ins", b[j++]!);
    if (pi < a.length) push("eq", a[pi]!);
    i = pi + 1;
    j = pj + 1;
  }
  return ops;
}

const NUMBERISH = /^(?:\d+[a-z]?|[a-z]{1,2}|Nummer|Nummern|Absatz|Absätze|Satz|Sätze|Buchstabe|oder|und|bis)[.,;:)]*$/;
const alnum = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function compareSection(id: string, a: LawSection, b: LawSection): SectionChange {
  const pairs = lcs(a.units, b.units, (x, y) => x.key === y.key);
  const keptA = new Set(pairs.map((p) => p[0]));
  const keptB = new Set(pairs.map((p) => p[1]));
  let dels = a.units.map((u, i) => ({ u, i })).filter((x) => !keptA.has(x.i));
  let ins = b.units.map((u, i) => ({ u, i })).filter((x) => !keptB.has(x.i));
  // Moved, not changed: the same unit removed in one place and added in another.
  let moved = 0;
  const insByKey = new Map<string, number[]>();
  for (const [k, x] of ins.entries()) insByKey.set(x.u.key, [...(insByKey.get(x.u.key) ?? []), k]);
  const usedIns = new Set<number>();
  dels = dels.filter((d) => {
    const k = (insByKey.get(d.u.key) ?? []).find((n) => !usedIns.has(n));
    if (k === undefined) return true;
    usedIns.add(k);
    moved++;
    return false;
  });
  ins = ins.filter((_, k) => !usedIns.has(k));
  // A removed and an added unit that share most of their words: one changed unit.
  const cand: { d: number; k: number; s: number }[] = [];
  const dw = dels.map((d) => contentWords(d.u.text));
  const iw = ins.map((x) => contentWords(x.u.text));
  for (let d = 0; d < dels.length; d++) for (let k = 0; k < ins.length; k++) {
    const s = jaccard(dw[d]!, iw[k]!);
    const sameLoc = dels[d]!.u.loc === ins[k]!.u.loc ? 0.15 : 0;
    if (s + sameLoc >= 0.45) cand.push({ d, k, s: s + sameLoc });
  }
  cand.sort((x, y) => y.s - x.s);
  const pd = new Set<number>();
  const pk = new Set<number>();
  const changes: (UnitChange & { order: number })[] = [];
  for (const c of cand) {
    if (pd.has(c.d) || pk.has(c.k)) continue;
    pd.add(c.d);
    pk.add(c.k);
    const before = dels[c.d]!.u;
    const after = ins[c.k]!.u;
    const ops = wordDiff(before.text, after.text);
    if (!ops.some((o) => o.op !== "eq")) continue;
    const changed = ops.filter((o) => o.op !== "eq").flatMap((o) => words(o.text));
    // Renumbered references, punctuation, hyphenation: nothing a reader of the rule would notice.
    const editorial = changed.every((w) => NUMBERISH.test(w)) || alnum(before.text) === alnum(after.text);
    changes.push({ id: "", kind: "geaendert", before, after, ops, numbersOnly: editorial, order: ins[c.k]!.i });
  }
  dels.forEach((d, k) => {
    if (!pd.has(k)) changes.push({ id: "", kind: "gestrichen", before: d.u, after: null, ops: [], numbersOnly: false, order: nearestAfter(pairs, d.i) });
  });
  ins.forEach((x, k) => {
    if (!pk.has(k)) changes.push({ id: "", kind: "neu", before: null, after: x.u, ops: [], numbersOnly: false, order: x.i });
  });
  changes.sort((x, y) => x.order - y.order);
  const titleBefore = canon(a.title) === canon(b.title) ? null : a.title;
  return {
    id,
    title: b.title,
    titleBefore,
    part: b.part,
    status: changes.length || titleBefore ? "geaendert" : "unveraendert",
    changes: changes.map(({ order: _, ...c }, n) => ({ ...c, id: `${id}#${n + 1}` })),
    moved,
  };
}

/** Where a removed unit of the draft would sit in the passed text: just before the next unit both share. */
function nearestAfter(pairs: [number, number][], i: number): number {
  const p = pairs.find(([a]) => a > i);
  return p ? p[1] - 0.5 : Number.MAX_SAFE_INTEGER;
}

export function compareLaws(draft: LawSection[], passed: LawSection[]): SectionChange[] {
  const byId = new Map(draft.map((s) => [s.id, s]));
  const out: SectionChange[] = [];
  for (const b of passed) {
    const a = byId.get(b.id);
    if (!a) {
      out.push({ id: b.id, title: b.title, titleBefore: null, part: b.part, status: "neu", changes: b.units.map((u, n) => ({ id: `${b.id}#${n + 1}`, kind: "neu", before: null, after: u, ops: [], numbersOnly: false })), moved: 0 });
      continue;
    }
    out.push(compareSection(b.id, a, b));
    byId.delete(b.id);
  }
  for (const a of byId.values()) out.push({ id: a.id, title: a.title, titleBefore: null, part: a.part, status: "gestrichen", changes: [], moved: 0 });
  return out;
}
