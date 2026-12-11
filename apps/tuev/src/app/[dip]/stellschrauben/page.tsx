import Link from "next/link";
import { notFound } from "next/navigation";

import { NUMBER_KINDS } from "../../../vocab.ts";
import { loadResult } from "../../../web/data.ts";
import { shortName, slug } from "../../../web/derive.ts";

export default async function Numbers({ params, searchParams }: { params: Promise<{ dip: string }>; searchParams: Promise<{ alle?: string }> }) {
  const { dip } = await params;
  const all = (await searchParams).alle === "ja";
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}`;
  const demandsOf = new Map(r.changes.flatMap((s) => s.changes).map((c) => [c.id, [...new Set(c.demands.map((d) => shortName(d.from)))]]));
  const shown = r.numbers.filter((k) => all || k.changed || k.core);
  const sections = [...new Set(shown.map((k) => k.section))];
  const changed = r.numbers.filter((k) => k.changed).length;

  return (
    <section className="block">
      <header>
        <h2>Die Stellschrauben</h2>
        <p className="lead muted">
          Die Zahlen, die das Gesetz festlegt: Anteile, Fristen, Schwellen, Obergrenzen, Dauern. Links der Entwurf der Regierung, rechts das beschlossene Gesetz. {changed} von{" "}
          {r.numbers.length} haben sich bis zum Beschluss geändert.
        </p>
      </header>
      <div className="filter">
        <Link className="chip" href={`${base}/stellschrauben`} aria-current={!all ? "true" : undefined}>zentrale und geänderte ({r.numbers.filter((k) => k.changed || k.core).length})</Link>
        <Link className="chip" href={`${base}/stellschrauben?alle=ja`} aria-current={all ? "true" : undefined}>alle ({r.numbers.length})</Link>
      </div>
      <div className="table-scroll">
        <table className="numbers">
          <thead>
            <tr><th>Was</th><th>Art</th><th>Entwurf</th><th>Gesetz</th><th>Gefordert von</th></tr>
          </thead>
          {sections.map((s) => (
            <tbody key={s}>
              <tr>
                <td colSpan={5} style={{ paddingTop: "1rem" }}>
                  <Link href={`${base}/paragraf/${slug(s)}`}><b>{s}</b> {r.law.find((x) => x.id === s)?.title}</Link>
                </td>
              </tr>
              {shown.filter((k) => k.section === s).map((k) => (
                <tr key={k.id}>
                  <td>{k.label}<div className="who">{k.who}</div></td>
                  <td className="who">{NUMBER_KINDS[k.kind]}</td>
                  <td className="val">{k.changed ? (k.draft ? <span className="was">{k.draft}</span> : <span className="none">nicht vorgesehen</span>) : <span className="none">gleich</span>}</td>
                  <td className="val">{k.passed ? <span className={k.changed ? "now" : ""}>{k.passed}</span> : <span className="none">gestrichen</span>}</td>
                  <td className="who">{k.changed && k.changeId ? (demandsOf.get(k.changeId) ?? []).join(", ") || "–" : ""}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
