import { sql } from "@policy/db";

import { getPublicCampaign } from "@/lib/campaigns";
import { getDb } from "@/lib/db";

/**
 * A document of the town that it marked public (B1): the draft, a report, a plan. Only files of the roles
 * "entwurf" and "unterlage" with oeffentlich set, of a procedure the public may see. Statements never leave
 * this way.
 */
const SAFE = new Set(["application/pdf", "text/plain", "image/png", "image/jpeg", "image/webp", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);

export async function GET(_req: Request, { params }: { params: Promise<{ gemeinde: string; verfahren: string; id: string }> }) {
  const { gemeinde, verfahren, id } = await params;
  const c = await getPublicCampaign(gemeinde, verfahren);
  if (!c || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("Nicht gefunden", { status: 404 });
  const r = await getDb().execute(sql`
    SELECT filename, mime, content FROM campaign_files
    WHERE id = ${id} AND campaign_id = ${c.id} AND oeffentlich AND role IN ('entwurf', 'unterlage')`);
  const f = r.rows[0] as { filename: string; mime: string | null; content: Buffer } | undefined;
  if (!f) return new Response("Nicht gefunden", { status: 404 });
  // Shown in the browser only when it is a kind a browser shows safely; anything else is a download.
  const type = f.mime && SAFE.has(f.mime) ? f.mime : "application/octet-stream";
  const inline = type === "application/pdf" || type.startsWith("image/") || type === "text/plain";
  const name = f.filename.replace(/["\\\r\n]/g, "_");
  return new Response(new Uint8Array(f.content), {
    headers: {
      "content-type": type === "text/plain" ? "text/plain; charset=utf-8" : type,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
      "x-content-type-options": "nosniff",
      // A PDF needs the browser's viewer; everything else is shown without running anything.
      ...(type === "application/pdf" ? {} : { "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" }),
      // Withdrawn means withdrawn at once, and a staff preview is never kept by a shared cache.
      "cache-control": "private, no-store",
    },
  });
}
