/** Column 2: the checked findings of a row, put into a few sentences and a sorted list — every sentence with its findings. */

import { z } from "zod";

import type { Store } from "../cache.ts";
import { jsonSchema } from "../steps/schema.ts";
import type { Bill } from "./bill.ts";
import { checkStatements, figuresMissing, speaksForGovernment } from "./findings.ts";
import { rowOf, type RowKey } from "./rows.ts";
import type { Finding, KernSatz, Punkt, Source, Voice1, Voice2Row } from "./types.ts";

const out = z
  .object({
    kern: z.array(z.object({ satz: z.string().min(10).max(400), art: z.enum(["befund", "luecke", "einschaetzung"]), ids: z.array(z.string()).max(10) }).strict()).min(1).max(5),
    punkte: z.array(z.object({ titel: z.string().min(2).max(70), aussage: z.string().min(15).max(450), richtung: z.enum(["dafuer", "dagegen", "offen"]), ids: z.array(z.string()).min(1).max(12) }).strict()).max(16),
  })
  .strict();

const SYSTEM = `Du schreibst eine Zeile einer Tabelle, die Gesetzentwürfe prüft. Links steht, wie die Regierung ihr Gesetz begründet. Rechts schreibst du, was dazu bekannt ist. Du bekommst dafür geprüfte Befunde mit Nummern (f1, f2 …). Andere Tatsachen kennst du nicht.

Die Prüfung ist eine Stimme, kein Schiedsrichter. Sie sagt nicht, ob das Gesetz gut oder schlecht ist. Was für die Begründung spricht, steht neben dem, was dagegen spricht.

kern: die rechte Zelle der Tabelle, zwei bis vier kurze Sätze. Für Abgeordnete und Journalisten, ohne Fachwörter, ohne Floskeln. Nimm das, was für die Entscheidung am meisten zählt, nicht möglichst viel: ein Gedanke je Satz, höchstens 30 Wörter, höchstens zwei Namen. Unabhängige Stellen und Zahlen vor Verbänden. Alles andere steht in den punkten. Je Satz:
- art „befund“: eine Tatsache, Schätzung oder Position aus den Befunden; ids nennt die Befunde, die den Satz tragen. Wer etwas nur meint oder schätzt, wird im Satz genannt.
- art „luecke“: was der Entwurf selbst nicht sagt, obwohl man es für eine Abwägung wissen muss. Nur, wenn es sich aus dem Text links und den Befunden klar ergibt. ids leer oder die Befunde, die darauf hinweisen.
- art „einschaetzung“: eine eigene Folgerung der Prüfung. Höchstens eine, und nur, wenn sie wirklich hilft. Der Satz beginnt mit „Unsere Einschätzung:“.

punkte: alle Befunde der Zeile geordnet, gleichartige zu einem Punkt zusammengefasst (dann mehrere ids). titel: ein Stichwort. aussage: ein Satz. richtung: „dafuer“ (stützt, was die Regierung in dieser Zeile sagt), „dagegen“, „offen“ (weder noch: eine Ergänzung, ein anderer Weg, ein anderes Land). Bei den Alternativen ist jedes Instrument und jedes Land ein eigener Punkt, und die aussage nennt, was dort herauskam, soweit die Befunde es sagen. Widersprechen sich Befunde, bleiben sie getrennt.

Ein Befund mit dem Vermerk „die Regierung selbst“ ist ihre eigene Stimme. Er bestätigt sie nicht und ist kein zweiter Beleg. Empfehlungen von Ausschüssen des Bundesrats sind Vorschläge an den Bundesrat, keine Beschlüsse; das muss der Satz erkennen lassen.

Bezieht sich ein Befund auf eine andere Fassung (Eckpunkte, früheres Gesetz), sagt der Satz das.`;

export interface Dropped {
  zeile: string;
  satz: string;
  grund: string;
}

export async function writeRow(store: Store, bill: Bill, v1: Voice1, key: RowKey, findings: Finding[], sources: Map<string, Source>): Promise<Voice2Row> {
  const row = rowOf(key);
  const mine = v1.rows.find((r) => r.zeile === key)!;
  if (!findings.length) return { zeile: key, kern: [{ satz: "Dazu hat die Recherche nichts Belegtes gefunden.", art: "luecke", ids: [] }], punkte: [] };
  const list = findings
    .map((f) => {
      const s = sources.get(f.source)!;
      return `${f.id} [${f.richtung}; ${f.art}; bezieht sich auf: ${f.bezug}; ${f.wer || s.herausgeber}; ${s.herausgeber}${s.datum ? `, ${s.datum}` : ""}${speaksForGovernment(f.wer) ? "; die Regierung selbst" : ""}] ${f.aussage}`;
    })
    .join("\n");
  const prompt = `Gesetzentwurf: ${bill.title}\nWorum es geht: ${v1.kurz}\n\nZeile „${row.titel}“. Die Prüfung fragt hier: ${row.pruefung}\n\nLinks (die Regierung): ${mine.luecke ? "Dazu sagt der Entwurf nichts." : mine.text}\n\nGeprüfte Befunde:\n${list}\n\nSchreibe die rechte Seite.`;
  const { output } = await store.generate<unknown>(`Spalte 2: ${row.titel}`, { system: SYSTEM, prompt, schema: jsonSchema(out) });
  const o = out.parse(output);
  const known = new Set(findings.map((f) => f.id));
  return {
    zeile: key,
    kern: o.kern.map((k) => ({ ...k, ids: k.ids.filter((i) => known.has(i)) })),
    punkte: o.punkte.map((p) => ({ ...p, ids: p.ids.filter((i) => known.has(i)) })).filter((p) => p.ids.length),
  };
}

/** The finished sentences against their findings once more; a sentence that says more than its findings is corrected or goes. */
export async function checkRow(store: Store, row: Voice2Row, findings: Map<string, Finding>, sources: Map<string, Source>): Promise<{ row: Voice2Row; dropped: Dropped[] }> {
  const dropped: Dropped[] = [];
  const stelle = (ids: string[]) =>
    ids
      .map((i) => findings.get(i)!)
      .map((f) => `${f.wer || sources.get(f.source)!.herausgeber} (${sources.get(f.source)!.herausgeber}; bezieht sich auf: ${f.bezug}): ${f.aussage} Wörtlich: „${f.zitat}“`)
      .join(" | ");
  const items: { nr: number; aussage: string; stelle: string; kopf: string; get: () => string; set: (s: string | null) => void }[] = [];
  const kern: (KernSatz | null)[] = [...row.kern];
  const punkte: (Punkt | null)[] = [...row.punkte];
  kern.forEach((k, i) => {
    if (k!.art === "befund" && !k!.ids.length) {
      dropped.push({ zeile: row.zeile, satz: k!.satz, grund: "ohne Beleg" });
      kern[i] = null;
    } else if (k!.art === "befund")
      items.push({ nr: items.length, aussage: k!.satz, stelle: stelle(k!.ids), kopf: "geprüfte Befunde", get: () => k!.satz, set: (s) => (kern[i] = s ? { ...k!, satz: s } : null) });
  });
  punkte.forEach((p, i) => items.push({ nr: items.length, aussage: p!.aussage, stelle: stelle(p!.ids), kopf: "geprüfte Befunde", get: () => p!.aussage, set: (s) => (punkte[i] = s ? { ...p!, aussage: s } : null) }));
  // A sentence that is only imprecise gets up to three corrections, each checked afresh; then it goes.
  let open = items;
  for (let round = 0; open.length; round++) {
    const v = await checkStatements(store, `Schlussprüfung ${row.zeile}${round ? ` (Berichtigung ${round})` : ""}`, open.map(({ nr, aussage, stelle, kopf }) => ({ nr, aussage, stelle, kopf })));
    const again: typeof items = [];
    for (const it of open) {
      const u = v.get(it.nr);
      if (u?.urteil === "gedeckt") it.set(it.aussage);
      else if (round < 3 && u?.urteil === "ungenau" && u.besser && !figuresMissing(u.besser, it.stelle).length) again.push({ ...it, aussage: u.besser });
      else {
        dropped.push({ zeile: row.zeile, satz: it.aussage, grund: u?.grund ?? "Prüfung blieb aus" });
        it.set(null);
      }
    }
    open = again;
  }
  return { row: { zeile: row.zeile, kern: kern.filter((k): k is KernSatz => !!k), punkte: punkte.filter((p): p is Punkt => !!p) }, dropped };
}

const billOut = z.object({ urteile: z.array(z.object({ nr: z.number().int(), stimmt: z.boolean(), stelle: z.string().max(600), besser: z.string().max(450) }).strict()) }).strict();

/**
 * Whatever column 2 says about the bill itself — that it lacks something, or what it provides and which figures it
 * gives — is checked against the bill: sources report it wrongly, too.
 */
export async function checkAgainstBill(store: Store, bill: Bill, rows: Voice2Row[]): Promise<Dropped[]> {
  const all: { r: Voice2Row; get: () => string; set: (s: string | null) => void }[] = rows.flatMap((r) => [
    // A gap the bill does not have cannot be corrected into one: that sentence goes.
    ...r.kern.map((k) => ({ r, get: () => k.satz, set: (s: string | null) => (s && k.art !== "luecke" ? void (k.satz = s) : void (r.kern = r.kern.filter((x) => x !== k))) })),
    ...r.punkte.map((p) => ({ r, get: () => p.aussage, set: (s: string | null) => (s ? void (p.aussage = s) : void (r.punkte = r.punkte.filter((x) => x !== p))) })),
  ]);
  if (!all.length) return [];
  const prompt = `Gesetzentwurf: ${bill.title}\n\n[Vorblatt]\n${bill.vorblatt}\n\n[Begründung, Allgemeiner Teil]\n${bill.allgemein}\n\n[Begründung, Besonderer Teil]\n${bill.besonders}\n\nDie Sätze:\n${all.map((g, i) => `[${i}] ${g.get()}`).join("\n")}`;
  const { output } = await store.generate<unknown>("Abgleich mit dem Entwurf", {
    system: `Du bekommst einen Gesetzentwurf und Sätze aus einer Prüfung dieses Entwurfs. Prüfe nur, was die Sätze über den Entwurf selbst sagen: was er enthält, was er nicht sagt, welche Zahlen er nennt und was sie bedeuten (Entlastung oder Belastung, für wen, ab wann). Was andere über ihn meinen oder ob das Gesetz später geändert wurde, prüfst du nicht.
stimmt: false nur, wenn der Text des Entwurfs einem Satz eindeutig widerspricht: Er sagt das angeblich Fehlende doch, oder er nennt etwas anderes. Dann steht in stelle die Textstelle, wörtlich, und in besser der berichtigte Satz; lässt er sich nicht berichtigen, bleibt besser leer. Sonst stimmt: true, stelle und besser leer. Ist ein Satz eine Folgerung, prüfe nur die Tatsachen über den Entwurf, die er voraussetzt. Gib zu jedem Satz ein Urteil ab.`,
    prompt,
    schema: jsonSchema(billOut),
  });
  const dropped: Dropped[] = [];
  for (const u of billOut.parse(output).urteile) {
    const g = all[u.nr];
    if (!g || u.stimmt) continue;
    dropped.push({ zeile: g.r.zeile, satz: g.get(), grund: `Der Entwurf sagt etwas anderes: „${u.stelle}“${u.besser ? ` → berichtigt: ${u.besser}` : ""}` });
    g.set(u.besser || null);
  }
  return dropped;
}
