/**
 * The numbers a law turns on — shares, deadlines, thresholds, caps, amounts —
 * in the draft and in the passed law side by side. Code picks the sentences
 * that carry a quantity and pairs draft and passed wording (from the
 * comparison); the LLM names each number and copies its value from each
 * version; code keeps a value only if it stands in that version's text.
 */

import { z } from "zod";

import type { Store } from "../cache.ts";
import type { SectionChange } from "../diff.ts";
import type { LawSection, Unit } from "../parse.ts";
import { canon, contentWords, jaccard } from "../text.ts";
import { NUMBER_KINDS, type NumberKind } from "../vocab.ts";
import type { Change } from "./changes.ts";
import { jsonSchema } from "./schema.ts";

const MONTH = "(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)";
const QUANTITY = new RegExp(
  [
    String.raw`\d[\d.,]*\s*(?:Prozent|%|Kilometer|km|Einwohner\w*|Jahre?n?|Monate?n?|Wochen|Tage?n?|Euro|Megawatt|MW|Kilowatt|kW|Grad|Stunden)\b`,
    String.raw`\b\d{1,2}\.\s*${MONTH}\s+(?:19|20)\d\d\b`,
    String.raw`\b(?:bis|ab|zum|Jahr|Jahres|spätestens)\s+(?:19|20)\d\d\b`,
    String.raw`\b(?:ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwölf|zwanzig|dreißig)\s+(?:Jahre|Monate|Wochen|Tage|Jahren|Monaten|Wochen)\b`,
  ].join("|"),
);

export interface NumberPair {
  id: string;
  section: string;
  loc: string;
  before: string | null;
  after: string | null;
  changeId: string | null;
}

export interface KeyNumber {
  id: string;
  section: string;
  loc: string;
  label: string;
  who: string;
  kind: NumberKind;
  core: boolean;
  draft: string | null;
  passed: string | null;
  changed: boolean;
  changeId: string | null;
}

/** Sentences with a quantity, draft and passed wording paired by the comparison. */
export function numberPairs(draft: LawSection[], passed: LawSection[], diff: SectionChange[]): NumberPair[] {
  const changeOf = new Map<Unit, { id: string; before: Unit | null; after: Unit | null }>();
  for (const s of diff) for (const c of s.changes) {
    if (c.before) changeOf.set(c.before, c);
    if (c.after) changeOf.set(c.after, c);
  }
  const out: NumberPair[] = [];
  const seen = new Set<string>();
  const push = (section: string, before: Unit | null, after: Unit | null, changeId: string | null) => {
    const text = `${before?.text ?? ""} ${after?.text ?? ""}`;
    const key = changeId ?? `${section}|${(after ?? before)!.key}`;
    if (!QUANTITY.test(text) || seen.has(key)) return;
    seen.add(key);
    out.push({ id: `z${out.length + 1}`, section, loc: (after ?? before)!.loc, before: before?.text ?? null, after: after?.text ?? null, changeId });
  };
  const draftById = new Map(draft.map((s) => [s.id, s]));
  for (const s of passed) {
    const d = draftById.get(s.id);
    for (const u of s.units) {
      const c = changeOf.get(u);
      if (c) push(s.id, c.before, c.after, c.id);
      else push(s.id, d?.units.find((x) => x.key === u.key) ?? u, u, null);
    }
    // Draft sentences the Bundestag struck out.
    for (const u of d?.units ?? []) {
      const c = changeOf.get(u);
      if (c && !c.after) push(s.id, u, null, c.id);
    }
  }
  return out;
}

const KIND_KEYS = Object.keys(NUMBER_KINDS) as [NumberKind, ...NumberKind[]];
const numbersOut = z
  .object({
    zahlen: z.array(
      z
        .object({
          satz: z.string(),
          bezeichnung: z.string().min(3).max(90),
          fuer_wen: z.string().max(90),
          art: z.enum(KIND_KEYS),
          kern: z.boolean(),
          entwurf: z.string().max(80).nullable(),
          gesetz: z.string().max(80).nullable(),
        })
        .strict(),
    ),
  })
  .strict();

const SYSTEM = `Du liest Sätze aus einem Gesetz, jeweils in der Fassung des Regierungsentwurfs und in der vom Bundestag beschlossenen Fassung. Finde die Stellschrauben: die Zahlen, die das Gesetz festlegt — Anteile und Zielwerte, Fristen und Stichtage, Schwellen (ab wie vielen Einwohnern, ab welcher Länge), Obergrenzen, Beträge, Dauern.

Je Stellschraube:
- satz: die Kennung des Satzes in eckigen Klammern, z. B. „z12“.
- bezeichnung: was die Zahl regelt, in einfachem Deutsch, höchstens 70 Zeichen, ohne die Zahl selbst. Etwa „Mindestanteil erneuerbarer Wärme in bestehenden Wärmenetzen ab 2030“ oder „Frist für den Wärmeplan in großen Gemeinden“.
- fuer_wen: wen oder was sie betrifft, kurz (z. B. „Gemeinden über 100 000 Einwohner“, „Betreiber bestehender Wärmenetze“).
- art: anteil, frist, schwelle, grenze, betrag, dauer oder sonstiges.
- kern: true, wenn die Zahl eine zentrale Pflicht, ein Ziel, eine Frist oder Schwelle des Gesetzes setzt; false bei Verfahrensdetails (Tage für eine Auskunft, Jahre für eine Aufbewahrung).
- entwurf und gesetz: der Wert WÖRTLICH aus der jeweiligen Fassung, so wie er dasteht (z. B. „30 Prozent“, „30. Juni 2026“, „100 000 Einwohnern“), oder null, wenn die Fassung diese Stellschraube nicht hat.

Keine Stellschrauben sind: Daten und Fundstellen anderer Gesetze („vom 8. August 2020 (BGBl. I S. 1728)“), Verweise auf Paragrafen, Absätze oder Nummern, Jahreszahlen, die nur einen Zeitraum benennen, ohne etwas festzulegen. Hat ein Satz mehrere Stellschrauben, nenne jede einzeln.`;

const norm = (s: string) => canon(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export async function analyseNumbers(store: Store, title: string, pairs: NumberPair[], changes: Change[]): Promise<{ numbers: KeyNumber[]; dropped: number }> {
  const substantive = new Set(changes.filter((c) => c.substantive).map((c) => c.id));
  const block = (p: NumberPair) =>
    `[${p.id}] ${p.section} ${p.loc}\n` +
    (p.before === p.after ? `Beide Fassungen: ${p.before}` : `Entwurf: ${p.before ?? "(nicht enthalten)"}\nGesetz: ${p.after ?? "(gestrichen)"}`);
  const numbers: KeyNumber[] = [];
  let dropped = 0;
  for (let o = 0; o < pairs.length; ) {
    const batch: NumberPair[] = [];
    let size = 0;
    while (o < pairs.length && (size < 20_000 || !batch.length)) {
      size += block(pairs[o]!).length;
      batch.push(pairs[o++]!);
    }
    const { output } = await store.generate<unknown>(`numbers ${batch[0]!.id}–${batch.at(-1)!.id}`, {
      system: SYSTEM,
      prompt: `Gesetz: ${title}\n\n${batch.map(block).join("\n\n")}\n\nNenne die Stellschrauben.`,
      schema: jsonSchema(numbersOut),
    });
    const byId = new Map(batch.map((p) => [p.id, p]));
    for (const z of numbersOut.parse(output).zahlen) {
      const p = byId.get(z.satz.replace(/[[\]\s]/g, ""));
      // A value must stand in the version it is quoted from.
      const okDraft = z.entwurf === null || (!!p?.before && norm(p.before).includes(norm(z.entwurf)));
      const okPassed = z.gesetz === null || (!!p?.after && norm(p.after).includes(norm(z.gesetz)));
      if (!p || !okDraft || !okPassed || (z.entwurf === null && z.gesetz === null)) {
        dropped++;
        continue;
      }
      const changed = (z.entwurf === null) !== (z.gesetz === null) || (z.entwurf !== null && norm(z.entwurf) !== norm(z.gesetz!));
      numbers.push({
        id: `k${numbers.length + 1}`,
        section: p.section,
        loc: p.loc,
        label: z.bezeichnung,
        who: z.fuer_wen,
        kind: z.art,
        core: z.kern,
        draft: z.entwurf,
        passed: z.gesetz,
        // A value counts as changed only where the comparison found a change of substance in that sentence.
        changed: changed && !!p.changeId && substantive.has(p.changeId),
        changeId: p.changeId,
      });
    }
  }
  return { numbers: mergeRewritten(numbers), dropped };
}

/**
 * A rewritten sentence can make one number look removed in the draft and added in the law
 * ("höchstens 25 Prozent" in both). Same section, same kind, same value, similar name: one unchanged number.
 * Different values are never merged — a removed tier and a kept one stay two numbers.
 */
function mergeRewritten(ns: KeyNumber[]): KeyNumber[] {
  const gone = new Set<string>();
  const out: KeyNumber[] = [];
  for (const a of ns) {
    if (gone.has(a.id)) continue;
    if (a.draft !== null && a.passed === null) {
      const b = ns
        .filter((x) => !gone.has(x.id) && x.id !== a.id && x.section === a.section && x.kind === a.kind && x.draft === null && x.passed !== null && norm(x.passed) === norm(a.draft!))
        .map((x) => ({ x, s: jaccard(contentWords(a.label), contentWords(x.label)) }))
        .sort((p, q) => q.s - p.s)[0];
      if (b && b.s >= 0.3) {
        gone.add(b.x.id);
        out.push({ ...b.x, draft: a.draft, changed: false });
        continue;
      }
    }
    out.push(a);
  }
  // A one-sided entry that repeats a number already present on both sides is the same number counted twice.
  const similar = (a: KeyNumber, b: KeyNumber) => jaccard(contentWords(a.label), contentWords(b.label)) >= 0.3;
  const kept = out.filter(
    (x) =>
      !out.some(
        (y) =>
          y !== x && y.section === x.section && y.kind === x.kind && y.draft !== null && y.passed !== null && similar(x, y) &&
          ((x.draft === null && x.passed !== null && norm(y.passed) === norm(x.passed)) || (x.passed === null && x.draft !== null && norm(y.draft) === norm(x.draft))),
      ),
  );
  return kept.map((k, i) => ({ ...k, id: `k${i + 1}` }));
}
