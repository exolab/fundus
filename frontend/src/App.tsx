import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AskInfoDialog } from "./components/AskInfoDialog";
import { Chat } from "./components/Chat";
import { EmptyState } from "./components/EmptyState";
import { HistoryView } from "./components/HistoryView";
import { Notices, type Notice } from "./components/Notices";
import { PictureBanner } from "./components/PictureBanner";
import { PictureProgressLine } from "./components/PictureProgressLine";
import { QueryBar } from "./components/QueryBar";
import { SearchResults } from "./components/SearchResults";
import { SettingsDialog } from "./components/SettingsDialog";
import { ResizeHandle } from "./components/ResizeHandle";
import { Sidebar } from "./components/Sidebar";
import { TrashView } from "./components/TrashView";
import { Viewer, type ViewTarget } from "./components/Viewer";
import { I18nProvider, useLang, useT } from "./i18n-context";
import { ApiError, createApi, type Api } from "./lib/api";
import { conversationToTurns, exportMessageIndex } from "./lib/conversations";
import { askErrorCode, askErrorMessage } from "./lib/errors";
import {
  batchUploads,
  collectDroppedFiles,
  intoFolder,
  type DroppedEntry,
  type FolderNode,
  type UploadItem,
} from "./lib/folders";
import { INTERNAL_DRAG_TYPE, folderMoveTarget, renameTarget, type DragItem } from "./lib/moves";
import { MIN_SIDEBAR_WIDTH, effectiveSidebarWidth, maxSidebarWidth } from "./lib/sidebarWidth";
import { plural, resolveLanguage } from "./lib/i18n";
import { describingIds, finishNotice, needsFastPolling, startRun, trackRun, type PictureRun } from "./lib/pictureProgress";
import { readSSE } from "./lib/sse";
import { initToken } from "./lib/token";
import { isTextField, shortcutLabel, travelMessage, undoShortcut, type Direction } from "./lib/undo";
import { summarizeUpload } from "./lib/upload";
import type { AppStatus, AskErrorCode, ChatTurn, Doc, Hit, Settings, Source, UploadResult, Usage } from "./lib/types";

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

type Mode = "home" | "search" | "chat" | "history" | "trash";

interface SearchState {
  query: string;
  hits: Hit[] | null;
  failed: boolean;
}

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
  const lang = useLang();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  // Grows when something was deleted or restored, so open history and trash views reload.
  const [trashRevision, setTrashRevision] = useState(0);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [mode, setMode] = useState<Mode>("home");
  const [search, setSearch] = useState<SearchState | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [conversationTitle, setConversationTitle] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [viewer, setViewer] = useState<ViewTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [askInfoOpen, setAskInfoOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropFolder, setDropFolder] = useState("");
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  // The user's choice this session; undefined = use the saved setting.
  const [widthOverride, setWidthOverride] = useState<{ px: number | null } | undefined>(undefined);
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  const saveWidthTimer = useRef<number | undefined>(undefined);
  const [stoppingPictures, setStoppingPictures] = useState(false);
  // The picture run being watched: which documents belong to it and whether the user stopped it.
  const pictureRun = useRef<PictureRun | null>(null);
  const latest = useRef({ t, lang });
  latest.current = { t, lang };
  const refresh = useRef<() => void>(() => {});
  const noticeSeq = useRef(0);
  // The one message offering undo (or confirming it); the next deletion replaces it.
  const undoNotice = useRef<number | null>(null);
  const turnSeq = useRef(0);
  const askAbort = useRef<AbortController | null>(null);
  const askingTurn = useRef<number | null>(null);
  const stopRequested = useRef<number | null>(null);

  // ---- notices -------------------------------------------------------------
  const dismiss = useCallback((id: number) => setNotices((ns) => ns.filter((n) => n.id !== id)), []);
  const notify = useCallback(
    (text: string, tone: Notice["tone"], sticky = false, action?: Notice["action"]) => {
      const id = ++noticeSeq.current;
      setNotices((ns) => [...ns, { id, text, tone, sticky, action }]);
      if (tone === "info" && !sticky) window.setTimeout(() => dismiss(id), action ? 15000 : 8000);
      return id;
    },
    [dismiss],
  );
  const updateNotice = useCallback(
    (id: number, text: string) => setNotices((ns) => ns.map((n) => (n.id === id ? { ...n, text } : n))),
    [],
  );

  // ---- sidebar width ---------------------------------------------------------
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const storedWidth = widthOverride ? widthOverride.px : (settings?.sidebar_width ?? null);
  const sidebarWidth = liveWidth ?? effectiveSidebarWidth(storedWidth, windowWidth);

  const saveWidth = (px: number | null) => {
    setWidthOverride({ px });
    setLiveWidth(null);
    window.clearTimeout(saveWidthTimer.current);
    saveWidthTimer.current = window.setTimeout(() => {
      api
        .updateSettings({ sidebar_width: px })
        .then(setSettings)
        .catch(() => {});
    }, 400);
  };

  // ---- polling documents and status ----------------------------------------
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      window.clearTimeout(timer);
      try {
        const [d, s, f] = await Promise.all([api.documents(), api.status(), api.folders()]);
        if (stopped) return;
        setDocs(d);
        setFolders(f);
        setStatus(s);
        setOffline(false);
        // Watch picture runs so their end is announced, also when they finish between two polls.
        const before = pictureRun.current;
        const tracked = trackRun(before, s, d);
        pictureRun.current = tracked.run;
        if (tracked.ended) {
          setStoppingPictures(false);
          if (tracked.ended.length) {
            const n = finishNotice(tracked.ended, before?.stopped ?? false, latest.current.t, latest.current.lang);
            notify(n.text, n.tone, n.tone !== "info");
          }
        }
        timer = window.setTimeout(tick, needsFastPolling(s, d) || pictureRun.current ? 1000 : 10000);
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
  }, [api, notify]);

  const stopPictures = async () => {
    const ids = describingIds(docs ?? []);
    if (ids.length === 0) return;
    setStoppingPictures(true);
    pictureRun.current = { ...startRun(pictureRun.current, ids), stopped: true };
    try {
      await api.skipPictures(ids);
    } catch (e) {
      if (pictureRun.current) pictureRun.current.stopped = false;
      setStoppingPictures(false);
      if (!(e instanceof ApiError && e.status === 401)) notify(t("pictures.stop.failed"), "error");
    } finally {
      refresh.current();
    }
  };

  // ---- adding documents (files, folders, zips), in batches ----------------
  const addItems = useCallback(
    async (items: UploadItem[]) => {
      if (items.length === 0) return;
      const total = items.length;
      const batches = batchUploads(items);
      const progressText = (done: number) =>
        total === 1
          ? t("upload.uploading.one")
          : batches.length > 1
            ? t("upload.progress", { done, total })
            : t("upload.uploading", { n: total });
      const progress = notify(progressText(0), "info", true);
      const results: UploadResult[] = [];
      const upload = `${Date.now()}-${Math.random()}`; // all batches together are one step to undo
      let done = 0;
      let failed = false;
      try {
        for (const batch of batches) {
          try {
            const r = await api.upload(
              batch.map((i) => i.file),
              batch.map((i) => i.path),
              upload,
            );
            results.push(...r.results);
          } catch (e) {
            if (e instanceof ApiError && e.status === 401) return;
            failed = true;
            break;
          }
          done += batch.length;
          updateNotice(progress, progressText(done));
          refresh.current();
        }
        for (const n of summarizeUpload(results, t)) notify(n.text, n.tone);
        if (failed) notify(t("upload.failed"), "error");
      } finally {
        dismiss(progress);
        refresh.current();
      }
    },
    [api, notify, dismiss, updateNotice, t],
  );

  const forgetDocuments = useCallback((ids: Set<number>) => {
    setViewer((v) => (v && ids.has(v.hit.document_id) ? null : v));
    setSearch((s) => (s?.hits ? { ...s, hits: s.hits.filter((h) => !ids.has(h.document_id)) } : s));
  }, []);

  const clearUndo = useCallback(() => {
    if (undoNotice.current !== null) dismiss(undoNotice.current);
    undoNotice.current = null;
  }, [dismiss]);

  // Both messages offer the way back, so each needs the other function: hence the ref.
  const travel = useRef<(direction: Direction, undoId?: number) => Promise<void>>(async () => {});

  /** Shows a message about a change with a button that takes it back. */
  const offerUndo = useCallback(
    (text: string, undoId: number | null) => {
      clearUndo();
      setTrashRevision((r) => r + 1);
      const action = undoId === null ? undefined : { label: t("undo"), hint: shortcutLabel("undo", t), run: () => void travel.current("undo", undoId) };
      undoNotice.current = notify(text, "info", false, action);
    },
    [notify, clearUndo, t],
  );

  travel.current = async (direction, undoId) => {
    try {
      const step = direction === "undo" ? await api.undo(undoId) : await api.redo();
      const back: Direction = direction === "undo" ? "redo" : "undo";
      clearUndo();
      undoNotice.current = notify(travelMessage(step, direction, t), "info", false, {
        label: t(back),
        hint: shortcutLabel(back, t),
        run: () => void travel.current(back),
      });
      const now = await api.documents();
      setDocs(now);
      const shown = new Set(now.map((d) => d.id));
      forgetDocuments(new Set((docs ?? []).map((d) => d.id).filter((id) => !shown.has(id))));
    } catch (e) {
      const nothingLeft = e instanceof ApiError && e.status === 404;
      if (nothingLeft && undoId === undefined) return; // the shortcut with an empty list
      if (!(e instanceof ApiError && e.status === 401)) notify(t("undo.failed"), "error");
    } finally {
      setTrashRevision((r) => r + 1);
      refresh.current();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const direction = undoShortcut(e);
      if (!direction || isTextField(e.target) || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      if (!e.repeat) void travel.current(direction);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const removeDoc = useCallback(
    async (doc: Doc) => {
      try {
        const { undo_id } = await api.deleteDocument(doc.id);
        forgetDocuments(new Set([doc.id]));
        offerUndo(t("undo.deleted", { name: doc.filename }), undo_id);
      } catch {
        notify(t("doc.remove.failed", { name: doc.filename }), "error");
      } finally {
        refresh.current();
      }
    },
    [api, notify, forgetDocuments, offerUndo, t],
  );

  const retryDoc = useCallback(
    async (doc: Doc) => {
      try {
        await api.retryDocument(doc.id);
      } catch {
        notify(t("doc.retry.failed", { name: doc.filename }), "error");
      } finally {
        refresh.current();
      }
    },
    [api, notify, t],
  );

  const removeFolder = useCallback(
    async (folder: FolderNode) => {
      try {
        const { undo_id } = await api.deleteFolder(folder.path);
        forgetDocuments(new Set(folder.all.map((d) => d.id)));
        offerUndo(t("undo.deleted", { name: folder.name }), undo_id);
      } catch {
        notify(t("folder.remove.failed", { name: folder.name }), "error");
      } finally {
        refresh.current();
      }
    },
    [api, notify, forgetDocuments, offerUndo, t],
  );

  const moveItem = useCallback(
    async (item: DragItem, destination: string) => {
      try {
        const { undo_id } =
          item.type === "doc"
            ? await api.moveDocument(item.id, destination)
            : await api.moveFolder(item.path, folderMoveTarget(item.path, destination));
        const target = destination.slice(destination.lastIndexOf("/") + 1);
        offerUndo(destination ? t("move.done", { name: item.name, target }) : t("move.done.top", { name: item.name }), undo_id);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) notify(t("move.failed", { name: item.name }), "error");
        throw e;
      } finally {
        refresh.current();
      }
    },
    [api, notify, offerUndo, t],
  );

  const renameFolder = useCallback(
    async (folder: FolderNode, name: string) => {
      try {
        await api.moveFolder(folder.path, renameTarget(folder.path, name));
        clearUndo(); // Cmd-Z now means this change
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) notify(t("rename.failed"), "error");
        throw e;
      } finally {
        refresh.current();
      }
    },
    [api, notify, clearUndo, t],
  );

  const createFolder = useCallback(
    async (path: string) => {
      try {
        await api.createFolder(path);
        clearUndo(); // Cmd-Z now means this change
        setFolders((f) => [...f, path]);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) notify(t("folder.new.failed"), "error");
        throw e;
      } finally {
        refresh.current();
      }
    },
    [api, notify, clearUndo, t],
  );

  const openDoc = useCallback((doc: Doc) => {
    // Opened from the list there is no matching passage: the viewer shows the document itself.
    setViewer({
      hit: {
        chunk_id: -doc.id,
        document_id: doc.id,
        filename: doc.filename,
        kind: doc.kind,
        page: doc.kind === "pdf" ? 1 : null,
        location: "",
        snippet: "",
        text: "",
        score: 0,
        origin: "text",
      },
      query: "",
    });
  }, []);

  // ---- drag and drop of files and folders anywhere in the window ----------
  useEffect(() => {
    let depth = 0;
    // Rows moved inside the sidebar carry our own type and must not open the upload overlay.
    /** The sidebar folder under the pointer; "" = none, the file goes to the top level. */
    const folderAt = (e: DragEvent) =>
      (e.target instanceof Element && e.target.closest("[data-folder]")?.getAttribute("data-folder")) || "";
    const hasFiles = (e: DragEvent) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      return types.includes("Files") && !types.includes(INTERNAL_DRAG_TYPE);
    };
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
      setDropFolder(folderAt(e));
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
      const folder = folderAt(e);
      const add = (items: UploadItem[]) => addItems(intoFolder(items, folder));
      // Entries must be taken while the event is being handled; the walk itself can be async.
      const entries = Array.from(e.dataTransfer?.items ?? [])
        .map((item) => (item.kind === "file" ? (item.webkitGetAsEntry?.() as DroppedEntry | null) : null))
        .filter((entry): entry is DroppedEntry => !!entry);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (entries.length > 0) {
        collectDroppedFiles(entries)
          .then(add)
          .catch(() => add(files.map((file) => ({ file, path: file.name }))));
      } else if (files.length) {
        void add(files.map((file) => ({ file, path: file.name })));
      }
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
  }, [addItems]);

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

  // ---- ask (conversations are kept by the server) ------------------------------
  const provider = settings?.provider ?? null;
  const hasKey = !!provider && !!settings?.has_key[provider];
  const asking = turns.some((x) => x.status === "waiting" || x.status === "streaming");

  const updateTurn = (id: number, change: (turn: ChatTurn) => Partial<ChatTurn>) =>
    setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, ...change(x) } : x)));

  /** Asks a question: in the open conversation (box at the bottom) or as a new one (top bar). */
  const runAsk = async (question: string, continueConversation: boolean) => {
    if (!hasKey) {
      setAskInfoOpen(true);
      return;
    }
    let convId = conversationId;
    if (!continueConversation) {
      askAbort.current?.abort();
      setTurns([]);
      setConversationId(null);
      setConversationTitle(null);
      convId = null;
    }
    const id = ++turnSeq.current;
    setTurns((ts) => [...ts, { id, question, answer: "", sources: [], status: "waiting" }]);
    setMode("chat");

    const controller = new AbortController();
    askAbort.current = controller;
    askingTurn.current = id;
    let finished = false;
    const fail = (code: AskErrorCode) => {
      finished = true;
      updateTurn(id, () => ({ status: "error", error: code }));
    };
    try {
      const res = await api.ask(question, convId, controller.signal);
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
          const done = payload as { conversation_id?: number; title?: string; usage?: Usage };
          if (typeof done.conversation_id === "number") setConversationId(done.conversation_id);
          if (done.title) setConversationTitle(done.title);
          updateTurn(id, () => ({ status: "done", usage: done.usage ?? null }));
        } else if (event === "error") fail((payload as { code: AskErrorCode }).code);
      });
      if (!finished) updateTurn(id, (x) => (x.answer ? { status: "done" } : { status: "error", error: "provider" }));
    } catch (e) {
      if (controller.signal.aborted) {
        if (stopRequested.current === id) updateTurn(id, () => ({ status: "stopped" }));
        return;
      }
      if (e instanceof ApiError && e.status === 401) return;
      fail(askErrorCode(e));
    } finally {
      if (askAbort.current === controller) askAbort.current = null;
      if (askingTurn.current === id) askingTurn.current = null;
    }
  };

  const stopAnswer = () => {
    stopRequested.current = askingTurn.current;
    askAbort.current?.abort();
  };

  const resetConversation = () => {
    askAbort.current?.abort();
    setTurns([]);
    setConversationId(null);
    setConversationTitle(null);
  };

  const newConversation = () => {
    resetConversation();
    setMode(search ? "search" : "home");
  };

  const openConversation = async (id: number) => {
    try {
      const conv = await api.conversation(id);
      askAbort.current?.abort();
      setTurns(conversationToTurns(conv, () => ++turnSeq.current));
      setConversationId(conv.id);
      setConversationTitle(conv.title);
      setMode("chat");
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) notify(t("history.openFailed"), "error");
    }
  };

  const exportPdf = async (turnId: number | null) => {
    if (conversationId == null) return;
    const message = turnId == null ? null : exportMessageIndex(turns, turnId);
    if (turnId != null && message == null) return;
    setExporting(true);
    try {
      const { filename } = await api.exportConversation(conversationId, message, lang);
      notify(t("export.saved", { filename }), "info");
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) notify(t("export.failed"), "error");
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => () => askAbort.current?.abort(), []);

  // ---- pictures ----------------------------------------------------------------
  const describeDoc = async (doc: Doc) => {
    try {
      await api.describePictures([doc.id]);
      pictureRun.current = startRun(pictureRun.current, [doc.id]);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      if (code === "no_key" || code === "no_provider") setSettingsOpen(true);
      else notify(code ? askErrorMessage(code, t) : t("pictures.failed"), "error");
    } finally {
      refresh.current();
    }
  };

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
  const showTabs = !!search && turns.length > 0 && mode !== "history" && mode !== "trash";
  /** Opens history or trash, or goes back to what was there before. */
  const toggleMode = (view: "history" | "trash") =>
    setMode((m) => (m === view ? (turns.length ? "chat" : search ? "search" : "home") : view));
  const viewerRemoved = !!viewer && docs !== null && !docs.some((d) => d.id === viewer.hit.document_id);
  const allNotices: Notice[] = offline ? [{ id: -1, text: t("offline"), tone: "error", sticky: true }, ...notices] : notices;

  let content;
  if (mode === "history") {
    content = (
      <HistoryView
        api={api}
        onOpen={openConversation}
        revision={trashRevision}
        onDeleted={(id, undoId, title) => {
          // The open conversation is gone: start fresh instead of asking into a deleted one.
          if (id === null || id === conversationId) resetConversation();
          offerUndo(title === null ? t("undo.deleted.allConversations") : t("undo.deleted", { name: title }), undoId);
          refresh.current();
        }}
      />
    );
  } else if (mode === "trash") {
    content = (
      <TrashView
        api={api}
        revision={trashRevision}
        onChanged={() => {
          clearUndo(); // what it offers may just have been restored or deleted for good
          refresh.current();
        }}
      />
    );
  } else if (mode === "chat" && turns.length > 0) {
    content = (
      <Chat
        turns={turns}
        title={conversationTitle}
        conversationId={conversationId}
        onOpenSource={(source, question) => setViewer({ hit: source, query: question })}
        busy={asking}
        onSend={(q) => void runAsk(q, true)}
        onStop={stopAnswer}
        onNew={newConversation}
        onSettings={() => setSettingsOpen(true)}
        onExport={exportPdf}
        exporting={exporting}
      />
    );
  } else if (mode === "search" && search) {
    content =
      search.hits === null ? (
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
    <div className="app" style={{ "--sidebar-w": `${sidebarWidth}px` } as React.CSSProperties}>
      <div className="sidebar-shell">
        <Sidebar
          docs={docs}
          folders={folders}
          selectedDocId={viewer?.hit.document_id ?? null}
          onAdd={addItems}
          onOpenDoc={openDoc}
          onRemove={removeDoc}
          onRetry={retryDoc}
          onRemoveFolder={removeFolder}
          onMove={moveItem}
          onRenameFolder={renameFolder}
          onCreateFolder={createFolder}
          trashCount={status?.trash ?? 0}
          trashActive={mode === "trash"}
          onTrash={() => toggleMode("trash")}
          onSettings={() => setSettingsOpen(true)}
          pictures={{ hasKey, estimate: api.pictureEstimate, describe: describeDoc }}
        />
        <ResizeHandle
          value={sidebarWidth}
          min={MIN_SIDEBAR_WIDTH}
          max={maxSidebarWidth(windowWidth)}
          onChange={setLiveWidth}
          onCommit={saveWidth}
          onReset={() => {
            setLiveWidth(null);
            setWidthOverride({ px: null });
            saveWidth(null);
          }}
        />
      </div>
      <main className="main">
        <QueryBar
          onSearch={runSearch}
          onAsk={(q) => void runAsk(q, false)}
          onHistory={() => toggleMode("history")}
          onSettings={() => setSettingsOpen(true)}
          busy={asking}
          historyActive={mode === "history"}
        />
        {status?.pictures?.active && (
          <PictureProgressLine progress={status.pictures} stopping={stoppingPictures} onStop={stopPictures} />
        )}
        <Notices notices={allNotices} onDismiss={dismiss} />
        <PictureBanner
          docs={docs}
          settings={settings}
          api={api}
          onSettings={() => setSettingsOpen(true)}
          onChanged={() => refresh.current()}
          onDescribed={(ids) => {
            pictureRun.current = startRun(pictureRun.current, ids);
          }}
          notify={(text, tone) => notify(text, tone)}
        />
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
              removed={viewerRemoved}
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
            <p className="drop-title">
              {dropFolder
                ? t("drop.title.folder", { name: dropFolder.slice(dropFolder.lastIndexOf("/") + 1) })
                : t("drop.title")}
            </p>
            <p className="drop-hint">{t("drop.hint")}</p>
          </div>
        </div>
      )}
      {settingsOpen && settings && (
        <SettingsDialog
          api={api}
          settings={settings}
          docs={docs}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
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
