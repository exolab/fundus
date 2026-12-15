import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AskInfoDialog } from "./components/AskInfoDialog";
import { Chat, type ChatTurn } from "./components/Chat";
import { EmptyState } from "./components/EmptyState";
import { Notices, type Notice } from "./components/Notices";
import { QueryBar } from "./components/QueryBar";
import { SearchResults } from "./components/SearchResults";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { Viewer, type ViewTarget } from "./components/Viewer";
import { I18nProvider, useT } from "./i18n-context";
import { ApiError, createApi, type Api } from "./lib/api";
import { askErrorCode } from "./lib/errors";
import { plural, resolveLanguage } from "./lib/i18n";
import { readSSE } from "./lib/sse";
import { initToken } from "./lib/token";
import type { AppStatus, AskErrorCode, Doc, Hit, Settings, Source, Turn } from "./lib/types";

export default function App() {
  const [token] = useState(() => initToken());
  const [unauthorized, setUnauthorized] = useState(!token);
  const api = useMemo(
    () => (token ? createApi(token, (input, init) => fetch(input, init), () => setUnauthorized(true)) : null),
    [token],
  );
  const [settings, setSettings] = useState<Settings | null>(null);
  const lang = resolveLanguage(settings?.language ?? "auto", navigator.language);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    api?.settings().then(setSettings).catch(() => {});
  }, [api]);

  return (
    <I18nProvider lang={lang}>
      {unauthorized || !api ? <Unauthorized /> : <Workspace api={api} settings={settings} setSettings={setSettings} />}
    </I18nProvider>
  );
}

function Unauthorized() {
  const t = useT();
  return (
    <main className="unauth">
      <h1>{t("unauth.title")}</h1>
      <p>{t("unauth.body")}</p>
    </main>
  );
}

type Mode = "home" | "search" | "chat";

interface SearchState {
  query: string;
  hits: Hit[] | null;
  failed: boolean;
}

const HISTORY_MESSAGES = 6;

function Workspace({
  api,
  settings,
  setSettings,
}: {
  api: Api;
  settings: Settings | null;
  setSettings: (s: Settings) => void;
}) {
  const t = useT();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [mode, setMode] = useState<Mode>("home");
  const [search, setSearch] = useState<SearchState | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [viewer, setViewer] = useState<ViewTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [askInfoOpen, setAskInfoOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const refresh = useRef<() => void>(() => {});
  const noticeSeq = useRef(0);
  const turnSeq = useRef(0);
  const askAbort = useRef<AbortController | null>(null);

  // ---- notices -------------------------------------------------------------
  const dismiss = useCallback((id: number) => setNotices((ns) => ns.filter((n) => n.id !== id)), []);
  const notify = useCallback(
    (text: string, tone: Notice["tone"], sticky = false) => {
      const id = ++noticeSeq.current;
      setNotices((ns) => [...ns, { id, text, tone, sticky }]);
      if (tone === "info" && !sticky) window.setTimeout(() => dismiss(id), 8000);
      return id;
    },
    [dismiss],
  );

  // ---- polling documents and status ----------------------------------------
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      window.clearTimeout(timer);
      try {
        const [d, s] = await Promise.all([api.documents(), api.status()]);
        if (stopped) return;
        setDocs(d);
        setStatus(s);
        setOffline(false);
        const busy = s.busy || d.some((x) => x.status === "queued" || x.status === "processing");
        timer = window.setTimeout(tick, busy ? 1000 : 10000);
      } catch (e) {
        if (stopped || (e instanceof ApiError && e.status === 401)) return;
        setOffline(true);
        timer = window.setTimeout(tick, 3000);
      }
    };
    refresh.current = () => void tick();
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [api]);

  // ---- adding and removing documents ---------------------------------------
  const addFiles = useCallback(
    async (files: File[]) => {
      const progress = notify(
        files.length === 1 ? t("upload.uploading.one") : t("upload.uploading", { n: files.length }),
        "info",
        true,
      );
      try {
        const { results } = await api.upload(files);
        for (const r of results) {
          if (r.duplicate) notify(t("upload.duplicate", { name: r.filename }), "info");
          else if (r.error === "unsupported") notify(t("upload.unsupported", { name: r.filename }), "warn");
        }
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) notify(t("upload.failed"), "error");
      } finally {
        dismiss(progress);
        refresh.current();
      }
    },
    [api, notify, dismiss, t],
  );

  const removeDoc = useCallback(
    async (doc: Doc) => {
      try {
        await api.deleteDocument(doc.id);
        setViewer((v) => (v?.hit.document_id === doc.id ? null : v));
        setSearch((s) => (s?.hits ? { ...s, hits: s.hits.filter((h) => h.document_id !== doc.id) } : s));
      } catch {
        notify(t("doc.remove.failed", { name: doc.filename }), "error");
      } finally {
        refresh.current();
      }
    },
    [api, notify, t],
  );

  // ---- drag and drop anywhere in the window --------------------------------
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // keeps the webview from navigating to the dropped file
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) void addFiles(files);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [addFiles]);

  // ---- search ----------------------------------------------------------------
  const runSearch = useCallback(
    async (query: string) => {
      setMode("search");
      setSearch({ query, hits: null, failed: false });
      try {
        const hits = await api.search(query, 20);
        setSearch((s) => (s?.query === query ? { query, hits, failed: false } : s));
      } catch {
        setSearch((s) => (s?.query === query ? { query, hits: [], failed: true } : s));
      }
    },
    [api],
  );

  // ---- ask -------------------------------------------------------------------
  const canAsk = !!settings?.provider && !!settings.has_key[settings.provider];
  const asking = turns.some((x) => x.status === "waiting" || x.status === "streaming");

  const updateTurn = (id: number, change: (turn: ChatTurn) => Partial<ChatTurn>) =>
    setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, ...change(x) } : x)));

  const runAsk = async (question: string) => {
    if (!canAsk) {
      setAskInfoOpen(true);
      return;
    }
    const history: Turn[] = turns
      .filter((x) => x.status === "done")
      .flatMap((x): Turn[] => [
        { role: "user", content: x.question },
        { role: "assistant", content: x.answer },
      ])
      .slice(-HISTORY_MESSAGES);
    const id = ++turnSeq.current;
    setTurns((ts) => [...ts, { id, question, answer: "", sources: [], status: "waiting" }]);
    setMode("chat");

    const controller = new AbortController();
    askAbort.current = controller;
    let finished = false;
    const fail = (code: AskErrorCode) => {
      finished = true;
      updateTurn(id, () => ({ status: "error", error: code }));
    };
    try {
      const res = await api.ask(question, history, controller.signal);
      if (!res.body) throw new TypeError("empty response");
      await readSSE(res.body, (event, data) => {
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          return;
        }
        if (event === "sources") updateTurn(id, () => ({ sources: payload as Source[] }));
        else if (event === "delta") {
          const text = (payload as { text?: string }).text ?? "";
          updateTurn(id, (x) => ({ answer: x.answer + text, status: "streaming" }));
        } else if (event === "done") {
          finished = true;
          updateTurn(id, () => ({ status: "done" }));
        } else if (event === "error") fail((payload as { code: AskErrorCode }).code);
      });
      if (!finished) updateTurn(id, (x) => (x.answer ? { status: "done" } : { status: "error", error: "provider" }));
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) return;
      fail(askErrorCode(e));
    } finally {
      if (askAbort.current === controller) askAbort.current = null;
    }
  };

  const newConversation = () => {
    askAbort.current?.abort();
    setTurns([]);
    setMode(search ? "search" : "home");
  };

  useEffect(() => () => askAbort.current?.abort(), []);

  const openOriginal = (documentId: number) => {
    api.openDocument(documentId).catch(() => notify(t("viewer.failed"), "warn"));
  };

  useEffect(() => {
    if (!viewer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !settingsOpen && !askInfoOpen) setViewer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewer, settingsOpen, askInfoOpen]);

  // ---- layout ----------------------------------------------------------------
  const readyDocs = docs?.filter((d) => d.status === "ready").length ?? 0;
  const reading = docs?.some((d) => d.status === "queued" || d.status === "processing") ?? false;
  const showTabs = !!search && turns.length > 0;
  const allNotices: Notice[] = offline ? [{ id: -1, text: t("offline"), tone: "error", sticky: true }, ...notices] : notices;

  let content;
  if (mode === "chat" && turns.length > 0) {
    content = (
      <Chat
        turns={turns}
        onOpenSource={(source, question) => setViewer({ hit: source, query: question })}
        onNew={newConversation}
        onSettings={() => setSettingsOpen(true)}
      />
    );
  } else if (mode === "search" && search) {
    content = search.hits === null ? (
      <p className="results-empty">{t("results.searching")}</p>
    ) : search.failed ? (
      <p className="results-empty">{t("results.failed")}</p>
    ) : (
      <SearchResults
        hits={search.hits}
        query={search.query}
        onOpen={(hit) => setViewer({ hit, query: search.query })}
        activeChunkId={viewer?.hit.chunk_id}
      />
    );
  } else if (docs && docs.length === 0) {
    content = <EmptyState />;
  } else {
    content = (
      <section className="home">
        <h1>{t("home.title")}</h1>
        {readyDocs > 0 && <p>{plural(t, "home.docs", readyDocs)}</p>}
        <p className="muted">{t("home.hint")}</p>
        {reading && <p className="muted">{t("home.reading")}</p>}
      </section>
    );
  }

  return (
    <div className="app">
      <Sidebar docs={docs} onAdd={addFiles} onRemove={removeDoc} />
      <main className="main">
        <QueryBar
          onSearch={runSearch}
          onAsk={runAsk}
          onSettings={() => setSettingsOpen(true)}
          busy={asking}
        />
        <Notices notices={allNotices} onDismiss={dismiss} />
        {showTabs && (
          <div className="tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "search"}
              className={`tab-btn${mode === "search" ? " is-on" : ""}`}
              onClick={() => setMode("search")}
            >
              {t("tabs.results")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "chat"}
              className={`tab-btn${mode === "chat" ? " is-on" : ""}`}
              onClick={() => setMode("chat")}
            >
              {t("tabs.chat")}
            </button>
          </div>
        )}
        <div className={`stage${viewer ? " has-viewer" : ""}`}>
          <div className="stage-content">{content}</div>
          {viewer && (
            <Viewer
              target={viewer}
              fileUrl={api.fileUrl}
              onOpenOriginal={openOriginal}
              onClose={() => setViewer(null)}
            />
          )}
        </div>
      </main>
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <p className="drop-title">{t("drop.title")}</p>
            <p className="drop-hint">{t("drop.hint")}</p>
          </div>
        </div>
      )}
      {settingsOpen && settings && (
        <SettingsDialog api={api} settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)} />
      )}
      {askInfoOpen && (
        <AskInfoDialog
          onClose={() => setAskInfoOpen(false)}
          onSettings={() => {
            setAskInfoOpen(false);
            setSettingsOpen(true);
          }}
        />
      )}
      {status && <span className="visually-hidden" aria-live="polite">{status.busy ? t("home.reading") : ""}</span>}
    </div>
  );
}
