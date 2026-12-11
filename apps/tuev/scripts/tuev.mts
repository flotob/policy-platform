/**
 * One bill through the Gesetzes-TÜV: column 1 (the government), research on the web, checked findings, column 2.
 * Needs only the bill (the harvester's DIP export, which also carries the official papers of the procedure).
 *
 * Usage (from apps/tuev): tsx scripts/tuev.mts --dip 334923 [--bis spalte1|suche|quellen|befunde] [--suchen 2] [--leser 3]
 *   [--stand YYYY-MM-DD: research as of that day, default today]
 * Every answer and every fetched page is kept in the TÜV's database (TUEV_DATABASE_URL, src/db.ts); a rerun asks
 * only what changed. The result is stored as a run (table laeufe); scripts/tuev-text.mts shows it as text.
 */

import { AgentSdkProvider, JevJudge } from "@policy/ki";

import { pool, Store } from "../src/cache.ts";
import { closeDb, speichereLauf } from "../src/db.ts";
import { DEFAULT_EXPORT_ROOT, loadCase } from "../src/sources.ts";
import { cutBill } from "../src/tuev/bill.ts";
import { fetchSource } from "../src/tuev/fetch.ts";
import { findingsIn, type Rejected } from "../src/tuev/findings.ts";
import { researchLane } from "../src/tuev/research.ts";
import { LANES, ROWS } from "../src/tuev/rows.ts";
import type { Finding, Source, TuevResult } from "../src/tuev/types.ts";
import { readGovernment } from "../src/tuev/voice1.ts";
import { checkAgainstBill, checkRow, writeRow } from "../src/tuev/voice2.ts";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dip = arg("dip") ?? "334923";
const bis = arg("bis");
const t0 = Date.now();
const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(5)}s ${m}`);
const fall = `tuev-${dip}`;
const begonnen = new Date();
const store = new Store(fall, new AgentSdkProvider(), new JevJudge(), log);
const stop = async () => {
  await closeDb();
  process.exit(0);
};

const c = loadCase(dip, arg("export") ?? DEFAULT_EXPORT_ROOT);
const billDoc = c.docs.find((d) => d.kind === "drucksache:Gesetzentwurf" && /^\d{7}\.pdf$/.test(d.filename));
if (!billDoc) throw new Error("kein Bundestagsdruck des Gesetzentwurfs im Export");
const bill = cutBill(billDoc.text);
log(`Drs. ${bill.drs}: Vorblatt ${bill.vorblatt.length}, allgemein ${bill.allgemein.length}, besonders ${bill.besonders.length}, NKR ${bill.nkr.length} Zeichen`);
log(`Titel: ${bill.title}`);

const v1 = await readGovernment(store, bill);
for (const r of v1.rows) log(`  ${r.zeile}: ${r.luecke ? "LÜCKE" : r.text}`);
if (v1.dropped.length) log(`  nicht gefundene Zitate: ${v1.dropped.length}`);
if (bis === "spalte1") await stop();

// ——— the search ———
// The research is "as of" this day (it is part of the search request); --stand repeats an earlier run exactly.
const stand = arg("stand") ?? new Date().toISOString().slice(0, 10);
const lanes = await pool(LANES, Number(arg("suchen") ?? 2), async (l) => {
  const r = await researchLane(fall, l, bill, v1, stand);
  log(`[suche] ${l.key}: ${r.queries.length} Suchen, ${r.seen} Treffer, ${r.quellen.length} Quellen gewählt${r.refused.length ? `, ${r.refused.length} nicht aus der Suche → verworfen` : ""}`);
  return r;
});
for (const f of lanes.failed) log(`[suche] FAILED ${f.item.key}: ${f.error}`);
if (bis === "suche") await stop();

const wanted = new Map<string, { url: string; lanes: string[]; warum: string[]; herausgeber: string }>();
for (const l of lanes.results) {
  for (const q of l?.quellen ?? []) {
    const k = q.url.replace(/#.*$/, "").replace(/\/$/, "").toLowerCase();
    const w = wanted.get(k) ?? { url: q.url, lanes: [], warum: [], herausgeber: q.herausgeber };
    w.lanes.push(l!.lane);
    w.warum.push(q.warum);
    wanted.set(k, w);
  }
}
const fetched = await pool([...wanted.values()], 4, async (w) => ({ w, r: await fetchSource(w.url, fall) }));
const sources: Source[] = [];
// The official papers of the procedure, and the Normenkontrollrat's statement printed with the bill.
const official = c.docs.filter((d) => ["drucksache:Stellungnahme", "drucksache:Unterrichtung", "drucksache:Beschlussempfehlung und Bericht", "drucksache:Bericht"].includes(d.kind));
if (bill.nkr) sources.push({ id: "", url: billDoc.url, weg: "amtlich", lanes: [], warum: ["Stellungnahme des Nationalen Normenkontrollrates zum Entwurf"], titel: `Stellungnahme des Nationalen Normenkontrollrates, Drucksache ${bill.drs}, Anlage 2`, herausgeber: "Nationaler Normenkontrollrat", datum: null, fetchedAt: "", sha256: "", text: bill.nkr });
for (const d of official) sources.push({ id: "", url: d.url, weg: "amtlich", lanes: [], warum: [d.kind.replace("drucksache:", "")], titel: `${d.kind.replace("drucksache:", "")} (${d.filename.replace(".pdf", "")})`, herausgeber: "", datum: null, fetchedAt: "", sha256: "", text: d.text });
const seenHash = new Set<string>();
const unread: { url: string; error: string }[] = [];
for (const x of fetched.results) {
  if (!x) continue;
  if (!x.r.ok) {
    unread.push({ url: x.w.url, error: x.r.error });
    continue;
  }
  const d = x.r.doc;
  if (seenHash.has(d.sha256)) continue;
  seenHash.add(d.sha256);
  // The bill itself is column 1, and papers we already hold are not read twice.
  const name = /\/(\d{7}|\d{4}-[\w()-]+)\.pdf$/i.exec(d.finalUrl)?.[1];
  if (name && c.docs.some((k) => k.filename.toLowerCase() === `${name.toLowerCase()}.pdf`)) continue;
  sources.push({ id: "", url: d.finalUrl, weg: "suche", lanes: x.w.lanes, warum: x.w.warum, titel: d.title, herausgeber: x.w.herausgeber, datum: null, fetchedAt: d.fetchedAt, sha256: d.sha256, text: d.text });
}
sources.forEach((s, i) => (s.id = `q${i + 1}`));
log(`[quellen] ${wanted.size} gefunden, ${sources.length} gelesen (davon ${sources.filter((s) => s.weg === "amtlich").length} amtliche Papiere), ${unread.length} nicht lesbar`);
for (const u of unread) log(`  nicht lesbar: ${u.url} (${u.error})`);
if (bis === "quellen") await stop();

// ——— findings ———
const rejected: Rejected[] = [];
const findings: Finding[] = [];
let done = 0;
const read = await pool(sources, Number(arg("leser") ?? 3), async (s) => {
  const r = await findingsIn(store, bill, v1, s, s.weg === "amtlich" || s.text.length > 150_000 ? 90_000 : 40_000);
  log(`[befunde] ${++done}/${sources.length} ${s.id} ${r.meta.herausgeber || s.url}: ${r.findings.length} Befunde, ${r.rejected.length} verworfen`);
  return r;
});
for (const f of read.failed) log(`[befunde] FAILED ${f.item.id} ${f.item.url}: ${f.error}`);
read.results.forEach((r, i) => {
  if (!r) return;
  const s = sources[i]!;
  s.titel = r.meta.titel || s.titel;
  s.herausgeber = r.meta.herausgeber || s.herausgeber;
  s.datum = r.meta.datum || s.datum;
  rejected.push(...r.rejected);
  for (const f of r.findings) findings.push({ ...f, id: `f${findings.length + 1}` });
});
log(`[befunde] ${findings.length} geprüfte Befunde, ${rejected.length} verworfen`);
for (const r of ROWS) log(`  ${r.key}: ${findings.filter((f) => f.zeile === r.key).length}`);
if (bis === "befunde") await stop();

// ——— column 2 ———
const byId = new Map(sources.map((s) => [s.id, s]));
const fById = new Map(findings.map((f) => [f.id, f]));
const rows = await pool(ROWS, 2, async (r) => {
  const row = await writeRow(store, bill, v1, r.key, findings.filter((f) => f.zeile === r.key), byId);
  return checkRow(store, row, fById, byId);
});
if (rows.failed.length) throw new Error(`Spalte 2: ${rows.failed.map((f) => `${f.item.key} (${f.error})`).join(", ")}`);
const voice2 = rows.results.map((r) => r!.row);
const dropped = [...rows.results.flatMap((r) => r!.dropped), ...(await checkAgainstBill(store, bill, voice2))];
const result: TuevResult = {
  drs: bill.drs,
  title: bill.title,
  url: billDoc.url,
  createdAt: new Date().toISOString(),
  stand,
  voice1: v1,
  voice2,
  sources: sources.map(({ text: _, ...s }) => s),
  findings,
  log: { lanes: lanes.results, unread, rejected, dropped, failed: [...lanes.failed.map((f) => f.item.key), ...read.failed.map((f) => f.item.url)], tally: store.tally },
};
const lauf = await speichereLauf({ dip, drs: bill.drs, titel: bill.title, url: billDoc.url }, "tuev", begonnen, result);
for (const r of voice2) {
  log(`\n== ${ROWS.find((x) => x.key === r.zeile)!.titel}`);
  for (const k of r.kern) console.log(`   ${k.art === "befund" ? "" : `[${k.art}] `}${k.satz} (${k.ids.join(", ")})`);
}
log(`fertig (Lauf ${lauf}); ${dropped.length} Sätze in der Schlussprüfung gestrichen oder berichtigt; ${JSON.stringify(store.tally)}`);
await stop();
