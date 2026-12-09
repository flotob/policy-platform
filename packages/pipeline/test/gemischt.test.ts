import { describe, expect, it } from "vitest";

import { categoryOf } from "../src/kern/befund.ts";
import { diagnoseCamps, isFact, isValue } from "../src/kern/position.ts";

describe("the mixed label (R3)", () => {
  it("is fact and value at once", () => {
    expect(isFact("G") && isValue("G")).toBe(true);
    expect(isFact("W") || isValue("T")).toBe(false);
  });
  it("goes to the council when the camps are split, and is clarifiable with proof when nobody decided", () => {
    const none = { stuetzt: 0, greift_an: 0 };
    expect(categoryOf("trennt", "G", none, false)).toBe("streit");
    expect(categoryOf("unentschieden", "G", none, true)).toBe("klaerbar");
    expect(categoryOf("unentschieden", "G", none, false)).toBe("offen");
  });
  it("counts as both a fact and a value dispute in the diagnosis", () => {
    const camp = (agree: number, disagree: number) => ({ agree, disagree, pass: 0, seen: agree + disagree });
    const s = (nr: number, typ: "T" | "W" | "G", rolle: "schluss" | "beitrag") =>
      ({ nr, typ, rolle, camps: [camp(9, 1), camp(1, 9)] }) as unknown as Parameters<typeof diagnoseCamps>[0][number];
    const d = diagnoseCamps([s(1, "W", "schluss"), s(2, "G", "beitrag")], [0, 1], 0.6);
    expect(d.art).toBe("gemischt");
    expect(d.artNodes).toEqual([2]);
  });
});
