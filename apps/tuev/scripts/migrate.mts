/** Applies the TÜV's migrations (db/*.sql) that are not applied yet, each in one transaction. Usage: tsx scripts/migrate.mts */
import { readdirSync, readFileSync } from "node:fs";

import { closeDb, db, TUEV_DATABASE_URL } from "../src/db.ts";

const dir = new URL("../db/", import.meta.url);
await db().query("CREATE TABLE IF NOT EXISTS _migrationen (name text PRIMARY KEY, angewandt timestamptz NOT NULL DEFAULT now())");
const done = new Set((await db().query("SELECT name FROM _migrationen")).rows.map((r) => r.name as string));
for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  if (done.has(name)) continue;
  const c = await db().connect();
  try {
    await c.query("BEGIN");
    await c.query(readFileSync(new URL(name, dir), "utf8"));
    await c.query("INSERT INTO _migrationen (name) VALUES ($1)", [name]);
    await c.query("COMMIT");
    console.log(`angewandt: ${name}`);
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
console.log(`Datenbank ${TUEV_DATABASE_URL.replace(/\/\/[^@]*@/, "//")} ist auf dem neuesten Stand.`);
await closeDb();
