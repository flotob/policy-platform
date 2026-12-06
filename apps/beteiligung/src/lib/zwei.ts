/**
 * Editorial mode "zwei" (roadmap R1, Florian 2026-12-06): a new statement, and any change to one, needs two
 * different persons. The first person's release is kept on the node (map_points.zweite_freigabe) and the
 * statement stays where it was; a different person who agrees with the same wording completes it. A second
 * person who changes something makes a new proposal of their own: now the other one has to agree.
 */
import { sql, type Db } from "@policy/db";
import type { NodeFields } from "@policy/pipeline/kern";

import { getDb } from "./db";

export interface PendingSecond {
  // (also read by lib/redaktion.ts: the editors' form shows the pending wording, so a second person agrees to exactly that)
  by: string;
  at: string;
  kind: "freigabe" | "aenderung";
  edits: Partial<NodeFields>;
  /** Set once the second person agreed (kept for the slip and the log). */
  done?: boolean;
  second?: string;
}

const norm = (e: Partial<NodeFields>) =>
  JSON.stringify(
    Object.keys(e)
      .sort()
      .map((k) => [k, (e as Record<string, unknown>)[k] ?? null]),
  );

export type SecondStep =
  | { step: "erste"; message: string }
  | { step: "dieselbe_person"; message: string }
  | { step: "gegenvorschlag"; message: string }
  | { step: "zweite"; first: PendingSecond };

/**
 * One person's release (or change) in mode "zwei": what it means for the node. The caller applies the
 * decision only on "zweite"; every other step leaves the node as it is and records the pending release.
 */
export async function secondStep(
  nodeId: string,
  actor: string,
  kind: PendingSecond["kind"],
  edits: Partial<NodeFields>,
  /** The decision itself (release or edit), run in the same transaction as the second approval. */
  apply: (tx: Db) => Promise<unknown>,
): Promise<SecondStep> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const r = await tx.execute(sql`SELECT zweite_freigabe FROM map_points WHERE id = ${nodeId} FOR UPDATE`);
    const pending = (r.rows[0] as { zweite_freigabe: PendingSecond | null } | undefined)?.zweite_freigabe ?? null;
    const open = pending && !pending.done && pending.kind === kind ? pending : null;
    const mine: PendingSecond = { by: actor, at: new Date().toISOString(), kind, edits };
    if (!open) {
      await tx.execute(sql`UPDATE map_points SET zweite_freigabe = ${JSON.stringify(mine)} WHERE id = ${nodeId}`);
      return { step: "erste", message: "Gespeichert. Jetzt muss eine zweite Person aus der Redaktion zustimmen." };
    }
    if (open.by === actor) return { step: "dieselbe_person", message: "Sie haben schon zugestimmt. Die zweite Freigabe gibt eine andere Person." };
    if (norm(open.edits) !== norm(edits)) {
      await tx.execute(sql`UPDATE map_points SET zweite_freigabe = ${JSON.stringify(mine)} WHERE id = ${nodeId}`);
      return { step: "gegenvorschlag", message: "Sie haben etwas geändert. Das ist jetzt ein neuer Vorschlag: Die andere Person muss ihm zustimmen." };
    }
    // Under the node's lock: the wording both agreed on goes live, and the approval says so — or neither happens.
    await apply(tx as unknown as Db);
    await tx.execute(sql`UPDATE map_points SET zweite_freigabe = ${JSON.stringify({ ...open, done: true, second: actor })} WHERE id = ${nodeId}`);
    return { step: "zweite", first: open };
  });
}
