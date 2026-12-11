import { notFound } from "next/navigation";

import { loadResult } from "../../../web/data.ts";
import { de } from "../../../web/derive.ts";

export default async function Method({ params }: { params: Promise<{ dip: string }> }) {
  const { dip } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const t = r.tally;
  const docs = r.documents.filter((d) => d.url);
  return (
    <section className="block narrow">
      <h2>So entsteht diese Ansicht</h2>
      <p>
        Grundlage sind nur amtliche Dokumente aus dem Dokumentationssystem des Bundestages (DIP, Vorgang {r.dip}) und die schriftlichen Stellungnahmen zur Anhörung. Drei
        Arten von Maschinen teilen sich die Arbeit, damit jeder Schritt nachprüfbar bleibt.
      </p>
      <div className="rows">
        <div className="row">
          <span className="row-title">Ein Sprachmodell schreibt</span>
          <p>
            Es zieht die tragenden Aussagen aus der Begründung, listet die Befunde des Normenkontrollrats, fasst die Punkte des Bundesrates und die Änderungen in einfache
            Sätze und benennt die Stellschrauben. Jede Aussage muss ihre Textstelle wörtlich mitbringen, jeder Zahlenwert muss in der jeweiligen Fassung stehen; sonst fällt
            sie weg.
          </p>
        </div>
        <div className="row">
          <span className="row-title">Ein Urteilsmodell entscheidet</span>
          <p>
            Jev von TypeSafe beantwortet feste Fragen mit Wahrscheinlichkeiten: Nennt der Text eine Quelle? Wie antwortet die Regierung dem Bundesrat? Ändert eine
            Änderung die Regel oder nur den Wortlaut? Erfüllt sie eine Forderung? Bestreitet ein Beitrag eine Aussage der Regierung oder stützt er sie? Gezeigt wird ein
            Treffer ab 50 Prozent.
          </p>
        </div>
        <div className="row">
          <span className="row-title">Der Rechner rechnet</span>
          <p>
            Er zerlegt die Drucksachen in ihre Teile, ordnet die Antworten den Punkten des Bundesrates zu, vergleicht Entwurf und Beschluss Satz für Satz und zählt alles,
            was der Überblick zeigt. Kein Satz im Befund stammt von einem Sprachmodell.
          </p>
        </div>
      </div>
      <h3>Grenzen</h3>
      <ul className="rows">
        <li className="row">Die Wortprotokolle der Anhörungen sind noch nicht ausgewertet, nur die {r.statements.length} schriftlichen Stellungnahmen.</li>
        <li className="row">Forderungen und Widersprüche findet die Maschine über den genannten Paragrafen oder gemeinsame Wörter. Was beides nicht hat, fehlt.</li>
        <li className="row">Verglichen ist nur Artikel 1, das Gesetz selbst, nicht die Änderungen an anderen Gesetzen.</li>
        <li className="row">Alles ist maschinell erstellt und von keinem Menschen geprüft.</li>
      </ul>
      <p className="small muted">
        Stand {de(r.made.slice(0, 10))} · {t.llmCalls + t.llmCached} Aufrufe des Sprachmodells · {t.jevCalls + t.jevCached} Anfragen an das Urteilsmodell
      </p>
      <h3>Die Dokumente</h3>
      <ul className="rows">
        {docs.map((d) => (
          <li key={d.url} className="row" style={{ padding: "0.4rem 0" }}>
            <a href={d.url}>{d.filename}</a> <span className="small muted">{d.kind.replace(/^drucksache:/, "Drucksache: ").replace("consultation_document", "Wortprotokoll")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
