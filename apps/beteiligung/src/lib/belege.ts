/**
 * The evidence register for the editors (roadmap B2): every source the machine read out of the passages —
 * a study, own figures, a comparable case — with each passage that cites it. One source counts once in the
 * evidence balance; only confirmed entries are named in public.
 */
import { sql } from "@policy/db";

import { getDb } from "./db";

type Row = Record<string, unknown>;

export interface Citation {
  moveId: string;
  quote: string;
  sender: string;
  /** The statement the passage belongs to, if released. */
  ord: number | null;
  text: string | null;
  stance: 1 | -1;
}

export interface BelegRow {
  id: string;
  art: "messdaten" | "studie" | "vergleichsfall";
  titel: string;
  herausgeber: string | null;
  jahr: number | null;
  link: string | null;
  status: "vorschlag" | "bestaetigt" | "verworfen";
  decidedBy: string | null;
  citations: Citation[];
}

const isPrivate = (r: Row) => !r.author_org || r.author_type === "privat";

/** The entries of a procedure, proposals first; merged ones are part of the entry they were folded into. */
export async function listBelege(consultationId: string): Promise<BelegRow[]> {
  const db = getDb();
  const entries = (
    await db.execute(sql`
      SELECT id, art, titel, herausgeber, jahr, link, status, decided_by FROM belege
      WHERE consultation_id = ${consultationId} AND merged_into IS NULL
      ORDER BY status = 'vorschlag' DESC, status = 'verworfen', created_at`)
  ).rows as Row[];
  // Merges are flat (actions.ts): an entry is its own top, or the one it was folded into.
  const cites = (
    await db.execute(sql`
      SELECT COALESCE(b.merged_into, b.id) AS top, m.id, m.quote, m.stance, s.author_org, s.author_type, s.door, p.ord, p.text, p.status
      FROM moves m JOIN belege b ON b.id = m.beleg_id JOIN submissions s ON s.id = m.submission_id
      LEFT JOIN map_points p ON p.id = m.map_point_id
      WHERE m.consultation_id = ${consultationId} AND m.state <> 'verworfen' ORDER BY m.created_at`)
  ).rows as Row[];
  const by = new Map<string, Citation[]>();
  for (const c of cites) {
    const list = by.get(c.top as string) ?? [];
    list.push({
      moveId: c.id as string,
      quote: c.quote as string,
      sender: isPrivate(c) ? (c.door === "statement" ? "Eigener Punkt aus der Beteiligung" : "Privatperson") : (c.author_org as string),
      ord: c.status === "released" ? Number(c.ord) : null,
      text: c.status === "released" ? (c.text as string) : null,
      stance: Number(c.stance) === -1 ? -1 : 1,
    });
    by.set(c.top as string, list);
  }
  return entries.map((e) => ({
    id: e.id as string,
    art: e.art as BelegRow["art"],
    titel: e.titel as string,
    herausgeber: (e.herausgeber as string | null) ?? null,
    jahr: e.jahr == null ? null : Number(e.jahr),
    link: (e.link as string | null) ?? null,
    status: e.status as BelegRow["status"],
    decidedBy: (e.decided_by as string | null) ?? null,
    citations: by.get(e.id as string) ?? [],
  }));
}

/** Proposals still waiting for the editors (the tab's badge). */
export async function openBelege(consultationId: string): Promise<number> {
  const r = await getDb().execute(sql`
    SELECT count(*)::int AS n FROM belege WHERE consultation_id = ${consultationId} AND status = 'vorschlag' AND merged_into IS NULL`);
  return Number((r.rows[0] as Row).n);
}

/**
 * A source may be named in public once confirmed and cited by at least one organisation: a private
 * person's own measurements may carry their name in the title ("Messungen von …"). Such sources still
 * count; they are only not named.
 */
export const PUBLIC_SOURCE = sql`(EXISTS (
  SELECT 1 FROM moves pm JOIN belege pb ON pb.id = pm.beleg_id JOIN submissions ps ON ps.id = pm.submission_id
  WHERE COALESCE(pb.merged_into, pb.id) = r.id AND pm.state <> 'verworfen'
    AND ps.author_org IS NOT NULL AND COALESCE(ps.author_type, '') <> 'privat')
  -- The town's own sources (B3) are public by nature.
  OR EXISTS (SELECT 1 FROM map_points pn JOIN belege pb ON pb.id = pn.beleg_id WHERE COALESCE(pb.merged_into, pb.id) = r.id))`;

/** Confirmed sources that may be named, cited by the given statements: for the voting card. */
export async function sourcesOf(nodeIds: string[]): Promise<Map<string, { titel: string; herausgeber: string | null; jahr: number | null; link: string | null }[]>> {
  const out = new Map<string, { titel: string; herausgeber: string | null; jahr: number | null; link: string | null }[]>();
  const ids = nodeIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!ids.length) return out;
  // One array parameter (a list would be expanded into several parameters).
  const list = `{${ids.join(",")}}`;
  const r = await getDb().execute(sql`
    SELECT DISTINCT m.map_point_id, r.titel, r.herausgeber, r.jahr, r.link
    FROM moves m JOIN belege b ON b.id = m.beleg_id JOIN belege r ON r.id = COALESCE(b.merged_into, b.id)
    WHERE m.map_point_id = ANY(${list}::uuid[]) AND m.state = 'verknuepft' AND r.status = 'bestaetigt' AND ${PUBLIC_SOURCE}`);
  for (const x of r.rows as Row[]) {
    const list = out.get(x.map_point_id as string) ?? [];
    list.push({ titel: x.titel as string, herausgeber: (x.herausgeber as string | null) ?? null, jahr: x.jahr == null ? null : Number(x.jahr), link: (x.link as string | null) ?? null });
    out.set(x.map_point_id as string, list);
  }
  return out;
}
