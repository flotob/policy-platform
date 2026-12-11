/**
 * The reading process (lesen.ts readFileText): parses one uploaded file and answers with one line of JSON on
 * stdout — {"text"} or {"scan": media type} or {"unreadable": message}. Started with a memory ceiling and a
 * deadline and without the server's secrets; a doctored file can only end this process, never the server.
 *
 * Usage: tsx lesen-prozess.ts <filename> <mime or ""> <max characters>, the file's bytes on stdin.
 */
import { parseFile, UnreadableFile } from "./lesen.ts";

const [filename = "", mime = "", max = ""] = process.argv.slice(2);
const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);

let answer: Record<string, string>;
try {
  const r = await parseFile(new Uint8Array(Buffer.concat(chunks)), filename, mime || null, Number(max) || undefined);
  answer = "text" in r ? { text: r.text } : { scan: r.scan };
} catch (e) {
  answer = e instanceof UnreadableFile ? { unreadable: e.message } : { error: String((e as Error)?.message ?? e).slice(0, 300) };
}
// Exit as soon as the answer is out: the PDF reader may keep timers alive.
process.stdout.write(JSON.stringify(answer), () => process.exit(0));
