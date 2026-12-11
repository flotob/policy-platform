import Link from "next/link";
import { notFound } from "next/navigation";

import { clip, Ops, plural, ReplyChip } from "../../../../web/bits.tsx";
import { loadResult } from "../../../../web/data.ts";
import { adoptedPoints, heat, shortName, slug, unslug } from "../../../../web/derive.ts";

export default async function Section({ params }: { params: Promise<{ dip: string; id: string }> }) {
  const { dip, id } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const sid = unslug(decodeURIComponent(id));
  const idx = r.law.findIndex((s) => s.id === sid);
  const sec = r.law[idx];
  if (!sec) notFound();
  const base = `/${dip}`;
  const h = heat(r)[idx]!;
  const summary = r.changes.find((s) => s.id === sid);
  const changeById = new Map((summary?.changes ?? []).map((c) => [c.id, c]));
  const struck = (summary?.changes ?? []).filter((c) => c.kind === "gestrichen");
  const points = r.bundesrat.points.filter((p) => p.sections.includes(sid));
  const adopted = adoptedPoints(r);
  const numbers = r.numbers.filter((k) => k.section === sid);
  const passages = r.passages.filter((p) => p.sections.includes(sid));
  const bySender = new Map<string, typeof passages>();
  for (const p of passages) bySender.set(p.org, [...(bySender.get(p.org) ?? []), p]);
  const who = [...new Set((summary?.changes ?? []).flatMap((c) => c.demands.map((d) => shortName(d.from))))];
  const prev = r.law[idx - 1];
  const next = r.law[idx + 1];

  return (
    <article className="block narrow" style={{ maxWidth: "52rem" }}>
      <header>
        <p className="kicker">{sec.part}</p>
        <h2>{sec.id} {sec.title}</h2>
        <p className="stats">
          <span><b>{h.points.length}</b> {h.points.length === 1 ? "Punkt" : "Punkte"} des Bundesrates</span>
          <span><b>{h.passages}</b> Stellen in {plural(h.senders.length, "Stellungnahme", "Stellungnahmen")}</span>
          <span><b>{h.changes}</b> inhaltliche {h.changes === 1 ? "Änderung" : "Änderungen"}</span>
          {summary?.editorial ? <span><b>{summary.editorial}</b> redaktionelle</span> : null}
        </p>
      </header>

      {summary?.was ? (
        <section className="block">
          <h3>Was sich bis zum Beschluss geändert hat</h3>
          <p className="row-text">{summary.was}</p>
          {who.length ? <p className="small muted">Gefordert hatten das, ganz oder teilweise: {who.join(", ")}.</p> : null}
          {summary.titleBefore ? <p className="small muted">Überschrift im Entwurf: „{summary.titleBefore}“</p> : null}
        </section>
      ) : null}

      {numbers.length ? (
        <section className="block">
          <h3>Stellschrauben in diesem Paragrafen</h3>
          <div className="table-scroll">
            <table className="numbers">
              <tbody>
                {numbers.map((k) => (
                  <tr key={k.id}>
                    <td>{k.label}<div className="who">{k.who}</div></td>
                    <td className="val">{k.changed ? (k.draft ? <span className="was">{k.draft}</span> : <span className="none">neu</span>) : null}</td>
                    <td className="val">{k.passed ? <span className={k.changed ? "now" : ""}>{k.passed}</span> : <span className="none">gestrichen</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="block">
        <h3>Wortlaut im beschlossenen Gesetz</h3>
        <p className="small muted">Geänderte Sätze sind markiert, neue Sätze hinterlegt; in geänderten Sätzen ist <ins>Eingefügtes</ins> unterstrichen und <del>Gestrichenes</del> durchgestrichen. Redaktionelle Änderungen (Nummerierung, Verweise) sind nicht hervorgehoben.</p>
        <div className="lawtext">
          {sec.units.map((u, i) => {
            const c = u.change ? changeById.get(u.change) : undefined;
            return (
              <p key={i} className={`u${c ? " changed" : ""}${c?.kind === "neu" ? " added" : ""}`}>
                <span className="loc">{u.loc}{c ? (c.kind === "neu" ? " · neu eingefügt" : " · geändert") : ""}</span>
                {c && c.kind === "geaendert" ? <Ops ops={c.ops} /> : u.text}
              </p>
            );
          })}
          {struck.map((c) => (
            <p key={c.id} className="u gone">
              <span className="loc">{c.before!.loc} im Entwurf · gestrichen</span>
              <del>{c.before!.text}</del>
            </p>
          ))}
        </div>
        {summary?.reason ? (
          <details>
            <summary>Begründung des Ausschusses für die Änderungen</summary>
            <blockquote>{summary.reason}</blockquote>
          </details>
        ) : null}
      </section>

      {points.length ? (
        <section className="block">
          <h3>Was der Bundesrat wollte</h3>
          <ol className="rows">
            {points.map((p) => (
              <li key={p.nr} className="row">
                <div className="row-head">
                  <Link className="row-title" href={`${base}/bundesrat#br-${p.nr}`}>Punkt {p.nr}: {p.label}</Link>
                  <span className="chips">
                    <ReplyChip kind={p.replyKind} />
                    {adopted.get(p.nr)?.includes(sid) ? <span className="chip film">im Gesetz wiedergefunden</span> : null}
                  </span>
                </div>
                <p className="row-text">{p.will}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {bySender.size ? (
        <section className="block">
          <h3>Was die Stellungnahmen dazu sagen</h3>
          <p className="small muted">Stellen, die {sec.id} ausdrücklich nennen, nach Absender.</p>
          <div className="rows">
            {[...bySender].map(([org, ps]) => (
              <details key={org} className="row">
                <summary>
                  <b style={{ color: "var(--ink)" }}>{shortName(org)}</b> · {plural(ps.length, "Stelle", "Stellen")}
                </summary>
                <div className="voices">
                  {ps.map((p) => (
                    <p key={p.id} className="voice"><span className="q">{clip(p.text, 1200)}</span></p>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </section>
      ) : null}

      <nav className="pager" aria-label="Paragrafen blättern">
        {prev ? <Link href={`${base}/paragraf/${slug(prev.id)}`}>{prev.id} {prev.title}</Link> : <span />}
        {next ? <Link href={`${base}/paragraf/${slug(next.id)}`}>{next.id} {next.title}</Link> : <span />}
      </nav>
    </article>
  );
}
