"use server";

import { sql } from "@policy/db";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getCampaign } from "@/lib/campaigns";
import { getDb } from "@/lib/db";
import { requireEditor } from "@/lib/session";

/**
 * The editors on the evidence register (B2): confirm an entry (and correct what the machine read), discard it
 * (not a source after all: its passages count as plain claims again), or fold it into another entry for the
 * same source. Every decision is logged. The result counts only what was decided when the participation closes.
 */

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function ctx(id: string) {
  const staff = await requireEditor();
  const campaign = await getCampaign(staff.tenant.id, id);
  if (!campaign) redirect("/verwaltung");
  return { staff, campaign, actor: `user:${staff.user.id}` };
}

async function log(x: Awaited<ReturnType<typeof ctx>>, action: string, belegId: string, payload: unknown) {
  await getDb().execute(sql`
    INSERT INTO audit_log (tenant_id, actor, action, subject_kind, subject_id, payload)
    VALUES (${x.staff.tenant.id}, ${x.actor}, ${action}, 'beleg', ${belegId}, ${JSON.stringify(payload)})`);
}

const back = (id: string, belegId: string) => {
  revalidatePath(`/verwaltung/${id}`, "layout");
  redirect(`/verwaltung/${id}/belege#b-${belegId}`);
};

export async function confirmBeleg(id: string, belegId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const titel = field(form, "titel").slice(0, 200);
  if (titel.length < 3) redirect(`/verwaltung/${id}/belege?fehler=titel#b-${belegId}`);
  const art = ["messdaten", "studie", "vergleichsfall"].includes(field(form, "art")) ? field(form, "art") : null;
  const jahr = /^\d{4}$/.test(field(form, "jahr")) ? Number(field(form, "jahr")) : null;
  const link = /^https?:\/\/\S+$/i.test(field(form, "link")) ? field(form, "link").slice(0, 400) : null;
  const herausgeber = field(form, "herausgeber").slice(0, 160) || null;
  const r = await getDb().execute(sql`
    UPDATE belege SET titel = ${titel}, herausgeber = ${herausgeber}, jahr = ${jahr}, link = ${link}, art = COALESCE(${art}, art),
      status = 'bestaetigt', decided_by = ${x.actor}, decided_at = now()
    WHERE id = ${belegId} AND consultation_id = ${x.campaign.consultationId} AND merged_into IS NULL RETURNING id`);
  if (r.rows.length) await log(x, "beleg.confirm", belegId, { titel, herausgeber, jahr, link, art });
  back(id, belegId);
}

export async function discardBeleg(id: string, belegId: string): Promise<void> {
  const x = await ctx(id);
  const r = await getDb().execute(sql`
    UPDATE belege SET status = 'verworfen', decided_by = ${x.actor}, decided_at = now()
    WHERE id = ${belegId} AND consultation_id = ${x.campaign.consultationId} AND merged_into IS NULL RETURNING id`);
  if (r.rows.length) await log(x, "beleg.discard", belegId, {});
  back(id, belegId);
}

export async function mergeBeleg(id: string, belegId: string, form: FormData): Promise<void> {
  const x = await ctx(id);
  const into = field(form, "into");
  if (!into || into === belegId || !/^[0-9a-f-]{36}$/i.test(into)) back(id, belegId);
  const merged = await getDb().transaction(async (tx) => {
    // One merge at a time per procedure: two editors folding A into B and B into A must not make a loop.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`belege:${x.campaign.consultationId}`}, 0))`);
    // Both live entries of this procedure, checked inside the lock.
    const live = await tx.execute(sql`
      SELECT id FROM belege WHERE id IN (${belegId}, ${into}) AND consultation_id = ${x.campaign.consultationId}
        AND merged_into IS NULL AND status <> 'verworfen'`);
    if (live.rows.length !== 2) return false;
    await tx.execute(sql`
      UPDATE belege SET merged_into = ${into}, decided_by = ${x.actor}, decided_at = now() WHERE id = ${belegId}`);
    // Kept flat: what was folded into the merged entry now points at the new one.
    await tx.execute(sql`UPDATE belege SET merged_into = ${into} WHERE merged_into = ${belegId}`);
    return true;
  });
  if (merged) await log(x, "beleg.merge", belegId, { into });
  back(id, merged ? into : belegId);
}
