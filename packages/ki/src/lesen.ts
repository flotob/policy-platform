/**
 * Z1 — text comes in: the full text of an uploaded statement (PDF, DOCX,
 * plain text). Offsets of every move point into exactly this string, so it is
 * stored once (submissions.text) and never re-extracted.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class UnreadableFile extends Error {
  override name = "UnreadableFile";
}

/** Reads a scanned page (PDF without a text layer, or a photo) and returns its words. */
export type Ocr = (bytes: Uint8Array, mediaType: string) => Promise<string>;

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
/**
 * Line ends without trailing blanks, at most one empty line in a row. In linear time: the old regex
 * /[ \t]+\n/ backtracked over every run of blanks, so a file of 20 MB of spaces blocked the server for hours
 * (security review 2026-12-09).
 */
export function cleanText(t: string): string {
  const lines = t.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    let end = l.length;
    while (end > 0 && (l.charCodeAt(end - 1) === 32 || l.charCodeAt(end - 1) === 9)) end--;
    if (end < l.length) lines[i] = l.slice(0, end);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** More than this is not a statement any more; it would cost thousands of model calls. Town documents get more. */
export const TEXT_MAX = 200_000;
/** A PDF with more pages is refused before its text is read. */
export const PDF_MAX_PAGES = 300;
const NO_TEXT = "In der Datei steht kein lesbarer Text. Ist sie eingescannt? Dann bitte mit Texterkennung erneut speichern.";

/** A Word file unpacks to at most this much; anything larger is refused before it is read. */
export const DOCX_MAX_UNPACKED = 50 * 1024 * 1024;
const DOCX_MAX_PARTS = 5000;


/**
 * A Word file is a ZIP archive, and the web server itself unpacks it. A doctored file of 1 MB can unpack
 * to gigabytes and take the whole site down. So before mammoth reads it, every part it may read is unpacked
 * here once with a hard ceiling on what comes out: the sizes and the count the archive declares can lie,
 * the ceiling cannot.
 */
export function checkDocxSize(bytes: Uint8Array, max = DOCX_MAX_UNPACKED): void {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tooBig = () =>
    new UnreadableFile(`Die Word-Datei ist ausgepackt größer als ${Math.round(max / 1024 / 1024)} MB. Bitte als PDF speichern und das hochladen.`);
  const damaged = () => new UnreadableFile("Die Word-Datei ist beschädigt. Bitte neu speichern oder als PDF hochladen.");
  // The archive's table of contents ends with a fixed record in the last 22 bytes (plus up to 64 KB of comment).
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw damaged();
  let p = b.readUInt32LE(end + 16);
  if (p === 0xffffffff) throw tooBig(); // ZIP64: no Word file needs it
  // A Word file starts with its first part; data in front of the archive (which shifts every offset) is refused.
  if (p + b.readUInt32LE(end + 12) !== end || b.readUInt32LE(0) !== 0x04034b50) throw damaged();
  // Walk the table of contents entry by entry, as the reader (JSZip, inside mammoth) does — the declared
  // count can lie, the entries cannot hide.
  let used = 0;
  let parts = 0;
  while (p < end) {
    if (p + 46 > end || b.readUInt32LE(p) !== 0x02014b50) throw damaged();
    if (++parts > DOCX_MAX_PARTS) throw tooBig();
    const method = b.readUInt16LE(p + 10);
    const packed = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28);
    const local = b.readUInt32LE(p + 42);
    const extraLen = b.readUInt16LE(p + 30);
    const name = b.toString("utf8", p + 46, p + 46 + nameLen);
    if (packed === 0xffffffff || local === 0xffffffff) throw tooBig();
    if (local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50) throw damaged();
    const localNameLen = b.readUInt16LE(local + 26);
    const localExtraLen = b.readUInt16LE(local + 28);
    const start = local + 30 + localNameLen + localExtraLen;
    if (start + packed > b.length) throw damaged();
    // The reader inside mammoth must see the same names as this walk: the name in the table of contents and in
    // the entry itself agree, no second "Unicode" name (extra field 0x7075) and no path tricks.
    if (b.toString("utf8", local + 30, local + 30 + localNameLen) !== name) throw damaged();
    if (hasExtra(b, p + 46 + nameLen, extraLen, 0x7075) || hasExtra(b, local + 30 + localNameLen, localExtraLen, 0x7075)) throw damaged();
    if (name.includes("..") || name.startsWith("/") || name.includes("\\")) throw damaged();
    // Every packed part is unpacked against the ceiling, pictures too: a part's name says nothing about what the
    // reader will parse (a main document filed under "media/" once passed unchecked). Real pictures barely shrink
    // when packed, so they cost here what they cost in the upload.
    if (method === 0) used += packed;
    else if (method === 8) {
      try {
        used += inflateRawSync(b.subarray(start, start + packed), { maxOutputLength: Math.max(1, max - used) }).length;
      } catch (e) {
        throw e instanceof RangeError || (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? tooBig() : damaged();
      }
    } else throw damaged();
    if (used > max) throw tooBig();
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  if (p !== end) throw damaged();
}

/** Whether the extra-field block at `at` (length `len`) holds a field with this header id. */
function hasExtra(b: Buffer, at: number, len: number, id: number): boolean {
  for (let q = at; q + 4 <= at + len && q + 4 <= b.length; q += 4 + b.readUInt16LE(q + 2)) if (b.readUInt16LE(q) === id) return true;
  return false;
}

export type Parsed = { text: string } | { scan: string };

function finish(raw: string, maxChars: number): string {
  const text = cleanText(raw);
  if (text.length < 40) throw new UnreadableFile(NO_TEXT);
  if (text.length > maxChars) {
    throw new UnreadableFile(
      `Der Text ist sehr lang (${text.length.toLocaleString("de-DE")} Zeichen). Die Maschine liest bis ${maxChars.toLocaleString("de-DE")} Zeichen. Bitte schicken Sie die wichtigsten Teile oder teilen Sie den Text auf.`,
    );
  }
  return text;
}

/**
 * The text of a PDF, Word or text file, or which picture the machine has to read (a photo, or a PDF without a
 * text layer). Runs in the reading process (lesen-prozess.ts), never in the web server: the parsers have no
 * bound of their own on time or memory.
 */
export async function parseFile(bytes: Uint8Array, filename: string, mime: string | null, maxChars = TEXT_MAX): Promise<Parsed> {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  const image = mime && Object.values(IMAGES).includes(mime) ? mime : IMAGES[ext];
  if (image) return { scan: image };
  let text: string;
  if (mime === "application/pdf" || ext === "pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    if (pdf.numPages > PDF_MAX_PAGES) {
      throw new UnreadableFile(`Das PDF hat ${pdf.numPages} Seiten; die Maschine liest höchstens ${PDF_MAX_PAGES}. Bitte schicken Sie die wichtigen Teile.`);
    }
    const { text: pages } = await extractText(pdf, { mergePages: false });
    text = (pages as string[]).join("\n\n");
    if (cleanText(text).length < 40) return { scan: "application/pdf" };
  } else if (mime === DOCX || ext === "docx") {
    checkDocxSize(bytes);
    text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  } else if (mime?.startsWith("text/") || ["txt", "md", "text"].includes(ext)) {
    text = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  } else {
    throw new UnreadableFile(`Dateien dieser Art kann die Maschine nicht lesen (${ext || mime}). Bitte als PDF, DOCX oder Text hochladen.`);
  }
  return { text: finish(text, maxChars) };
}

// ——— the reading process ——————————————————————————————————————————————————

/** Memory and time of one reading, and how many run at once in this server process. */
export const READING = { heapMb: 512, timeoutMs: 60_000, parallel: 2, queue: 4 };

let running = 0;
const waiting: (() => void)[] = [];

function findUp(rel: string): string | null {
  let d = process.cwd();
  for (let i = 0; i < 8; i++) {
    const p = join(d, rel);
    if (existsSync(p)) return p;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

/**
 * Parses a file in a process of its own with a memory ceiling and a deadline (security review 2026-12-09: a
 * doctored PDF or Word file, or a page of blanks, could exhaust the memory or block the web server, which also
 * runs the job worker). The process gets no secrets: only PATH, HOME and its own limits. `failFast` (the
 * public upload): refuse at once when many readings are already waiting instead of queueing.
 */
export async function readFileText(
  bytes: Uint8Array,
  filename: string,
  mime: string | null,
  opts: { maxChars?: number; failFast?: boolean } = {},
): Promise<Parsed> {
  if (running >= READING.parallel) {
    if (opts.failFast && waiting.length >= READING.queue) {
      throw new UnreadableFile("Gerade werden viele Dateien gelesen. Bitte versuchen Sie es in einer Minute noch einmal.");
    }
    await new Promise<void>((r) => waiting.push(r));
  }
  running++;
  try {
    return await readInChild(bytes, filename, mime, opts.maxChars ?? TEXT_MAX);
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function readInChild(bytes: Uint8Array, filename: string, mime: string | null, maxChars: number): Promise<Parsed> {
  const tsx = findUp("node_modules/.bin/tsx");
  const script = findUp("packages/ki/src/lesen-prozess.ts");
  if (!tsx || !script) return Promise.reject(new Error("Der Leseprozess ist nicht zu finden (tsx oder lesen-prozess.ts)."));
  return new Promise((done, fail) => {
    const child = spawn(tsx, [script, filename, mime ?? "", String(maxChars)], {
      cwd: resolve(dirname(script), ".."), // packages/ki, which has the readers as dependencies
      detached: true, // its own process group: a deadline kills tsx and the node it starts
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_OPTIONS: `--max-old-space-size=${READING.heapMb}`,
      } as unknown as NodeJS.ProcessEnv,
    });
    let out = "";
    let settled = false;
    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    };
    const end = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      kill();
      f();
    };
    const timer = setTimeout(
      () => end(() => fail(new UnreadableFile("Die Datei ist zu aufwendig zu lesen. Bitte als einfaches PDF oder als Text speichern und erneut hochladen."))),
      READING.timeoutMs,
    );
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString("utf8");
      if (out.length > 16 * 1024 * 1024) end(() => fail(new UnreadableFile("Die Datei ist zu groß zum Lesen.")));
    });
    child.stderr.on("data", () => {});
    child.on("error", (e) => end(() => fail(e)));
    child.on("close", () =>
      end(() => {
        let r: { text?: string; scan?: string; unreadable?: string; error?: string } | null = null;
        try {
          r = JSON.parse(out);
        } catch {
          // Out of memory, or killed: the file is too big or too nested for the reader.
          return fail(new UnreadableFile("Die Datei ist zu groß oder zu verschachtelt, um sie zu lesen. Bitte als einfaches PDF oder als Text speichern."));
        }
        if (r?.text !== undefined) return done({ text: r.text });
        if (r?.scan) return done({ scan: r.scan });
        if (r?.unreadable) return fail(new UnreadableFile(r.unreadable));
        // The parser gave up on the file (broken or doctored XML, a damaged PDF): for the person it is a damaged file.
        console.warn(`[lesen] ${filename}: ${r?.error ?? "unbekannt"}`);
        fail(new UnreadableFile("Die Datei ist beschädigt oder lässt sich nicht lesen. Bitte neu speichern oder als PDF hochladen."));
      }),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  });
}

/**
 * The text of a file, read in the reading process. With `ocr` (the machine's reader, in a background job) a
 * scanned PDF or a photographed letter is read from its images; without it such a file is refused.
 */
export async function extractFileText(bytes: Uint8Array, filename: string, mime: string | null, ocr?: Ocr, opts: { maxChars?: number } = {}): Promise<string> {
  const r = await readFileText(bytes, filename, mime, opts);
  if ("text" in r) return r.text;
  if (!ocr) throw new UnreadableFile(r.scan === "application/pdf" ? NO_TEXT : "Dateien dieser Art kann die Maschine nicht lesen. Bitte als PDF, DOCX oder Text hochladen.");
  return finish(await ocr(bytes, r.scan), opts.maxChars ?? TEXT_MAX);
}
