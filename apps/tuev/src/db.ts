/**
 * The TÜV's own database (TUEV_DATABASE_URL, locally postgres://…/policy_tuev). Its own variable on purpose:
 * a shell that has streit.bar's DATABASE_URL set can never make the TÜV write into streit.bar's database.
 */

import { execSync } from "node:child_process";

import pg from "pg";

export const TUEV_DATABASE_URL = process.env.TUEV_DATABASE_URL ?? "postgres://policy:policy@localhost:5433/policy_tuev";

/** TUEV_NUR_GEMERKT=1: answer only from what is kept — a rerun to check, which may cost nothing and fetch nothing. */
export const NUR_GEMERKT = process.env.TUEV_NUR_GEMERKT === "1";

export function nichtGemerkt(was: string): never {
  throw new Error(`nicht gemerkt (TUEV_NUR_GEMERKT=1): ${was}`);
}

let pool: pg.Pool | null = null;
export function db(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: TUEV_DATABASE_URL, max: 8 });
  return pool;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = null;
}

export type Art = "llm" | "jev" | "suche";

/** A model answer kept earlier for exactly this request, or null. */
export async function gemerkt<T>(art: Art, schluessel: string): Promise<T | null> {
  const r = await db().query("SELECT antwort FROM antworten WHERE art = $1 AND schluessel = $2", [art, schluessel]);
  return (r.rows[0]?.antwort as T) ?? null;
}

export async function merke(art: Art, schluessel: string, fall: string, label: string | null, anfrage: unknown, antwort: unknown): Promise<void> {
  await db().query(
    "INSERT INTO antworten (art, schluessel, fall, label, anfrage, antwort) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (art, schluessel) DO NOTHING",
    [art, schluessel, fall, label, anfrage === undefined ? null : JSON.stringify(anfrage), JSON.stringify(antwort)],
  );
}

/** A page fetched earlier for this bill, or null. */
export async function seite<T>(fall: string, schluessel: string): Promise<T | null> {
  const r = await db().query("SELECT ergebnis FROM seiten WHERE fall = $1 AND schluessel = $2", [fall, schluessel]);
  return (r.rows[0]?.ergebnis as T) ?? null;
}

export async function merkeSeite(fall: string, schluessel: string, url: string, ok: boolean, abgerufen: string, ergebnis: unknown): Promise<void> {
  await db().query(
    "INSERT INTO seiten (fall, schluessel, url, ok, abgerufen, ergebnis) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (fall, schluessel) DO NOTHING",
    [fall, schluessel, url, ok, abgerufen, JSON.stringify(ergebnis)],
  );
}

function codeStand(): string | null {
  try {
    const head = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    const dirty = execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim() !== "";
    return head + (dirty ? "+" : "");
  } catch {
    return null;
  }
}

/** Stores a finished run (and the bill, if new). Returns the run's id. */
export async function speichereLauf(
  gesetz: { dip: string; drs: string | null; titel: string; url: string | null },
  art: "tuev" | "roentgen",
  begonnen: Date,
  ergebnis: unknown,
): Promise<number> {
  await db().query(
    "INSERT INTO gesetze (dip, drs, titel, url) VALUES ($1, $2, $3, $4) ON CONFLICT (dip) DO UPDATE SET drs = EXCLUDED.drs, titel = EXCLUDED.titel, url = EXCLUDED.url",
    [gesetz.dip, gesetz.drs, gesetz.titel, gesetz.url],
  );
  const r = await db().query("INSERT INTO laeufe (dip, art, begonnen, code, ergebnis) VALUES ($1, $2, $3, $4, $5) RETURNING id", [
    gesetz.dip,
    art,
    begonnen,
    codeStand(),
    JSON.stringify(ergebnis),
  ]);
  return Number(r.rows[0].id);
}

/** The latest run of this kind on a bill, or null. */
export async function letzterLauf<T>(dip: string, art: "tuev" | "roentgen"): Promise<T | null> {
  const r = await db().query("SELECT ergebnis FROM laeufe WHERE dip = $1 AND art = $2 ORDER BY fertig DESC, id DESC LIMIT 1", [dip, art]);
  return (r.rows[0]?.ergebnis as T) ?? null;
}

/** The latest run of this kind on every bill. */
export async function letzteLaeufe<T>(art: "tuev" | "roentgen"): Promise<T[]> {
  const r = await db().query("SELECT DISTINCT ON (dip) ergebnis FROM laeufe WHERE art = $1 ORDER BY dip, fertig DESC, id DESC", [art]);
  return r.rows.map((x) => x.ergebnis as T);
}
