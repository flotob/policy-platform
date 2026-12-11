import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { NKR_ART, NKR_ARTS, STEPS } from "../../../vocab.ts";
import { PressureBars } from "../../../web/charts.tsx";
import { clip, EvidenceChips } from "../../../web/bits.tsx";
import { loadResult } from "../../../web/data.ts";
import { claimPressure, shortName, stepOrder } from "../../../web/derive.ts";

export default async function Argument({ params }: { params: Promise<{ dip: string }> }) {
  const { dip } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}`;
  const cp = claimPressure(r);
  const stances = new Map(r.pressure.map((p) => [p.claim, p.stances]));
  const findingsOf = (id: string) => r.nkr.findings.filter((f) => f.questions.some((q) => q.claim === id));
  // Matrix columns: everyone who disputes or backs at least one claim, the Normenkontrollrat last.
  const cols = [...new Set(cp.flatMap((x) => [...x.attackers, ...x.supporters]))].sort((a, b) => (a === "Bundesrat" ? -1 : b === "Bundesrat" ? 1 : a.localeCompare(b, "de")));
  const facts = r.argument.claims.filter((c) => c.typ === "T");

  return (
    <>
      <section className="block">
        <header>
          <h2>Wie die Regierung das Gesetz begründet</h2>
          <p className="lead muted">
            {r.argument.claims.length} tragende Aussagen aus dem Vorblatt und dem allgemeinen Teil der Begründung, in den vier Schritten, mit denen jede Maßnahme
            begründet werden muss: die Lage, die Wirkung, der Weg, die Abwägung. {facts.filter((c) => c.evidence === "keine").length} der {facts.length} Tatsachen nennen
            an ihrer Stelle keine Quelle. Das heißt nicht, dass sie falsch sind, nur dass der Entwurf sie dort nicht belegt.
          </p>
        </header>
        <PressureBars r={r} base={base} />
      </section>

      <section className="block">
        <header>
          <h2>Wer bestreitet was</h2>
          <p className="muted">
            Zeilen sind Aussagen der Regierung, Spalten die Beteiligten. ▲ bestreitet die Aussage, ● stützt sie. Gefunden über gemeinsame Wörter; eine Stellungnahme,
            die eine Aussage mit ganz anderen Worten angreift, fehlt hier.
          </p>
        </header>
        <div className="table-scroll">
          <table className="matrix">
            <thead>
              <tr>
                <th />
                {cols.map((c) => <th key={c} className="col" scope="col"><span>{c}</span></th>)}
                <th className="col" scope="col"><span>Normenkontrollrat</span></th>
              </tr>
            </thead>
            <tbody>
              {stepOrder.map((s) => (
                <Rows key={s} title={STEPS[s]} span={cols.length + 2}>
                  {cp.filter((x) => x.claim.schritt === s).map((x) => (
                    <tr key={x.claim.id}>
                      <th className="rowh" scope="row"><a href={`#${x.claim.id}`} title={x.claim.aussage}>{x.claim.label}</a></th>
                      {cols.map((c) => {
                        const a = x.attackers.includes(c);
                        const p = x.supporters.includes(c);
                        return <td key={c} className={a ? "attack" : p ? "support" : ""} title={a ? `${c} bestreitet` : p ? `${c} stützt` : undefined}>{a ? "▲" : p ? "●" : ""}</td>;
                      })}
                      <td className={x.nkr ? "attack" : ""} title={x.nkr ? "Normenkontrollrat zweifelt" : undefined}>{x.nkr ? "▲" : ""}</td>
                    </tr>
                  ))}
                </Rows>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="block">
        <h2>Die Aussagen im Einzelnen</h2>
        {stepOrder.map((s) => (
          <div key={s} className="block" style={{ gap: 0 }}>
            <h3 className="step-title">{STEPS[s]}</h3>
            <ol className="rows">
              {cp.filter((x) => x.claim.schritt === s).map(({ claim: c }) => {
                const st = stances.get(c.id) ?? [];
                const doubts = findingsOf(c.id);
                return (
                  <li key={c.id} id={c.id} className="row">
                    <div className="row-head">
                      <span className="row-title">{c.label}</span>
                      <span className="chips">
                        <EvidenceChips c={c} />
                        {doubts.map((f) => <a key={f.id} className="chip gap" href={`#${f.id}`}>Normenkontrollrat: {NKR_ART[f.art].toLowerCase()}</a>)}
                      </span>
                    </div>
                    <p className="row-text">{c.aussage}</p>
                    <details>
                      <summary>Wortlaut · {c.source}{st.length ? ` · ${st.filter((x) => x.stance === "greift_an").length} Widersprüche, ${st.filter((x) => x.stance === "stuetzt").length} Zustimmungen` : ""}</summary>
                      <div className="voices">
                        <blockquote>{c.quote}</blockquote>
                        {st.map((x) => (
                          <p key={x.ref} className={`voice ${x.stance === "greift_an" ? "attack" : "support"}`}>
                            <b>{shortName(x.from)} {x.stance === "greift_an" ? "bestreitet" : "stützt"}</b>
                            <span className="q">{clip(x.text, 900)}</span>
                          </p>
                        ))}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </section>

      <section className="block" id="nkr">
        <header>
          <h2>Was der Normenkontrollrat beanstandet</h2>
          <p className="lead muted">
            Der Nationale Normenkontrollrat ist ein unabhängiges Gremium, das jeden Gesetzentwurf der Bundesregierung prüft, bevor das Kabinett ihn beschließt: ob Kosten und
            Folgen nachvollziehbar dargestellt sind. Seine Stellungnahme ist dem Entwurf beigefügt.
          </p>
        </header>
        <ol className="rows">
          {[...r.nkr.findings].sort((a, b) => NKR_ARTS.indexOf(a.art) - NKR_ARTS.indexOf(b.art)).map((f) => (
            <li key={f.id} id={f.id} className="row">
              <div className="row-head">
                <span className="row-title">{f.label}</span>
                <span className={`chip ${f.art === "anerkennung" ? "quiet" : f.art === "empfehlung" ? "film" : "gap"}`}>{NKR_ART[f.art]}</span>
              </div>
              <p className="row-text">{f.aussage}</p>
              {f.questions.length ? (
                <p className="small muted">
                  Betrifft:{" "}
                  {f.questions.map((q, i) => {
                    const c = r.argument.claims.find((x) => x.id === q.claim);
                    return c ? <span key={q.claim}>{i ? " · " : ""}<a href={`#${c.id}`}>{c.label}</a></span> : null;
                  })}
                </p>
              ) : null}
              <details><summary>Wortlaut</summary><blockquote>{f.quote}</blockquote></details>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function Rows({ title, span, children }: { title: string; span: number; children: ReactNode }) {
  return (
    <>
      <tr className="grp"><th colSpan={span}>{title}</th></tr>
      {children}
    </>
  );
}
