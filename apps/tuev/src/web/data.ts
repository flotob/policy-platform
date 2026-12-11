/**
 * Reads the analysis results. For now straight from .cache/<dip>/result.json
 * (XRAY_DATA points elsewhere); a database comes when there is more than a
 * handful of laws.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { cache } from "react";

import type { Result } from "../result.ts";

const ROOT = process.env.XRAY_DATA ?? join(process.cwd(), ".cache");

export const loadResult = cache((dip: string): Result | null => {
  if (!/^\d+$/.test(dip)) return null;
  const file = join(ROOT, dip, "result.json");
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Result) : null;
});

export function listResults(): Result[] {
  if (!existsSync(ROOT)) return [];
  return readdirSync(ROOT)
    .map((d) => loadResult(d))
    .filter((r): r is Result => !!r);
}
