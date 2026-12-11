/** Cuts a printed Gesetzentwurf (government's or a parliamentary group's) into the parts the TÜV reads. Code only. */

import { lines, join } from "../text.ts";

export interface Bill {
  drs: string;
  title: string;
  vorblatt: string;
  allgemein: string;
  besonders: string;
  nkr: string;
}

/** Running text with one paragraph per blank-line-free block would lose nothing here: the model reads it, code finds quotes in it. */
const body = (ls: string[]) => ls.map((l) => l.trim()).filter(Boolean).join("\n");

export function cutBill(text: string): Bill {
  const ls = lines(text);
  const at = (re: RegExp, from = 0) => {
    for (let i = Math.max(0, from); i < ls.length; i++) if (re.test(ls[i]!.trim())) return i;
    return -1;
  };
  const iA = at(/^A\. Problem und Ziel/);
  if (iA < 0) throw new Error("kein Vorblatt gefunden");
  const iLaw = [at(/^Artikel 1\s*$/, iA), at(/^Bundesrepublik Deutschland\b/, iA), at(/^Anlage 1\s*$/, iA)].filter((i) => i > 0).sort((a, b) => a - b)[0] ?? -1;
  let iBeg = at(/^A\. Allgemeiner Teil/, iA);
  if (iBeg < 0) iBeg = at(/^Begründung\s*$/, iA);
  const iBes = at(/^B\. Besonderer Teil/, iBeg);
  const iNkr = at(/^Stellungnahme des Nationalen Normenkontrollrates/, iBes);
  const iBr = at(/^Stellungnahme des Bundesrates\s*$/, iBes);
  const endBes = [iNkr, iBr, ls.length].filter((i) => i > 0).sort((a, b) => a - b)[0]!;
  const endNkr = iBr > iNkr ? iBr : ls.length;
  const head = join(ls.slice(0, iA));
  return {
    drs: /Drucksache\s+(\d+\/\d+)/.exec(text)?.[1] ?? "",
    title: /Entwurf eines (Gesetzes .{10,400})$/.exec(head)?.[1]?.trim() ?? head.slice(-300),
    vorblatt: body(ls.slice(iA, iLaw)),
    allgemein: body(ls.slice(iBeg, iBes > 0 ? iBes : undefined)),
    besonders: iBes > 0 ? body(ls.slice(iBes, endBes)) : "",
    nkr: iNkr > 0 ? body(ls.slice(iNkr, endNkr)) : "",
  };
}
