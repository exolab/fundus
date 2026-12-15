import type { Conversation } from "./types";
import { conversationDate, conversationToTurns, exportMessageIndex } from "./conversations";
import type { ChatTurn } from "./types";

const norm = (s: string) => s.replace(/\s/g, " ");

describe("conversationToTurns", () => {
  it("pairs questions with answers and keeps the sources", () => {
    const source = {
      chunk_id: 1, document_id: 9, filename: "a.pdf", kind: "pdf" as const, page: 3, location: "",
      snippet: "s", text: "t", score: 1, origin: "text" as const, n: 1,
    };
    const conv: Conversation = {
      id: 5, title: "Reifen", created_at: "2026-12-15T10:00:00Z", updated_at: "2026-12-15T10:05:00Z",
      messages: [
        { role: "user", content: "Wie wechsle ich Reifen?", sources: null, usage: null, created_at: "2026-12-15T10:00:00Z" },
        { role: "assistant", content: "So geht's [1].", sources: [source], usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0.02, estimated: false, model: "m" }, created_at: "2026-12-15T10:00:05Z" },
        { role: "user", content: "Und das Drehmoment?", sources: null, usage: null, created_at: "2026-12-15T10:04:00Z" },
        { role: "assistant", content: "120 Nm.", sources: null, usage: null, created_at: "2026-12-15T10:05:00Z" },
      ],
    };
    const turns = conversationToTurns(conv);
    expect(turns.map((t) => [t.question, t.answer, t.sources.length, t.status])).toEqual([
      ["Wie wechsle ich Reifen?", "So geht's [1].", 1, "done"],
      ["Und das Drehmoment?", "120 Nm.", 0, "done"],
    ]);
    expect(new Set(turns.map((t) => t.id)).size).toBe(2);
    expect(turns[0].usage?.cost_usd).toBe(0.02);
    expect(turns[1].usage).toBeNull();
  });

  it("drops a trailing question without an answer", () => {
    const conv: Conversation = {
      id: 1, title: "x", created_at: "", updated_at: "",
      messages: [{ role: "user", content: "Hallo?", sources: null, usage: null, created_at: "" }],
    };
    expect(conversationToTurns(conv)).toEqual([]);
  });
});

describe("conversationDate", () => {
  const now = new Date(2026, 11, 15, 16, 0);
  const at = (y: number, m: number, d: number, h = 9, min = 5) => new Date(y, m, d, h, min).toISOString();

  it("says today and yesterday with the time", () => {
    expect(norm(conversationDate(at(2026, 11, 15, 14, 5), now, "de"))).toBe("Heute, 14:05");
    expect(norm(conversationDate(at(2026, 11, 14, 9, 5), now, "de"))).toBe("Gestern, 09:05");
    expect(norm(conversationDate(at(2026, 11, 15, 14, 5), now, "en"))).toBe("Today, 2:05 PM");
  });

  it("uses day and month this year, and adds the year otherwise", () => {
    expect(norm(conversationDate(at(2026, 10, 3), now, "de"))).toBe("3. Nov.");
    expect(norm(conversationDate(at(2025, 10, 3), now, "de"))).toBe("3. Nov. 2025");
    expect(norm(conversationDate(at(2026, 10, 3), now, "en"))).toBe("Nov 3");
  });
});

describe("exportMessageIndex", () => {
  const turn = (id: number, status: ChatTurn["status"]): ChatTurn => ({ id, question: "q", answer: "a", sources: [], status });

  it("points at the saved assistant message of an answered turn", () => {
    const turns = [turn(1, "done"), turn(2, "error"), turn(3, "done"), turn(4, "streaming")];
    expect(exportMessageIndex(turns, 1)).toBe(1);
    expect(exportMessageIndex(turns, 3)).toBe(3); // the failed turn was never saved
  });

  it("returns null for turns that were not saved", () => {
    const turns = [turn(1, "done"), turn(2, "error"), turn(4, "streaming")];
    expect(exportMessageIndex(turns, 2)).toBeNull();
    expect(exportMessageIndex(turns, 4)).toBeNull();
    expect(exportMessageIndex(turns, 99)).toBeNull();
  });
});
