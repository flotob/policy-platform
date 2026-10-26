/**
 * What changed between the government's draft and the law the Bundestag
 * passed, and whose demand each change matches. Code finds the changes
 * (../diff.ts) and the candidate demands: the Bundesrat's points on the same
 * section and the passages of the experts' statements that name the section
 * or share its words. Jev decides whether a change alters the rule at all and
 * which demands it meets; the LLM writes one plain summary per section.
 * "Matches" never means "caused": the page says who asked for what, not who
 * got their way.
 */

import { noul } from "@policy/llm";
import { z } from "zod";

import { pool, pYes, type Store } from "../cache.ts";
import type { SectionChange, UnitChange } from "../diff.ts";
import { sectionsNamed, sentencesOf, type CommitteeReport } from "../parse.ts";
import type { Statement } from "../sources.ts";
import { contentWords, join, lines, overlap } from "../text.ts";
import type { Point } from "./bundesrat.ts";
import { jsonSchema } from "./schema.ts";

export interface Passage {
  id: string;
  org: string;
  invited: boolean;
  text: string;
  sections: string[];
}

export interface Demand {
  /** "br:7" (Bundesrat point 7) or a passage id "s3:12" */
  ref: string;
  from: string;
  text: string;
  p: number;
}

export interface Change extends UnitChange {
  section: string;
  pSubstance: number;
  substantive: boolean;
  demands: Demand[];
}

export interface SectionSummary {
  id: string;
  title: string;
  titleBefore: string | null;
  part: string;
  was: string;
  label: string;
  reason: string;
  changes: Change[];
  editorial: number;
  moved: number;
}

/** Expert statements cut into passages of a few sentences, with the sections of the law they name. */
export function passagesOf(statements: Statement[], lawAbbr = "WPG"): Passage[] {
  const out: Passage[] = [];
  statements.forEach((s, si) => {
    const text = join(lines(s.text).filter((l) => !/Ausschussdrucksache|Seite \d+\s*$|^\s*\d+\s*$/.test(l)));
    let cur = "";
    let k = 0;
    const flush = () => {
      if (cur.trim().length > 80) out.push({ id: `s${si + 1}:${++k}`, org: s.org, invited: s.invited, text: cur.trim(), sections: sectionsNamed(cur, lawAbbr) });
      cur = "";
    };
    for (const sent of sentencesOf(text)) {
      if (cur.length + sent.length > 900 && cur) flush();
      cur += (cur ? " " : "") + sent;
    }
    flush();
  });
  return out;
}

const changeText = (c: UnitChange) => [c.before?.text, c.after?.text].filter(Boolean).join(" ");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function candidates(c: UnitChange, section: string, points: Point[], passages: Passage[]): Omit<Demand, "p">[] {
  const words = contentWords(changeText(c));
  const br = points
    .filter((p) => p.sections.includes(section))
    .map((p) => ({ ref: `br:${p.nr}`, from: `Bundesrat, Punkt ${p.nr}`, text: clip(`${p.will} Vorschlag: ${p.proposal}`, 1600), score: overlap(words, contentWords(p.proposal)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  const scored = passages.map((p) => ({ p, score: overlap(words, contentWords(p.text)) }));
  const named = scored.filter((x) => x.p.sections.includes(section)).sort((a, b) => b.score - a.score).slice(0, 6);
  const near = scored.filter((x) => !x.p.sections.includes(section) && x.score >= 0.3).sort((a, b) => b.score - a.score).slice(0, 3);
  return [
    ...br.map(({ score: _, ...d }) => d),
    ...[...named, ...near].map((x) => ({ ref: x.p.id, from: x.p.org, text: x.p.text })),
  ];
}

const summaryOut = z
  .object({
    abschnitte: z.array(z.object({ id: z.string(), was: z.string().min(10).max(500), label: z.string().min(2).max(60) }).strict()),
  })
  .strict();

const SUMMARY_SYSTEM = `Du vergleichst den Gesetzentwurf der Bundesregierung mit dem Gesetz, das der Bundestag beschlossen hat. Zu jedem Abschnitt bekommst du die Stellen, die sich inhaltlich geändert haben (vorher → nachher), und die Begründung des Ausschusses.

Schreibe je Abschnitt:
- was: in ein bis zwei Sätzen, was sich geändert hat, in einfachem Deutsch für Leser ohne juristische Vorbildung. Nur, was der Vergleich zeigt; die Begründung des Ausschusses nur, wenn sie erklärt, wozu. Nichts bewerten.
- label: ein Stichwort, höchstens 45 Zeichen.`;

export async function analyseChanges(
  store: Store,
  title: string,
  sections: SectionChange[],
  report: CommitteeReport,
  points: Point[],
  statements: Statement[],
): Promise<{ sections: SectionSummary[]; passages: Passage[] }> {
  const passages = passagesOf(statements);
  const reasonOf = (id: string) => report.reasons.filter((r) => r.sections.includes(id)).map((r) => r.text).join(" ");
  const todo = sections.flatMap((s) => s.changes.filter((c) => !c.numbersOnly).map((c) => ({ s, c })));

  const { results, failed } = await pool(todo, 4, async ({ s, c }) => {
    const cands = candidates(c, s.id, points, passages);
    const state = {
      gesetz: title,
      aenderung: {
        abschnitt: `${s.id} ${s.title}`,
        stelle: (c.after ?? c.before)!.loc,
        vorher: c.before ? clip(c.before.text, 1500) : "(im Entwurf nicht enthalten)",
        nachher: c.after ? clip(c.after.text, 1500) : "(im beschlossenen Gesetz gestrichen)",
        begruendung_ausschuss: clip(reasonOf(s.id), 2500) || "(keine)",
      },
      forderungen: Object.fromEntries(cands.map((d, k) => [`k${k + 1}`, { von: d.from, text: d.text }])),
    };
    const questions = {
      inhalt: noul(
        "Does the change from `aenderung.vorher` to `aenderung.nachher` change what the rule requires, allows, or whom it covers — rather than only its wording, order, spelling, or cross-references, without changing its effect?",
        {
          true: "The rule now says something different in substance: a new or removed duty, right, exception, deadline, threshold, addressee, or criterion.",
          false: "Only wording, order, spelling, or references changed; the rule has the same effect.",
        },
      ),
      ...Object.fromEntries(
        cands.map((_, k) => [
          `k${k + 1}`,
          noul(`Does \`forderungen.k${k + 1}.text\` ask for this change — would the change from \`aenderung.vorher\` to \`aenderung.nachher\` meet that demand, fully or in part?`, {
            true: `\`forderungen.k${k + 1}.text\` demands or proposes what the change does (or the removal it makes), for the same rule.`,
            false: `\`forderungen.k${k + 1}.text\` asks for something else, opposes the change, or only describes the topic.`,
          }),
        ]),
      ),
    };
    const { answers } = (await store.ask("change", state, questions)) as { answers: Record<string, unknown> };
    return {
      pSubstance: pYes(answers.inhalt),
      demands: cands.map((d, k) => ({ ...d, p: Number(pYes(answers[`k${k + 1}`]).toFixed(3)) })),
    };
  });
  if (failed.length) throw new Error(`changes: ${failed.length} failed (${failed[0]!.error})`);

  const judged = new Map<string, Change>();
  todo.forEach(({ s, c }, k) => {
    const r = results[k]!;
    judged.set(c.id, {
      ...c,
      section: s.id,
      pSubstance: Number(r.pSubstance.toFixed(3)),
      substantive: r.pSubstance >= 0.5,
      demands: r.demands.filter((d) => d.p >= 0.5).sort((a, b) => b.p - a.p),
    });
  });

  const withSubstance = sections
    .map((s) => ({ s, cs: s.changes.map((c) => judged.get(c.id)).filter((c): c is Change => !!c?.substantive) }))
    .filter((x) => x.cs.length);
  const summaries = new Map<string, { was: string; label: string }>();
  const blocks = withSubstance.map(({ s, cs }) => {
    const items = cs.map((c) => `- ${(c.after ?? c.before)!.loc}: vorher „${c.before ? clip(c.before.text, 500) : "—"}“ → nachher „${c.after ? clip(c.after.text, 500) : "gestrichen"}“`);
    return { id: s.id, text: `[${s.id}] ${s.title}\n${items.join("\n")}\nBegründung des Ausschusses: ${clip(reasonOf(s.id), 1200) || "keine"}` };
  });
  for (let o = 0; o < blocks.length; ) {
    let size = 0;
    const batch: typeof blocks = [];
    while (o < blocks.length && (size + blocks[o]!.text.length < 30_000 || !batch.length)) {
      size += blocks[o]!.text.length;
      batch.push(blocks[o++]!);
    }
    const { output } = await store.generate<unknown>(`changes ${batch[0]!.id}–${batch.at(-1)!.id}`, {
      system: SUMMARY_SYSTEM,
      prompt: `Gesetz: ${title}\n\n${batch.map((b) => b.text).join("\n\n")}\n\nSchreibe zu jedem der Abschnitte ${batch.map((b) => b.id).join(", ")} was und label.`,
      schema: jsonSchema(summaryOut),
    });
    for (const x of summaryOut.parse(output).abschnitte) summaries.set(x.id, { was: x.was, label: x.label });
  }

  return {
    passages,
    sections: sections
      .filter((s) => s.status !== "unveraendert")
      .map((s) => {
        const cs = s.changes.map((c) => judged.get(c.id)).filter((c): c is Change => !!c);
        return {
          id: s.id,
          title: s.title,
          titleBefore: s.titleBefore,
          part: s.part,
          was: summaries.get(s.id)?.was ?? "",
          label: summaries.get(s.id)?.label ?? "",
          reason: reasonOf(s.id),
          changes: cs.filter((c) => c.substantive),
          editorial: s.changes.length - cs.filter((c) => c.substantive).length,
          moved: s.moved,
        };
      }),
  };
}
