/**
 * X-ray of one federal bill: reads the official documents of a DIP procedure
 * (harvester export), runs the steps, and writes .cache/<dip>/result.json.
 * Every model answer is cached, so a rerun only asks what changed.
 *
 * Usage (from apps/xray; the Jev key is in the platform's .env.local):
 *   set -a && source ../../../platform/.env.local && set +a
 *   tsx scripts/run.mts --dip 302875 [--export <harvester export root>]
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { AgentSdkProvider, JevJudge } from "@policy/llm";

import { Store } from "../src/cache.ts";
import { compareLaws } from "../src/diff.ts";
import { parseBundesratDecision, parseCommitteeReport, parseDraft, parsePassed } from "../src/parse.ts";
import { DEFAULT_EXPORT_ROOT, loadCase, pickDoc } from "../src/sources.ts";
import { analyseArgument } from "../src/steps/argument.ts";
import { analyseBundesrat } from "../src/steps/bundesrat.ts";
import { analyseChanges } from "../src/steps/changes.ts";
import { analyseNkr } from "../src/steps/nkr.ts";
import { analyseNumbers, numberPairs } from "../src/steps/numbers.ts";
import { analysePressure } from "../src/steps/pressure.ts";
import { plainDate } from "../src/text.ts";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dip = arg("dip") ?? "302875";
const started = Date.now();
const log = (m: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s ${m}`);

const c = loadCase(dip, arg("export") ?? DEFAULT_EXPORT_ROOT);
const draftDoc = pickDoc(c, "drucksache:Gesetzentwurf", /^\d{7}\.pdf$/);
const draft = parseDraft(draftDoc.text);
const passedDoc = pickDoc(c, "drucksache:Gesetzesbeschluss");
const passed = parsePassed(passedDoc.text);
const reportDoc = pickDoc(c, "drucksache:Beschlussempfehlung und Bericht");
const report = parseCommitteeReport(reportDoc.text);
const brFinalDoc = pickDoc(c, "drucksache:Beschluss");
const brFinal = parseBundesratDecision(brFinalDoc.text);
const brFirstDoc = c.docs.find((d) => d.kind === "drucksache:Gesetzentwurf" && d !== draftDoc);

const drs = /Drucksache\s+(\d+\/\d+)/.exec(draftDoc.text)?.[1] ?? "";
const short = /\(([^()]*?)\s+[–-]\s+([A-Z]{2,})\)/.exec(draftDoc.text.slice(0, 40_000));
const title = c.title;
const lawName = short ? `${short[1]} (${short[2]})` : title;
log(`${lawName}: ${draft.law.length} sections, ${draft.bundesrat.points.length} Bundesrat points, ${c.statements.length} statements`);

const dir = join(new URL("../.cache/", import.meta.url).pathname, dip);
mkdirSync(dir, { recursive: true });
const store = new Store(dir, new AgentSdkProvider(), new JevJudge(), log);

const part = (list: typeof draft.vorblatt, key: string) => {
  const p = list.find((x) => x.key === key);
  if (!p) throw new Error(`part ${key} missing`);
  return p;
};
const argument = await analyseArgument(store, `${title} (BT-Drucksache ${drs})`, [
  ...["A", "B", "C", "D", "E", "F"].map((k) => ({ key: k, name: "Vorblatt", part: part(draft.vorblatt, k) })),
  ...["I", "II", "III", "VII"].map((k) => ({ key: k, name: "Begründung", part: part(draft.general, k) })),
], draft.general.find((p) => p.key === "VI"));
log(`argument: ${argument.claims.length} claims (${argument.dropped.length} dropped: passage not found)`);

const nkr = await analyseNkr(store, title, draft.nkr, argument.claims);
log(`nkr: ${nkr.findings.length} findings (${nkr.dropped} dropped)`);

const points = await analyseBundesrat(store, title, draft.bundesrat.points, draft.replies);
log(`bundesrat: ${points.length} points`);

const diff = compareLaws(draft.law, passed.law);
const changes = await analyseChanges(store, lawName, diff, report, points, c.statements);
log(`changes: ${changes.sections.reduce((n, s) => n + s.changes.length, 0)} substantive in ${changes.sections.filter((s) => s.changes.length).length} sections`);

const numbers = await analyseNumbers(store, lawName, numberPairs(draft.law, passed.law, diff), changes.sections.flatMap((s) => s.changes));
log(`numbers: ${numbers.numbers.length} key numbers, ${numbers.numbers.filter((k) => k.changed).length} changed (${numbers.dropped} dropped: value not in text)`);

const pressure = await analysePressure(store, `${title} (BT-Drucksache ${drs})`, argument.claims, points, changes.passages);
log(`pressure: ${pressure.reduce((k, p) => k + p.stances.filter((s) => s.stance === "greift_an").length, 0)} attacks, ${pressure.reduce((k, p) => k + p.stances.filter((s) => s.stance === "stuetzt").length, 0)} supports on ${argument.claims.length} claims`);

// The passed law as the section pages show it: every sentence, marked where it changed.
const changeOfUnit = new Map(diff.flatMap((s) => s.changes.filter((ch) => ch.after).map((ch) => [ch.after!, ch.id] as const)));
const law = passed.law.map((s) => ({
  id: s.id,
  title: s.title,
  part: s.part,
  units: s.units.map((u) => ({ loc: u.loc, text: u.text, change: changeOfUnit.get(u) ?? null })),
}));

const hearings = c.docs
  .map((d) => /wortprotokoll_(\d{4})(\d{2})(\d{2})/.exec(d.filename))
  .filter((m): m is RegExpExecArray => !!m)
  .map((m) => `${m[1]}-${m[2]}-${m[3]}`)
  .sort();
const out = (k: string) => c.outcomes.find((o) => o.kind === k);
const timeline = [
  { date: brFirstDoc ? plainDate(brFirstDoc.text.slice(0, 400)) : null, what: "Die Bundesregierung schickt den Entwurf an den Bundesrat", doc: brFirstDoc?.url },
  { date: draft.bundesrat.date, what: `Der Bundesrat nimmt Stellung (${draft.bundesrat.points.length} Punkte)`, doc: brFirstDoc?.url },
  { date: plainDate(draftDoc.text.slice(0, 200)), what: `Der Entwurf geht in den Bundestag (Drucksache ${drs})`, doc: draftDoc.url },
  ...hearings.map((d) => ({ date: d, what: "Öffentliche Anhörung im Ausschuss", doc: c.docs.find((x) => x.filename.includes(d.replace(/-/g, "")))?.url })),
  { date: report.date, what: `Der Ausschuss empfiehlt das Gesetz mit Änderungen`, doc: reportDoc.url },
  { date: passed.date, what: "Der Bundestag beschließt das Gesetz", doc: passedDoc.url },
  { date: brFinal.date, what: "Der Bundesrat lässt das Gesetz passieren", doc: brFinalDoc.url },
  { date: out("verkuendung")?.date ?? null, what: `Verkündet (${out("verkuendung")?.reference ?? ""})`, doc: out("verkuendung")?.url ?? undefined },
  { date: out("inkrafttreten")?.date ?? null, what: "Tritt in Kraft", doc: undefined },
].filter((t) => t.date);

const result = {
  made: new Date().toISOString(),
  dip,
  url: c.url,
  title,
  lawName,
  drs,
  timeline,
  vote: report.vote,
  committee: report.committee,
  vorblatt: draft.vorblatt.map((p) => ({ key: p.key, title: p.title })),
  argument,
  nkr,
  bundesrat: { date: draft.bundesrat.date, session: draft.bundesrat.session, points },
  bundesratFinal: brFinal,
  changes: changes.sections,
  numbers: numbers.numbers,
  pressure,
  law,
  passages: changes.passages,
  statements: c.statements.map((s) => ({ org: s.org, type: s.type, invited: s.invited })),
  documents: c.docs.map((d) => ({ kind: d.kind, filename: d.filename, url: d.url })),
  tally: store.tally,
};
writeFileSync(join(dir, "result.json"), JSON.stringify(result, null, 1));
log(`written ${join(dir, "result.json")}`);
log(`LLM ${store.tally.llmCalls} calls (+${store.tally.llmCached} cached, ${(store.tally.llmMs / 60000).toFixed(1)} min) · Jev ${store.tally.jevCalls} requests (+${store.tally.jevCached} cached, ${store.tally.jevTokens} tokens)`);
process.exit(0);
