import { notFound } from "next/navigation";

import { listBelege, type BelegRow } from "@/lib/belege";
import { getCampaign } from "@/lib/campaigns";
import { requireStaff } from "@/lib/session";

import { confirmBeleg, discardBeleg, mergeBeleg } from "./actions";
import "../redaktion.css";
import "./belege.css";

export const metadata = { title: "Belege" };

const ART = { messdaten: "Eigene Zahlen", studie: "Studie oder Gutachten", vergleichsfall: "Vergleichsfall" } as const;
const STATUS = { vorschlag: "Vorschlag der Maschine", bestaetigt: "Bestätigt", verworfen: "Verworfen" } as const;

/**
 * The evidence register (roadmap B2): every source the machine read out of the passages, with each passage
 * that cites it. One source counts once, however often it is cited; only confirmed sources are named in
 * public. The editors confirm and correct, fold two entries for one source together, or discard an entry
 * that is no source.
 */
export default async function Belege({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fehler?: string }> }) {
  const staff = await requireStaff();
  const { id } = await params;
  const { fehler } = await searchParams;
  const campaign = await getCampaign(staff.tenant.id, id);
  if (!campaign) notFound();
  const all = await listBelege(campaign.consultationId);
  const canEdit = staff.role !== "betrachter" && (campaign.state === "vorbereitung" || campaign.state === "offen");
  const live = all.filter((b) => b.status !== "verworfen");
  const open = all.filter((b) => b.status === "vorschlag").length;

  const entry = (b: BelegRow) => (
    <li key={b.id} id={`b-${b.id}`} className={`bl bl-${b.status}`}>
      <div className="bl-head">
        <span className="tag">{ART[b.art]}</span>
        <span className={`bl-status bl-status-${b.status}`}>{STATUS[b.status]}</span>
        <span className="muted small">
          {b.citations.length === 1 ? "eine Fundstelle" : `${b.citations.length} Fundstellen`}
        </span>
      </div>
      <h3>
        {b.link ? (
          <a href={b.link} target="_blank" rel="noopener noreferrer">
            {b.titel}
          </a>
        ) : (
          b.titel
        )}
      </h3>
      {b.herausgeber || b.jahr ? <p className="muted small">{[b.herausgeber, b.jahr].filter(Boolean).join(", ")}</p> : null}
      <ul className="bl-cites">
        {b.citations.map((c) => (
          <li key={c.moveId}>
            <q>{c.quote}</q>
            <span className="muted small">
              {c.sender}
              {c.ord != null ? ` · ${c.stance === 1 ? "für" : "gegen"} Punkt ${c.ord}: „${c.text}“` : " · noch nicht in der Abstimmung"}
            </span>
          </li>
        ))}
      </ul>
      {canEdit && b.status !== "verworfen" ? (
        <details className="bl-edit" open={b.status === "vorschlag"}>
          <summary>{b.status === "vorschlag" ? "Prüfen" : "Ändern"}</summary>
          <form action={confirmBeleg.bind(null, campaign.id, b.id)} className="bl-form">
            <div className="field">
              <label htmlFor={`t-${b.id}`}>Titel, wie man die Quelle findet</label>
              <input id={`t-${b.id}`} name="titel" className="input" defaultValue={b.titel} maxLength={200} required />
            </div>
            <div className="bl-row">
              <div className="field">
                <label htmlFor={`h-${b.id}`}>Herausgeber</label>
                <input id={`h-${b.id}`} name="herausgeber" className="input" defaultValue={b.herausgeber ?? ""} maxLength={160} />
              </div>
              <div className="field">
                <label htmlFor={`j-${b.id}`}>Jahr</label>
                <input id={`j-${b.id}`} name="jahr" className="input" inputMode="numeric" defaultValue={b.jahr ?? ""} maxLength={4} />
              </div>
              <div className="field">
                <label htmlFor={`a-${b.id}`}>Art</label>
                <select id={`a-${b.id}`} name="art" className="select" defaultValue={b.art}>
                  {Object.entries(ART).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor={`l-${b.id}`}>Link, wenn es einen gibt</label>
              <input id={`l-${b.id}`} name="link" className="input" type="url" defaultValue={b.link ?? ""} maxLength={400} placeholder="https://" />
            </div>
            <button type="submit" className="btn btn-small">
              {b.status === "vorschlag" ? "Bestätigen" : "Speichern"}
            </button>
          </form>
          <div className="bl-other">
            {live.length > 1 ? (
              <form action={mergeBeleg.bind(null, campaign.id, b.id)} className="bl-merge">
                <label htmlFor={`m-${b.id}`} className="small">
                  Dieselbe Quelle wie
                </label>
                <select id={`m-${b.id}`} name="into" className="select" defaultValue="">
                  <option value="" disabled>
                    Eintrag wählen
                  </option>
                  {live
                    .filter((o) => o.id !== b.id)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.titel}
                      </option>
                    ))}
                </select>
                <button type="submit" className="btn btn-quiet btn-small">
                  Zusammenführen
                </button>
              </form>
            ) : null}
            <form action={discardBeleg.bind(null, campaign.id, b.id)}>
              <button type="submit" className="btn btn-quiet btn-small">
                Keine Quelle
              </button>
            </form>
          </div>
        </details>
      ) : null}
    </li>
  );

  return (
    <div className="bl-page">
      <section className="cp-section">
        <h2>Belege</h2>
        <p className="muted cp-lead">
          Studien, eigene Zahlen und Vergleichsfälle, auf die sich Stellungnahmen stützen. Jede Quelle steht hier einmal, mit jeder Stelle, die sie
          anführt; in der Auswertung zählt sie einmal, egal wie oft sie genannt wird. Öffentlich genannt werden nur bestätigte Quellen.
        </p>
        {fehler === "titel" ? <p className="notice">Bitte geben Sie der Quelle einen Titel.</p> : null}
        {all.length ? (
          <>
            {open ? <p className="small">{open === 1 ? "Ein Vorschlag wartet" : `${open} Vorschläge warten`} auf Ihre Prüfung.</p> : null}
            <ul className="bl-list">{all.map(entry)}</ul>
          </>
        ) : (
          <p className="muted">Noch keine Stellungnahme hat sich auf eine benannte Quelle gestützt.</p>
        )}
      </section>
    </div>
  );
}
