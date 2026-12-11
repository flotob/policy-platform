import Link from "next/link";
import { notFound } from "next/navigation";

import { PlayersChart } from "../../../web/charts.tsx";
import { plural } from "../../../web/bits.tsx";
import { loadResult } from "../../../web/data.ts";
import { players, slug } from "../../../web/derive.ts";

export default async function Players({ params }: { params: Promise<{ dip: string }> }) {
  const { dip } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}`;
  const claim = new Map(r.argument.claims.map((c) => [c.id, c]));
  const sectionOf = (changeId: string) => changeId.split("#")[0]!;
  const ps = players(r).sort((a, b) => b.matched.length - a.matched.length || b.attacks.length - a.attacks.length);

  return (
    <>
      <section className="block">
        <header>
          <h2>Die Beteiligten</h2>
          <p className="lead muted">
            Der Bundesrat, {r.statements.length} schriftliche Stellungnahmen zur Anhörung und der Normenkontrollrat. Für jeden: welche Änderungen des Gesetzes sich mit
            seinen Forderungen decken und welchen Aussagen der Begründung er widerspricht. „Deckt sich“ heißt nicht „hat bewirkt“.
          </p>
        </header>
        <PlayersChart r={r} base={base} />
      </section>
      <section className="cards">
        {ps.map((p) => {
          const bySection = [...new Set(p.matched.map((c) => sectionOf(c.id)))];
          return (
            <article key={p.name} id={encodeURIComponent(p.name)} className="card">
              <h3>{p.name}</h3>
              <p className="small muted">
                {p.full}
                {p.kind === "org" ? (p.invited ? " · zur Anhörung geladen" : " · unaufgefordert eingereicht") : ""}
              </p>
              {p.kind === "nkr" ? (
                <p className="small muted">Prüft die Darstellung von Kosten und Folgen; stellt keine Forderungen an den Gesetzestext.</p>
              ) : (
              <p className="small">
                <b>{plural(p.matched.length, "Änderung", "Änderungen")}</b> wie gefordert
                {bySection.length ? ": " : ""}
                {bySection.map((s, i) => (
                  <span key={s}>{i ? ", " : ""}<Link href={`${base}/paragraf/${slug(s)}`}>{s}</Link></span>
                ))}
              </p>
              )}
              {p.attacks.length ? (
                <div className="small">
                  <b>{p.kind === "nkr" ? "Bezweifelt" : "Bestreitet"} {plural(p.attacks.length, "Aussage", "Aussagen")}:</b>
                  <ul>
                    {p.attacks.map((id) => (
                      <li key={id}><Link href={`${base}/argument#${id}`}>{claim.get(id)?.label}</Link></li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {p.supports.length ? <p className="small muted">Stützt {plural(p.supports.length, "Aussage", "Aussagen")} der Begründung.</p> : null}
            </article>
          );
        })}
      </section>
    </>
  );
}
