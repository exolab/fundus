import { createT } from "./i18n";
import type { Doc } from "./types";
import {
  canDescribe,
  formatCost,
  modelLabel,
  pendingPictures,
  perPictureCost,
  pictureBanner,
  pictureStatusLabel,
  providerLabel,
} from "./pictures";

const de = createT("de");
const en = createT("en");
const norm = (s: string) => s.replace(/\s/g, " ");

const doc = (over: Partial<Doc>): Doc => ({
  id: 1,
  filename: "a.pdf",
  kind: "pdf",
  size: 1,
  pages: 3,
  status: "ready",
  progress: 1,
  error: null,
  chunks: 3,
  added_at: "2026-12-15T00:00:00Z",
  pictures: 0,
  pictures_status: "none",
  pictures_done: 0,
  pictures_error: null,
  pictures_cost_usd: null, error_detail: null,
  folder: "",
  ...over,
});

describe("pendingPictures", () => {
  it("collects documents waiting for the user's choice", () => {
    const docs = [
      doc({ id: 1, pictures: 4, pictures_status: "pending" }),
      doc({ id: 2, pictures: 10, pictures_status: "pending" }),
      doc({ id: 3, pictures: 5, pictures_status: "done" }),
      doc({ id: 4, pictures: 0, pictures_status: "pending" }),
      doc({ id: 5, pictures: 2, pictures_status: "pending", status: "processing" }),
    ];
    expect(pendingPictures(docs)).toEqual({ ids: [1, 2], documents: 2, pictures: 14 });
  });
});

describe("formatCost", () => {
  it("formats dollars the local way", () => {
    expect(norm(formatCost(0.2134, "de"))).toBe("0,21 $");
    expect(formatCost(0.2134, "en")).toBe("$0.21");
    expect(norm(formatCost(12.5, "de"))).toBe("12,50 $");
  });
  it("says 'less than a cent' for tiny amounts", () => {
    expect(norm(formatCost(0.002, "de"))).toBe("unter 0,01 $");
    expect(formatCost(0.002, "en")).toBe("less than $0.01");
  });
});

describe("perPictureCost", () => {
  it("divides the estimate by the number of pictures", () => {
    expect(perPictureCost({ pictures: 4, cost_usd: 0.06, model: "m", provider: "anthropic" })).toBeCloseTo(0.015);
  });
  it("is unknown without pictures or price", () => {
    expect(perPictureCost({ pictures: 0, cost_usd: 0, model: "m", provider: "anthropic" })).toBeNull();
    expect(perPictureCost({ pictures: 3, cost_usd: null, model: "m", provider: "anthropic" })).toBeNull();
  });
});

describe("modelLabel / providerLabel", () => {
  it("turns model ids into readable names", () => {
    expect(modelLabel("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelLabel("claude-sonnet-5")).toBe("Claude Sonnet 5");
    expect(modelLabel("claude-haiku-4-5")).toBe("Claude Haiku 4.5");
    expect(modelLabel("gpt-5-mini")).toBe("GPT-5 mini");
    expect(modelLabel("gpt-5.1")).toBe("GPT-5.1");
    expect(modelLabel("something-else")).toBe("something-else");
  });
  it("names the provider", () => {
    expect(providerLabel("anthropic")).toBe("Anthropic");
    expect(providerLabel("openai")).toBe("OpenAI");
  });
});

describe("pictureBanner", () => {
  const estimate = { pictures: 14, cost_usd: 0.21, model: "claude-opus-5-5", provider: "anthropic" };

  it("asks in German with cost, model and where the pictures go", () => {
    const b = pictureBanner({ ids: [1, 2, 3], documents: 3, pictures: 14 }, estimate, de, "de");
    expect(b.question).toBe("3 Dokumente enthalten 14 Bilder. Mit KI beschreiben, damit du auch nach Bildinhalten suchen kannst?");
    expect(norm(b.cost)).toBe("Ca. 0,21 $ mit Claude Opus 5.5 · Die Bilder werden dazu an Anthropic geschickt.");
  });

  it("uses singular forms", () => {
    const b = pictureBanner({ ids: [1], documents: 1, pictures: 1 }, { ...estimate, pictures: 1, cost_usd: 0.015 }, de, "de");
    expect(b.question).toMatch(/^1 Dokument enthält 1 Bild\./);
    const e = pictureBanner({ ids: [1], documents: 1, pictures: 14 }, estimate, en, "en");
    expect(e.question).toBe("1 document contains 14 pictures. Describe them with AI so you can also search for what they show?");
    expect(e.cost).toBe("About $0.21 with Claude Opus 5.5 · The pictures are sent to Anthropic for this.");
  });

  it("does not say 'about less than a cent' for tiny amounts", () => {
    const tiny = { pictures: 1, cost_usd: 0.004, model: "claude-haiku-5-5", provider: "anthropic" };
    expect(pictureBanner({ ids: [1], documents: 1, pictures: 1 }, tiny, de, "de").cost.replace(/\s/g, " ")).toBe(
      "Unter 0,01 $ mit Claude Haiku 5.5 · Die Bilder werden dazu an Anthropic geschickt.",
    );
    expect(pictureBanner({ ids: [1], documents: 1, pictures: 1 }, tiny, en, "en").cost).toBe(
      "Less than $0.01 with Claude Haiku 5.5 · The pictures are sent to Anthropic for this.",
    );
  });

  it("is honest when the price is unknown", () => {
    const b = pictureBanner({ ids: [1], documents: 1, pictures: 2 }, { ...estimate, cost_usd: null }, de, "de");
    expect(b.cost).toBe("Kosten abhängig vom Modell (Claude Opus 5.5) · Die Bilder werden dazu an Anthropic geschickt.");
  });

  it("explains that a key is needed when no AI service is connected", () => {
    const b = pictureBanner({ ids: [1], documents: 2, pictures: 5 }, null, de, "de");
    expect(b.question).toBe("2 Dokumente enthalten 5 Bilder. Mit einem KI-Dienst könntest du auch nach Bildinhalten suchen.");
    expect(b.cost).toMatch(/Schlüssel/);
  });
});

describe("pictureStatusLabel", () => {
  it("is empty for documents without pictures", () => {
    expect(pictureStatusLabel(doc({}), de)).toBe("");
  });
  it("shows progress while describing", () => {
    expect(pictureStatusLabel(doc({ pictures: 14, pictures_status: "processing", pictures_done: 3 }), de)).toBe(
      "Bilder werden beschrieben … 3/14",
    );
    expect(pictureStatusLabel(doc({ pictures: 14, pictures_status: "processing", pictures_done: 3 }), en)).toBe(
      "Describing pictures … 3/14",
    );
  });
  it("names the count and state otherwise", () => {
    expect(pictureStatusLabel(doc({ pictures: 1, pictures_status: "done", pictures_done: 1 }), de)).toBe("1 Bild, mit KI beschrieben");
    expect(pictureStatusLabel(doc({ pictures: 14, pictures_status: "skipped" }), en)).toBe("14 pictures, not described");
    expect(pictureStatusLabel(doc({ pictures: 14, pictures_status: "pending" }), de)).toBe("14 Bilder");
    expect(pictureStatusLabel(doc({ pictures: 2, pictures_status: "queued" }), de)).toBe("2 Bilder, werden gleich beschrieben …");
  });
  it("adds what describing cost once it is done", () => {
    const d = doc({ pictures: 14, pictures_status: "done", pictures_done: 14, pictures_cost_usd: 0.031 });
    expect(pictureStatusLabel(d, de, "de")).toBe("14 Bilder, mit KI beschrieben (3,1 Cent)");
    expect(pictureStatusLabel(d, en, "en")).toBe("14 pictures, described by AI (3.1 cents)");
  });

  it("says how many are described when a run was stopped or failed part-way", () => {
    expect(pictureStatusLabel(doc({ pictures: 60, pictures_status: "skipped", pictures_done: 41 }), de)).toBe("41 von 60 Bildern beschrieben");
    expect(pictureStatusLabel(doc({ pictures: 60, pictures_status: "skipped", pictures_done: 41 }), en)).toBe("41 of 60 pictures described");
    const failed = pictureStatusLabel(doc({ pictures: 60, pictures_status: "error", pictures_done: 31, pictures_error: "budget" }), de);
    expect(failed).toMatch(/^31 von 60 Bildern beschrieben: Das Monatslimit/);
  });

  it("explains a failed description with the localized error", () => {
    const label = pictureStatusLabel(doc({ pictures: 3, pictures_status: "error", pictures_error: "auth" }), en);
    expect(label).toMatch(/^3 pictures, not described: /);
    expect(label).toMatch(/key/);
  });
});

describe("canDescribe", () => {
  it("offers describing for skipped, failed and finished pictures of readable documents", () => {
    expect(canDescribe(doc({ pictures: 2, pictures_status: "skipped" }))).toBe(true);
    expect(canDescribe(doc({ pictures: 2, pictures_status: "error" }))).toBe(true);
    expect(canDescribe(doc({ pictures: 2, pictures_status: "done" }))).toBe(true);
    expect(canDescribe(doc({ pictures: 2, pictures_status: "pending" }))).toBe(false);
    expect(canDescribe(doc({ pictures: 2, pictures_status: "processing" }))).toBe(false);
    expect(canDescribe(doc({ pictures: 0, pictures_status: "skipped" }))).toBe(false);
    expect(canDescribe(doc({ pictures: 2, pictures_status: "skipped", status: "error" }))).toBe(false);
  });
});
