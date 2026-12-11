/** Column 1: what the government itself says, step by step and objection by objection, with its own words as proof. */

import { locateQuote } from "@policy/pipeline/quote-span";
import { z } from "zod";

import type { Store } from "../cache.ts";
import { jsonSchema } from "../steps/schema.ts";
import type { Bill } from "./bill.ts";
import { ROW_KEYS, ROWS } from "./rows.ts";
import type { Voice1 } from "./types.ts";

const out = z
  .object({
    kurz: z.string().min(40).max(900),
    ziel: z.string().min(10).max(300),
    zeilen: z
      .array(z.object({ zeile: z.enum(ROW_KEYS), luecke: z.boolean(), text: z.string().max(700), zitate: z.array(z.string().min(5).max(700)).max(4) }).strict())
      .length(ROW_KEYS.length),
  })
  .strict();

const SYSTEM = `Du liest einen Gesetzentwurf und gibst wieder, wie er sich selbst begründet. Du bewertest nichts und ergänzt nichts.

Die Begründung wird in vier Schritte zerlegt, dazu kommen fünf Einwände, die man gegen jede Begründung erheben kann. Zu jeder der neun Zeilen schreibst du, was der Entwurf selbst dazu sagt:
${ROWS.map((r) => `- „${r.key}“ (${r.titel}): ${r.regierung}`).join("\n")}

Regeln:
1. text: ein bis drei kurze, klare Sätze, die jemand ohne Vorwissen versteht. Zahlen, Jahre und Beträge genau wie im Entwurf. Was der Entwurf nur behauptet, steht in indirekter Rede oder ausdrücklich als seine Aussage.
2. luecke: true, wenn der Entwurf die Frage dieser Zeile gar nicht anspricht. Dann ist text leer. Spricht er sie nur knapp oder ausweichend an, ist das keine Lücke: Gib genau das wieder, auch ein einzelnes Wort.
3. zitate: ein bis vier Textstellen, die text belegen, WÖRTLICH kopiert, jede zusammenhängend, nichts ausgelassen, keine Auslassungszeichen.
4. Nur der Entwurf selbst zählt. Was andere dazu sagen (etwa der Normenkontrollrat), gehört nicht hierher.
5. kurz: in drei bis fünf Sätzen, was das Gesetz regelt und was es ändert. ziel: das Ziel des Gesetzes in einem Satz.`;

export async function readGovernment(store: Store, bill: Bill): Promise<Voice1> {
  const prompt = `Gesetzentwurf: ${bill.title} (Bundestags-Drucksache ${bill.drs})\n\n[Vorblatt]\n${bill.vorblatt}\n\n[Begründung, Allgemeiner Teil]\n${bill.allgemein}\n\n[Begründung, Besonderer Teil]\n${bill.besonders}\n\nGib wieder, wie der Entwurf sich begründet, Zeile für Zeile.`;
  const { output } = await store.generate<unknown>("Spalte 1", { system: SYSTEM, prompt, schema: jsonSchema(out) });
  const o = out.parse(output);
  const whole = [bill.vorblatt, bill.allgemein, bill.besonders].join("\n");
  const dropped: string[] = [];
  return {
    kurz: o.kurz,
    ziel: o.ziel,
    rows: ROWS.map((r) => {
      const z = o.zeilen.find((x) => x.zeile === r.key) ?? { luecke: true, text: "", zitate: [] };
      const zitate = z.zitate.flatMap((q) => {
        const s = locateQuote(whole, q);
        if (!s) dropped.push(`${r.key}: ${q}`);
        return s ? [whole.slice(s.start, s.end).replace(/\s+/g, " ")] : [];
      });
      return { zeile: r.key, luecke: z.luecke, text: z.text, zitate };
    }),
    dropped,
  };
}
