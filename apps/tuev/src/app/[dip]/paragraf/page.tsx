import Link from "next/link";
import { notFound } from "next/navigation";

import { Heatmap, HeatLegend } from "../../../web/charts.tsx";
import { loadResult } from "../../../web/data.ts";
import { heat } from "../../../web/derive.ts";

export default async function Sections({ params }: { params: Promise<{ dip: string }> }) {
  const { dip } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}`;
  const rows = heat(r);
  const parts = [...new Set(rows.map((h) => h.part))];
  return (
    <section className="block">
      <header>
        <h2>Die Paragrafen</h2>
        <p className="lead muted">Das beschlossene Gesetz, Paragraf für Paragraf, mit allem, was dazu gesagt und geändert wurde.</p>
      </header>
      <Heatmap rows={rows} base={base} />
      <HeatLegend />
      {parts.map((part) => (
        <div key={part} className="block" style={{ gap: "0.25rem" }}>
          <h3 className="step-title">{part}</h3>
          <ul className="rows">
            {rows
              .filter((h) => h.part === part)
              .map((h) => (
                <li key={h.id} className="row" style={{ padding: "0.5rem 0" }}>
                  <div className="row-head">
                    <Link className="row-title" href={`${base}/paragraf/${h.slug}`}>{h.id} {h.title}</Link>
                    <span className="small muted">
                      {[h.points.length && `Bundesrat ${h.points.length}`, h.passages && `Stellungnahmen ${h.passages}`, h.changes && `geändert ${h.changes}`].filter(Boolean).join(" · ") || "ohne Streit, unverändert"}
                    </span>
                  </div>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
