/**
 * Every model answer is kept in the TÜV's database with its provenance, keyed by the exact request
 * (table antworten): a rerun asks nothing twice, and every judgment on the page can be traced to the raw
 * answer it came from.
 */

import { createHash } from "node:crypto";

import type { CallProvenance, EntryType, GenerateRequest, JevJudge, JudgeProvenance, LlmProvider, Questions } from "@policy/ki";

import { gemerkt, merke, nichtGemerkt, NUR_GEMERKT } from "./db.ts";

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
    /** the bill or case these answers belong to (provenance only: a request is found again whoever asked) */
    readonly fall: string,
    private readonly llm: LlmProvider,
    private readonly judge: JevJudge,
    private readonly log: (m: string) => void = console.log,
  ) {}

  async generate<T>(label: string, req: GenerateRequest): Promise<{ output: T; provenance: CallProvenance }> {
    const key = hash(req);
    const kept = await gemerkt<{ output: T; provenance: CallProvenance }>("llm", key);
    if (kept) {
      this.tally.llmCached++;
      return { output: kept.output, provenance: kept.provenance };
    }
    if (NUR_GEMERKT) nichtGemerkt(`llm ${label}`);
    this.log(`[llm] ${label} …`);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.llm.generateStructured<T>(req);
        this.tally.llmCalls++;
        this.tally.llmMs += r.provenance.durationMs;
        await merke("llm", key, this.fall, label, undefined, { output: r.output, provenance: r.provenance });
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
    const key = hash({ state, questions });
    const kept = await gemerkt<{ answers: Record<keyof Q, unknown>; provenance: JudgeProvenance }>("jev", key);
    if (kept) {
      this.tally.jevCached++;
      return { answers: kept.answers, provenance: kept.provenance };
    }
    if (NUR_GEMERKT) nichtGemerkt(`jev ${label}`);
    const r = await this.judge.judge(state, questions);
    this.tally.jevCalls++;
    this.tally.jevTokens += r.provenance.inputTokens;
    await merke("jev", key, this.fall, label, { state, questions }, { answers: r.answers, provenance: r.provenance });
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
