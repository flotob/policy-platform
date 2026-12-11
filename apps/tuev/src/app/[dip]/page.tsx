import Link from "next/link";
import { notFound } from "next/navigation";

import { Heatmap, HeatLegend, hottest, PlayersChart, PressureBars, Timeline } from "../../web/charts.tsx";
import { plural } from "../../web/bits.tsx";
import { loadResult } from "../../web/data.ts";
import { findings, heat, slug } from "../../web/derive.ts";

export default async function Overview({ params }: { params: Promise<{ dip: string }> }) {
  const { dip } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}`;
  const rows = heat(r);
  const hot = hottest(rows);
  const changedNumbers = r.numbers.filter((k) => k.changed && k.core);
  const allChanged = r.numbers.filter((k) => k.changed).length;

  return (
    <>
      <section className="block" aria-labelledby="befund">
        <header>
          <h2 id="befund">Befund</h2>
          <p className="lead muted">Gezählt aus den Dokumenten. Jeder Punkt führt zu den Stellen, aus denen er stammt.</p>
        </header>
        <div className="findings">
          {findings(r, base).map((f) => (
            <Link key={f.head} className="finding" href={f.href}>
              <span className="finding-fig">{f.figure}</span>
              <span className="finding-head">{f.head}</span>
              <span className="finding-text">{f.text}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="block" aria-labelledby="brennpunkte">
        <header>
          <h2 id="brennpunkte">Wo gestritten und geändert wurde</h2>
          <p className="lead muted">
            Jede Spalte ist ein Paragraf des Gesetzes, von § 1 bis zu den Anlagen. Die Zeilen zählen, wie oft der Bundesrat ihn angreift, wie oft die
            Stellungnahmen zur Anhörung ihn nennen und wie oft er bis zum Beschluss inhaltlich geändert wurde.
          </p>
        </header>
        <Heatmap rows={rows} base={base} />
        <HeatLegend />
        <div className="hot">
          {hot.map((h) => (
            <Link key={h.id} href={`${base}/paragraf/${h.slug}`}>
              <span className="hot-id">{h.id}</span>
              <span className="hot-title">{h.title}</span>
              <span className="hot-text">
                {[
                  h.points.length ? plural(h.points.length, "Punkt des Bundesrates", "Punkte des Bundesrates") : "",
                  h.passages ? `${plural(h.passages, "Stelle", "Stellen")} in ${plural(h.senders.length, "Stellungnahme", "Stellungnahmen")}` : "",
                  h.changes ? plural(h.changes, "Änderung", "Änderungen") : "nicht geändert",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="block" aria-labelledby="stellschrauben">
        <header>
          <h2 id="stellschrauben">Die Stellschrauben, die sich bewegt haben</h2>
          <p className="lead muted">
            Zahlen, die das Gesetz festlegt, im Entwurf der Regierung und im beschlossenen Gesetz. {allChanged} von {r.numbers.length} haben sich geändert; hier die
            zentralen.
          </p>
        </header>
        <div className="table-scroll">
          <table className="numbers">
            <thead>
              <tr><th>Was</th><th>Entwurf</th><th>Gesetz</th><th>Wo</th></tr>
            </thead>
            <tbody>
              {changedNumbers.map((k) => (
                <tr key={k.id}>
                  <td>{k.label}<div className="who">{k.who}</div></td>
                  <td className="val">{k.draft ? <span className="was">{k.draft}</span> : <span className="none">nicht vorgesehen</span>}</td>
                  <td className="val">{k.passed ? <span className="now">{k.passed}</span> : <span className="none">gestrichen</span>}</td>
                  <td className="sec"><Link href={`${base}/paragraf/${slug(k.section)}`}>{k.section}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Link className="more" href={`${base}/stellschrauben`}>Alle {r.numbers.length} Stellschrauben des Gesetzes</Link>
      </section>

      <div className="split">
        <section className="block" aria-labelledby="druck">
          <header>
            <h2 id="druck">Die Begründung unter Druck</h2>
            <p className="muted">
              Die Aussagen der Regierung, denen am meisten widersprochen wird: vom Bundesrat, in den Stellungnahmen oder vom Normenkontrollrat.
            </p>
          </header>
          <PressureBars r={r} base={base} only={10} />
          <Link className="more" href={`${base}/argument`}>Die ganze Begründung, Schritt für Schritt</Link>
        </section>
        <section className="block" aria-labelledby="beteiligte">
          <header>
            <h2 id="beteiligte">Wer das Gesetz geprägt hat</h2>
            <p className="muted">
              Wie viele der {r.changes.reduce((k, s) => k + s.changes.length, 0)} inhaltlichen Änderungen sich mit einer Forderung decken. Das zeigt, wer was verlangt hat, nicht,
              wer es durchgesetzt hat.
            </p>
          </header>
          <PlayersChart r={r} base={base} />
          <Link className="more" href={`${base}/beteiligte`}>Was jeder Beteiligte wollte</Link>
        </section>
      </div>

      <section className="block" aria-labelledby="weg">
        <header>
          <h2 id="weg">Der Weg durch Bundesrat und Bundestag</h2>
        </header>
        <Timeline items={r.timeline} />
      </section>
    </>
  );
}
