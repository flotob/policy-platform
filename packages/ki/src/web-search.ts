/**
 * A model that may search the web, and nothing else: the one tool is WebSearch. It does not open pages —
 * code fetches them (and checks every quote against the fetched text). Everything the search returned is
 * recorded, so a source the model names but never found can be refused.
 *
 * Kept apart from AgentSdkProvider, which reads citizens' uploads and has no tools at all. Used by the
 * Gesetzes-TÜV only; streit.bar must never call it (model calls on citizens' texts get no tools, 2026-11-20).
 */

import { query } from "@anthropic-ai/claude-agent-sdk";

import type { CallProvenance } from "./provider.ts";
import { promptHash } from "./provider.ts";

export interface SearchRequest {
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  model?: string;
  maxTurns?: number;
}

export interface SearchResult<T> {
  output: T;
  /** the searches the model ran, in order */
  queries: string[];
  /** every address the searches returned */
  seen: { url: string; title: string }[];
  provenance: CallProvenance;
}

export function linksIn(text: string): { url: string; title: string }[] {
  const out: { url: string; title: string }[] = [];
  for (const m of text.matchAll(/Links: (\[[\s\S]*?\}\])/g)) {
    try {
      for (const l of JSON.parse(m[1]!) as { url?: string; title?: string }[]) if (l.url) out.push({ url: l.url, title: l.title ?? "" });
    } catch {
      /* not the list we know */
    }
  }
  return out;
}

export async function searchWeb<T>(req: SearchRequest): Promise<SearchResult<T>> {
  const model = req.model ?? process.env.LLM_MODEL ?? "claude-sonnet-5-5";
  const startedAt = new Date();
  const queries: string[] = [];
  const seen = new Map<string, string>();
  let output: T | undefined;
  for await (const message of query({
    prompt: req.prompt,
    options: {
      model,
      systemPrompt: req.system,
      tools: ["WebSearch"],
      allowedTools: ["WebSearch"],
      settingSources: [],
      mcpServers: {},
      strictMcpConfig: true,
      persistSession: false,
      maxTurns: req.maxTurns ?? 24,
      outputFormat: { type: "json_schema", schema: req.schema },
    } as never,
  })) {
    const m = message as unknown as { type: string; subtype?: string; structured_output?: T; message?: { content?: unknown } };
    const blocks = Array.isArray(m.message?.content) ? (m.message.content as Record<string, unknown>[]) : [];
    if (m.type === "assistant") {
      for (const b of blocks) if (b.type === "tool_use" && b.name === "WebSearch") queries.push(String((b.input as { query?: string })?.query ?? ""));
    } else if (m.type === "user") {
      for (const b of blocks) {
        if (b.type !== "tool_result") continue;
        const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
        for (const l of linksIn(text)) if (!seen.has(l.url)) seen.set(l.url, l.title);
      }
    } else if (m.type === "result") {
      if (m.subtype !== "success") throw new Error(`web search call failed: ${m.subtype}`);
      output = m.structured_output;
    }
  }
  if (output === undefined) throw new Error("web search call produced no structured output");
  return {
    output,
    queries,
    seen: [...seen].map(([url, title]) => ({ url, title })),
    provenance: {
      provider: "agent-sdk-websearch",
      model,
      promptHash: promptHash(req),
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - startedAt.getTime(),
    },
  };
}
