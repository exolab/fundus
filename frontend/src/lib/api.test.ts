import { ApiError, createApi } from "./api";

function mockFetch(status: number, body: unknown, contentType = "application/json") {
  return vi.fn(async () =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": contentType },
    }),
  );
}

describe("createApi", () => {
  it("sends the token header and parses JSON", async () => {
    const fetchFn = mockFetch(200, { version: "0.1.0", documents: 0, chunks: 0, busy: false });
    const api = createApi("tok", fetchFn as unknown as typeof fetch, () => {});
    const status = await api.status();
    expect(status.version).toBe("0.1.0");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/status");
    expect(new Headers(init.headers).get("X-Fundus-Token")).toBe("tok");
  });

  it("encodes the search query", async () => {
    const fetchFn = mockFetch(200, { results: [] });
    const api = createApi("tok", fetchFn as unknown as typeof fetch, () => {});
    await api.search("Reifen & Öl", 20);
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe(
      "/api/search?q=Reifen%20%26%20%C3%96l&limit=20",
    );
  });

  it("calls the unauthorized handler on 401 and throws", async () => {
    const onUnauthorized = vi.fn();
    const api = createApi("bad", mockFetch(401, { detail: "no" }) as unknown as typeof fetch, onUnauthorized);
    await expect(api.documents()).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it("surfaces the error code of a failed key check", async () => {
    const api = createApi(
      "tok",
      mockFetch(400, { ok: false, code: "auth", error: "invalid x-api-key" }) as unknown as typeof fetch,
      () => {},
    );
    await expect(api.saveKey("anthropic", "sk-bad")).rejects.toMatchObject({
      status: 400,
      code: "auth",
      message: "invalid x-api-key",
    });
  });

  it("reports a network failure with status 0 and code network", async () => {
    const failing = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const api = createApi("tok", failing as unknown as typeof fetch, () => {});
    await expect(api.status()).rejects.toMatchObject({ status: 0, code: "network" });
  });

  it("handles 204 responses", async () => {
    const api = createApi("tok", mockFetch(204, null) as unknown as typeof fetch, () => {});
    await expect(api.deleteDocument(4)).resolves.toBeUndefined();
  });

  it("builds file URLs with the token", () => {
    const api = createApi("t", fetch, () => {});
    expect(api.fileUrl(7)).toBe("/api/documents/7/file?token=t");
  });
});

describe("createApi — conversations and pictures", () => {
  const call = (fetchFn: ReturnType<typeof mockFetch>, i = 0) => {
    const [url, init] = fetchFn.mock.calls[i] as unknown as [string, RequestInit];
    return { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined };
  };

  it("starts a new conversation without an id and continues one with it", async () => {
    const fetchFn = mockFetch(200, {});
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.ask("Erste Frage", null);
    await api.ask("Nachfrage", 12);
    expect(call(fetchFn, 0)).toEqual({ url: "/api/ask", method: "POST", body: { question: "Erste Frage" } });
    expect(call(fetchFn, 1).body).toEqual({ question: "Nachfrage", conversation_id: 12 });
  });

  it("lists, searches, loads and deletes conversations", async () => {
    const fetchFn = mockFetch(200, { conversations: [] });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.conversations("");
    await api.conversations("Reifen & Öl");
    expect(call(fetchFn, 0).url).toBe("/api/conversations?limit=50");
    expect(call(fetchFn, 1).url).toBe("/api/conversations?q=Reifen%20%26%20%C3%96l&limit=50");
    const del = mockFetch(204, null);
    const api2 = createApi("t", del as unknown as typeof fetch, () => {});
    await api2.deleteConversation(4);
    await api2.deleteAllConversations();
    expect(call(del, 0)).toMatchObject({ url: "/api/conversations/4", method: "DELETE" });
    expect(call(del, 1)).toMatchObject({ url: "/api/conversations", method: "DELETE" });
  });

  it("asks for a picture estimate and starts or skips descriptions", async () => {
    const fetchFn = mockFetch(200, { pictures: 3, cost_usd: 0.05, model: "m", provider: "anthropic" });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.pictureEstimate([1, 2, 3]);
    await api.describePictures([1, 2]);
    expect(call(fetchFn, 0).url).toBe("/api/pictures/estimate?ids=1,2,3");
    expect(call(fetchFn, 1)).toEqual({ url: "/api/pictures/describe", method: "POST", body: { ids: [1, 2] } });
    const skip = mockFetch(204, null);
    await createApi("t", skip as unknown as typeof fetch, () => {}).skipPictures([7]);
    expect(call(skip, 0)).toEqual({ url: "/api/pictures/skip", method: "POST", body: { ids: [7] } });
  });

  it("passes the error code when describing is not possible", async () => {
    const api = createApi("t", mockFetch(400, { code: "no_key" }) as unknown as typeof fetch, () => {});
    await expect(api.describePictures([1])).rejects.toMatchObject({ status: 400, code: "no_key" });
  });
});

describe("createApi — export, costs, folders, uploads", () => {
  it("exports a whole conversation or one answer as PDF", async () => {
    const fetchFn = mockFetch(200, { filename: "Fundus.pdf", path: "/Users/x/Downloads/Fundus.pdf" });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    const r = await api.exportConversation(5, null, "de");
    await api.exportConversation(5, 3, "en");
    expect(r.filename).toBe("Fundus.pdf");
    const [url0, init0] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const [, init1] = fetchFn.mock.calls[1] as unknown as [string, RequestInit];
    expect([url0, init0.method, JSON.parse(String(init0.body))]).toEqual([
      "/api/conversations/5/export",
      "POST",
      { language: "de" },
    ]);
    expect(JSON.parse(String(init1.body))).toEqual({ message: 3, language: "en" });
  });

  it("loads costs and deletes a folder", async () => {
    const fetchFn = mockFetch(200, { deleted: 3 });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.costs();
    expect(await api.deleteFolder("Auto Unterlagen/Golf")).toEqual({ deleted: 3 });
    const urls = fetchFn.mock.calls.map((c) => (c as unknown as [string, RequestInit])[0]);
    const methods = fetchFn.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].method ?? "GET");
    expect(urls).toEqual(["/api/costs", "/api/folders?path=Auto%20Unterlagen%2FGolf"]);
    expect(methods).toEqual(["GET", "DELETE"]);
  });

  it("sends relative paths alongside files in the same order", async () => {
    const fetchFn = mockFetch(200, { results: [] });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    const a = new File(["a"], "a.pdf");
    const b = new File(["b"], "b.pdf");
    await api.upload([a, b], ["Auto/a.pdf", "Auto/Golf/b.pdf"]);
    const body = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(body.getAll("files").map((f) => (f as File).name)).toEqual(["a.pdf", "b.pdf"]);
    expect(body.getAll("paths")).toEqual(["Auto/a.pdf", "Auto/Golf/b.pdf"]);
    await api.upload([a]);
    const plain = (fetchFn.mock.calls[1] as unknown as [string, RequestInit])[1].body as FormData;
    expect(plain.getAll("paths")).toEqual([]);
  });
});

describe("createApi — folders and trash", () => {
  it("creates folders and manages the trash", async () => {
    const fetchFn = mockFetch(200, { trash_id: 5 });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.folders();
    await api.createFolder("Auto/Golf");
    expect(await api.deleteDocument(4)).toEqual({ trash_id: 5 });
    await api.trash();
    await api.restoreTrash(5);
    await api.deleteTrash(5);
    await api.emptyTrash();
    await api.undo();
    await api.undo(9);
    await api.redo();
    expect(fetchFn.mock.calls.map((c) => {
      const [url, init] = c as unknown as [string, RequestInit];
      return `${init.method ?? "GET"} ${url}`;
    })).toEqual([
      "GET /api/folders", "POST /api/folders", "DELETE /api/documents/4", "GET /api/trash",
      "POST /api/trash/5/restore", "DELETE /api/trash/5", "DELETE /api/trash",
      "POST /api/undo", "POST /api/undo", "POST /api/redo",
    ]);
  });
});

describe("createApi — uploads", () => {
  it("marks requests that belong to one upload, so they are undone together", async () => {
    const fetchFn = mockFetch(200, { results: [] });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.upload([new File(["x"], "a.txt")], ["a.txt"], "batch-1");
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.body as FormData).get("batch")).toBe("batch-1");
  });
});

describe("createApi — retrying", () => {
  it("asks the backend to read a failed document again", async () => {
    const fetchFn = mockFetch(200, {});
    await createApi("t", fetchFn as unknown as typeof fetch, () => {}).retryDocument(7);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method]).toEqual(["/api/documents/7/retry", "POST"]);
  });
});

describe("createApi — moving", () => {
  it("moves a document and a folder", async () => {
    const fetchFn = mockFetch(200, { moved: 2 });
    const api = createApi("t", fetchFn as unknown as typeof fetch, () => {});
    await api.moveDocument(7, "Haus/Bank");
    await api.moveFolder("Haus/Bank", "Auto/Bank");
    const calls = fetchFn.mock.calls.map((c) => {
      const [url, init] = c as unknown as [string, RequestInit];
      return [url, init.method, JSON.parse(String(init.body))];
    });
    expect(calls).toEqual([
      ["/api/documents/7", "PATCH", { folder: "Haus/Bank" }],
      ["/api/folders/move", "POST", { path: "Haus/Bank", to: "Auto/Bank" }],
    ]);
  });
});
