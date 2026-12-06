"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Setup · the live picture and the evaluation (once citizens take part) · the report (once closed) · the council's decision (once published) · the argument · the editorial queue. */
export function CampaignTabs({
  id,
  queue,
  sources = 0,
  showWork,
  live,
  closed,
  published = false,
}: {
  id: string;
  queue: number;
  /** Sources the machine proposed that wait for the editors (B2). */
  sources?: number;
  showWork: boolean;
  live: boolean;
  closed: boolean;
  published?: boolean;
}) {
  const path = usePathname();
  const base = `/verwaltung/${id}`;
  const tabs = [
    { href: base, label: "Einrichtung" },
    ...(live ? [{ href: `${base}/lagebild`, label: "Lagebild" }, { href: `${base}/auswertung`, label: "Auswertung" }] : []),
    ...(closed ? [{ href: `${base}/bericht`, label: "Bericht" }] : []),
    ...(published ? [{ href: `${base}/beschluss`, label: "Beschluss" }] : []),
    ...(showWork
      ? [
          { href: `${base}/punkte`, label: "Begründung und Einwände" },
          { href: `${base}/redaktion`, label: "Redaktion", badge: queue },
          { href: `${base}/belege`, label: "Belege", badge: sources },
        ]
      : []),
  ];
  return (
    <nav className="cp-tabs" aria-label="Bereiche des Verfahrens">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>
          {t.label}
          {"badge" in t && t.badge ? <span className="badge num">{t.badge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
