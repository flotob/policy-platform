/**
 * Taking part without an account (Gesamtmodell B1, B14): a pseudonymous
 * participant per campaign, known only by the hash of a random cookie
 * token. No name, no e-mail, nothing to log in with. Limits are counted in
 * the database: how many pseudonyms one connection opens, how fast one
 * pseudonym votes, writes or uploads.
 */

import { createHash, randomBytes } from "node:crypto";

import { sql } from "@policy/db";
import { cookies } from "next/headers";

import type { Campaign } from "./campaigns";
import { getDb } from "./db";
import { clientIp } from "./limits";

type Row = Record<string, unknown>;

export const LIMITS = {
  /** New pseudonyms per connection and hour. */
  participantsPerOriginHour: 30,
  votesPerMinute: 90,
  shortPerHour: 6,
  /** Files per day (a statement and a few attachments fit in one go). */
  uploadsPerDay: 5,
  /**
   * Upload attempts per connection, procedure and hour, readable or not: every attempt costs a reading, and a
   * refused file is never stored, so the daily file limit alone never counted them (security review 2026-12-09).
   */
  uploadAttemptsPerHour: 12,
  shortMaxChars: 400,
} as const;

const cookieName = (c: Campaign) => `teilnahme-${c.id.slice(0, 8)}`;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Where a request comes from, salted per campaign — only for counting, never stored in clear. `purpose`
 * gives a separately salted value (e-mail sign-ups use their own, so an address cannot be matched to a
 * participant through the connection it came from).
 */
export async function originHash(c: Campaign, purpose = ""): Promise<string> {
  const ip = await clientIp();
  return hash(`${ip}|${c.id}|${purpose ? `${purpose}|` : ""}${process.env.BETTER_AUTH_SECRET ?? ""}`).slice(0, 32);
}

export interface Participant {
  id: string;
  createdAt: string;
  /** T1: the voluntary details, or that the person declined them; null = not asked yet. */
  angaben?: { stadtteil?: string | null; alter?: string | null; abgelehnt?: boolean } | null;
}

/** The participant of this browser, or null (pages: read-only). */
export async function getParticipant(c: Campaign): Promise<Participant | null> {
  const token = (await cookies()).get(cookieName(c))?.value;
  if (!token) return null;
  const r = await getDb().execute(sql`
    SELECT id, created_at, angaben FROM participants WHERE consultation_id = ${c.consultationId} AND source_ref = ${`tuer:${hash(token)}`}`);
  const p = r.rows[0] as Row | undefined;
  return p ? { id: p.id as string, createdAt: String(p.created_at), angaben: (p.angaben as Participant["angaben"]) ?? null } : null;
}

export class ParticipationError extends Error {}

/** In a server action: this browser's participant, created on first use (with an invitation code where the town asks for one). */
export async function ensureParticipant(
  c: Campaign,
  invite?: string,
  /** A token the page issued with its form: the same form sent twice (two tabs, no script) is one person. */
  fresh?: string,
): Promise<Participant> {
  const existing = await getParticipant(c);
  if (existing) return existing;
  if (c.state !== "offen") throw new ParticipationError("Die Beteiligung ist gerade nicht geöffnet.");
  const db = getDb();
  const origin = await originHash(c);
  const recent = await db.execute(sql`
    SELECT count(*)::int AS n FROM participants
    WHERE consultation_id = ${c.consultationId} AND origin_hash = ${origin} AND created_at > now() - interval '1 hour'`);
  if (Number((recent.rows[0] as Row).n) >= LIMITS.participantsPerOriginHour) {
    throw new ParticipationError("Von diesem Anschluss sind in der letzten Stunde sehr viele Teilnahmen gestartet worden. Bitte versuchen Sie es später noch einmal.");
  }
  const token = fresh && /^[A-Za-z0-9_-]{32}$/.test(fresh) ? fresh : randomBytes(24).toString("base64url");
  const id = await db.transaction(async (tx) => {
    let inviteId: string | null = null;
    let householdId: string | null = null;
    if (c.params.access === "einladung") {
      const code = (invite ?? "").replace(/[\s-]/g, "").toUpperCase();
      const r = await tx.execute(sql`
        SELECT id, kind FROM campaign_invites WHERE campaign_id = ${c.id} AND code_hash = ${hash(code)}
          AND (kind = 'haushalt' OR participant_id IS NULL) FOR UPDATE`);
      const row = r.rows[0] as Row | undefined;
      if (!row) throw new ParticipationError("Diesen Einladungscode kennen wir nicht, oder er wurde schon benutzt.");
      // T2: a household code lets up to householdMax persons in, each confirmed (Codex review: not single-use).
      if (row.kind === "haushalt") {
        const n = await tx.execute(sql`SELECT count(*)::int AS n FROM campaign_invite_uses WHERE invite_id = ${row.id as string}`);
        if (Number((n.rows[0] as Row).n) >= c.params.householdMax) {
          throw new ParticipationError(`Diesen Haushaltscode haben schon ${c.params.householdMax} Personen genutzt.`);
        }
        householdId = row.id as string;
      } else inviteId = row.id as string;
    }
    const p = await tx.execute(sql`
      INSERT INTO participants (tenant_id, consultation_id, source_ref, author_type, language, via, origin_hash)
      VALUES (${c.tenantId}, ${c.consultationId}, ${`tuer:${hash(token)}`}, 'privat', 'de', 'tuer', ${origin})
      ON CONFLICT (consultation_id, source_ref) DO NOTHING RETURNING id, created_at`);
    if (!p.rows.length) {
      // The same form came in twice: the first request made the participant and used the code (Codex review).
      const same = await tx.execute(sql`SELECT id FROM participants WHERE consultation_id = ${c.consultationId} AND source_ref = ${`tuer:${hash(token)}`}`);
      return (same.rows[0] as Row).id as string;
    }
    const pid = (p.rows[0] as Row).id as string;
    if (inviteId) await tx.execute(sql`UPDATE campaign_invites SET participant_id = ${pid}, used_at = now() WHERE id = ${inviteId}`);
    if (householdId) await tx.execute(sql`INSERT INTO campaign_invite_uses (invite_id, participant_id, tenant_id) VALUES (${householdId}, ${pid}, ${c.tenantId})`);
    return pid;
  });
  (await cookies()).set(cookieName(c), token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 180, secure: process.env.NODE_ENV === "production" });
  return { id, createdAt: new Date().toISOString() };
}

/** Count of a participant's recent actions (votes, short statements, uploads) against a limit; `adding` files for an upload. */
export async function within(kind: "vote" | "short" | "upload", participantId: string, adding = 1): Promise<boolean> {
  const db = getDb();
  if (kind === "vote") {
    const r = await db.execute(sql`
      SELECT count(*)::int AS n FROM map_point_votes WHERE participant_id = ${participantId} AND created_at > now() - interval '1 minute'`);
    return Number((r.rows[0] as Row).n) < LIMITS.votesPerMinute;
  }
  if (kind === "short") {
    const r = await db.execute(sql`
      SELECT count(*)::int AS n FROM submissions WHERE participant_id = ${participantId} AND door = 'statement' AND created_at > now() - interval '1 hour'`);
    return Number((r.rows[0] as Row).n) < LIMITS.shortPerHour;
  }
  // Files, not uploads: each one costs the machine a reading. Uploads for an organisation are filed under the
  // organisation's participant ("org:<name>|<uploader>"): they count too.
  const r = await db.execute(sql`
    SELECT count(*)::int AS n FROM campaign_files f JOIN participants x ON x.id = f.participant_id
    WHERE (x.id = ${participantId} OR x.source_ref LIKE ${`org:%|${participantId}`}) AND f.created_at > now() - interval '1 day'`);
  return Number((r.rows[0] as Row).n) + adding <= LIMITS.uploadsPerDay;
}

/** A tracking-slip token: short, unambiguous to read out, unguessable. */
export { trackingToken } from "./tuer2";

/** Invitation codes: printed once, kept only as hashes. */
export function inviteCode(): { code: string; hash: string } {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const raw = [...randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join("");
  return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, hash: hash(raw) };
}

/**
 * An open procedure, a code from a letter (the cross-check by lot): the code joins this browser's
 * pseudonym, once. Nothing else about the person is known — only that they came by letter.
 */
export async function redeemCode(c: Campaign, participantId: string, raw: string): Promise<"ok" | "unbekannt" | "schon" | "voll"> {
  const code = raw.replace(/[\s-]/g, "").toUpperCase();
  if (!code) return "unbekannt";
  // One transaction, the participant locked: two tabs redeeming at once spend at most one code (Codex review).
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM participants WHERE id = ${participantId} FOR UPDATE`);
    const mine = await tx.execute(sql`
      SELECT 1 FROM campaign_invites WHERE campaign_id = ${c.id} AND participant_id = ${participantId}
      UNION ALL SELECT 1 FROM campaign_invite_uses u JOIN campaign_invites i ON i.id = u.invite_id WHERE i.campaign_id = ${c.id} AND u.participant_id = ${participantId}`);
    if (mine.rows.length) return "schon" as const;
    // T2: a household code is used by up to householdMax persons; later ones still vote, only not as confirmed.
    const h = await tx.execute(sql`
      SELECT id FROM campaign_invites WHERE campaign_id = ${c.id} AND code_hash = ${hash(code)} AND kind = 'haushalt' FOR UPDATE`);
    const household = (h.rows[0] as Row | undefined)?.id as string | undefined;
    if (household) {
      const n = await tx.execute(sql`SELECT count(*)::int AS n FROM campaign_invite_uses WHERE invite_id = ${household}`);
      if (Number((n.rows[0] as Row).n) >= c.params.householdMax) return "voll" as const;
      await tx.execute(sql`
        INSERT INTO campaign_invite_uses (invite_id, participant_id, tenant_id) VALUES (${household}, ${participantId}, ${c.tenantId}) ON CONFLICT DO NOTHING`);
      return "ok" as const;
    }
    const r = await tx.execute(sql`
      UPDATE campaign_invites SET participant_id = ${participantId}, used_at = now()
      WHERE campaign_id = ${c.id} AND code_hash = ${hash(code)} AND participant_id IS NULL RETURNING id`);
    return r.rows.length ? ("ok" as const) : ("unbekannt" as const);
  });
}
