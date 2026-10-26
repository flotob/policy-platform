/**
 * Every model answer is kept on disk with its provenance, keyed by the exact
 * request: a rerun asks nothing twice, and every judgment on the page can be
 * traced to the raw answer it came from (.cache/<case>/{llm,jev}/<hash>.json).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CallProvenance, EntryType, GenerateRequest, JevJudge, JudgeProvenance, LlmProvider, Questions } from "@policy/llm";

export interface Tally {
  llmCalls: number;
  llmCached: number;
  llmMs: number;
  jevCalls: number;
  jevCached: number;
  jevTokens: number;
}

const hash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 24);

export class Store {
  readonly tally: Tally = { llmCalls: 0, llmCached: 0, llmMs: 0, jevCalls: 0, jevCached: 0, jevTokens: 0 };

  constructor(
    readonly dir: string,
    private readonly llm: LlmProvider,
    private readonly judge: JevJudge,
    private readonly log: (m: string) => void = console.log,
  ) {
    mkdirSync(join(dir, "llm"), { recursive: true });
    mkdirSync(join(dir, "jev"), { recursive: true });
  }

  async generate<T>(label: string, req: GenerateRequest): Promise<{ output: T; provenance: CallProvenance }> {
    const file = join(this.dir, "llm", `${hash(req)}.json`);
    if (existsSync(file)) {
      this.tally.llmCached++;
      return JSON.parse(readFileSync(file, "utf8")) as { output: T; provenance: CallProvenance };
    }
    this.log(`[llm] ${label} …`);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.llm.generateStructured<T>(req);
        this.tally.llmCalls++;
        this.tally.llmMs += r.provenance.durationMs;
        writeFileSync(file, JSON.stringify({ label, output: r.output, provenance: r.provenance }, null, 1));
        this.log(`[llm] ${label} done in ${(r.provenance.durationMs / 1000).toFixed(0)} s`);
        return r;
      } catch (e) {
        // error_max_turns and rate limits happen now and then on the subscription; one retry, then stop.
        if (attempt >= 1) throw e;
        this.log(`[llm] ${label} failed (${(e as Error).message}); retrying once`);
      }
    }
  }

  async ask<const Q extends Questions>(label: string, state: EntryType, questions: Q): Promise<{ answers: Record<keyof Q, unknown>; provenance: JudgeProvenance }> {
    const file = join(this.dir, "jev", `${hash({ state, questions })}.json`);
    if (existsSync(file)) {
      this.tally.jevCached++;
      return JSON.parse(readFileSync(file, "utf8")) as { answers: Record<keyof Q, unknown>; provenance: JudgeProvenance };
    }
    const r = await this.judge.judge(state, questions);
    this.tally.jevCalls++;
    this.tally.jevTokens += r.provenance.inputTokens;
    writeFileSync(file, JSON.stringify({ label, state, questions, answers: r.answers, provenance: r.provenance }, null, 1));
    return r as unknown as { answers: Record<keyof Q, unknown>; provenance: JudgeProvenance };
  }
}

/** Run `fn` over items, at most `n` at a time; failures are collected, not thrown. */
export async function pool<I, R>(items: I[], n: number, fn: (item: I, k: number) => Promise<R>): Promise<{ results: (R | undefined)[]; failed: { item: I; error: string }[] }> {
  const results: (R | undefined)[] = new Array(items.length);
  const failed: { item: I; error: string }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const k = next++;
        try {
          results[k] = await fn(items[k]!, k);
        } catch (e) {
          if ((e as { fatal?: boolean }).fatal) throw e;
          failed.push({ item: items[k]!, error: (e as Error).message });
        }
      }
    }),
  );
  return { results, failed };
}

export type Choice = { choice: string; confidence: number; probabilities: Record<string, number> };

/** Probability of "yes" in a noul answer. */
export function pYes(a: unknown): number {
  return (a as { noul?: number } | null)?.noul ?? 0;
}
