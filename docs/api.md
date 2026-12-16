# Fundus HTTP API (backend ⇄ UI contract)

The desktop shell starts the FastAPI server on `127.0.0.1:<random port>` and opens
`http://127.0.0.1:<port>/#token=<secret>` in a native webview. The UI reads the
token from the URL fragment once, keeps it in `sessionStorage`, and removes it
from the address.

## Auth

Every `/api/*` request must carry the per-launch secret in the header
`X-Fundus-Token: <secret>`. Only `GET /api/documents/{id}/file` — used directly by
`<img>` and pdf.js, which cannot set headers — may pass it as `?token=<secret>`
instead. Missing or wrong token → `401`. The server also rejects requests whose
`Host` header is not `127.0.0.1:<port>` or `localhost:<port>` (`403`). Static UI
files (`/`, `/assets/*`) need no token. Every response carries a strict
Content-Security-Policy, `nosniff`, `X-Frame-Options: DENY` and
`Referrer-Policy: no-referrer`; originals other than PDFs and images are served as
sandboxed downloads.

Development: `uv run python -m fundus --headless --port 8899 --token dev` runs
only the server. The Vite dev server proxies `/api` to it.

## Types

```ts
// Families: docx = Word .docx/.doc, OpenDocument .odt, .rtf; xlsx = .xlsx/.xls/.xlsm, .ods;
// pptx = .pptx, .odp; text = .txt/.md/.csv/.tsv/.json/.xml/.yaml/.log; web = .html/.htm;
// ebook = .epub; email = .eml; image = photos and scans incl. HEIC/GIF/TIFF.
type Kind = "pdf" | "docx" | "xlsx" | "pptx" | "image" | "text" | "web" | "ebook" | "email";
type PictureStatus = "none" | "pending" | "queued" | "processing" | "done" | "skipped" | "error";
type Status = "queued" | "processing" | "ready" | "error";
// encrypted = password-protected; unreadable = damaged or not what the extension says;
// empty = no readable text found; link = the file is only a web link (address in error_detail);
// internal = reading failed on our side, e.g. text recognition (details in the log file)
type ErrorCode = "encrypted" | "unreadable" | "empty" | "internal" | "link";

interface Document {
  id: number;
  filename: string;
  kind: Kind;
  size: number;            // bytes
  pages: number | null;    // PDF pages / slides / sheets; null for docx/text
  status: Status;
  progress: number;        // 0..1, meaningful while processing
  error: ErrorCode | null; // only when status = "error"; the UI shows a localized message
  error_detail: string | null; // the address when error = "link", otherwise null; untrusted, show as plain text
  chunks: number;
  added_at: string;        // ISO 8601
  folder: string;          // "" = top level; nested with "/" e.g. "Auto Unterlagen/Golf" (from a dropped folder, a zip or an email)
  pictures: number;        // pictures an AI could describe (photos, figures in PDFs, images in Word/PowerPoint)
  pictures_status: PictureStatus; // pending = waiting for the user's choice (setting "ask")
  pictures_done: number;   // described so far
  pictures_error: AskErrorCode | null; // when pictures_status = "error"
  pictures_cost_usd: number | null;    // spent on describing this document's pictures (null = unknown price)
}

// Every change to the library is a step that survives a restart: delete, restore (from the trash),
// move, rename, create (a folder), add (documents; undoing moves them to the trash). Things deleted
// for good disappear from the steps.
interface UndoResult {
  kind: "delete" | "restore" | "move" | "rename" | "create" | "add";
  name: string;            // its name now; "" = several things
  folder: string;          // where it is now; "" = top level
  count: number;
  of: "documents" | "conversations";
}

interface TrashItem {      // one deletion, restored or deleted for good as a whole
  id: number;
  kind: "document" | "documents" | "folder" | "conversation" | "conversations";
  name: string;            // "" for "documents" (an undone upload) and "conversations" (all at once)
  folder: string;          // where it was; "" = top level
  deleted_at: string;      // ISO 8601
  documents: number;
  conversations: number;
  size: number;            // bytes of the stored files
  file_kind: Kind | null;  // only for kind = "document"
}

interface Usage {          // one AI call (or the sum for an answer)
  input_tokens: number;
  output_tokens: number;   // includes the model's thinking
  cost_usd: number | null; // null when the model's price is unknown
  estimated: boolean;      // true when the price comes from a published list that may be out of date (OpenAI)
  model: string;
}

interface Hit {
  chunk_id: number;
  document_id: number;
  filename: string;
  kind: Kind;
  page: number | null;     // 1-based PDF page / slide number; null otherwise
  location: string;        // extra context, never the page word: sheet name (xlsx), heading path "Wheels › Changing a tire" (docx, md), "" otherwise
  snippet: string;         // plain text excerpt (~300 chars) around the best match
  text: string;            // full chunk text (plain)
  score: number;           // higher = better (fused rank score)
  origin: "text" | "picture"; // picture = an AI-written picture description (show a small tag)
}
```

The UI composes the human label from `kind`, `page` and `location`, e.g.
"Seite 12" / "Page 12" (pdf), "Folie 3" / "Slide 3" (pptx), "Tabelle: Service" /
"Sheet: Service" (xlsx), the heading path (docx).

All text fields are plain text. The UI must escape them; highlighting of query
words in `snippet` happens client-side.

Trashed documents and conversations are left out of lists, search and answers, count as
"not found" (`404`) everywhere except in `/api/trash`, are not read and their pictures are
not sent to the AI. Uploading a file that is in the trash restores it into the given folder.

## Endpoints

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/api/status` | – | `{ version: string, documents: number, chunks: number, busy: boolean, trash: number, pictures: PictureProgress }` (`trash` = items in the trash; `documents` and `chunks` do not count it; `busy` = documents queued/being read; poll every second while `busy` or `pictures.active`) |
| GET | `/api/documents` | – | `Document[]`, newest first |
| POST | `/api/documents` | multipart, field `files` (repeatable); optional field `paths` (repeatable, same order as `files`): the file's relative path inside a dropped folder, e.g. `Auto Unterlagen/Golf/Handbuch.pdf`; `.zip` and `.eml` files are unpacked | `{ results: UploadResult[], undo_id: number \| null }`, see below. Requests with the same optional field `batch` are one step to undo |
| GET | `/api/folders` | – | `string[]`: the full path of every folder, including empty ones |
| POST | `/api/folders` | `{ path: string }` | `201 { path: string, undo_id: number }` (folders above it are created too); `409 { error: "exists" }`; `400` without a usable name |
| DELETE | `/api/folders` | `?path=Auto Unterlagen/Golf` | `{ trash_id: number, undo_id: number, deleted: number }`: moves the folder with its subfolders and documents to the trash (`deleted` = documents); `404` if there is no such folder |
| PATCH | `/api/documents/{id}` | `{ folder: string }` ("" = top level) | `Document & { undo_id: number \| null }`: the document moved to that folder (`null` if it was there already) |
| POST | `/api/folders/move` | `{ path: string, to: string }` (`to` = the folder's new full path; renaming = same parent, new name) | `{ moved: number, undo_id: number \| null }`; `400` when `to` is inside `path` or either is empty. Moving into an existing folder merges them |
| DELETE | `/api/documents/{id}` | – | `{ trash_id: number, undo_id: number }`: moves the document to the trash |
| POST | `/api/undo` | `{ id?: number }` (an `undo_id`; omit for the latest change) | `UndoResult`; `404` when there is nothing (left) to undo |
| POST | `/api/redo` | – | `UndoResult`: repeats what was undone last; `404` when there is nothing to redo (a new change ends redo) |
| GET | `/api/trash` | – | `TrashItem[]`, newest first |
| POST | `/api/trash/{id}/restore` | – | `204`: everything deleted together goes back to where it was; missing folders are created again |
| DELETE | `/api/trash/{id}` | – | `204`: deletes this item for good, with the stored files |
| DELETE | `/api/trash` | – | `{ deleted: number }`: empties the trash |
| POST | `/api/documents/{id}/retry` | – | `Document`: a failed document is queued again; any other is returned unchanged. Adding a failed file again does the same |
| GET | `/api/documents/{id}/file` | `?token=` | the original file with its content type |
| POST | `/api/documents/{id}/open` | – | `204`; opens the original in the OS default app |
| GET | `/api/search` | `?q=<text>&limit=20` | `{ results: Hit[] }` (empty `q` → empty list) |
| GET | `/api/settings` | – | `Settings` |
| PUT | `/api/settings` | `{ provider?, model?, language?, answer_depth?, describe_pictures?, picture_model?, monthly_limit_usd?, sidebar_width? }` | `Settings` |
| PUT | `/api/settings/key` | `{ provider: "anthropic" \| "openai", key: string }` | `{ ok: true }` or `400 { ok: false, code: AskErrorCode, error: string }` (key is checked against the provider before it is stored) |
| DELETE | `/api/settings/key/{provider}` | – | `204` |
| GET | `/api/models` | `?provider=anthropic\|openai` | `{ models: Array<{ id: string, name: string }> }` (needs a stored key; `400 {error}` otherwise) |
| POST | `/api/ask` | `{ question: string, conversation_id?: number }` (omit the id to start a new conversation; the server keeps the history) | `text/event-stream`, see below |
| GET | `/api/conversations` | `?q=<text>&limit=50` | `{ conversations: ConversationSummary[] }`: newest first; with `q`, best matches first |
| GET | `/api/conversations/{id}` | – | `Conversation` |
| DELETE | `/api/conversations/{id}` | – | `{ trash_id: number, undo_id: number }`: moves the conversation to the trash |
| DELETE | `/api/conversations` | – | `{ trash_id: number \| null, undo_id: number \| null }`: moves all of them to the trash as one item (`null` if there were none) |
| POST | `/api/conversations/{id}/export` | `{ message?: number, language?: "de" \| "en" }` (index of an assistant message in `messages`, omit for the whole conversation; `language` = the UI's current language for headings) | `{ filename: string, path: string }`: a PDF saved to the user's Downloads folder and opened in the default PDF viewer |
| GET | `/api/costs` | – | `Costs` |
| GET | `/api/pictures/estimate` | `?ids=1,2,3` | `{ pictures: number, cost_usd: number \| null, model: string, provider: string \| null }` (`cost_usd` null when the price is unknown) |
| POST | `/api/pictures/describe` | `{ ids: number[] }` | `{ queued: number }`, or `400 { code: "no_provider" \| "no_key" }` |
| POST | `/api/pictures/skip` | `{ ids: number[] }` | `204` |

```ts
interface Settings {
  provider: "anthropic" | "openai" | null;   // null until the user picks one
  model: string | null;                      // null → provider default
  language: "auto" | "de" | "en";
  has_key: { anthropic: boolean; openai: boolean };
  default_models: { anthropic: string; openai: string };
  answer_depth: "normal" | "thorough";            // passages per question: 12 / 30
  describe_pictures: "off" | "ask" | "always";    // default "ask"
  picture_model: string | null;                   // null → default_picture_models[provider] (small, cheap)
  default_picture_models: { anthropic: string; openai: string }; // claude-haiku-5-5, gpt-5-mini
  monthly_limit_usd: number | null;               // stop Ask and picture descriptions once this month's spend reaches it
  sidebar_width: number | null;                   // px, 200–800; null = default. The UI's random port makes
                                                  // browser storage forget it between launches, so it lives here
}
```

### Conversations

```ts
interface ConversationSummary { id: number; title: string; updated_at: string; messages: number; snippet: string }
interface Conversation {
  id: number; title: string; created_at: string; updated_at: string;
  messages: Array<{
    role: "user" | "assistant"; content: string; created_at: string;
    sources: Array<Hit & { n: number }> | null;   // assistant only
    usage: Usage | null;                           // assistant only
  }>;
}
```

### Costs

```ts
interface Costs {
  currency: "USD";
  this_month_usd: number;
  total_usd: number;
  average_answer_usd: number | null;   // over answers with a known price
  limit_usd: number | null;            // = Settings.monthly_limit_usd
  unknown_cost_calls: number;          // calls whose price is unknown (not in the sums)
  estimated: boolean;                  // some sums use estimated (OpenAI) prices
  months: Array<{ month: string /* "2026-12" */; answers_usd: number; pictures_usd: number; total_usd: number; calls: number }>;
}
```

Every AI call is recorded with its provider-reported token counts; costs are
computed from a price list in the app (Claude: Anthropic's list; OpenAI:
published list prices, marked `estimated`).

A question and its answer are saved together when the answer completes (nothing
is saved on error). Messages are indexed for keyword and meaning search; they are
never used as sources for new answers. Sources are stored as a snapshot: a
document deleted later still shows its name, but `/file` returns 404.

### Picture descriptions

```ts
interface PictureProgress {   // over all documents queued or being described
  active: boolean;
  done: number; total: number; // pictures
  documents: number;
  current: string | null;      // filename being described now
  cost_usd: number;            // spent on these documents' pictures so far
}
```

`POST /api/pictures/skip` also stops a document that is being described: the worker
finishes the picture in hand, keeps every finished description searchable and marks
the document `skipped`; "describe" later resumes where it stopped.

With a provider and key set, the AI can describe pictures so they become
searchable: image files, PDF pages with figures, and pictures in Word/PowerPoint
files. Pictures are sent to the chosen provider and cost money, so the user
decides: setting `describe_pictures` = `off` (status `skipped`), `ask` (status
`pending` after reading; the UI offers describe/skip with the estimate) or
`always` (queued automatically). Any document with `pictures > 0` can be
described later via `/api/pictures/describe`. Descriptions are added as extra
passages with `origin: "picture"`.

### Upload results and zip archives

```ts
interface UploadResult {
  filename: string;          // the uploaded file, or for zip contents the file's name inside the archive
  archive?: string;          // set for files that came out of a zip: "Manuals.zip", nested "Manuals.zip › Old.zip"
  document?: Document;       // added (or, with duplicate, the existing copy)
  duplicate?: boolean;       // same content was already in the library
  error?: UploadError;
}
// unsupported = file type Fundus cannot read; encrypted = password-protected zip entry;
// unreadable = damaged zip; too_large = zip exceeds the safety limits (entries / unpacked size);
// empty_archive = zip contains no files at all (system junk such as __MACOSX/.DS_Store is ignored)
type UploadError = "unsupported" | "encrypted" | "unreadable" | "too_large" | "empty_archive";
```

An `.eml` email is added as a document itself and its supported attachments are
added like zip contents, with `archive` = the email's filename.

Folders: a file uploaded with `paths` gets the directories of its path as
`folder`. Files from a zip go into a folder named after the zip (without `.zip`)
plus the directories inside it; nested zips nest the same way
(`Alles/Archiv`); email attachments go into a folder named after the email. A
zip or email dropped inside a folder nests under that folder.

A zip yields one result per file inside it (each with `archive`); archive-level
problems (`unreadable`, `too_large`, `empty_archive`) yield a single result for the
zip itself, without `archive`. Nested zips are unpacked up to three levels.

### `/api/ask` event stream

Server-sent events over a POST response (the UI reads it with `fetch` +
`ReadableStream`, not `EventSource`). Each event is `event: <name>\ndata: <json>\n\n`.

| event | data | when |
|---|---|---|
| `sources` | `Array<Hit & { n: number }>` (`n` = 1-based citation number) | first, before any text |
| `delta` | `{ text: string }` | answer text, many times |
| `done` | `{ conversation_id: number, title: string, usage: Usage }` | end of answer; question, answer and cost are saved |
| `error` | `{ message: string, code: AskErrorCode }` | instead of / after deltas |

```ts
// no_provider/no_key → send the user to Settings; auth = key rejected; model = the chosen model is not
// available for this key (pick another in Settings); rate_limit = too many requests or provider
// overloaded, try again shortly; network = no internet connection; refusal = the AI declined to
// answer; provider = any other provider error. `message` is technical detail for the log, not for display.
// budget = this month's spend reached Settings.monthly_limit_usd.
type AskErrorCode = "no_provider" | "no_key" | "auth" | "model" | "rate_limit" | "network" | "refusal" | "budget" | "provider";
```

The answer cites sources inline as `[1]`, `[2]` … matching `n`. If nothing
relevant was found the stream still sends `sources` (empty) and an answer that
says so.
