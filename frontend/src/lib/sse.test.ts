import { createSSEParser, readSSE } from "./sse";

type Ev = { event: string; data: string };

function collect() {
  const events: Ev[] = [];
  const parser = createSSEParser((event, data) => events.push({ event, data }));
  return { events, parser };
}

describe("createSSEParser", () => {
  it("parses complete events", () => {
    const { events, parser } = collect();
    parser.feed('event: delta\ndata: {"text":"Hi"}\n\nevent: done\ndata: {}\n\n');
    expect(events).toEqual([
      { event: "delta", data: '{"text":"Hi"}' },
      { event: "done", data: "{}" },
    ]);
  });

  it("handles events split across chunk boundaries anywhere", () => {
    const raw = 'event: sources\ndata: [1,2]\n\nevent: delta\ndata: {"text":"Ölwechsel"}\n\n';
    for (let cut = 1; cut < raw.length; cut++) {
      const { events, parser } = collect();
      parser.feed(raw.slice(0, cut));
      parser.feed(raw.slice(cut));
      expect(events).toEqual([
        { event: "sources", data: "[1,2]" },
        { event: "delta", data: '{"text":"Ölwechsel"}' },
      ]);
    }
  });

  it("joins multi-line data with newlines", () => {
    const { events, parser } = collect();
    parser.feed("event: delta\ndata: line one\ndata: line two\n\n");
    expect(events).toEqual([{ event: "delta", data: "line one\nline two" }]);
  });

  it("accepts CRLF line endings, comments and missing space after colon", () => {
    const { events, parser } = collect();
    parser.feed(": keep-alive\r\nevent:delta\r\ndata:x\r\n\r\n");
    expect(events).toEqual([{ event: "delta", data: "x" }]);
  });

  it("defaults the event name to message and ignores empty blocks", () => {
    const { events, parser } = collect();
    parser.feed("\n\ndata: plain\n\n");
    expect(events).toEqual([{ event: "message", data: "plain" }]);
  });

  it("flushes a final event without a trailing blank line on end()", () => {
    const { events, parser } = collect();
    parser.feed("event: done\ndata: {}");
    expect(events).toEqual([]);
    parser.end();
    expect(events).toEqual([{ event: "done", data: "{}" }]);
  });
});

describe("readSSE", () => {
  it("decodes a byte stream, including multi-byte characters split between chunks", async () => {
    const bytes = new TextEncoder().encode('event: delta\ndata: {"text":"Größe"}\n\n');
    const split = bytes.indexOf(0xc3) + 1; // cut inside the "ö"
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, split));
        controller.enqueue(bytes.slice(split));
        controller.close();
      },
    });
    const events: Ev[] = [];
    await readSSE(stream, (event, data) => events.push({ event, data }));
    expect(events).toEqual([{ event: "delta", data: '{"text":"Größe"}' }]);
  });
});
