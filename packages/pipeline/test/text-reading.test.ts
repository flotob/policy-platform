import { describe, expect, it } from "vitest";

import { cleanText, extractFileText, parseFile, readFileText, TEXT_MAX, UnreadableFile } from "../src/kern/text.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("text clean-up", () => {
  it("trims blanks at line ends and folds empty lines", () => {
    expect(cleanText("a  \t\r\nb\n\n\n\nc   ")).toBe("a\nb\n\nc");
  });

  it("runs in linear time on long runs of blanks (security review 2026-12-09)", () => {
    const t0 = Date.now();
    cleanText(" ".repeat(2_000_000) + "x\n" + " ".repeat(2_000_000));
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});

describe("parseFile", () => {
  it("reads a text file", async () => {
    await expect(parseFile(enc("Ein Satz, der lang genug ist, um als Stellungnahme zu gelten."), "a.txt", "text/plain")).resolves.toEqual({
      text: "Ein Satz, der lang genug ist, um als Stellungnahme zu gelten.",
    });
  });

  it("hands photos to the machine's reader", async () => {
    await expect(parseFile(new Uint8Array([1, 2, 3]), "brief.jpg", null)).resolves.toEqual({ scan: "image/jpeg" });
  });

  it("refuses overlong text", async () => {
    await expect(parseFile(enc("Wort ".repeat(100)), "a.txt", "text/plain", 100)).rejects.toThrow(/sehr lang/);
  });

  it("refuses unknown kinds", async () => {
    await expect(parseFile(new Uint8Array([1, 2, 3]), "a.exe", null)).rejects.toThrow(UnreadableFile);
  });
});

describe("the reading process", () => {
  it("reads a text file in a process of its own", async () => {
    const r = await readFileText(enc("Ein Satz, der lang genug ist, um als Stellungnahme zu gelten."), "a.txt", "text/plain");
    expect(r).toEqual({ text: "Ein Satz, der lang genug ist, um als Stellungnahme zu gelten." });
  }, 30_000);

  it("passes the reader's refusal on", async () => {
    await expect(readFileText(enc("zu kurz"), "a.txt", "text/plain")).rejects.toThrow(/kein lesbarer Text/);
  }, 30_000);

  it("survives a page of blanks", async () => {
    await expect(readFileText(enc(" ".repeat(5_000_000) + "x"), "a.txt", "text/plain")).rejects.toThrow(UnreadableFile);
  }, 30_000);

  it("refuses a scan without the machine's reader", async () => {
    await expect(extractFileText(new Uint8Array([1, 2, 3]), "brief.png", "image/png")).rejects.toThrow(UnreadableFile);
  }, 30_000);

  it("reads a scan with the machine's reader", async () => {
    const text = await extractFileText(new Uint8Array([1, 2, 3]), "brief.png", "image/png", async () => "Sehr geehrte Damen und Herren, wir sind gegen den Neubau.");
    expect(text).toContain("gegen den Neubau");
  }, 30_000);

  it("caps the text at TEXT_MAX by default", () => {
    expect(TEXT_MAX).toBe(200_000);
  });
});
