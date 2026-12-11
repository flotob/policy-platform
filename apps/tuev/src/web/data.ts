/** Reads the analysis results: the latest x-ray run per bill from the TÜV's database (src/db.ts). */

import { cache } from "react";

import { letzteLaeufe, letzterLauf } from "../db.ts";
import type { Result } from "../result.ts";

export const loadResult = cache(async (dip: string): Promise<Result | null> => {
  if (!/^\d+$/.test(dip)) return null;
  return letzterLauf<Result>(dip, "roentgen");
});

export async function listResults(): Promise<Result[]> {
  return letzteLaeufe<Result>("roentgen");
}
