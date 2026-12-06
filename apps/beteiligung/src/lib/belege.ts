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
  const cites = (
    await db.execute(sql`
      WITH RECURSIVE root(id, top) AS (
        SELECT id, id FROM belege WHERE consultation_id = ${consultationId} AND merged_into IS NULL
        UNION ALL SELECT b.id, r.top FROM belege b JOIN root r ON b.merged_into = r.id)
      SELECT r.top, m.id, m.quote, m.stance, s.author_org, s.author_type, s.door, p.ord, p.text, p.status
      FROM root r JOIN moves m ON m.beleg_id = r.id JOIN submissions s ON s.id = m.submission_id
      LEFT JOIN map_points p ON p.id = m.map_point_id
      WHERE m.state <> 'verworfen' ORDER BY m.created_at`)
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

/** Confirmed sources cited by the given statements, for the voting card and the tracking slip. */
export async function sourcesOf(nodeIds: string[]): Promise<Map<string, { titel: string; herausgeber: string | null; jahr: number | null; link: string | null }[]>> {
  const out = new Map<string, { titel: string; herausgeber: string | null; jahr: number | null; link: string | null }[]>();
  if (!nodeIds.length) return out;
  const r = await getDb().execute(sql`
    WITH RECURSIVE up(start, id, next) AS (
      SELECT b.id, b.id, b.merged_into FROM belege b WHERE b.id IN (SELECT beleg_id FROM moves WHERE map_point_id = ANY(${nodeIds}::uuid[]) AND beleg_id IS NOT NULL)
      UNION ALL SELECT u.start, b.id, b.merged_into FROM belege b JOIN up u ON b.id = u.next)
    SELECT DISTINCT m.map_point_id, t.titel, t.herausgeber, t.jahr, t.link
    FROM moves m JOIN up u ON u.start = m.beleg_id AND u.next IS NULL JOIN belege t ON t.id = u.id AND t.status = 'bestaetigt'
    WHERE m.map_point_id = ANY(${nodeIds}::uuid[]) AND m.state = 'verknuepft'`);
  for (const x of r.rows as Row[]) {
    const list = out.get(x.map_point_id as string) ?? [];
    list.push({ titel: x.titel as string, herausgeber: (x.herausgeber as string | null) ?? null, jahr: x.jahr == null ? null : Number(x.jahr), link: (x.link as string | null) ?? null });
    out.set(x.map_point_id as string, list);
  }
  return out;
}
