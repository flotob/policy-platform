/**
 * Renders .cache/<dip>/result.json into out/<dip>.html (a page fragment: the
 * Artifact publish wraps it in a document skeleton).
 *   tsx scripts/render.mts --dip 302875
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { render, type Result } from "../src/render.ts";

const i = process.argv.indexOf("--dip");
const dip = i > 0 ? process.argv[i + 1]! : "302875";
const r = JSON.parse(readFileSync(new URL(`../.cache/${dip}/result.json`, import.meta.url), "utf8")) as Result;
const out = new URL("../out/", import.meta.url);
mkdirSync(out, { recursive: true });
const file = new URL(`${dip}.html`, out);
writeFileSync(file, render(r));
console.log(file.pathname);
