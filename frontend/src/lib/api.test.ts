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
