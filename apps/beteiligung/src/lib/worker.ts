/**
 * The machine's background work, in this server process (started from
 * instrumentation.ts). KERN_WORKERS loops run side by side (default 5: the
 * language model runs on a subscription with a session limit, so a few, not
 * dozens). Two rules keep it safe and fair:
 *   - one job per procedure at a time (the steps of one procedure build on
 *     each other: matching, decisions, derived votes);
 *   - towns take turns: a town with a job running waits behind towns without,
 *     and among those the town served longest ago goes first. One town's long
 *     upload no longer holds up everyone else.
 *
 * Reading runs ahead: a loop with nothing it may claim takes a waiting statement of a busy
 * procedure and does the slow half — the language model reading it (readFile/readShort, stored
 * in `extractions`). Reading does not depend on other statements, so it runs side by side; the
 * sorting-in (is this point known or new?) stays one job at a time per procedure and then finds
 * the reading done. A town uploading thirty statements waits for one reading, not thirty.
 *
 * Jobs survive restarts: a job left "laeuft" by a crashed process is picked
 * up again after STALE_MIN; every step of the core loop is resumable (cached
 * model outputs, stored moves are skipped).
 */

import { sql } from "@policy/db";
import { audit, decomposeFile, decomposeShort, draftLeicht, machineDecides, proposeCampNames, proposeSkeleton, readFile, readShort, syncDerivedVotes, writeAndCheck } from "@policy/pipeline/kern";

import { getResult, setCampNames } from "./auswertung";
import { forgetUnconfirmed, notifyPending } from "./folgen";
import { getReport, namingOf } from "./bericht";
import { getCampaign } from "./campaigns";
import { getDb } from "./db";
import { enqueue, kernCampaign, kernDeps } from "./kern";

const POLL_MS = 3000;
/** Jobs running side by side. */
const WORKERS = Math.max(1, Math.min(8, Number(process.env.KERN_WORKERS ?? 5) || 5));
/**
 * At most this many jobs start per day (each calls the language model):
 * MAX_LLM_JOBS_PER_DAY on a public server, so a flood at door 2 cannot run up
 * the bill. Beyond it, jobs wait. Unset = no limit (local).
 */
const MAX_PER_DAY = Number(process.env.MAX_LLM_JOBS_PER_DAY ?? 0) || Infinity;
const STALE_MIN = 20;
const MAX_ATTEMPTS = 3;

type Row = Record<string, unknown>;

const log = (m: string) => console.log(`[kern] ${m}`);

let capped = false;

/** Jobs being read ahead right now (this process): not claimed until their reading is stored. */
const reading = new Set<string>();
const readingIds = () => JSON.stringify([...reading]);

/** Claims run one after another inside this process, so two loops never take two jobs of one procedure. */
let claiming: Promise<unknown> = Promise.resolve();
function claim(): Promise<Row | null> {
  const next = claiming.then(claimOne, claimOne);
  claiming = next.catch(() => null);
  return next;
}

/**
 * Model work of the last 24 hours: jobs started, and statements read ahead that have not started since (a
 * reading ahead costs the model as much as the job; Codex review 2026-12-09 — it was not counted).
 */
async function usedToday(): Promise<number> {
  const r = await getDb().execute(sql`
    SELECT count(*)::int AS n FROM campaign_jobs
    WHERE started_at > now() - interval '1 day'
       OR ((started_at IS NULL OR started_at <= now() - interval '1 day')
           AND (result->>'gelesen_am')::timestamptz > now() - interval '1 day')`);
  return Number((r.rows[0] as Row).n);
}

async function claimOne(): Promise<Row | null> {
  const db = getDb();
  await db.execute(sql`
    UPDATE campaign_jobs SET state = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'fehler' ELSE 'wartet' END,
      error = COALESCE(error, 'unterbrochen')
    WHERE state = 'laeuft' AND started_at < now() - make_interval(mins => ${STALE_MIN})`);
  if (Number.isFinite(MAX_PER_DAY)) {
    if ((await usedToday()) >= MAX_PER_DAY) {
      if (!capped) log(`daily limit of ${MAX_PER_DAY} jobs reached — waiting`);
      capped = true;
      return null;
    }
    capped = false;
  }
  const r = await db.execute(sql`
    UPDATE campaign_jobs SET state = 'laeuft', attempts = attempts + 1, started_at = now(), error = NULL
    WHERE id = (
      SELECT j.id FROM campaign_jobs j
      WHERE j.state = 'wartet'
        AND NOT EXISTS (SELECT 1 FROM campaign_jobs r WHERE r.campaign_id = j.campaign_id AND r.state = 'laeuft')
        AND j.id::text NOT IN (SELECT jsonb_array_elements_text(${readingIds()}::jsonb))
      ORDER BY
        (SELECT count(*) FROM campaign_jobs r WHERE r.tenant_id = j.tenant_id AND r.state = 'laeuft'),
        (SELECT max(r.started_at) FROM campaign_jobs r WHERE r.tenant_id = j.tenant_id) NULLS FIRST,
        j.created_at, j.kind <> 'skelett'
      FOR UPDATE OF j SKIP LOCKED LIMIT 1)
    RETURNING *`);
  return (r.rows[0] as Row | undefined) ?? null;
}

/** One job, start to finish. Exported for scripts that drain the queue without the server. */
export async function runJob(job: Row): Promise<void> {
  const db = getDb();
  const t = await db.execute(sql`SELECT name FROM tenants WHERE id = ${job.tenant_id as string}`);
  const campaign = await getCampaign(job.tenant_id as string, job.campaign_id as string);
  if (!campaign) throw new Error("Das Verfahren gibt es nicht mehr.");
  const c = kernCampaign(campaign, (t.rows[0] as Row).name as string);
  const deps = await kernDeps(log);
  let result: unknown;
  if (job.kind === "skelett") {
    result = await proposeSkeleton(deps, c);
  } else if (job.kind === "leicht") {
    // T3: drafts in Leichte Sprache for every statement under vote that has none; in machine mode they are released at once.
    const open = await db.execute(sql`
      SELECT id, ord, text FROM map_points
      WHERE consultation_id = ${campaign.consultationId} AND status = 'released' AND rolle IS NOT NULL AND leicht IS NULL ORDER BY ord`);
    const rows = open.rows as Row[];
    let drafted = 0;
    for (let i = 0; i < rows.length; i += 30) {
      const batch = rows.slice(i, i + 30);
      const out = await draftLeicht(deps.llm, batch.map((x) => ({ nr: Number(x.ord), text: x.text as string })), { town: c.context.town, measure: campaign.measure });
      for (const x of batch) {
        const leicht = out.get(Number(x.ord));
        if (!leicht) continue;
        // Only if the wording did not change meanwhile (an edit drops the old version).
        const w = await db.execute(sql`
          UPDATE map_points SET leicht = ${leicht}, leicht_status = ${campaign.params.editorialMode === "ki" ? "frei" : "entwurf"}
          WHERE id = ${x.id as string} AND text = ${x.text as string} AND leicht IS NULL RETURNING id`);
        drafted += w.rows.length;
      }
    }
    result = { drafted };
  } else if (job.kind === "lagernamen") {
    // The machine proposes; the editors confirm. A confirmed naming is never overwritten.
    const saved = await getResult(campaign.id, job.result_id as string);
    if (!saved) throw Object.assign(new Error("Das Ergebnis gibt es nicht mehr."), { fatal: true });
    const proposal = await proposeCampNames(deps.llm, saved.result, campaign.measure);
    // Read again: the editors may have confirmed names while the model was writing — those stay.
    const current = namingOf((await getResult(campaign.id, saved.id))?.campNames);
    await setCampNames(saved.id, current?.confirmedBy ? { ...current, proposal } : { ...proposal, proposal, confirmedBy: null, confirmedAt: null });
    await audit(db, { tenantId: campaign.tenantId, actor: "ki:lagernamen", action: "result.camp_names_proposed", subjectKind: "campaign_result", subjectId: saved.id, payload: proposal });
    result = proposal;
  } else if (job.kind === "bericht") {
    // R2 → R3, once more with the objections if the check fails (writeAndCheck).
    const report = await getReport(campaign.id, job.report_id as string);
    if (!report) throw Object.assign(new Error("Den Bericht gibt es nicht mehr."), { fatal: true });
    if (report.state !== "liste" && report.state !== "durchgefallen") throw Object.assign(new Error("Diese Fassung ist schon geprüft."), { fatal: true });
    const { text, checks } = await writeAndCheck(deps, report.sentences, { town: c.context.town, measure: campaign.measure }, report.feedback ? [`Die Redaktion: ${report.feedback}`] : []);
    const state = checks.passed ? "geprueft" : "durchgefallen";
    // Only if the report is still waiting for its text: withdrawn meanwhile (new camp names, reopened)
    // it stays withdrawn.
    const w = await db.execute(sql`
      UPDATE campaign_reports SET text = ${JSON.stringify(text)}, checks = ${JSON.stringify(checks)}, state = ${state}, updated_at = now()
      WHERE id = ${report.id} AND state IN ('liste', 'durchgefallen') RETURNING id`);
    if (!w.rows.length) throw Object.assign(new Error("Der Bericht wurde inzwischen zurückgezogen."), { fatal: true });
    await audit(db, { tenantId: campaign.tenantId, actor: "ki:bericht", action: `report.${state}`, subjectKind: "campaign_report", subjectId: report.id, payload: { attempts: checks.attempts, rules: checks.rules.length, flagged: checks.reader.filter((x) => !x.pass).length } });
    result = { state, attempts: checks.attempts, paragraphs: text.length };
  } else {
    result =
      job.kind === "kurzaussage" ? await decomposeShort(deps, c, job.submission_id as string) : await decomposeFile(deps, c, job.file_id as string);
    const decided = await machineDecides(deps, c);
    if (c.params.editorialMode === "ki") result = { ...(result as object), machine: decided };
    // T3: what the machine released gets its version in Leichte Sprache.
    if (decided.released && campaign.params.leichteSprache && campaign.state === "offen") await enqueue(campaign.tenantId, campaign.id, "leicht");
    // Automatic attachments and the machine's decisions count as votes of the senders (assumption 3).
    await syncDerivedVotes(db, c.consultationId);
  }
  await db.execute(sql`
    UPDATE campaign_jobs SET state = 'fertig', result = ${JSON.stringify(result)}, finished_at = now()
    WHERE id = ${job.id as string} AND state = 'laeuft' AND attempts = ${Number(job.attempts)}`);
  log(`${job.kind} ${job.id} done`);
}

/**
 * Read one waiting statement ahead (see the top of this file). Only statements of procedures that
 * are busy — any other waiting job a free loop simply claims. Returns false when there is nothing.
 */
async function readAhead(): Promise<boolean> {
  if (capped) return false;
  if (Number.isFinite(MAX_PER_DAY) && (await usedToday()) >= MAX_PER_DAY) return false;
  const db = getDb();
  const r = await db.execute(sql`
    SELECT j.* FROM campaign_jobs j
    WHERE j.state = 'wartet' AND j.kind IN ('zerlegen', 'kurzaussage')
      AND NOT COALESCE((j.result->>'gelesen')::boolean, false) AND NOT COALESCE((j.result->>'lesefehler')::boolean, false)
      AND EXISTS (SELECT 1 FROM campaign_jobs b WHERE b.campaign_id = j.campaign_id AND b.state = 'laeuft')
    ORDER BY j.created_at LIMIT 50`);
  const job = (r.rows as Row[]).find((x) => !reading.has(x.id as string));
  if (!job) return false;
  const id = job.id as string;
  reading.add(id);
  try {
    // Claimed in the meantime? Then its own run reads it.
    const still = await db.execute(sql`SELECT state FROM campaign_jobs WHERE id = ${id}`);
    if ((still.rows[0] as Row | undefined)?.state !== "wartet") return true;
    const t = await db.execute(sql`SELECT name FROM tenants WHERE id = ${job.tenant_id as string}`);
    const campaign = await getCampaign(job.tenant_id as string, job.campaign_id as string);
    if (!campaign) return true;
    const c = kernCampaign(campaign, (t.rows[0] as Row).name as string);
    const deps = await kernDeps(log);
    if (job.kind === "kurzaussage") await readShort(deps, c, job.submission_id as string);
    else await readFile(deps, c, job.file_id as string);
    await db.execute(sql`
      UPDATE campaign_jobs SET result = COALESCE(result, '{}'::jsonb) || jsonb_build_object('gelesen', true, 'gelesen_am', now())
      WHERE id = ${id} AND state = 'wartet'`);
    log(`${job.kind} ${id} read ahead`);
  } catch (e) {
    // Not fatal: the job itself reads again when its turn comes, and reports the error then.
    log(`${job.kind} ${id} could not be read ahead: ${(e as Error).message}`);
    await db.execute(sql`
      UPDATE campaign_jobs SET result = COALESCE(result, '{}'::jsonb) || jsonb_build_object('lesefehler', true, 'gelesen_am', now())
      WHERE id = ${id} AND state = 'wartet'`);
  } finally {
    reading.delete(id);
  }
  return true;
}

async function tick(): Promise<boolean> {
  const job = await claim();
  if (!job) return false;
  // Heartbeat: a long job (a big scan, many windows) is not "stale" while it runs — only a crashed one is.
  const beat = setInterval(() => {
    void getDb()
      .execute(sql`UPDATE campaign_jobs SET started_at = now() WHERE id = ${job.id as string} AND state = 'laeuft' AND attempts = ${Number(job.attempts)}`)
      .catch(() => undefined);
  }, 60_000);
  try {
    await runJob(job);
  } catch (e) {
    const err = e as Error & { fatal?: boolean };
    log(`${job.kind} ${job.id} failed: ${err.message}`);
    // Unreadable files and refused skeletons do not get better by retrying.
    const final = err.fatal || err.name === "UnreadableFile" || /freigegeben/.test(err.message) || Number(job.attempts) >= MAX_ATTEMPTS;
    await getDb().execute(sql`
      UPDATE campaign_jobs SET state = ${final ? "fehler" : "wartet"}, error = ${err.message.slice(0, 500)}, finished_at = ${final ? new Date().toISOString() : null}
      WHERE id = ${job.id as string} AND state = 'laeuft' AND attempts = ${Number(job.attempts)}`);
  } finally {
    clearInterval(beat);
  }
  return true;
}

let running = false;

export function startWorker(): void {
  if (running) return;
  running = true;
  log(`worker started (${WORKERS} side by side)`);
  // Housekeeping, once an hour: e-mail addresses nobody confirmed within seven days are deleted.
  const tidy = () =>
    forgetUnconfirmed()
      .then((n) => (n ? log(`forgot ${n} unconfirmed e-mail address(es)`) : undefined))
      .then(() => notifyPending())
      .then((n) => (n ? log(`sending ${n} news mail(s) that had not gone out`) : undefined))
      .catch((e) => log(`housekeeping: ${(e as Error).message}`));
  setTimeout(tidy, 60_000);
  setInterval(tidy, 60 * 60 * 1000);
  for (let w = 0; w < WORKERS; w++) {
    void (async () => {
      // Staggered, so the loops do not poll in lockstep.
      await new Promise((r) => setTimeout(r, w * 700));
      for (;;) {
        try {
          if (!(await tick()) && !(await readAhead())) await new Promise((r) => setTimeout(r, POLL_MS));
        } catch (e) {
          // The database is away (Docker asleep): wait and try again.
          log(`worker: ${(e as Error).message}`);
          await new Promise((r) => setTimeout(r, POLL_MS * 5));
        }
      }
    })();
  }
}

/** Drain the queue once (scripts, tests). */
export async function drain(): Promise<number> {
  let n = 0;
  while (await tick()) n++;
  return n;
}

