/**
 * Renders the latest x-ray run on a bill into out/<dip>.html (a page fragment: the Artifact publish wraps it
 * in a document skeleton).
 *   tsx scripts/render.mts --dip 302875
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { closeDb, letzterLauf } from "../src/db.ts";
import { render, type Result } from "../src/render.ts";

const i = process.argv.indexOf("--dip");
const dip = i > 0 ? process.argv[i + 1]! : "302875";
const r = await letzterLauf<Result>(dip, "roentgen");
await closeDb();
if (!r) throw new Error(`kein Röntgen-Lauf für DIP ${dip} in der Datenbank`);
const out = new URL("../out/", import.meta.url);
mkdirSync(out, { recursive: true });
const file = new URL(`${dip}.html`, out);
writeFileSync(file, render(r));
console.log(file.pathname);
