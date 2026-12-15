import { parseBlocks, parseInline } from "./markdown";

describe("parseBlocks", () => {
  it("splits paragraphs on blank lines and keeps single line breaks", () => {
    expect(parseBlocks("First line\nsecond line\n\nNext paragraph")).toEqual([
      { type: "p", text: "First line\nsecond line" },
      { type: "p", text: "Next paragraph" },
    ]);
  });

  it("recognises numbered steps and bullet lists", () => {
    expect(parseBlocks("Steps:\n1. Loosen nuts [1]\n2) Lift car\n\n- jack\n* wrench\n• gloves")).toEqual([
      { type: "p", text: "Steps:" },
      { type: "ol", items: ["Loosen nuts [1]", "Lift car"] },
      { type: "ul", items: ["jack", "wrench", "gloves"] },
    ]);
  });

  it("turns markdown headings into heading blocks", () => {
    expect(parseBlocks("## Changing a tire\nText")).toEqual([
      { type: "h", text: "Changing a tire" },
      { type: "p", text: "Text" },
    ]);
  });

  it("ignores empty input", () => {
    expect(parseBlocks("  \n\n ")).toEqual([]);
  });
});

describe("parseInline", () => {
  it("separates bold runs from plain text", () => {
    expect(parseInline("Use **120 Nm** torque")).toEqual([
      { text: "Use ", bold: false },
      { text: "120 Nm", bold: true },
      { text: " torque", bold: false },
    ]);
  });

  it("leaves an unclosed marker (still streaming) as text", () => {
    expect(parseInline("Use **120")).toEqual([{ text: "Use **120", bold: false }]);
  });
});
