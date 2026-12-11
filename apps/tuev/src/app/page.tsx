import Link from "next/link";

import { listResults } from "../web/data.ts";
import { de } from "../web/derive.ts";

// The list comes from the database: read it on every request, not once at build time.
export const dynamic = "force-dynamic";

export default async function Home() {
  const laws = await listResults();
  return (
    <main className="page narrow">
      <header className="lawhead">
        <h1>Gesetze durchleuchtet</h1>
        <p className="lead">
          Was ein Gesetzentwurf der Bundesregierung behauptet, womit er es belegt, wer widerspricht und was davon im beschlossenen Gesetz ankommt.
          Gelesen von Maschinen, aus den amtlichen Dokumenten des Bundestages, jede Aussage mit ihrer Fundstelle.
        </p>
      </header>
      <section className="home">
        {laws.map((r) => (
          <Link key={r.dip} className="law" href={`/${r.dip}`}>
            <span className="kicker">Drucksache {r.drs} · {r.timeline.at(-1)?.what} {de(r.timeline.at(-1)?.date)}</span>
            <h2>{r.lawName}</h2>
            <span className="muted small">{r.title}</span>
          </Link>
        ))}
        {!laws.length ? <p className="muted">Noch kein Gesetz durchleuchtet.</p> : null}
      </section>
    </main>
  );
}
