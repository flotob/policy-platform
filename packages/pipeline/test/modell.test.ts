import { describe, expect, it } from "vitest";

import { expectedTyp, isLegacyModel, OWN_QUESTION, QUESTION_STEPS, upgradeErgebnis, upgradePair } from "../src/kern/modell.ts";

describe("Stephan's model", () => {
  it("every step has a question its own claims answer, and that question may sit on it", () => {
    for (const [step, q] of Object.entries(OWN_QUESTION)) expect(QUESTION_STEPS[q]).toContain(step);
  });
  it("Zielkonflikt is a fact under Wirkung and a value under Wert", () => {
    expect(expectedTyp("zielkonflikt", "wirkung")).toBe("T");
    expect(expectedTyp("zielkonflikt", "wert")).toBe("W");
    expect(expectedTyp("wertkonflikt", "wert")).toBe("W");
    expect(expectedTyp("machbarkeit", "wirkung")).toBe("T");
  });
});

describe("the model before December 2026", () => {
  it("maps old steps and questions", () => {
    expect(upgradePair("weg", "weg")).toEqual({ schritt: "ziel", frage: "alternativen" });
    expect(upgradePair("eingriff", "wert")).toEqual({ schritt: "wert", frage: "wertkonflikt" });
    expect(upgradePair("lage", "lage")).toEqual({ schritt: "lage", frage: "empirie" });
    expect(upgradePair("wirkung", "wirkung")).toEqual({ schritt: "wirkung", frage: "empirie" });
    expect(upgradePair(null, null)).toEqual({ schritt: null, frage: null });
  });
  it("moves a side effect stated as a fact from Lage to Wirkung", () => {
    expect(upgradePair("lage", "nebenfolgen")).toEqual({ schritt: "wirkung", frage: "zielkonflikt" });
    expect(upgradePair("eingriff", "nebenfolgen")).toEqual({ schritt: "wert", frage: "zielkonflikt" });
  });
  it("leaves the new model alone", () => {
    expect(upgradePair("wert", "wertkonflikt")).toEqual({ schritt: "wert", frage: "wertkonflikt" });
    expect(upgradePair("ziel", "alternativen")).toEqual({ schritt: "ziel", frage: "alternativen" });
  });

  const old = {
    statements: [
      { schritt: "eingriff", frage: "wert", entries: [{ step: "eingriff", question: "wert" }] },
      { schritt: "lage", frage: "nebenfolgen", entries: [{ step: "lage", question: "nebenfolgen" }] },
      { schritt: null, frage: null, entries: [] },
    ],
    steps: [
      { key: "lage", unasked: ["lage", "nebenfolgen"] },
      { key: "wirkung", unasked: ["wirkung"] },
      { key: "weg", unasked: [] },
      { key: "eingriff", unasked: ["nebenfolgen", "wert"] },
    ],
    gaps: { unasked: [{ step: "weg", question: "weg" }], oneSided: [{ step: "lage", question: "nebenfolgen", direction: "greift_an" }], unattacked: [3] },
  };

  it("reads a stored result in the new model", () => {
    expect(isLegacyModel(old.steps)).toBe(true);
    const r = upgradeErgebnis(old);
    expect(r.steps.map((s) => s.key)).toEqual(["lage", "wirkung", "ziel", "wert"]);
    expect(r.steps[0]!.unasked).toEqual(["empirie", "zielkonflikt"]);
    expect(r.steps[3]!.unasked).toEqual(["zielkonflikt", "wertkonflikt"]);
    expect(r.statements[0]).toMatchObject({ schritt: "wert", frage: "wertkonflikt", entries: [{ step: "wert", question: "wertkonflikt" }] });
    expect(r.statements[1]).toMatchObject({ schritt: "wirkung", frage: "zielkonflikt", entries: [{ step: "wirkung", question: "zielkonflikt" }] });
    expect(r.gaps.unasked).toEqual([{ step: "ziel", question: "alternativen" }]);
    expect(r.gaps.oneSided[0]).toMatchObject({ step: "wirkung", question: "zielkonflikt", direction: "greift_an" });
    expect(r.gaps.unattacked).toEqual([3]);
  });
  it("does not touch a result in the new model, and does not change the stored one", () => {
    const fresh = upgradeErgebnis(old);
    expect(upgradeErgebnis(fresh)).toBe(fresh);
    expect(old.steps[2]!.key).toBe("weg");
  });
});
