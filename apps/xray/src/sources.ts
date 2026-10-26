/**
 * The official material of one bill, as the harvester exported it from the
 * Bundestag's documentation system (DIP): the Drucksachen of both chambers,
 * the hearing transcripts, the expert statements, and the publication. Read
 * only; nothing here is changed.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface SourceDoc {
  id: string;
  /** e.g. "drucksache:Gesetzentwurf", "drucksache:Beschlussempfehlung und Bericht", "consultation_document" */
  kind: string;
  filename: string;
  url: string;
  text: string;
}

export interface Statement {
  id: string;
  org: string;
  /** EXPERT, NGO, BUSINESS_ASSOCIATION … as the harvester classified the sender */
  type: string;
  filename: string;
  /** "Unangeforderte-Stellungnahme-…" = sent in without an invitation to the hearing */
  invited: boolean;
  text: string;
}

export interface Outcome {
  kind: string;
  reference: string;
  title: string | null;
  date: string | null;
  url: string | null;
}

export interface Case {
  dip: string;
  title: string;
  url: string;
  status: string;
  docs: SourceDoc[];
  statements: Statement[];
  outcomes: Outcome[];
}

/** The harvester's exports, next to the platform folder. */
export const DEFAULT_EXPORT_ROOT = new URL("../../../../harvester/data/export/", import.meta.url).pathname;

const jsonl = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown>);

export function loadCase(dip: string, root = DEFAULT_EXPORT_ROOT): Case {
  const dir = join(root, `dip_${dip}`);
  const c = JSON.parse(readFileSync(join(dir, "consultation.json"), "utf8")) as Record<string, string>;
  const docs = jsonl(join(dir, "documents.jsonl")).map((d) => ({
    id: String(d.source_doc_id),
    kind: String(d.kind),
    filename: String(d.filename),
    url: String(d.source_url ?? ""),
    text: String(d.extracted_text ?? ""),
  }));
  const statements = jsonl(join(dir, "responses.jsonl")).flatMap((r) =>
    ((r.attachments as Record<string, unknown>[] | null) ?? []).map((a, i) => ({
      id: `${String(r.id)}${i ? `-${i}` : ""}`,
      org: String(r.author_org ?? "unbekannt"),
      type: String(r.author_type ?? ""),
      filename: String(a.filename ?? ""),
      invited: !/unangefordert/i.test(String(a.filename ?? "")),
      text: String(a.extracted_text ?? ""),
    })),
  );
  const outcomes = (JSON.parse(readFileSync(join(dir, "outcomes.json"), "utf8")) as Record<string, string | null>[]).map((o) => ({
    kind: String(o.kind),
    reference: String(o.reference ?? ""),
    title: o.title ?? null,
    date: o.adopted_at ?? null,
    url: o.source_url ?? null,
  }));
  return { dip, title: c.title ?? "", url: c.url ?? "", status: c.status ?? "", docs, statements, outcomes };
}

/** The one document of a kind whose file name matches, e.g. the Bundestag print of the government draft. */
export function pickDoc(c: Case, kind: string, filename?: RegExp): SourceDoc {
  const hits = c.docs.filter((d) => d.kind === kind && (!filename || filename.test(d.filename)));
  if (hits.length !== 1) throw new Error(`expected one ${kind} ${filename ?? ""}, found ${hits.length}`);
  return hits[0]!;
}
