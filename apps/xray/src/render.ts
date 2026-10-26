/**
 * The x-ray as one static page (no script needed), built from result.json.
 * Every finding shows where it comes from: the passage word for word, the
 * printed document, and which machine made the call.
 */

import type { Claim, Step } from "./steps/argument.ts";
import { STEPS } from "./steps/argument.ts";
import type { Point, Reply } from "./steps/bundesrat.ts";
import { REPLY } from "./steps/bundesrat.ts";
import type { Demand, SectionSummary } from "./steps/changes.ts";
import type { NkrFinding } from "./steps/nkr.ts";
import { NKR_ART } from "./steps/nkr.ts";
import type { WordOp } from "./diff.ts";
import type { Tally } from "./cache.ts";

export interface Result {
  made: string;
  dip: string;
  url: string;
  title: string;
  lawName: string;
  drs: string;
  timeline: { date: string; what: string; doc?: string }[];
  vote: { for: string[]; against: string[]; abstain: string[] } | null;
  committee: string;
  argument: { claims: Claim[]; dropped: { label: string; zitat: string }[] };
  nkr: { findings: NkrFinding[]; dropped: number };
  bundesrat: { date: string | null; session: string | null; points: Point[] };
  bundesratFinal: { date: string | null; session: string | null; text: string };
  changes: SectionSummary[];
  statements: { org: string; type: string; invited: boolean }[];
  documents: { kind: string; filename: string; url: string }[];
  tally: Tally;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const de = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join(".") : "");
const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

const EVIDENCE: Record<string, string> = {
  daten: "Zahlen mit Quelle",
  studie: "Studie genannt",
  recht: "Rechtsgrundlage genannt",
  fall: "Erfahrung aus der Praxis",
  rechnung: "Im Kostenteil hergeleitet",
  keine: "Keine Quelle im Text",
};

const REPLY_TONE: Record<Reply, string> = {
  zustimmung: "yes",
  teilweise: "part",
  anders: "else",
  pruefung: "wait",
  ablehnung: "no",
  kenntnis: "note",
};

function ops(o: WordOp[]): string {
  return o.map((x) => (x.op === "eq" ? esc(x.text) : x.op === "del" ? `<del>${esc(x.text)}</del>` : `<ins>${esc(x.text)}</ins>`)).join(" ");
}

function strip(r: Result): string {
  // One block per claim: solid = a fact with a named source, open = a fact stated without one, hatched = a value judgement.
  const doubted = new Set(r.nkr.findings.flatMap((f) => f.questions.map((q) => q.claim)));
  return `<div class="strip" role="img" aria-label="Das Argument der Regierung in vier Schritten, ein Kästchen je Aussage">
${(Object.keys(STEPS) as Step[])
  .map((s) => {
    const cs = r.argument.claims.filter((c) => c.schritt === s);
    const facts = cs.filter((c) => c.typ === "T");
    const sourced = facts.filter((c) => c.evidence !== "keine").length;
    return `<div class="vert">
  <div class="vert-name">${esc(STEPS[s])}</div>
  <div class="bones">${cs
    .map((c) => {
      const kind = c.typ === "W" ? "value" : c.evidence === "keine" ? "open" : "solid";
      return `<a class="bone ${kind}${doubted.has(c.id) ? " doubted" : ""}" href="#${c.id}" title="${esc(c.label)}"><span class="sr">${esc(c.label)}</span></a>`;
    })
    .join("")}</div>
  <div class="vert-count">${n(cs.length, "Aussage", "Aussagen")}${facts.length ? ` · ${sourced} von ${facts.length} Tatsachen mit Quelle` : ""}</div>
</div>`;
  })
  .join("\n")}
</div>
<div class="legend">
  <span><i class="bone solid"></i>Tatsache, Quelle im Text</span>
  <span><i class="bone open"></i>Tatsache ohne Quelle</span>
  <span><i class="bone value"></i>Wertung</span>
  <span><i class="bone solid doubted"></i>vom Normenkontrollrat bezweifelt</span>
</div>`;
}

function claimRow(c: Claim, findings: NkrFinding[]): string {
  const doubts = findings.filter((f) => f.questions.some((q) => q.claim === c.id));
  const chips = [
    `<span class="chip ${c.typ === "T" ? "" : "quiet"}">${c.typ === "T" ? "Tatsache" : "Wertung"}</span>`,
    c.typ === "T" || c.evidence !== "keine" ? `<span class="chip ${c.evidence === "keine" ? "gap" : "film"}">${EVIDENCE[c.evidence] ?? c.evidence}</span>` : "",
    ...doubts.map((f) => `<a class="chip gap" href="#${f.id}">Normenkontrollrat: ${esc(NKR_ART[f.art].toLowerCase())}</a>`),
  ].join("");
  return `<li class="claim" id="${c.id}">
  <div class="claim-head"><span class="claim-label">${esc(c.label)}</span><span class="chips">${chips}</span></div>
  <p class="claim-text">${esc(c.aussage)}</p>
  <details><summary>Wortlaut · ${esc(c.source)}</summary><blockquote>${esc(c.quote)}</blockquote></details>
</li>`;
}

function argumentSection(r: Result): string {
  const cs = r.argument.claims;
  const facts = cs.filter((c) => c.typ === "T");
  const unsourced = facts.filter((c) => c.evidence === "keine").length;
  return `<section id="argument">
<h2>Wie die Regierung das Gesetz begründet</h2>
<p class="lead">Aus dem Vorblatt und dem allgemeinen Teil der Begründung: ${n(cs.length, "tragende Aussage", "tragende Aussagen")}, geordnet nach den vier Schritten, mit denen jede Maßnahme begründet werden muss. ${facts.length} davon sind Tatsachen oder Prognosen, die man prüfen kann; bei ${unsourced} nennt der Text keine Quelle. Das heißt nicht, dass sie falsch sind, nur dass der Entwurf sie nicht belegt.</p>
${(Object.keys(STEPS) as Step[])
  .map((s) => {
    const list = cs.filter((c) => c.schritt === s);
    return `<div class="step"><h3>${esc(STEPS[s])}</h3><ol class="claims">${list.map((c) => claimRow(c, r.nkr.findings)).join("")}</ol></div>`;
  })
  .join("\n")}
</section>`;
}

function nkrSection(r: Result): string {
  const order = ["beanstandung", "zweifel", "fehlt", "empfehlung", "anerkennung"] as const;
  const fs = [...r.nkr.findings].sort((a, b) => order.indexOf(a.art) - order.indexOf(b.art));
  const byId = new Map(r.argument.claims.map((c) => [c.id, c]));
  return `<section id="nkr">
<h2>Was der Normenkontrollrat beanstandet</h2>
<p class="lead">Der Nationale Normenkontrollrat ist ein unabhängiges Gremium, das jeden Gesetzentwurf der Bundesregierung prüft, bevor das Kabinett ihn beschließt: ob Kosten und Folgen nachvollziehbar dargestellt sind. Seine Stellungnahme ist dem Entwurf beigefügt.</p>
<ol class="findings">${fs
    .map((f) => {
      const targets = f.questions.map((q) => byId.get(q.claim)).filter((c): c is Claim => !!c);
      return `<li class="finding ${f.art}" id="${f.id}">
  <div class="claim-head"><span class="tag ${f.art === "anerkennung" ? "quiet" : f.art === "empfehlung" ? "film" : "gap"}">${NKR_ART[f.art]}</span><span class="claim-label">${esc(f.label)}</span></div>
  <p class="claim-text">${esc(f.aussage)}</p>
  ${targets.length ? `<p class="links">Betrifft: ${targets.map((c) => `<a href="#${c.id}">${esc(c.label)}</a>`).join(" · ")}</p>` : ""}
  <details><summary>Wortlaut</summary><blockquote>${esc(f.quote)}</blockquote></details>
</li>`;
    })
    .join("")}</ol>
</section>`;
}

function adoptedPoints(r: Result): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const s of r.changes) for (const c of s.changes) for (const d of c.demands) {
    const m = /^br:(\d+)$/.exec(d.ref);
    if (m) out.set(Number(m[1]), [...new Set([...(out.get(Number(m[1])) ?? []), s.id])]);
  }
  return out;
}

function bundesratSection(r: Result): string {
  const ps = r.bundesrat.points;
  const adopted = adoptedPoints(r);
  const counts = (Object.keys(REPLY) as Reply[]).map((k) => ({ k, n: ps.filter((p) => p.replyKind === k).length })).filter((x) => x.n);
  const rejectedButIn = ps.filter((p) => (p.replyKind === "ablehnung" || p.replyKind === "pruefung") && adopted.has(p.nr));
  return `<section id="bundesrat">
<h2>Der Bundesrat widerspricht, die Regierung antwortet</h2>
<p class="lead">Bevor der Bundestag einen Regierungsentwurf berät, nehmen die Länder im Bundesrat Stellung, die Regierung antwortet Punkt für Punkt („Gegenäußerung“). Am ${de(r.bundesrat.date)} hat der Bundesrat ${n(ps.length, "Punkt", "Punkte")} beschlossen. ${adopted.size ? `Bei ${n(adopted.size, "Punkt", "Punkten")} deckt sich eine spätere Änderung des Gesetzes mit dem, was der Bundesrat wollte${rejectedButIn.length ? `, darunter ${rejectedButIn.length}, die die Regierung zunächst abgelehnt hatte oder nur prüfen wollte` : ""}.` : ""}</p>
<div class="tally" role="img" aria-label="Antworten der Regierung">${counts.map((c) => `<span class="seg ${REPLY_TONE[c.k]}" style="flex:${c.n}"><b>${c.n}</b> ${REPLY[c.k]}</span>`).join("")}</div>
<ol class="points">${ps
    .map((p) => {
      const into = adopted.get(p.nr);
      return `<li class="point" id="br-${p.nr}">
  <span class="nr">${p.nr}</span>
  <div class="point-body">
    <div class="claim-head"><span class="claim-label">${esc(p.label)}</span><span class="chips"><span class="chip ${REPLY_TONE[p.replyKind]}">Regierung: ${REPLY[p.replyKind]}</span>${into ? `<a class="chip film" href="#ch-${into[0]!.replace(/\W+/g, "")}">später im Gesetz: ${into.join(", ")}</a>` : ""}</span></div>
    <p class="claim-text">${esc(p.will)}</p>
    <p class="ref">${esc(p.ref)}</p>
    <details><summary>Antwort der Regierung</summary><blockquote>${esc(p.reply.length > 1800 ? p.reply.slice(0, 1800) + " …" : p.reply)}</blockquote></details>
  </div>
</li>`;
    })
    .join("")}</ol>
</section>`;
}

function changesSection(r: Result): string {
  const real = r.changes.filter((s) => s.changes.length);
  const total = real.reduce((k, s) => k + s.changes.length, 0);
  const editorial = r.changes.reduce((k, s) => k + s.editorial, 0);
  const demanded = real.reduce((k, s) => k + s.changes.filter((c) => c.demands.length).length, 0);
  return `<section id="aenderungen">
<h2>Was sich bis zum Beschluss geändert hat</h2>
<p class="lead">Der Entwurf der Regierung neben dem Gesetz, das der Bundestag am ${de(r.timeline.find((t) => t.what.startsWith("Der Bundestag beschließt"))?.date)} beschlossen hat, Satz für Satz verglichen. ${n(total, "Stelle", "Stellen")} in ${n(real.length, "Abschnitt", "Abschnitten")} haben sich inhaltlich geändert; ${n(editorial, "weitere Änderung ist", "weitere Änderungen sind")} redaktionell (neue Nummerierung, Verweise, Schreibweise). ${demanded} der inhaltlichen Änderungen hatte vorher jemand ganz oder teilweise gefordert: der Bundesrat oder eine der Stellungnahmen zur Anhörung. Das zeigt, wer was verlangt hat, nicht, wer es durchgesetzt hat.</p>
${real
  .map((s) => {
    const who = [...new Set(s.changes.flatMap((c) => c.demands.map((d) => d.from.replace(/, Punkt \d+$/, ""))))];
    return `<article class="change" id="ch-${s.id.replace(/\W+/g, "")}">
  <header><span class="para">${esc(s.id)}</span><div><h3>${esc(s.label || s.title)}</h3><p class="sub">${esc(s.title)}${s.titleBefore ? ` <span class="was">(vorher: ${esc(s.titleBefore)})</span>` : ""}</p></div></header>
  ${s.was ? `<p class="claim-text">${esc(s.was)}</p>` : ""}
  ${who.length ? `<p class="links">Gefordert von: ${who.map((w) => `<span class="who">${esc(w)}</span>`).join("")}</p>` : ""}
  <details><summary>${n(s.changes.length, "Stelle", "Stellen")} im Wortlaut</summary>
  ${s.changes
    .map(
      (c) => `<div class="diff">
    <p class="loc">${esc((c.after ?? c.before)!.loc)} · ${c.kind === "neu" ? "neu eingefügt" : c.kind === "gestrichen" ? "gestrichen" : "geändert"}</p>
    <p class="text">${c.kind === "geaendert" ? ops(c.ops) : c.kind === "neu" ? `<ins>${esc(c.after!.text)}</ins>` : `<del>${esc(c.before!.text)}</del>`}</p>
    ${c.demands.length ? `<ul class="demands">${bestPerSender(c.demands).map((d) => `<li><b>${d.ref.startsWith("br:") ? `<a href="#br-${d.ref.slice(3)}">${esc(d.from)}</a>` : esc(d.from)}</b> <span class="p">${Math.round(d.p * 100)} %${d.more ? ` · ${n(d.more + 1, "Stelle", "Stellen")}` : ""}</span><span class="q">${esc(d.text.length > 700 ? d.text.slice(0, 700) + " …" : d.text)}</span></li>`).join("")}</ul>` : ""}
  </div>`,
    )
    .join("")}
  ${s.reason ? `<div class="reason"><p class="loc">Begründung des Ausschusses</p><p>${esc(s.reason.length > 2200 ? s.reason.slice(0, 2200) + " …" : s.reason)}</p></div>` : ""}
  </details>
</article>`;
  })
  .join("\n")}
</section>`;
}

/** One line per sender: its best-matching passage, and how many of its passages ask for the same. */
function bestPerSender(ds: Demand[]): (Demand & { more: number })[] {
  const by = new Map<string, Demand[]>();
  for (const d of ds) by.set(d.from, [...(by.get(d.from) ?? []), d]);
  return [...by.values()].map((g) => ({ ...g.sort((a, b) => b.p - a.p)[0]!, more: g.length - 1 })).sort((a, b) => b.p - a.p);
}

function timeline(r: Result): string {
  return `<ol class="track">${r.timeline
    .map((t) => `<li><time datetime="${t.date}">${de(t.date)}</time><span>${t.doc ? `<a href="${esc(t.doc)}">${esc(t.what)}</a>` : esc(t.what)}</span></li>`)
    .join("")}</ol>`;
}

function method(r: Result): string {
  const t = r.tally;
  const docs = r.documents.filter((d) => d.url);
  return `<section id="methode">
<h2>Wie diese Seite entsteht</h2>
<div class="method">
<p>Grundlage sind nur amtliche Dokumente aus dem Dokumentationssystem des Bundestages (DIP, Vorgang ${esc(r.dip)}) und die Stellungnahmen zur Anhörung. Drei Arten von Maschinen teilen sich die Arbeit, damit jeder Schritt nachprüfbar bleibt:</p>
<ul>
<li><b>Ein Sprachmodell schreibt</b>: Es zieht die tragenden Aussagen aus der Begründung, listet die Befunde des Normenkontrollrats, fasst die Punkte des Bundesrates und die Änderungen in einfache Sätze. Jede Aussage muss ihre Textstelle wörtlich mitbringen; findet der Rechner die Stelle nicht im Dokument, fällt die Aussage weg (${n(r.argument.dropped.length + r.nkr.dropped, "Aussage", "Aussagen")} in diesem Lauf).</li>
<li><b>Ein Urteilsmodell entscheidet</b> (Jev von TypeSafe, mit Wahrscheinlichkeiten): ob der Text eine Quelle nennt, wie die Regierung dem Bundesrat antwortet, ob eine Änderung inhaltlich ist, wessen Forderung sie erfüllt und welche Aussage der Normenkontrollrat in Frage stellt. Gezeigt wird ein Treffer ab 50 %.</li>
<li><b>Der Rechner rechnet</b>: Er zerlegt die Drucksachen in ihre Teile, ordnet Antworten den Bundesrats-Punkten zu und vergleicht Entwurf und Beschluss Satz für Satz.</li>
</ul>
<p>Grenzen: Die Wortprotokolle der Anhörungen sind noch nicht ausgewertet, nur die schriftlichen Stellungnahmen (${r.statements.length}). Forderungen findet die Maschine über den genannten Paragrafen oder gemeinsame Wörter; eine Forderung, die beides nicht hat, fehlt. Verglichen ist nur Artikel 1, das Wärmeplanungsgesetz selbst, nicht die Änderungen am Baugesetzbuch. Alles hier ist maschinell erstellt und von keinem Menschen geprüft.</p>
<p class="small">Stand ${de(r.made.slice(0, 10))} · ${t.llmCalls + t.llmCached} Aufrufe des Sprachmodells · ${t.jevCalls + t.jevCached} Anfragen an das Urteilsmodell</p>
<details><summary>Die Dokumente (${docs.length})</summary><ul class="docs">${docs.map((d) => `<li><a href="${esc(d.url)}">${esc(d.filename)}</a> <span>${esc(d.kind.replace(/^drucksache:/, "Drucksache: ").replace("consultation_document", "Wortprotokoll"))}</span></li>`).join("")}</ul></details>
</div>
</section>`;
}

const CSS = `
/* Layout: one reading column on a light box; the four-step strip is the only figure. */
:root {
  --paper: #edf1f3; --sheet: #f8fafb; --ink: #14212b; --muted: #55666f; --rule: #cdd7dd;
  --film: #0d6b7b; --film-soft: #d2e6ea; --gap: #9a5a00; --gap-soft: #f3e4cb;
  --yes: #2d7449; --no: #a8392d; --wait: #56688f; --part: #6c7a2c;
  --display: "Newsreader", "Iowan Old Style", Georgia, serif;
  --text: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --paper: #0e1920; --sheet: #13222b; --ink: #e2ebef; --muted: #95a8b2; --rule: #24363f;
  --film: #63c2d1; --film-soft: #133640; --gap: #e0a24a; --gap-soft: #3a2a13;
  --yes: #72bf8f; --no: #e17f72; --wait: #a3b4dc; --part: #c2cc7a; color-scheme: dark } }
:root[data-theme="dark"] {
  --paper: #0e1920; --sheet: #13222b; --ink: #e2ebef; --muted: #95a8b2; --rule: #24363f;
  --film: #63c2d1; --film-soft: #133640; --gap: #e0a24a; --gap-soft: #3a2a13;
  --yes: #72bf8f; --no: #e17f72; --wait: #a3b4dc; --part: #c2cc7a; color-scheme: dark }
body { background: var(--paper); color: var(--ink); font: 16px/1.6 var(--text); }
.wrap { max-width: 50rem; margin: 0 auto; padding-block: 2.5rem 4rem; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: grid; gap: 3.5rem; }
a { color: var(--film); text-underline-offset: 2px; }
a:focus-visible, summary:focus-visible { outline: 2px solid var(--film); outline-offset: 2px; border-radius: 2px; }
h1, h2, h3 { font-family: var(--display); font-weight: 500; text-wrap: balance; margin: 0; letter-spacing: -0.01em; }
h1 { font-size: clamp(2.2rem, 6vw, 3.4rem); line-height: 1.05; }
h2 { font-size: 1.8rem; line-height: 1.15; }
h3 { font-size: 1.25rem; line-height: 1.25; }
p { margin: 0; }
.kicker { color: var(--muted); font-size: 0.95rem; }
.hero { display: grid; gap: 1.25rem; }
.hero .lead { font-size: 1.12rem; max-width: 40rem; }
.lead { color: var(--ink); max-width: 42rem; }
section { display: grid; gap: 1.25rem; }
.track { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.75rem 1rem; border-top: 2px solid var(--ink); padding-top: 0.75rem; }
.track li { display: grid; gap: 0.15rem; font-size: 0.86rem; line-height: 1.35; }
.track time { font-variant-numeric: tabular-nums; font-weight: 600; }
.track a { color: var(--ink); text-decoration-color: var(--rule); }
.strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.75rem; background: var(--sheet); border: 1px solid var(--rule); border-radius: 6px; padding: 1.1rem; }
.vert { display: grid; grid-template-rows: auto 1fr auto; gap: 0.6rem; min-width: 0; }
.vert-name { font-family: var(--display); font-size: 1.02rem; line-height: 1.2; min-height: 2.5em; }
.vert-count { font-size: 0.78rem; color: var(--muted); line-height: 1.35; }
.bones { display: flex; flex-wrap: wrap; align-content: flex-start; gap: 5px; }
.bone { display: inline-block; width: 22px; height: 30px; border-radius: 3px; border: 2px solid var(--film); box-sizing: border-box; position: relative; }
.bone.solid { background: var(--film); }
.bone.open { background: transparent; border-style: dashed; border-color: var(--gap); }
.bone.value { background: repeating-linear-gradient(135deg, var(--film-soft) 0 3px, transparent 3px 6px); border-color: var(--muted); }
.bone.doubted::after { content: ""; position: absolute; top: -5px; right: -5px; width: 9px; height: 9px; border-radius: 50%; background: var(--gap); border: 2px solid var(--sheet); }
a.bone:hover { transform: translateY(-2px); }
.legend { display: flex; flex-wrap: wrap; gap: 0.4rem 1.25rem; font-size: 0.82rem; color: var(--muted); }
.legend span { display: inline-flex; align-items: center; gap: 0.45rem; }
.legend .bone { width: 14px; height: 19px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.step { display: grid; gap: 0.5rem; }
.step h3 { border-bottom: 1px solid var(--rule); padding-bottom: 0.35rem; }
ol.claims, ol.findings, ol.points, ul.demands, ul.docs { list-style: none; margin: 0; padding: 0; }
.claim, .finding { padding: 0.8rem 0; border-bottom: 1px solid var(--rule); display: grid; gap: 0.35rem; }
.claim-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.35rem 0.75rem; justify-content: space-between; }
.claim-label { font-weight: 600; }
.claim-text { max-width: 42rem; }
.chips { display: inline-flex; flex-wrap: wrap; gap: 0.35rem; }
.chip, .tag { font-size: 0.74rem; line-height: 1; padding: 0.3rem 0.5rem; border-radius: 999px; border: 1px solid var(--rule); color: var(--muted); white-space: nowrap; text-decoration: none; }
.chip.film, .tag.film { color: var(--film); border-color: var(--film); }
.chip.gap, .tag.gap { color: var(--gap); border-color: var(--gap); background: var(--gap-soft); }
.chip.quiet, .tag.quiet { border-style: dashed; }
.chip.yes { color: var(--yes); border-color: var(--yes); }
.chip.no { color: var(--no); border-color: var(--no); }
.chip.wait, .chip.note { color: var(--wait); border-color: var(--wait); }
.chip.part { color: var(--part); border-color: var(--part); }
.chip.else { color: var(--film); border-color: var(--film); border-style: dashed; }
details > summary { cursor: pointer; color: var(--muted); font-size: 0.85rem; width: fit-content; }
details[open] > summary { margin-bottom: 0.4rem; }
blockquote { margin: 0; padding: 0.6rem 0.9rem; border-left: 3px solid var(--film); background: var(--sheet); font-family: var(--display); font-size: 1.02rem; line-height: 1.55; }
.links { font-size: 0.88rem; color: var(--muted); }
.who { display: inline-block; margin: 0 0.35rem 0.3rem 0; padding: 0.15rem 0.45rem; background: var(--film-soft); border-radius: 3px; color: var(--ink); font-size: 0.82rem; }
.tally { display: flex; border-radius: 4px; overflow: hidden; font-size: 0.8rem; min-height: 2.4rem; }
.seg { display: flex; align-items: center; gap: 0.3rem; padding: 0.35rem 0.5rem; color: var(--paper); white-space: nowrap; overflow: hidden; min-width: 0; }
.seg.yes { background: var(--yes); } .seg.no { background: var(--no); } .seg.wait, .seg.note { background: var(--wait); } .seg.part { background: var(--part); } .seg.else { background: var(--film); }
.point { display: grid; grid-template-columns: 2.2rem minmax(0, 1fr); gap: 0.5rem; padding: 0.8rem 0; border-bottom: 1px solid var(--rule); }
.point .nr { font-family: var(--display); font-size: 1.3rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.point-body { display: grid; gap: 0.35rem; min-width: 0; }
.ref { font-size: 0.8rem; color: var(--muted); }
.change { display: grid; gap: 0.6rem; padding: 1rem 0; border-bottom: 1px solid var(--rule); }
.change header { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: 0.75rem; align-items: baseline; }
.para { font-family: var(--display); font-size: 1.5rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sub { font-size: 0.85rem; color: var(--muted); }
.was { font-style: italic; }
.diff { display: grid; gap: 0.35rem; padding: 0.6rem 0; border-top: 1px dashed var(--rule); }
.loc { font-size: 0.78rem; color: var(--muted); }
.diff .text { font-family: var(--display); font-size: 1.02rem; line-height: 1.6; overflow-wrap: anywhere; }
ins { text-decoration: none; background: var(--film-soft); color: var(--ink); border-bottom: 2px solid var(--film); }
del { color: var(--no); text-decoration-thickness: 1px; }
.demands li { display: grid; grid-template-columns: auto auto; justify-content: start; gap: 0.1rem 0.5rem; font-size: 0.85rem; padding: 0.35rem 0 0.35rem 0.75rem; border-left: 2px solid var(--film-soft); }
.demands .p { color: var(--muted); font-variant-numeric: tabular-nums; }
.demands .q { grid-column: 1 / -1; color: var(--muted); }
.reason { background: var(--sheet); padding: 0.7rem 0.9rem; border-radius: 4px; font-size: 0.92rem; display: grid; gap: 0.3rem; }
.method { display: grid; gap: 0.8rem; max-width: 42rem; }
.method ul { margin: 0; padding-left: 1.1rem; display: grid; gap: 0.4rem; }
.small { font-size: 0.82rem; color: var(--muted); }
.docs li { font-size: 0.85rem; display: flex; flex-wrap: wrap; gap: 0 0.6rem; }
.docs span { color: var(--muted); }
.notice { border: 1px solid var(--gap); background: var(--gap-soft); padding: 0.7rem 0.9rem; border-radius: 4px; font-size: 0.92rem; }
@media (max-width: 640px) {
  .strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .change header { grid-template-columns: 1fr; gap: 0.2rem; }
}
@media (prefers-reduced-motion: reduce) { a.bone:hover { transform: none; } }
`;

export function render(r: Result): string {
  const facts = r.argument.claims.filter((c) => c.typ === "T");
  const unsourced = facts.filter((c) => c.evidence === "keine").length;
  const critical = r.nkr.findings.filter((f) => f.art === "beanstandung" || f.art === "zweifel" || f.art === "fehlt").length;
  const rejected = r.bundesrat.points.filter((p) => p.replyKind === "ablehnung").length;
  const changed = r.changes.filter((s) => s.changes.length).length;
  const vote = r.vote ? `Im Ausschuss dafür: ${r.vote.for.join(", ")}; dagegen: ${r.vote.against.join(", ")}${r.vote.abstain.length ? `; enthalten: ${r.vote.abstain.join(", ")}` : ""}.` : "";
  return `<title>${esc(r.lawName.replace(/\s*\(.*\)$/, ""))} durchleuchtet</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=Newsreader:opsz,wght@6..72,400;6..72,500&display=swap">
<style>${CSS}</style>
<main class="wrap">
<header class="hero">
  <p class="kicker">Gesetzentwurf der Bundesregierung · Drucksache ${esc(r.drs)} · <a href="${esc(r.url)}">Vorgang im Bundestag</a></p>
  <h1>${esc(r.lawName)}</h1>
  <p class="lead">Was die Regierung behauptet, womit sie es belegt, wer widersprochen hat und was davon im beschlossenen Gesetz ankam. ${n(r.argument.claims.length, "tragende Aussage", "tragende Aussagen")}, ${unsourced} davon Tatsachen ohne Quelle im Text. ${n(critical, "Einwand", "Einwände")} des Normenkontrollrats, ${n(r.bundesrat.points.length, "Punkt", "Punkte")} des Bundesrates, ${rejected} davon von der Regierung abgelehnt. Bis zum Beschluss inhaltlich geändert: ${n(changed, "Abschnitt", "Abschnitte")}. ${esc(vote)}</p>
  <p class="notice">Maschinell erstellt aus den amtlichen Dokumenten, von keinem Menschen geprüft. Jede Aussage nennt ihre Textstelle wörtlich; bitte dort nachlesen, bevor Sie sie verwenden.</p>
  ${timeline(r)}
</header>
<section id="roentgenbild">
  <h2>Das Argument auf einen Blick</h2>
  <p class="lead">Jedes Kästchen ist eine tragende Aussage der Regierung, von der Lage bis zur Abwägung. Wo die Kästchen offen sind, behauptet der Entwurf Tatsachen, ohne eine Quelle zu nennen.</p>
  ${strip(r)}
</section>
${argumentSection(r)}
${nkrSection(r)}
${bundesratSection(r)}
${changesSection(r)}
${method(r)}
</main>`;
}
