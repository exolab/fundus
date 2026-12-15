import { withToken } from "./token";
import type { AppStatus, Doc, Hit, Model, Provider, Settings, Turn, UploadResult } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Api = ReturnType<typeof createApi>;

export function createApi(token: string, fetchFn: typeof fetch, onUnauthorized: () => void) {
  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("X-Fundus-Token", token);
    let res: Response;
    try {
      res = await fetchFn(path, { ...init, headers });
    } catch {
      throw new ApiError(0, "network", "network");
    }
    if (res.status === 401) {
      onUnauthorized();
      throw new ApiError(401, "unauthorized");
    }
    if (!res.ok) {
      let message = res.statusText || `HTTP ${res.status}`;
      let code: string | undefined;
      try {
        const body = await res.json();
        message = String(body.error ?? body.detail ?? message);
        if (typeof body.code === "string") code = body.code;
      } catch {
        /* body was not JSON; keep the status text */
      }
      throw new ApiError(res.status, message, code);
    }
    return res;
  }

  async function json<R>(path: string, init: RequestInit = {}): Promise<R> {
    const res = await send(path, init);
    if (res.status === 204) return undefined as R;
    return (await res.json()) as R;
  }

  const jsonBody = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    status: () => json<AppStatus>("/api/status"),
    documents: () => json<Doc[]>("/api/documents"),
    upload(files: File[]) {
      const form = new FormData();
      for (const f of files) form.append("files", f, f.name);
      return json<{ results: UploadResult[] }>("/api/documents", { method: "POST", body: form });
    },
    deleteDocument: (id: number) => json<void>(`/api/documents/${id}`, { method: "DELETE" }),
    openDocument: (id: number) => json<void>(`/api/documents/${id}/open`, { method: "POST" }),
    fileUrl: (id: number) => withToken(`/api/documents/${id}/file`, token),
    search: (q: string, limit = 20) =>
      json<{ results: Hit[] }>(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`).then((r) => r.results),
    settings: () => json<Settings>("/api/settings"),
    updateSettings: (patch: Partial<Pick<Settings, "provider" | "model" | "language">>) =>
      json<Settings>("/api/settings", jsonBody("PUT", patch)),
    saveKey: (provider: Provider, key: string) =>
      json<{ ok: true }>("/api/settings/key", jsonBody("PUT", { provider, key })),
    removeKey: (provider: Provider) => json<void>(`/api/settings/key/${provider}`, { method: "DELETE" }),
    models: (provider: Provider) =>
      json<{ models: Model[] }>(`/api/models?provider=${provider}`).then((r) => r.models),
    /** Starts an answer; the caller reads the event stream from the returned response body. */
    ask: (question: string, history: Turn[], signal?: AbortSignal) =>
      send("/api/ask", { ...jsonBody("POST", { question, history }), signal }),
  };
}
