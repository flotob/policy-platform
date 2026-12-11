/** The latest TÜV run on a bill as plain Markdown, to read and check. Usage: tsx scripts/tuev-text.mts --dip 334923 [--punkte] [--zitate] */
import { closeDb, letzterLauf } from "../src/db.ts";
import { rowOf } from "../src/tuev/rows.ts";
import type { TuevResult } from "../src/tuev/types.ts";

const i = process.argv.indexOf("--dip");
const dip = i > 0 ? process.argv[i + 1]! : "334923";
const r = await letzterLauf<TuevResult>(dip, "tuev");
await closeDb();
if (!r) throw new Error(`kein TÜV-Lauf für DIP ${dip} in der Datenbank`);
const f = new Map(r.findings.map((x) => [x.id, x]));
const s = new Map(r.sources.map((x) => [x.id, x]));
const name = (id: string) => `${s.get(f.get(id)!.source)!.herausgeber} [${id}/${f.get(id)!.source}]`;
console.log(`# ${r.title} (Drs. ${r.drs})\n\n${r.findings.length} Befunde aus ${new Set(r.findings.map((x) => x.source)).size} Quellen\n`);
for (const row of r.voice2) {
  const v1 = r.voice1.rows.find((x) => x.zeile === row.zeile)!;
  console.log(`\n## ${rowOf(row.zeile).titel}\n\n**Regierung:** ${v1.luecke ? "— Lücke —" : v1.text}\n\n**TÜV:**`);
  for (const k of row.kern) console.log(`- ${k.art === "befund" ? "" : `(${k.art}) `}${k.satz}${k.ids.length ? ` — ${k.ids.map(name).join("; ")}` : ""}`);
  if (process.argv.includes("--punkte")) {
    console.log("\nPunkte:");
    for (const p of row.punkte) {
      console.log(`- [${p.richtung}] **${p.titel}:** ${p.aussage} — ${p.ids.map(name).join("; ")}`);
      if (process.argv.includes("--zitate")) for (const id of p.ids) console.log(`    - ${id} (${f.get(id)!.wer}, ${f.get(id)!.bezug}): „${f.get(id)!.zitat}“\n      ${s.get(f.get(id)!.source)!.url}`);
    }
  }
}
