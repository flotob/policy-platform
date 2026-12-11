import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { loadResult } from "../../web/data.ts";
import { de } from "../../web/derive.ts";
import { Tabs } from "../../web/Tabs.tsx";

type Params = Promise<{ dip: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const r = await loadResult((await params).dip);
  return { title: r ? `${r.lawName.replace(/\s*\(.*\)$/, "")} durchleuchtet` : "Nicht gefunden" };
}

export default async function LawLayout({ children, params }: { children: ReactNode; params: Params }) {
  const { dip } = await params;
  const r = await loadResult(dip);
  if (!r) notFound();
  const base = `/${dip}`;
  const published = r.timeline.find((t) => t.what.startsWith("Verkündet"));
  const inForce = r.timeline.find((t) => t.what.startsWith("Tritt in Kraft"));
  return (
    <main className="page">
      <header className="lawhead">
        <p className="kicker">
          <Link href="/">Gesetze durchleuchtet</Link> · Gesetzentwurf der Bundesregierung, Drucksache {r.drs} · <a href={r.url}>Vorgang im Bundestag</a>
        </p>
        <h1>{r.lawName}</h1>
        <p className="status">
          {published ? `Verkündet am ${de(published.date)}` : ""}
          {inForce ? `, in Kraft seit ${de(inForce.date)}` : ""}
          {r.vote ? `. Im Ausschuss dafür: ${r.vote.for.join(", ")}; dagegen: ${r.vote.against.join(", ")}${r.vote.abstain.length ? `; enthalten: ${r.vote.abstain.join(", ")}` : ""}.` : ""}
        </p>
        <Tabs base={base} />
      </header>
      {children}
      <p className="notice">
        Maschinell erstellt aus den amtlichen Dokumenten und von keinem Menschen geprüft. Jede Aussage nennt ihre Textstelle; bitte dort nachlesen, bevor Sie sie verwenden.
      </p>
    </main>
  );
}
