/**
 * Catch-up for a procedure read before December 2026 (packages/pipeline/src/kern/nachtrag.ts): step,
 * question and label against Stephan's model, the sources behind evidence for the register, and the
 * town's passages and sources. Statements, quotes and votes stay. Without --apply it only shows.
 *
 * Usage (from apps/beteiligung): set -a && source .env.local && set +a &&
 *   tsx scripts/nachtrag-v12.mts --verfahren <slug> [--gemeinde musterstadt] [--nur modell,belege,stadt]
 *     [--apply] [--als <actor>] [--stadt-bestaetigen]
 * --als: who decides in a procedure the editors run (e.g. "demo"); in machine mode the machine does.
 *   It also confirms the sources organisations cited (in machine mode the machine confirms those).
 * --stadt-bestaetigen: confirm the town's own sources too (needs --als: a person confirms those, B3).
 */
import { sql } from "@policy/db";
import { backfillSources, backfillTown, confirmSources, recheckModel } from "@policy/pipeline/kern";

import { getCampaign } from "../src/lib/campaigns.ts";
import { getDb } from "../src/lib/db.ts";
import { kernCampaign, kernDeps } from "../src/lib/kern.ts";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const has = (k: string) => process.argv.includes(`--${k}`);
const gemeinde = arg("gemeinde") ?? "musterstadt";
const verfahren = arg("verfahren");
if (!verfahren) throw new Error("--verfahren <slug> fehlt");
const apply = has("apply");
const nur = new Set((arg("nur") ?? "modell,belege,stadt").split(","));
const als = arg("als");
if (has("stadt-bestaetigen") && !als) throw new Error("--stadt-bestaetigen braucht --als: die Quellen der Stadt bestätigt eine Person");

const db = getDb();
const [x] = (
  await db.execute(sql`
    SELECT c.id, c.tenant_id, t.name FROM campaigns c JOIN tenants t ON t.id = c.tenant_id WHERE t.slug = ${gemeinde} AND c.slug = ${verfahren}`)
).rows as Record<string, unknown>[];
if (!x) throw new Error(`kein Verfahren ${gemeinde}/${verfahren}`);
const campaign = (await getCampaign(x.tenant_id as string, x.id as string))!;
const busy = await db.execute(sql`SELECT 1 FROM campaign_jobs WHERE campaign_id = ${campaign.id} AND state IN ('wartet', 'laeuft')`);
if (busy.rows.length) throw new Error("Die Maschine arbeitet noch an diesem Verfahren — warten, bis ihre Aufträge fertig sind.");
const c = kernCampaign(campaign, x.name as string);
const machine = c.params.editorialMode === "ki";
const actor = machine ? "ki:nachtrag" : als;
if (apply && nur.has("modell") && !actor) throw new Error("Hier entscheidet die Redaktion: --als <actor> angeben");
const deps = await kernDeps((m) => console.log(`  ${m}`));
const t0 = Date.now();
const took = () => `${Math.round((Date.now() - t0) / 1000)} s`;
console.log(`${gemeinde}/${verfahren} (${campaign.state}, Modus ${c.params.editorialMode})${apply ? "" : " — nur ansehen, nichts wird geschrieben"}`);

if (nur.has("modell")) {
  const r = await recheckModel(deps, c, { apply, actor: actor ?? "-" });
  console.log(`\nMODELL: ${r.checked} Aussagen geprüft, ${r.changes.length} ${apply ? "geändert" : "zu ändern"} (${took()})`);
  for (const ch of r.changes) {
    const b = ch.before;
    const a = ch.after;
    console.log(`  A${ch.nr} ${b.schritt}/${b.frage}/${b.typ} → ${a.schritt}/${a.frage}/${a.typ}  ${ch.text.slice(0, 90)}`);
    console.log(`      ${ch.begruendung}`);
  }
  for (const s of r.skipped) console.log(`  übersprungen: ${s}`);
}

if (nur.has("belege")) {
  const r = await backfillSources(deps, c, { apply });
  const named = r.found.filter((f) => f.quelle);
  console.log(`\nBELEGE: ${r.passages} Stellen mit Beleg ohne Eintrag, ${named.length} mit erkennbarer Quelle (${took()})`);
  for (const f of r.found) {
    const q = f.quelle ? `${f.quelle.titel}${f.quelle.herausgeber ? `, ${f.quelle.herausgeber}` : ""}${f.quelle.jahr ? `, ${f.quelle.jahr}` : ""}` : "— keine Quelle genannt";
    console.log(`  [${f.beleg}] ${f.sender}: ${q}`);
  }
}

if (nur.has("stadt")) {
  const r = await backfillTown(deps, c, { apply });
  console.log(`\nSTADT: ${r.premises} Aussagen der Stadt ohne Fundstelle; Unterlagen gelesen: ${r.documents.join(", ") || "keine"} (${took()})`);
  for (const f of r.found) console.log(`  A${f.nr} ${f.stelle ? `Fundstelle in ${f.datei ?? "der Begründung"}` : "keine Fundstelle"}${f.quelle ? ` · Quelle ${f.quelle}` : ""}  ${f.text.slice(0, 70)}`);
}

if (apply && (nur.has("belege") || nur.has("stadt"))) {
  const by = als ?? (machine ? "ki:nachtrag" : null);
  if (by) {
    const n = await confirmSources(db, c, { actor: by, town: has("stadt-bestaetigen") });
    console.log(`\n${n} Einträge im Register bestätigt (von ${by})`);
  } else console.log(`\nDie Einträge warten auf die Redaktion (Reiter „Belege“).`);
  const reg = await db.execute(sql`
    SELECT status, created_by, count(*)::int AS n FROM belege WHERE consultation_id = ${c.consultationId} AND merged_into IS NULL GROUP BY 1, 2 ORDER BY 1, 2`);
  console.log(`Register jetzt: ${(reg.rows as { status: string; created_by: string; n: number }[]).map((r) => `${r.n} ${r.status} (${r.created_by})`).join(", ") || "leer"}`);
}
console.log(`\nfertig (${took()})`);
process.exit(0);
