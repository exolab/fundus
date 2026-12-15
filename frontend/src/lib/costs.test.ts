import { answerCostLine, formatSpend, formatUsd, limitProgress, monthLabel, parseLimit } from "./costs";
import { createT } from "./i18n";

const de = createT("de");
const en = createT("en");
const norm = (s: string) => s.replace(/\s/g, " ");
const usage = (cost_usd: number | null, estimated = false) => ({ input_tokens: 1, output_tokens: 1, cost_usd, estimated, model: "m" });

describe("formatSpend", () => {
  it("shows small amounts in cents", () => {
    expect(formatSpend(0.028, "de")).toBe("2,8 Cent");
    expect(formatSpend(0.028, "en")).toBe("2.8 cents");
    expect(formatSpend(0.12, "de")).toBe("12 Cent");
    expect(formatSpend(0.01, "en")).toBe("1 cent");
  });
  it("shows amounts from one dollar in dollars", () => {
    expect(norm(formatSpend(1.234, "de"))).toBe("1,23 $");
    expect(formatSpend(1.234, "en")).toBe("$1.23");
  });
  it("handles tiny and zero amounts", () => {
    expect(formatSpend(0.0004, "de")).toBe("unter 0,1 Cent");
    expect(formatSpend(0.0004, "en")).toBe("less than 0.1 cents");
    expect(formatSpend(0, "en")).toBe("0 cents");
  });
});

describe("formatUsd", () => {
  it("drops decimals for whole dollars", () => {
    expect(norm(formatUsd(10, "de"))).toBe("10 $");
    expect(formatUsd(4.12, "en")).toBe("$4.12");
  });
});

describe("answerCostLine", () => {
  it("states the cost of an answer, with 'about' for estimated prices", () => {
    expect(answerCostLine(usage(0.028, true), de, "de")).toBe("Diese Antwort hat ca. 2,8 Cent gekostet");
    expect(answerCostLine(usage(0.028, true), en, "en")).toBe("This answer cost about 2.8 cents");
    expect(answerCostLine(usage(0.028), de, "de")).toBe("Diese Antwort hat 2,8 Cent gekostet");
    expect(answerCostLine(usage(0.028), en, "en")).toBe("This answer cost 2.8 cents");
  });
  it("is honest about unknown prices and silent without usage", () => {
    expect(answerCostLine(usage(null), de, "de")).toBe("Kosten dieser Antwort unbekannt");
    expect(answerCostLine(usage(null), en, "en")).toBe("Cost of this answer unknown");
    expect(answerCostLine(null, en, "en")).toBe("");
    expect(answerCostLine(undefined, en, "en")).toBe("");
  });
});

describe("limitProgress", () => {
  it("describes the month's spend against the limit", () => {
    const p = limitProgress(4.12, 10, de, "de");
    expect(norm(p.text)).toBe("4,12 $ von 10 $ diesen Monat");
    expect(p.ratio).toBeCloseTo(0.412);
    expect(limitProgress(4.12, 10, en, "en").text).toBe("$4.12 of $10 this month");
  });
  it("caps the bar at full", () => {
    expect(limitProgress(12, 10, en, "en").ratio).toBe(1);
  });
});

describe("monthLabel", () => {
  it("names the month", () => {
    expect(monthLabel("2026-12", "de")).toBe("Dezember 2026");
    expect(monthLabel("2026-03", "en")).toBe("March 2026");
  });
});

describe("parseLimit", () => {
  it("reads empty as no limit", () => {
    expect(parseLimit("  ")).toEqual({ ok: true, value: null });
  });
  it("reads German and English decimals and ignores the dollar sign", () => {
    expect(parseLimit("10")).toEqual({ ok: true, value: 10 });
    expect(parseLimit("10,50")).toEqual({ ok: true, value: 10.5 });
    expect(parseLimit("$ 7.25")).toEqual({ ok: true, value: 7.25 });
    expect(parseLimit("12 $")).toEqual({ ok: true, value: 12 });
  });
  it("rejects anything that is not a positive amount", () => {
    expect(parseLimit("abc").ok).toBe(false);
    expect(parseLimit("0").ok).toBe(false);
    expect(parseLimit("-5").ok).toBe(false);
  });
});
