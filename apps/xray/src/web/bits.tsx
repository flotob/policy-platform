import type { WordOp } from "../diff.ts";
import type { Claim } from "../steps/argument.ts";
import { EVIDENCE, REPLY, type Reply } from "../vocab.ts";

export const REPLY_TONE: Record<Reply, string> = {
  zustimmung: "yes",
  teilweise: "part",
  anders: "else",
  pruefung: "wait",
  ablehnung: "no",
  kenntnis: "note",
};

export function ReplyChip({ kind }: { kind: Reply }) {
  return <span className={`chip ${REPLY_TONE[kind]}`}>Regierung: {REPLY[kind]}</span>;
}

export function EvidenceChips({ c }: { c: Claim }) {
  return (
    <>
      <span className={`chip${c.typ === "T" ? "" : " quiet"}`}>{c.typ === "T" ? "Tatsache" : "Wertung"}</span>
      {c.typ === "T" || c.evidence !== "keine" ? <span className={`chip ${c.evidence === "keine" ? "gap" : "film"}`}>{EVIDENCE[c.evidence] ?? c.evidence}</span> : null}
    </>
  );
}

export function Ops({ ops }: { ops: WordOp[] }) {
  return (
    <>
      {ops.map((o, i) => {
        const sp = i ? " " : "";
        if (o.op === "eq") return <span key={i}>{sp}{o.text}</span>;
        if (o.op === "del") return <span key={i}>{sp}<del>{o.text}</del></span>;
        return <span key={i}>{sp}<ins>{o.text}</ins></span>;
      })}
    </>
  );
}

export const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)} …` : s);
