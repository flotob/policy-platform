import { describe, expect, it } from "vitest";

import {
  attackStatus,
  categoryOf,
  evaluate,
  lotCheck,
  profileOf,
  robustBridge,
  supportStatus,
  verdictOf,
  type BelegKey,
  type CampCount,
  type EvaluateInput,
  type MoveIn,
  type NodeIn,
  type VoteIn,
} from "../src/kern/befund.ts";
import { checkRules, conclusions } from "../src/kern/bericht.ts";
import {
  checkLines,
  countLine,
  diagnosisText,
  firmBridge,
  groupOf,
  headline,
  lotSummary,
  mediation,
  readingOf,
  sidesText,
  smallHeadline,
  stepText,
  tallyOf,
} from "../src/kern/befund-text.ts";

/** A camp of 100 with this agreement and disagreement in percent (the rest passes). */
const camp = (agree: number, disagree = 100 - agree - 10): CampCount => ({ agree, disagree: Math.max(0, disagree), pass: 100 - agree - Math.max(0, disagree), seen: 100 });
const T = 0.6;
const none = { stuetzt: 0, greift_an: 0 };

// The cases from Stephan's results page (Musterstadt, fictional).
describe("Nach Befund: two numbers and the type", () => {
  it("a value statement 72 % to 18 % is the dispute", () => {
    const p = profileOf([camp(72), camp(18, 70)], T);
    expect(p).toBe("trennt");
    expect(categoryOf(p, "W", none, false)).toBe("streit");
  });
  it("a fact 78 % / 71 % is a bridge", () => {
    expect(categoryOf(profileOf([camp(78), camp(71)], T), "T", none, false)).toBe("bruecke");
  });
  it("agreement read in opposite directions is a false consensus", () => {
    expect(categoryOf(profileOf([camp(84), camp(79)], T), "verfahren", { stuetzt: 1, greift_an: 1 }, false)).toBe("warnung");
  });
  it("a split fact can be settled by a study", () => {
    expect(categoryOf(profileOf([camp(66, 20), camp(30, 55)], T), "T", none, false)).toBe("klaerbar");
  });
  it("an undecided fact without proof stays open, with proof it is clarifiable", () => {
    const p = profileOf([camp(58, 20), camp(34, 46)], T);
    expect(p).toBe("unentschieden");
    expect(categoryOf(p, "T", none, false)).toBe("offen");
    expect(categoryOf(p, "T", none, true)).toBe("klaerbar");
  });
  it("both camps rejecting is a bridge too", () => {
    expect(profileOf([camp(10, 80), camp(20, 70)], T)).toBe("abgelehnt");
  });
  it("too few votes in a camp are no position", () => {
    expect(profileOf([camp(80), { agree: 2, disagree: 0, pass: 0, seen: 2 }], T)).toBe("trennt");
  });
});

describe("Nach Argument: attack statuses and step verdicts", () => {
  it("a contradicted premise both camps keep: the attack is repelled", () => {
    expect(attackStatus([camp(78), camp(71)], T, true, "T", false)).toBe("abgewehrt");
  });
  it("an attack both camps agree with holds", () => {
    expect(attackStatus([camp(81), camp(77)], T, false, "T", false)).toBe("haelt");
  });
  it("a value attack one camp carries holds; a fact attack one camp carries is clarifiable", () => {
    expect(attackStatus([camp(20, 70), camp(76)], T, false, "W", false)).toBe("haelt");
    expect(attackStatus([camp(20, 70), camp(76)], T, false, "T", false)).toBe("klaerbar");
  });
  it("support statuses", () => {
    expect(supportStatus([camp(88), camp(41, 40)], T)).toBe("einseitig");
    expect(supportStatus([camp(85), camp(70)], T)).toBe("getragen");
  });
  it("a holding value attack makes the step fall; a holding fact attack makes it wobble", () => {
    const e = (status: "haelt" | "abgewehrt" | "klaerbar", role: "greift_an" | "stuetzt" = "greift_an") => ({ step: "wert" as const, question: "wertkonflikt", role, status, attack: null, camp: null });
    expect(verdictOf([{ entry: e("haelt"), typ: "W", rolle: "beitrag" }])).toBe("faellt");
    expect(verdictOf([{ entry: e("haelt"), typ: "T", rolle: "beitrag" }])).toBe("wackelt");
    expect(verdictOf([{ entry: e("abgewehrt"), typ: "T", rolle: "praemisse" }, { entry: e("klaerbar"), typ: "T", rolle: "beitrag" }])).toBe("haelt");
  });
});

describe("evaluate", () => {
  // Two clean camps of twelve: A agrees with the measure and its values, B rejects the values; both share the facts.
  const nodes: NodeIn[] = [
    { id: "root", ord: 1, text: "Die Stadt soll X tun.", typ: "W", rolle: "schluss", schritt: null, frage: null, richtung: null, version: 1 },
    { id: "fact", ord: 2, text: "Die Netze haben Reserven.", typ: "T", rolle: "praemisse", schritt: "lage", frage: null, richtung: "stuetzt", version: 1 },
    { id: "value", ord: 3, text: "Die Mehrkosten sind zumutbar.", typ: "W", rolle: "praemisse", schritt: "wert", frage: null, richtung: "stuetzt", version: 1 },
    { id: "attack", ord: 4, text: "Die Mehrkosten sind für Familien nicht tragbar.", typ: "W", rolle: "beitrag", schritt: "wert", frage: "wertkonflikt", richtung: "greift_an", version: 1 },
    { id: "skill", ord: 5, text: "Das Handwerk schafft die Menge nicht.", typ: "T", rolle: "beitrag", schritt: "ziel", frage: "alternativen", richtung: "greift_an", version: 1 },
    { id: "frist", ord: 6, text: "Übergangsfristen sind sinnvoll.", typ: "verfahren", rolle: "beitrag", schritt: "ziel", frage: "alternativen", richtung: "stuetzt", version: 1 },
    { id: "speicher", ord: 7, text: "Speicher erhöhen den Eigenverbrauch.", typ: "T", rolle: "beitrag", schritt: "wirkung", frage: "empirie", richtung: "stuetzt", version: 1 },
    { id: "kosten", ord: 8, text: "Solarstrom senkt die Betriebskosten.", typ: "T", rolle: "beitrag", schritt: "wirkung", frage: "empirie", richtung: "stuetzt", version: 1 },
  ];
  const A: Record<string, -1 | 0 | 1> = { root: 1, fact: 1, value: 1, attack: -1, skill: 1, frist: 1, speicher: 1, kosten: 1 };
  const B: Record<string, -1 | 0 | 1> = { root: -1, fact: 1, value: -1, attack: 1, skill: 1, frist: 1, speicher: 1, kosten: 1 };
  const votes: VoteIn[] = [];
  const participants: { id: string; via: string }[] = [];
  for (let i = 0; i < 24; i++) {
    const id = `p${String(i).padStart(2, "0")}`;
    participants.push({ id, via: "tuer" });
    const side = i < 14 ? A : B;
    for (const n of nodes) votes.push({ participant: id, node: n.id, value: side[n.id]! });
  }
  const input: EvaluateInput = {
    nodes,
    moves: [
      { id: "m1", node: "frist", stance: 1, richtung: "stuetzt", schritt: "ziel", frage: "alternativen", beleg: "keine", aussage: "Fristen, damit die Pflicht sicher kommt.", quote: "Fristen ja, damit die Pflicht sauber kommt.", participant: "p01", sender: "Privatperson", source: null },
      { id: "m2", node: "frist", stance: 1, richtung: "greift_an", schritt: "wert", frage: "wertkonflikt", beleg: "keine", aussage: "Fristen so lang, dass sich die Pflicht erledigt.", quote: "Fristen ja, bis sich das Thema erledigt hat.", participant: "p20", sender: "Privatperson", source: null },
      { id: "m3", node: "fact", stance: -1, richtung: "greift_an", schritt: "lage", frage: "empirie", beleg: "behauptung", aussage: "Die Netze sind voll.", quote: "Der Strom kommt gar nicht ins Netz.", participant: "p21", sender: "Privatperson", source: null },
      { id: "m4", node: "fact", stance: 1, richtung: "stuetzt", schritt: "lage", frage: "empirie", beleg: "messdaten", aussage: "Die Netze sind ausgelegt.", quote: "6,5 Kilowatt je Wohneinheit.", participant: null, sender: "Stadtwerke", source: null },
      { id: "m5", node: "speicher", stance: 1, richtung: "stuetzt", schritt: "wirkung", frage: "empirie", beleg: "keine", aussage: "Speicher helfen.", quote: "Mein Nachbar Herr X in der Y-Straße hat einen Speicher.", participant: "p02", sender: "Privatperson", source: null, personal: true },
    ],
    votes,
    participants,
    context: {
      steps: [
        { key: "lage", label: "So ist die Lage", these: "" },
        { key: "wirkung", label: "Das bewirkt die Maßnahme", these: "" },
        { key: "ziel", label: "So kommen wir ans Ziel", these: "" },
        { key: "wert", label: "Dafür lohnt sich der Eingriff", these: "" },
      ],
      questions: [
        { key: "empirie", label: "Die Tatsachen sind anders", steps: ["lage", "wirkung", "ziel"] },
        { key: "machbarkeit", label: "Es lässt sich nicht umsetzen", steps: ["wirkung"] },
        { key: "alternativen", label: "Es geht auch anders", steps: ["ziel"] },
        { key: "zielkonflikt", label: "Ein anderer Wert leidet darunter", steps: ["wirkung", "wert"] },
        { key: "wertkonflikt", label: "Das ist es nicht wert", steps: ["wert"] },
      ],
    },
    params: { bridgeThreshold: 0.6, minParticipants: 6 },
    saturation: { inputs: 0, newPoints: 0, streak: 0, window: 10, saturated: false, series: [] },
    inputs: { shortPoints: 0, uploads: 0, files: 0 },
  };
  const r = evaluate(input);
  const by = (id: string) => r.statements.find((s) => s.id === id)!;

  describe("the evidence register (B2)", () => {
    const m4 = input.moves.find((m) => m.id === "m4")!;
    const netz = { id: "b1", art: "messdaten" as const, titel: "Netzdaten der Stadtwerke", herausgeber: "Stadtwerke", jahr: 2025, link: null, confirmed: true };
    const cites = evaluate({
      ...input,
      belege: [netz],
      moves: [
        ...input.moves.map((m) => (m.id === "m4" ? { ...m, belegId: "b1" } : m)),
        { ...m4, id: "m4b", belegId: "b1", participant: "p2" },
        { ...m4, id: "m4c", belegId: null, participant: "p3" },
      ],
    });
    const fact = cites.statements.find((s) => s.id === "fact")!;
    it("counts one source once, however often it is cited, and passages without an entry each", () => {
      expect(fact.evidence.dafuer.messdaten).toBe(2);
      expect(fact.sources).toEqual([{ ...netz, seite: "dafuer", nennungen: 2 }]);
    });
    it("leaves results without a register as they were", () => {
      expect(by("fact").sources).toBeUndefined();
      expect(by("fact").evidence.dafuer.messdaten).toBe(1);
    });
  });

  describe("gaps follow the arguments", () => {
    // The town's premises carry their question (as the skeleton writes them).
    const withQuestions = evaluate({
      ...input,
      nodes: nodes.map((n) => (n.id === "value" ? { ...n, frage: "wertkonflikt" } : n.id === "fact" ? { ...n, frage: "empirie" } : n)),
    });
    const get = (id: string) => withQuestions.statements.find((s) => s.id === id)!;
    it("a premise attacked on its step and question is not 'unattacked'", () => {
      // "Die Mehrkosten sind zumutbar" (wert/wertkonflikt) has an attack statement on wert/wertkonflikt.
      expect(withQuestions.gaps.unattacked).not.toContain(get("value").nr);
    });
    it("an objection the town answered is not 'without answer'", () => {
      expect(withQuestions.gaps.oneSided.find((g) => g.step === "wert" && g.question === "wertkonflikt" && g.direction === "greift_an")).toBeUndefined();
    });
    it("a contradicted premise is neither unattacked nor one-sided", () => {
      expect(withQuestions.gaps.unattacked).not.toContain(get("fact").nr);
      expect(withQuestions.gaps.oneSided.find((g) => g.step === "lage" && g.question === "empirie")).toBeUndefined();
    });
    it("support with no objection at all is one-sided, and a question nobody touched is unasked", () => {
      expect(withQuestions.gaps.oneSided.find((g) => g.step === "wirkung" && g.question === "empirie")?.direction).toBe("stuetzt");
      expect(withQuestions.gaps.unasked.some((g) => g.question === "zielkonflikt")).toBe(true);
    });
  });

  describe("Stephan's checks on a bridge", () => {
    it("a bridge far above the threshold does not hang on a few votes", () => {
      expect(robustBridge([camp(85), camp(80)], T, "getragen")).toEqual({ robust: true, fragile: [] });
    });
    it("a bridge just above the threshold falls when a tenth of its votes go", () => {
      // 62 of 100 agree in camp B: without 7 of them, 55 of 93 = 59 %.
      expect(robustBridge([camp(85), camp(62)], T, "getragen")).toEqual({ robust: false, fragile: [1] });
    });
    it("a joint rejection is checked on the rejecting votes", () => {
      expect(robustBridge([camp(5, 90), camp(10, 80)], T, "abgelehnt").robust).toBe(true);
    });
    it("the cross-check by lot needs five drawn voters per camp", () => {
      const c = (agree: number, seen: number): CampCount => ({ agree, disagree: seen - agree, pass: 0, seen });
      expect(lotCheck([c(5, 6), c(3, 4)], T, "getragen").status).toBe("zu_wenige");
      expect(lotCheck([c(5, 6), c(4, 5)], T, "getragen").status).toBe("haelt");
      expect(lotCheck([c(5, 6), c(2, 6)], T, "getragen").status).toBe("faellt");
    });
    it("without a drawn group every bridge says so, and the report says the cross-check is missing", () => {
      expect(by("fact").check).toEqual({ robust: true, fragile: [], lot: null });
      expect(lotSummary(r)).toBeNull();
      expect(checkLines(by("fact"), r, null).map((l) => l.ok)).toEqual([true, true, null]);
      const report = conclusions(r, null, { town: "X", measure: "X", questions: [], fictional: false, editorialMode: "mensch", resultVersion: 1 });
      expect(report.some((x) => x.text.startsWith("Eine Gegenprobe durch Los gab es nicht"))).toBe(true);
    });
    it("drawn voters are counted and every bridge is checked among them", () => {
      const drawn = new Set(["p00", "p01", "p02", "p03", "p04", "p05", "p14", "p15", "p16", "p17", "p18", "p19"]);
      const withLot = evaluate({ ...input, participants: participants.map((p) => ({ ...p, drawn: drawn.has(p.id) })) });
      expect(withLot.participation.drawn).toBe(12);
      const fact = withLot.statements.find((s) => s.id === "fact")!;
      expect(fact.check?.lot).toEqual({ status: "haelt", camps: [{ agree: 6, disagree: 0, pass: 0, seen: 6 }, { agree: 6, disagree: 0, pass: 0, seen: 6 }] });
      expect(firmBridge(fact)).toBe(true);
      expect(lotSummary(withLot)).toMatchObject({ drawn: 12, firm: withLot.statements.filter((s) => s.category === "bruecke").length, onlySelf: 0 });
    });
    it("every person's row says how each vote came about, and who was drawn", () => {
      const how = (v: VoteIn) =>
        v.participant === "p01" ? (v.node === "frist" ? "tuer2" : "real") : v.participant === "p20" ? "simulation" : v.participant === "p21" ? "abgeleitet" : undefined;
      const withHow = evaluate({
        ...input,
        votes: votes.map((v) => ({ ...v, method: how(v) })),
        participants: participants.map((p) => ({ ...p, drawn: p.id === "p01" })),
      });
      const row = (pid: string) => withHow.people[[...new Set(votes.map((v) => v.participant))].sort().indexOf(pid)]!;
      const frist = withHow.statements.find((s) => s.id === "frist")!.nr - 1;
      expect(row("p01").o![frist]).toBe("t");
      expect(row("p01").o!.replace(/t/, "")).toMatch(/^k+$/);
      expect(row("p01").drawn).toBe(true);
      expect(row("p20").o).toMatch(/^z+$/);
      expect(row("p21").o).toMatch(/^t+$/);
      expect(row("p00").o).toMatch(/^\?+$/);
      expect(row("p00").drawn).toBeUndefined();
      // The origin is no part of the matrix: same votes, same hash, same camps.
      expect(withHow.matrixHash).toBe(r.matrixHash);
      expect(withHow.people.map((p) => p.camp)).toEqual(r.people.map((p) => p.camp));
    });
    it("a bridge the drawn residents of one camp do not share is not firm, and the report says so", () => {
      const skill = by("skill");
      expect(skill.category).toBe("bruecke");
      const patched = {
        ...r,
        participation: { ...r.participation, drawn: 12 },
        statements: r.statements.map((s) =>
          s.category !== "bruecke"
            ? s
            : {
                ...s,
                check: {
                  robust: true,
                  fragile: [],
                  lot:
                    s.id === "skill"
                      ? { status: "faellt" as const, camps: [{ agree: 6, disagree: 0, pass: 0, seen: 6 }, { agree: 1, disagree: 5, pass: 0, seen: 6 }] }
                      : { status: "haelt" as const, camps: [{ agree: 6, disagree: 0, pass: 0, seen: 6 }, { agree: 6, disagree: 0, pass: 0, seen: 6 }] },
                },
              },
        ),
      };
      const s2 = patched.statements.find((s) => s.id === "skill")!;
      expect(firmBridge(s2)).toBe(false);
      expect(checkLines(s2, patched, ["Klima", "Kosten"])[2]!.title).toBe("Hält nur bei den Selbstgewählten");
      const report = conclusions(patched, ["Klima", "Kosten"], { town: "X", measure: "X", questions: [], fictional: false, editorialMode: "mensch", resultVersion: 1 });
      const vorbehalt = report.filter((x) => x.section === "vorbehalt");
      expect(vorbehalt).toHaveLength(1);
      expect(vorbehalt[0]!.refs).toEqual([s2.nr]);
      expect(vorbehalt[0]!.text).toContain("bei den Ausgelosten stimmen im Lager „Kosten“ nur 1 von 6 zu");
      expect(checkLines(s2, patched, ["Klima", "Kosten"])[2]!.text).toBe("Von denen, die per Los eingeladen wurden, stimmen im Lager „Kosten“ nur 1 von 6 zu (im Lager „Klima“ 6 von 6). Wer von sich aus mitgemacht hat, sieht das anders als die Stichprobe.");
      expect(report.find((x) => x.section === "einig" && x.text.includes(`[A${s2.nr}]`))).toBeUndefined();
      expect(report.find((x) => x.text.startsWith("Gegenprobe durch Los mit 12 ausgelosten Teilnehmenden"))?.text).toMatch(/tragen \S+ auch bei den Ausgelosten und eine nur bei denen, die von sich aus mitgemacht haben\.$/);
      expect(report.some((x) => x.text.includes("Teilnehmende kamen mit dem Code aus einem Brief"))).toBe(true);
    });
  });

  describe("too few people for camps", () => {
    // The same procedure with four voters and a camp threshold of 50: counts and arguments, no verdicts.
    const few = evaluate({
      ...input,
      votes: votes.filter((v) => ["p00", "p01", "p02", "p20"].includes(v.participant)),
      params: { bridgeThreshold: 0.6, minParticipants: 50 },
    });
    const of = (id: string) => few.statements.find((s) => s.id === id)!;
    it("is not ready and counts everyone together", () => {
      expect(few.ready).toBe(false);
      expect(few.camps).toBeNull();
      expect(of("root").total).toEqual({ agree: 3, disagree: 1, pass: 0, seen: 4 });
      expect(tallyOf(of("root"))).toBe("zu");
      expect(tallyOf(of("value"))).toBe("zu");
      expect(tallyOf(of("attack"))).toBe("ab");
      expect(countLine(of("root"))).toBe("3 von 4 stimmen zu und 1 lehnt ab.");
    });
    it("keeps each statement's place in the steps, so the unasked questions are right", () => {
      expect(of("skill").entries.map((e) => [e.step, e.role])).toEqual([["ziel", "greift_an"]]);
      expect(of("fact").entries.map((e) => e.role)).toEqual(["stuetzt", "greift_an"]);
      const eingriff = few.steps.find((s) => s.key === "wert")!;
      expect(eingriff.attacks).toBe(1);
      expect(eingriff.unasked).toEqual(["zielkonflikt"]);
    });
    it("writes a report without camps or verdicts", () => {
      const ss = conclusions(few, null, { town: "Musterstadt", measure: "X", questions: input.context.questions, fictional: false, editorialMode: "mensch", resultVersion: 1 });
      const all = ss.map((x) => x.text).join(" ");
      expect(all).not.toMatch(/Lager (A|B)|tragen in|Stufe \d (hält|wackelt|fällt)/);
      expect(ss.some((x) => x.section === "stimmen" && x.text.includes("[A1]") && x.text.includes("3 von 4"))).toBe(true);
      expect(smallHeadline(few).lead).toBe("Zu wenige Teilnehmende für Lager.");
    });
  });

  it("finds the two camps, the larger one first", () => {
    expect(r.ready).toBe(true);
    expect(r.camps?.k).toBe(2);
    expect(r.camps?.sizes).toEqual([14, 10]);
    expect(r.people.filter((p) => p.camp >= 0)).toHaveLength(24);
  });
  it("numbers the measure first, then step by step", () => {
    expect(r.statements.map((s) => s.id)).toEqual(["root", "fact", "speicher", "kosten", "skill", "frist", "value", "attack"]);
  });
  it("classifies each statement", () => {
    expect(by("value").category).toBe("streit");
    expect(by("fact").category).toBe("bruecke");
    expect(by("frist").category).toBe("warnung");
  });
  it("judges the steps: the value step falls, the way wobbles, the situation holds", () => {
    const v = Object.fromEntries(r.steps.map((s) => [s.key, s.verdict]));
    expect(v).toEqual({ lage: "haelt", wirkung: "haelt", ziel: "wackelt", wert: "faellt" });
    expect(by("fact").entries.find((e) => e.role === "greift_an")?.status).toBe("abgewehrt");
    expect(by("frist").entries.find((e) => e.status === "verdeckt")?.step).toBe("wert");
  });
  it("diagnoses a clear value conflict with the value statements as its core", () => {
    expect(r.diagnoses[0]?.art).toBe("wertkonflikt");
    expect(r.core).toContain(by("value").nr);
  });
  it("never shows a quote that names a private person, but counts it", () => {
    expect(by("speicher").quotes).toHaveLength(0);
    expect(by("speicher").evidence.dafuer).toEqual({ keine: 1 });
  });
  it("counts evidence by class", () => {
    expect(by("fact").evidence).toEqual({ dafuer: { messdaten: 1 }, dagegen: { behauptung: 1 } });
  });
  it("is deterministic (I7)", () => {
    const again = evaluate(input);
    expect({ ...again, computedAt: "" }).toEqual({ ...r, computedAt: "" });
  });
  it("R1 lists the findings, and the list read back verbatim passes the R3 rules", () => {
    const ss = conclusions(r, ["Klima zuerst", "Kosten & Freiheit"], {
      town: "Stadt Musterstadt",
      measure: "X",
      questions: input.context.questions,
      fictional: true,
      editorialMode: "mensch",
      resultVersion: 1,
    });
    expect(ss[0]?.id).toBe("S1");
    expect(ss.some((x) => x.section === "rat" && x.refs.includes(by("value").nr))).toBe(true);
    expect(ss.some((x) => x.section === "warnung")).toBe(true);
    expect(checkRules(ss, ss.map((x) => ({ abschnitt: x.section, text: x.text, saetze: [x.id] })))).toEqual([]);
  });
  it("speaks plain German", () => {
    expect(headline(r).lead).toMatch(/von acht Aussagen tragen in beiden Lagern/);
    expect(readingOf(by("value"), r, ["Klima zuerst", "Kosten & Freiheit"]).join(" ")).toMatch(/Lager „Klima zuerst“/);
    expect(stepText(r.steps[3]!, r)).toMatch(/^Die Stufe fällt\./);
  });
});

describe("three camps", () => {
  // A (10) and C (6) want the measure, B (8) does not; A and B share the design question, B and C reject the value.
  const nodes: NodeIn[] = [
    { id: "root", ord: 1, text: "Die Stadt soll X tun.", typ: "W", rolle: "schluss", schritt: null, frage: null, richtung: null, version: 1 },
    { id: "fact", ord: 2, text: "Die Netze haben Reserven.", typ: "T", rolle: "praemisse", schritt: "lage", frage: "empirie", richtung: "stuetzt", version: 1 },
    { id: "value", ord: 3, text: "Die Mehrkosten sind zumutbar.", typ: "W", rolle: "praemisse", schritt: "wert", frage: "wertkonflikt", richtung: "stuetzt", version: 1 },
    { id: "attack", ord: 4, text: "Die Mehrkosten sind für Familien nicht tragbar.", typ: "W", rolle: "beitrag", schritt: "wert", frage: "wertkonflikt", richtung: "greift_an", version: 1 },
    { id: "design", ord: 5, text: "Die Pflicht gilt erst ab 2028.", typ: "verfahren", rolle: "beitrag", schritt: "ziel", frage: "alternativen", richtung: "stuetzt", version: 1 },
    { id: "split", ord: 6, text: "Speicher senken die Kosten.", typ: "T", rolle: "beitrag", schritt: "wirkung", frage: "empirie", richtung: "stuetzt", version: 1 },
    { id: "shared", ord: 7, text: "Solarstrom senkt die Betriebskosten.", typ: "T", rolle: "beitrag", schritt: "wirkung", frage: "empirie", richtung: "stuetzt", version: 1 },
  ];
  const sides: Record<string, -1 | 0 | 1>[] = [
    { root: 1, fact: 1, value: 1, attack: -1, design: 1, split: 1, shared: 1 },
    { root: -1, fact: 1, value: -1, attack: 1, design: 1, split: -1, shared: 1 },
    { root: 1, fact: 1, value: -1, attack: 0, design: -1, split: 1, shared: 1 },
  ];
  const sizes = [10, 8, 6];
  const votes: VoteIn[] = [];
  const participants: { id: string; via: string }[] = [];
  sizes.forEach((n, g) => {
    for (let i = 0; i < n; i++) {
      const id = `g${g}p${i}`;
      participants.push({ id, via: "tuer" });
      for (const node of nodes) votes.push({ participant: id, node: node.id, value: sides[g]![node.id]! });
    }
  });
  const steps = [
    { key: "lage" as const, label: "So ist die Lage", these: "" },
    { key: "wirkung" as const, label: "Das bewirkt die Maßnahme", these: "" },
    { key: "ziel" as const, label: "So kommen wir ans Ziel", these: "" },
    { key: "wert" as const, label: "Dafür lohnt sich der Eingriff", these: "" },
  ];
  const questions = [
    { key: "empirie", label: "Die Tatsachen sind anders", steps: ["lage" as const, "wirkung" as const] },
    { key: "alternativen", label: "Es geht auch anders", steps: ["ziel" as const] },
    { key: "wertkonflikt", label: "Das ist es nicht wert", steps: ["wert" as const] },
  ];
  const input3: EvaluateInput = {
    nodes,
    moves: [],
    votes,
    participants,
    context: { steps, questions },
    params: { bridgeThreshold: 0.6, minParticipants: 6 },
    saturation: { inputs: 0, newPoints: 0, streak: 0, window: 10, saturated: false, series: [] },
    inputs: { shortPoints: 0, uploads: 0, files: 0 },
  };
  const r = evaluate(input3);
  const by = (id: string) => r.statements.find((s) => s.id === id)!;
  const names = ["Klima zuerst", "Kosten im Blick", "Langsam, aber sicher"];

  it("finds three camps, the largest first", () => {
    expect(r.camps?.k).toBe(3);
    expect(r.camps?.sizes).toEqual([10, 8, 6]);
  });
  it("diagnoses all three camps first, then every pair", () => {
    expect(r.diagnoses.map((d) => d.camps)).toEqual([[0, 1, 2], [0, 1], [0, 2], [1, 2]]);
    expect(r.diagnoses[0]?.schluss).toBe("streit");
    expect(r.pairs?.find((p) => p.camps[0] === 0 && p.camps[1] === 2)).toEqual({ camps: [0, 2], einig: 4, getrennt: 3 });
  });
  it("finds the core across all camps, not just the two largest", () => {
    expect(r.core).toContain(by("value").nr);
    expect(by("design").category).toBe("streit");
  });
  it("says who stands where, for every camp", () => {
    const d = diagnosisText(r, names, 0);
    expect(d).toMatch(/^Über die Maßnahme selbst sind sich die drei Lager nicht einig: /);
    expect(d).toMatch(/das Lager „Klima zuerst“ stimmt zu \(100 % dafür, 0 % dagegen\)/);
    expect(d).toMatch(/das Lager „Kosten im Blick“ lehnt ab/);
    expect(d).toMatch(/das Lager „Langsam, aber sicher“ stimmt zu/);
    expect(sidesText(by("attack"), names, 0.6)).toMatch(/das Lager „Langsam, aber sicher“ ist unentschieden \(0 % dafür, 0 % dagegen\)/);
  });
  it("counts in the headline what the report's sections count", () => {
    const h = headline(r);
    expect(h.lead).toMatch(/^Zwei von sieben Aussagen tragen in allen Lagern\./);
    expect(h.rest.map((x) => x.text).join("")).toMatch(/zwei Wertungsfragen, eine Frage der Ausgestaltung und eine Tatsachenfrage/);
  });
  it("R1 introduces the camps before the findings, names the closest pair, and passes the R3 rules verbatim", () => {
    const ss = conclusions(r, names, { town: "Stadt Musterstadt", measure: "X", questions, fictional: false, editorialMode: "mensch", resultVersion: 1 });
    const first = (section: string) => ss.findIndex((x) => x.section === section);
    expect(ss[0]?.section).toBe("ergebnis");
    expect(ss[0]?.text).toMatch(/drei Lager, also Gruppen, die ähnlich abgestimmt haben/);
    expect(first("lager")).toBeLessThan(first("einig"));
    expect(first("lesart")).toBeLessThan(first("einig"));
    expect(ss.find((x) => x.section === "lager" && /Am nächsten stehen sich das Lager „Klima zuerst“ und das Lager „Langsam, aber sicher“/.test(x.text))).toBeTruthy();
    expect(ss.filter((x) => x.section === "rat").map((x) => x.text).join(" ")).toMatch(/Langsam, aber sicher/);
    expect(checkRules(ss, ss.map((x) => ({ abschnitt: x.section, text: x.text, saetze: [x.id] })))).toEqual([]);
  });

  // Stephan's deck, slides 16–17: proof on one side only → explain it, no expert report.
  describe("belegt, aber nicht angekommen", () => {
    const ctx = { town: "Stadt Musterstadt", measure: "X", questions, fictional: false, editorialMode: "mensch" as const, resultVersion: 1 };
    const proof = (stance: 1 | -1, beleg: BelegKey): MoveIn => ({
      id: `m${stance}${beleg}`,
      node: "split",
      stance,
      richtung: "stuetzt",
      schritt: "wirkung",
      frage: "empirie",
      beleg,
      aussage: "Speicher senken die Kosten.",
      quote: "Speicher senken die Kosten.",
      participant: null,
      sender: "Stadtwerke",
      source: null,
    });
    const run = (moves: MoveIn[]) => evaluate({ ...input3, moves });
    const split = (x: ReturnType<typeof evaluate>) => x.statements.find((s) => s.id === "split")!;

    it("a study for the statement: the camp that does not carry it is named", () => {
      const r2 = run([proof(1, "studie"), proof(-1, "behauptung")]);
      expect(split(r2).category).toBe("klaerbar");
      expect(mediation(split(r2), 0.6)).toEqual({ side: "dafuer", camps: [1] });
      expect(groupOf(split(r2), 0.6)).toBe("vermittlung");
      expect(readingOf(split(r2), r2, names).join(" ")).toMatch(
        /Für die Aussage gibt es Belege, dagegen nur Behauptungen ohne Beleg\. Im Lager „Kosten im Blick“ ist das nicht angekommen\. Ein Gutachten braucht es nicht, sondern Vermittlung: Jemand muss dem Lager „Kosten im Blick“ die Belege erklären\./,
      );
    });
    it("proof against it: the camps that still believe it", () => {
      expect(mediation(split(run([proof(-1, "messdaten")])), 0.6)).toEqual({ side: "dagegen", camps: [0, 2] });
    });
    it("proof on both sides, or on none, stays a question for an expert report", () => {
      expect(mediation(split(run([proof(1, "studie"), proof(-1, "vergleichsfall")])), 0.6)).toBeNull();
      expect(mediation(by("split"), 0.6)).toBeNull();
      expect(groupOf(by("split"), 0.6)).toBe("klaerbar");
      expect(readingOf(by("split"), r, names).join(" ")).toMatch(/Ein Gutachten kann sie klären\./);
    });
    it("the report gives it its own section, counts it in the headline, and passes the R3 rules", () => {
      const r2 = run([proof(1, "studie")]);
      const ss = conclusions(r2, names, ctx);
      const v = ss.filter((x) => x.section === "vermitteln");
      expect(v).toHaveLength(2);
      expect(v[0]!.text).toMatch(/^Bei einer Tatsachenfrage liegen Belege nur auf einer Seite/);
      expect(v[1]!.text).toMatch(/Die Belege sprechen dafür; nicht angekommen im Lager „Kosten im Blick“\.$/);
      expect(ss.some((x) => x.section === "klaeren")).toBe(false);
      expect(headline(r2).rest.map((x) => x.text).join("")).toMatch(/Bei der Tatsachenfrage liegen die Belege schon auf einer Seite; sie müssen erklärt, nicht begutachtet werden\./);
      expect(checkRules(ss, ss.map((x) => ({ abschnitt: x.section, text: x.text, saetze: [x.id] })))).toEqual([]);
    });
  });
});
