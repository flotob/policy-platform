"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  ["", "Überblick"],
  ["/argument", "Begründung"],
  ["/bundesrat", "Bundesrat"],
  ["/stellschrauben", "Stellschrauben"],
  ["/beteiligte", "Beteiligte"],
  ["/paragraf", "Paragrafen"],
  ["/methode", "So entsteht das"],
] as const;

export function Tabs({ base }: { base: string }) {
  const path = usePathname();
  const active = (href: string) => (href === base ? path === base : path === href || path.startsWith(`${href}/`));
  return (
    <nav className="tabs" aria-label="Ansichten">
      {TABS.map(([sub, label]) => {
        const href = `${base}${sub}`;
        return (
          <Link key={sub} href={href} aria-current={active(href) ? "page" : undefined}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
