import { splitCitations } from "./citations";

describe("splitCitations", () => {
  it("returns plain text untouched", () => {
    expect(splitCitations("No sources here.")).toEqual([{ type: "text", text: "No sources here." }]);
  });

  it("turns [1] into a citation part", () => {
    expect(splitCitations("Loosen the nuts [1].")).toEqual([
      { type: "text", text: "Loosen the nuts " },
      { type: "cite", n: [1] },
      { type: "text", text: "." },
    ]);
  });

  it("supports lists like [1, 2] and [1,3]", () => {
    expect(splitCitations("A [1, 2] B [1,3]")).toEqual([
      { type: "text", text: "A " },
      { type: "cite", n: [1, 2] },
      { type: "text", text: " B " },
      { type: "cite", n: [1, 3] },
    ]);
  });

  it("splits adjacent citations [1][2]", () => {
    expect(splitCitations("Torque[1][2]")).toEqual([
      { type: "text", text: "Torque" },
      { type: "cite", n: [1] },
      { type: "cite", n: [2] },
    ]);
  });

  it("leaves brackets that are not citations alone", () => {
    const text = "Press [OK], see [a], [] and [1a] or [0].";
    expect(splitCitations(text)).toEqual([{ type: "text", text }]);
  });

  it("keeps citations above the known source count as text", () => {
    expect(splitCitations("x [2] y [9]", 3)).toEqual([
      { type: "text", text: "x " },
      { type: "cite", n: [2] },
      { type: "text", text: " y [9]" },
    ]);
  });
});
