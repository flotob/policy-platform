/**
 * The overview's figures, all server-rendered: heat map of the law, the
 * argument under pressure (diverging bars), the players, the timeline to
 * scale. Every value a hover shows also stands on the drill-down page.
 */

import type { ReactNode } from "react";

import type { Result } from "../result.ts";
import { STEPS } from "../vocab.ts";
import { claimPressure, de, heatScore, players, stepOrder, type SectionHeat } from "./derive.ts";

const level = (n: number) => (n <= 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4);
const colLabel = (id: string) => id.replace(/^§\s*/, "").replace(/^Anlage\s+/, "A");

export function Heatmap({ rows, base }: { rows: SectionHeat[]; base: string }) {
  const lanes: { key: string; label: string; value: (h: SectionHeat) => number; unit: [string, string] }[] = [
    { key: "br", label: "Bundesrat", value: (h) => h.points.length, unit: ["Punkt", "Punkte"] },
    { key: "sv", label: "Stellungnahmen", value: (h) => h.passages, unit: ["Stelle", "Stellen"] },
    { key: "ch", label: "Änderungen", value: (h) => h.changes, unit: ["Änderung", "Änderungen"] },
  ];
  // Group headers: one per part of the law (Teil 1, Teil 2 · Abschnitt 4 …), spanning its columns.
  const groups: { name: string; from: number; span: number }[] = [];
  rows.forEach((r, i) => {
    const name = r.part.split(" · ")[0] ?? "";
    const last = groups.at(-1);
    if (last && last.name === name) last.span++;
    else groups.push({ name, from: i, span: 1 });
  });
  const starts = new Set(groups.map((g) => g.from).filter((i) => i > 0));
  const tip = (h: SectionHeat) =>
    `${h.id} ${h.title}\nBundesrat: ${h.points.length ? `Punkt ${h.points.join(", ")}` : "kein Punkt"}\nStellungnahmen: ${h.passages} Stellen${h.senders.length ? ` (${h.senders.length} Absender)` : ""}\nÄnderungen bis zum Beschluss: ${h.changes}`;
  return (
    <div className="heat-scroll">
      <div className="heat" style={{ gridTemplateColumns: `7.5rem repeat(${rows.length}, minmax(0, 1fr))` }} role="table" aria-label="Wo im Gesetz gestritten und geändert wurde">
        <span />
        {groups.map((g) => (
          <span key={g.from} className="parthead" style={{ gridColumn: `${g.from + 2} / span ${g.span}`, marginLeft: g.from > 0 ? 5 : 0 }} title={g.name}>
            {g.name.replace("Anlagen", "Anl.")}
          </span>
        ))}
        <span />
        {rows.map((h, i) => (
          <a key={h.id} href={`${base}/paragraf/${h.slug}`} className={`colhead${starts.has(i) ? " sep" : ""}`} title={`${h.id} ${h.title}`}>
            {colLabel(h.id)}
          </a>
        ))}
        {lanes.map((lane) => (
          <Lane key={lane.key} label={lane.label}>
            {rows.map((h, i) => {
              const v = lane.value(h);
              return (
                <a
                  key={h.id}
                  href={`${base}/paragraf/${h.slug}`}
                  className={`cell l${level(v)}${v ? "" : " zero"}${starts.has(i) ? " sep" : ""}`}
                  data-tip={tip(h)}
                  aria-label={`${h.id}: ${v} ${v === 1 ? lane.unit[0] : lane.unit[1]} (${lane.label})`}
                >
                  {v}
                </a>
              );
            })}
          </Lane>
        ))}
      </div>
    </div>
  );
}

function Lane({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="lane">{label}</span>
      {children}
    </>
  );
}

export function HeatLegend() {
  return (
    <p className="heat-legend">
      <span>Anzahl je Paragraf:</span>
      <span><i style={{ background: "var(--heat-1)" }} />1</span>
      <span><i style={{ background: "var(--heat-2)" }} />2–3</span>
      <span><i style={{ background: "var(--heat-3)" }} />4–6</span>
      <span><i style={{ background: "var(--heat-4)" }} />7 und mehr</span>
    </p>
  );
}

export function hottest(rows: SectionHeat[], k = 4): SectionHeat[] {
  return [...rows].sort((a, b) => heatScore(b) - heatScore(a)).slice(0, k);
}

/** Per claim: how many dispute it (left, incl. the Normenkontrollrat) and how many back it (right). */
export function PressureBars({ r, base, only }: { r: Result; base: string; only?: number }) {
  let rows = claimPressure(r).map((x) => ({ ...x, against: x.attackers.length + (x.nkr ? 1 : 0), pro: x.supporters.length }));
  if (only) rows = [...rows].sort((a, b) => b.against - a.against || b.pro - a.pro).slice(0, only).filter((x) => x.against);
  const max = Math.max(1, ...rows.map((x) => Math.max(x.against, x.pro)));
  const pct = (v: number) => `${(v / max) * 100}%`;
  const body = (list: typeof rows) =>
    list.map((x) => {
      const against = [...x.attackers, ...(x.nkr ? ["Normenkontrollrat"] : [])];
      return (
        <a key={x.claim.id} className="bar-row" href={`${base}/argument#${x.claim.id}`} data-tip={`${x.claim.label}\nWiderspruch: ${against.join(", ") || "niemand"}\nZustimmung: ${x.supporters.join(", ") || "niemand"}`}>
          <span className="bar-label">{x.claim.label}</span>
          <span className="bar-left">
            {x.against ? <span className="bar-num">{x.against}</span> : null}
            <span className="bar" style={{ width: pct(x.against) }} />
          </span>
          <span className="bar-right">
            <span className="bar" style={{ width: pct(x.pro) }} />
            {x.pro ? <span className="bar-num">{x.pro}</span> : null}
          </span>
        </a>
      );
    });
  return (
    <div className="bars" role="figure" aria-label="Widerspruch und Zustimmung je Aussage der Begründung">
      <p className="legend">
        <span><i className="swatch" style={{ background: "var(--no)" }} />bestreiten</span>
        <span><i className="swatch" style={{ background: "var(--film)" }} />stützen</span>
        <span>Anzahl der Beteiligten je Aussage</span>
      </p>
      {only
        ? body(rows)
        : stepOrder.map((s) => {
            const list = rows.filter((x) => x.claim.schritt === s);
            return list.length ? (
              <div key={s} className="bars">
                <span className="bar-group">{STEPS[s]}</span>
                {body(list)}
              </div>
            ) : null;
          })}
    </div>
  );
}

export function PlayersChart({ r, base }: { r: Result; base: string }) {
  const ps = players(r)
    .filter((p) => p.kind !== "nkr")
    .sort((a, b) => b.matched.length - a.matched.length || b.attacks.length - a.attacks.length);
  const max = Math.max(1, ...ps.map((p) => p.matched.length));
  return (
    <div className="bars players" role="figure" aria-label="Änderungen, die sich mit Forderungen decken, je Beteiligtem">
      <div className="bar-row" style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
        <span />
        <span>Änderungen wie gefordert</span>
        <span className="side">bestreitet Aussagen</span>
      </div>
      {ps.map((p) => (
        <a key={p.name} className="bar-row" href={`${base}/beteiligte#${encodeURIComponent(p.name)}`} data-tip={`${p.full}${p.invited ? "" : " (unaufgefordert eingereicht)"}\n${p.matched.length} Änderungen decken sich mit Forderungen\nbestreitet ${p.attacks.length}, stützt ${p.supports.length} Aussagen der Begründung`}>
          <span className="bar-label">{p.name}</span>
          <span className="bar-right">
            <span className="bar" style={{ width: `${(p.matched.length / max) * 100}%` }} />
            <span className="bar-num">{p.matched.length}</span>
          </span>
          <span className="side">{p.attacks.length || "–"}</span>
        </a>
      ))}
    </div>
  );
}

const SHORT: [RegExp, string][] = [
  [/schickt den Entwurf an den Bundesrat/, "Entwurf an Bundesrat"],
  [/Bundesrat nimmt Stellung/, "Stellungnahme Bundesrat"],
  [/geht in den Bundestag/, "Entwurf im Bundestag"],
  [/Anhörung/, "Anhörung"],
  [/Ausschuss empfiehlt/, "Ausschuss"],
  [/Bundestag beschließt/, "Bundestag beschließt"],
  [/Bundesrat lässt/, "Bundesrat billigt"],
  [/Verkündet/, "Verkündet"],
  [/Tritt in Kraft/, "In Kraft"],
];

/** The procedure to scale: how long each stage took is part of the picture. */
export function Timeline({ items }: { items: { date: string; what: string; doc?: string }[] }) {
  const t = (d: string) => new Date(`${d}T00:00:00Z`).getTime();
  const pts = items.filter((i) => i.date).sort((a, b) => t(a.date) - t(b.date));
  if (pts.length < 2) return null;
  const W = 900;
  const x0 = 40;
  const x1 = W - 60;
  const lo = t(pts[0]!.date);
  const hi = t(pts.at(-1)!.date);
  const x = (d: string) => x0 + ((t(d) - lo) / (hi - lo)) * (x1 - x0);
  const label = (w: string) => SHORT.find(([re]) => re.test(w))?.[1] ?? w;
  // Labels on up to four rows; a label goes to the first row where it does not touch its left neighbour.
  const rowsEnd: number[] = [];
  const placed = pts.map((p) => {
    const px = x(p.date);
    const width = Math.max(label(p.what).length, 10) * 6.2 + 8;
    // Near the right edge the label hangs to the left of its dot.
    const end = px + width > W;
    const left = end ? px - width : px;
    let row = rowsEnd.findIndex((e) => e < left - 2);
    if (row < 0) row = rowsEnd.length;
    rowsEnd[row] = end ? px + 4 : px + width;
    return { p, px, row, end };
  });
  const months: { d: string; label: string }[] = [];
  const start = new Date(lo);
  for (let m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)); m.getTime() <= hi; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
    months.push({ d: m.toISOString().slice(0, 10), label: m.toLocaleDateString("de-DE", { month: "short", year: m.getUTCMonth() === 0 ? "numeric" : undefined, timeZone: "UTC" }) });
  }
  const H = 40 + rowsEnd.length * 30;
  const days = Math.round((hi - lo) / 86_400_000);
  return (
    <figure className="timeline" style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Verfahren über ${days} Tage`}>
        <line className="tl-axis" x1={x0} x2={x1} y1={20} y2={20} />
        {months.map((m) => (
          <g key={m.d}>
            <line className="tl-axis" x1={x(m.d)} x2={x(m.d)} y1={16} y2={24} />
            <text className="tl-month" x={x(m.d)} y={11} textAnchor="middle">{m.label}</text>
          </g>
        ))}
        {placed.map(({ p, px, row, end }) => {
          const y = 48 + row * 30;
          const anchor = end ? "end" : "start";
          return (
            <g key={`${p.date}${p.what}`}>
              <line className="tl-stem" x1={px} x2={px} y1={20} y2={y - 10} />
              <circle className="tl-dot" cx={px} cy={20} r={5} />
              <text className="tl-date" x={px} y={y} textAnchor={anchor}>{de(p.date)}</text>
              <text x={px} y={y + 13} textAnchor={anchor}>{label(p.what)}</text>
            </g>
          );
        })}
      </svg>
      <ol className="timeline-list">
        {pts.map((p) => (
          <li key={`${p.date}${p.what}`}><time dateTime={p.date}>{de(p.date)}</time>{p.what}</li>
        ))}
      </ol>
      <figcaption className="small muted" style={{ marginTop: "0.5rem" }}>
        Vom ersten Termin bis zum Inkrafttreten: {days} Tage.
      </figcaption>
    </figure>
  );
}
