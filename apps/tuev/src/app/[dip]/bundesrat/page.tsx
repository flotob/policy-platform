import Link from "next/link";
import { notFound } from "next/navigation";

import { REPLY, type Reply } from "../../../vocab.ts";
import { clip, ReplyChip } from "../../../web/bits.tsx";
import { loadResult } from "../../../web/data.ts";
import { adoptedPoints, de, slug } from "../../../web/derive.ts";

type Search = Promise<{ antwort?: string; gesetz?: string }>;

export default async function Bundesrat({ params, searchParams }: { params: Promise<{ dip: string }>; searchParams: Search }) {
  const { dip } = await params;
  const q = await searchParams;
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}/bundesrat`;
  const ps = r.bundesrat.points;
  const adopted = adoptedPoints(r);
  const kinds = (Object.keys(REPLY) as Reply[]).filter((k) => ps.some((p) => p.replyKind === k));
  const kind = kinds.includes(q.antwort as Reply) ? (q.antwort as Reply) : null;
  const inLaw = q.gesetz === "ja";
  const shown = ps.filter((p) => (!kind || p.replyKind === kind) && (!inLaw || adopted.has(p.nr)));
  const href = (k: Reply | null, g: boolean) => {
    const sp = new URLSearchParams();
    if (k) sp.set("antwort", k);
    if (g) sp.set("gesetz", "ja");
    const s = sp.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <>
      <section className="block">
        <header>
          <h2>Der Bundesrat widerspricht, die Regierung antwortet</h2>
          <p className="lead muted">
            Bevor der Bundestag einen Regierungsentwurf berät, nehmen die Länder im Bundesrat Stellung; die Regierung antwortet Punkt für Punkt („Gegenäußerung“).
            Am {de(r.bundesrat.date)} beschloss der Bundesrat {ps.length} Punkte. Die rechte Spalte zählt, wie viele davon sich später in einer Änderung des Gesetzes
            wiederfinden.
          </p>
        </header>
        <table className="crosstab">
          <thead>
            <tr><th>Antwort der Regierung</th><th>Punkte</th><th>davon im Gesetz wiedergefunden</th></tr>
          </thead>
          <tbody>
            {kinds.map((k) => {
              const all = ps.filter((p) => p.replyKind === k);
              const got = all.filter((p) => adopted.has(p.nr));
              return (
                <tr key={k}>
                  <td><Link href={href(k, false)}><ReplyChip kind={k} /></Link></td>
                  <td className="n">{all.length}</td>
                  <td className="n">{got.length ? <Link href={href(k, true)}>{got.length}</Link> : "–"}</td>
                </tr>
              );
            })}
            <tr>
              <td><b>Zusammen</b></td>
              <td className="n"><b>{ps.length}</b></td>
              <td className="n"><b><Link href={href(null, true)}>{adopted.size}</Link></b></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="block">
        <div className="filter">
          <Link className="chip" href={href(null, inLaw)} aria-current={!kind ? "true" : undefined}>alle Antworten</Link>
          {kinds.map((k) => (
            <Link key={k} className="chip" href={href(k, inLaw)} aria-current={kind === k ? "true" : undefined}>{REPLY[k]}</Link>
          ))}
          <span className="muted" style={{ margin: "0 0.25rem" }}>·</span>
          <Link className="chip" href={href(kind, !inLaw)} aria-current={inLaw ? "true" : undefined}>nur im Gesetz wiedergefundene</Link>
        </div>
        <p className="small muted">{shown.length} von {ps.length} Punkten</p>
        <ol className="rows">
          {shown.map((p) => {
            const into = adopted.get(p.nr);
            return (
              <li key={p.nr} id={`br-${p.nr}`} className="row">
                <div className="row-head">
                  <span className="row-title">{p.nr}. {p.label}</span>
                  <span className="chips">
                    <ReplyChip kind={p.replyKind} />
                    {into?.map((s) => <Link key={s} className="chip film" href={`/${dip}/paragraf/${slug(s)}`}>im Gesetz: {s}</Link>)}
                  </span>
                </div>
                <p className="row-text">{p.will}</p>
                <p className="ref">{p.ref}</p>
                <details>
                  <summary>Vorschlag und Antwort im Wortlaut</summary>
                  <div className="voices">
                    <p className="voice"><b>Bundesrat</b><span className="q">{clip(p.proposal, 1600)}</span></p>
                    <p className="voice support"><b>Bundesregierung</b><span className="q">{clip(p.reply, 2400)}</span></p>
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}
