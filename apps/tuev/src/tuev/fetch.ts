/**
 * Fetches a source from the web and keeps what it read: address, time, fingerprint and full text. Only public
 * http(s) addresses (nothing on this machine or a private network), with a size limit and a deadline; a site
 * that asks robots to stay away is left alone, and a failed address is not asked again.
 */

import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { readFileText } from "@policy/ki/lesen";

import { merkeSeite, nichtGemerkt, NUR_GEMERKT, seite } from "../db.ts";

export interface Snapshot {
  url: string;
  finalUrl: string;
  title: string;
  fetchedAt: string;
  sha256: string;
  text: string;
}
export type Fetched = { ok: true; doc: Snapshot } | { ok: false; url: string; error: string; at: string };

const UA = "Mozilla/5.0 (compatible; Gesetzespruefung/0.1; Recherche zu Gesetzentwuerfen)";
const MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT = 40_000;

function privateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const s = ip.toLowerCase();
    const v4 = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s)?.[1];
    return v4 ? privateAddress(v4) : s === "::" || s === "::1" || /^(fc|fd|fe[89ab])/.test(s);
  }
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function allowed(url: URL): Promise<void> {
  if (!/^https?:$/.test(url.protocol)) throw new Error("keine Webadresse");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Error("ungewöhnlicher Port");
  const ips = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true });
  if (!ips.length || ips.some((i) => privateAddress(i.address))) throw new Error("keine öffentliche Adresse");
}

async function get(start: string): Promise<{ url: string; type: string; bytes: Uint8Array }> {
  let url = new URL(start);
  const signal = AbortSignal.timeout(TIMEOUT);
  for (let hop = 0; hop < 6; hop++) {
    await allowed(url);
    const r = await fetch(url, { redirect: "manual", signal, headers: { "user-agent": UA, accept: "text/html,application/pdf;q=0.9,*/*;q=0.5", "accept-language": "de,en;q=0.7" } });
    const to = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && to) {
      url = new URL(to, url);
      continue;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("zu groß");
    const chunks: Uint8Array[] = [];
    let n = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      n += c.length;
      if (n > MAX_BYTES) throw new Error("zu groß");
      chunks.push(c);
    }
    return { url: url.href, type: r.headers.get("content-type") ?? "", bytes: new Uint8Array(Buffer.concat(chunks)) };
  }
  throw new Error("zu viele Weiterleitungen");
}

const robots = new Map<string, Promise<string[]>>();
/** The paths a site keeps robots out of ("User-agent: *"). */
function disallowed(origin: string): Promise<string[]> {
  let p = robots.get(origin);
  if (!p) {
    p = get(`${origin}/robots.txt`)
      .then((r) => {
        const out: string[] = [];
        let mine = false;
        let inAgents = false;
        for (const raw of new TextDecoder().decode(r.bytes).slice(0, 200_000).split(/\r?\n/)) {
          const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(raw);
          if (!m) continue;
          const k = m[1]!.toLowerCase();
          if (k === "user-agent") {
            if (!inAgents) mine = false;
            inAgents = true;
            if (m[2] === "*") mine = true;
          } else {
            inAgents = false;
            if (k === "disallow" && mine && m[2]) out.push(m[2]);
          }
        }
        return out;
      })
      .catch(() => []);
    robots.set(origin, p);
  }
  return p;
}
const blocked = (path: string, rules: string[]) =>
  rules.some((r) => new RegExp("^" + r.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$|\$$/, "$")).test(path));

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", ndash: "–", mdash: "—", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", sbquo: "‚", laquo: "«", raquo: "»", hellip: "…", euro: "€", sect: "§", shy: "", eacute: "é", egrave: "è", agrave: "à", aring: "å", Aring: "Å", oslash: "ø", Oslash: "Ø", aelig: "æ", middot: "·", bull: "•", deg: "°", sup2: "²", frac12: "½" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ENT[e] ?? all;
    const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : "";
  });

/** The readable words of a web page: no scripts, menus or footers; one line per block. */
export function htmlText(html: string): { title: string; text: string } {
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const strip = (h: string, tag: string) => h.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}\\s*>`, "gi"), " ");
  let h = html.replace(/<!--[\s\S]*?-->/g, " ");
  for (const t of ["script", "style", "noscript", "svg", "template", "iframe"]) h = strip(h, t);
  const words = (x: string) =>
    decode(
      x
        .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/td|\/th|\/blockquote|\/figcaption)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, " "),
    )
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  let lean = h;
  for (const t of ["nav", "footer", "form", "aside"]) lean = strip(lean, t);
  const a = words(lean);
  const b = words(h);
  return { title, text: a.length > 800 || a.length > b.length * 0.4 ? a : b };
}

function charset(type: string, bytes: Uint8Array): string {
  const c = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(bytes.slice(0, 4000)))?.[1] ?? "utf-8";
  try {
    new TextDecoder(c);
    return c;
  } catch {
    return "utf-8";
  }
}

/** Fetches a page once per bill; afterwards the snapshot in the database is the source (table seiten). */
export async function fetchSource(url: string, fall: string): Promise<Fetched> {
  const key = createHash("sha256").update(url).digest("hex").slice(0, 20);
  const kept = await seite<Fetched>(fall, key);
  if (kept) return kept;
  if (NUR_GEMERKT) nichtGemerkt(`seite ${url}`);
  let out: Fetched;
  const at = new Date().toISOString();
  try {
    const u = new URL(url);
    if (blocked(u.pathname + u.search, await disallowed(u.origin))) throw new Error("die Seite bittet Suchprogramme, fernzubleiben");
    const r = await get(url);
    const pdf = /pdf/i.test(r.type) || new TextDecoder("latin1").decode(r.bytes.slice(0, 5)) === "%PDF-";
    let text: string;
    let title = "";
    if (pdf) {
      const p = await readFileText(r.bytes, "quelle.pdf", "application/pdf", { maxChars: 1_500_000 });
      if (!("text" in p)) throw new Error("PDF ohne lesbaren Text");
      text = p.text;
    } else if (/html|xml|text\/plain/i.test(r.type) || !r.type) {
      ({ title, text } = htmlText(new TextDecoder(charset(r.type, r.bytes)).decode(r.bytes)));
    } else throw new Error(`unlesbares Format (${r.type})`);
    if (text.length < 400) throw new Error("kaum Text auf der Seite");
    out = { ok: true, doc: { url, finalUrl: r.url, title, fetchedAt: at, sha256: createHash("sha256").update(r.bytes).digest("hex"), text } };
  } catch (e) {
    out = { ok: false, url, error: String((e as Error).message).slice(0, 200), at };
  }
  await merkeSeite(fall, key, url, out.ok, out.ok ? out.doc.fetchedAt : out.at, out);
  return out;
}

const STOP = new Set("der die das den dem des ein eine einer eines einem einen und oder nicht zu zur zum im in ist sind wird werden wurde nach von vom mit für auf als bei aus an auch sich es so dass sowie über unter diese dieser dieses kann können soll muss hat haben wie wenn nur noch mehr the of and to for with from that this are was were has have".split(" "));
const terms = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w));

/** The opening of a long document plus the passages closest to what we are looking for, in their order. */
export function relevantText(text: string, lookingFor: string, room: number): string {
  if (text.length <= room) return text;
  const size = 1400;
  const parts: string[] = [];
  for (let i = 0; i < text.length; ) {
    let end = Math.min(text.length, i + size);
    const nl = text.lastIndexOf("\n", end);
    if (end < text.length && nl > i + size * 0.6) end = nl;
    parts.push(text.slice(i, end));
    i = end;
  }
  const want = new Set(terms(lookingFor));
  const df = new Map<string, number>();
  const bags = parts.map((p) => {
    const bag = new Map<string, number>();
    for (const w of terms(p)) if (want.has(w)) bag.set(w, (bag.get(w) ?? 0) + 1);
    for (const w of bag.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    return bag;
  });
  const score = bags.map((b) => [...b].reduce((s, [w, n]) => s + (n / (n + 1.2)) * Math.log(1 + parts.length / df.get(w)!), 0));
  const take = new Set<number>([0]);
  let used = parts[0]!.length;
  for (const i of score.map((_, k) => k).sort((a, b) => score[b]! - score[a]!)) {
    if (used + parts[i]!.length > room) break;
    if (!take.has(i)) {
      take.add(i);
      used += parts[i]!.length;
    }
  }
  const idx = [...take].sort((a, b) => a - b);
  return idx.map((i, k) => (k && idx[k - 1] !== i - 1 ? "\n[…]\n" : "") + parts[i]).join("");
}
