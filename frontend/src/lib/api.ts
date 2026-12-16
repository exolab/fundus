import type { Lang } from "./i18n";
import { withToken } from "./token";
import type {
  AppStatus,
  Conversation,
  ConversationSummary,
  Costs,
  Doc,
  Hit,
  Model,
  PictureEstimate,
  Provider,
  Settings,
  SettingsPatch,
  TrashItem,
  UploadResult,
} from "./types";
import type { Travelled } from "./undo";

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

/** Changes name the step that takes them back; null = nothing changed. */
interface Undoable {
  undo_id: number | null;
}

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
    /** Uploads files; `paths` (same order) are their relative paths inside a dropped folder. */
    upload(files: File[], paths?: string[], batch?: string) {
      const form = new FormData();
      for (const f of files) form.append("files", f, f.name);
      for (const p of paths ?? []) form.append("paths", p);
      if (batch) form.append("batch", batch); // requests of one upload are undone together
      return json<{ results: UploadResult[] }>("/api/documents", { method: "POST", body: form });
    },
    moveDocument: (id: number, folder: string) => json<Doc & Undoable>(`/api/documents/${id}`, jsonBody("PATCH", { folder })),
    moveFolder: (path: string, to: string) => json<{ moved: number } & Undoable>("/api/folders/move", jsonBody("POST", { path, to })),
    folders: () => json<string[]>("/api/folders"),
    createFolder: (path: string) => json<{ path: string }>("/api/folders", jsonBody("POST", { path })),
    /** Deleting moves things to the trash. */
    deleteFolder: (path: string) =>
      json<{ deleted: number } & Undoable>(`/api/folders?path=${encodeURIComponent(path)}`, { method: "DELETE" }),
    costs: () => json<Costs>("/api/costs"),
    /** Saves a conversation (or one answer, by message index) as PDF with headings in `language`. */
    exportConversation: (id: number, message: number | null, language: Lang) =>
      json<{ filename: string; path: string }>(
        `/api/conversations/${id}/export`,
        jsonBody("POST", message == null ? { language } : { message, language }),
      ),
    retryDocument: (id: number) => json<Doc>(`/api/documents/${id}/retry`, { method: "POST" }),
    deleteDocument: (id: number) => json<Undoable>(`/api/documents/${id}`, { method: "DELETE" }),
    /** Takes back one particular change or the latest one; 404 when there is nothing to undo. */
    undo: (id?: number) => json<Travelled>("/api/undo", jsonBody("POST", id === undefined ? {} : { id })),
    redo: () => json<Travelled>("/api/redo", { method: "POST" }),
    trash: () => json<TrashItem[]>("/api/trash"),
    restoreTrash: (id: number) => json<void>(`/api/trash/${id}/restore`, { method: "POST" }),
    deleteTrash: (id: number) => json<void>(`/api/trash/${id}`, { method: "DELETE" }),
    emptyTrash: () => json<{ deleted: number }>("/api/trash", { method: "DELETE" }),
    openDocument: (id: number) => json<void>(`/api/documents/${id}/open`, { method: "POST" }),
    fileUrl: (id: number) => withToken(`/api/documents/${id}/file`, token),
    search: (q: string, limit = 20) =>
      json<{ results: Hit[] }>(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`).then((r) => r.results),
    settings: () => json<Settings>("/api/settings"),
    updateSettings: (patch: SettingsPatch) => json<Settings>("/api/settings", jsonBody("PUT", patch)),
    saveKey: (provider: Provider, key: string) =>
      json<{ ok: true }>("/api/settings/key", jsonBody("PUT", { provider, key })),
    removeKey: (provider: Provider) => json<void>(`/api/settings/key/${provider}`, { method: "DELETE" }),
    models: (provider: Provider) =>
      json<{ models: Model[] }>(`/api/models?provider=${provider}`).then((r) => r.models),
    /** Starts an answer (a new conversation when the id is null); the caller reads the event stream from the response body. */
    ask: (question: string, conversationId: number | null, signal?: AbortSignal) =>
      send("/api/ask", {
        ...jsonBody("POST", conversationId == null ? { question } : { question, conversation_id: conversationId }),
        signal,
      }),
    conversations: (q: string) =>
      json<{ conversations: ConversationSummary[] }>(
        `/api/conversations?${q.trim() ? `q=${encodeURIComponent(q.trim())}&` : ""}limit=50`,
      ).then((r) => r.conversations),
    conversation: (id: number) => json<Conversation>(`/api/conversations/${id}`),
    deleteConversation: (id: number) => json<Undoable>(`/api/conversations/${id}`, { method: "DELETE" }),
    deleteAllConversations: () => json<Undoable>("/api/conversations", { method: "DELETE" }),
    pictureEstimate: (ids: number[]) => json<PictureEstimate>(`/api/pictures/estimate?ids=${ids.join(",")}`),
    describePictures: (ids: number[]) => json<{ queued: number }>("/api/pictures/describe", jsonBody("POST", { ids })),
    skipPictures: (ids: number[]) => json<void>("/api/pictures/skip", jsonBody("POST", { ids })),
  };
}
