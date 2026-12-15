# Fundus HTTP API (backend ⇄ UI contract)

The desktop shell starts the FastAPI server on `127.0.0.1:<random port>` and opens
`http://127.0.0.1:<port>/#token=<secret>` in a native webview. The UI reads the
token from the URL fragment once, keeps it in `sessionStorage`, and removes it
from the address.

## Auth

Every `/api/*` request must carry the per-launch secret, either as header
`X-Fundus-Token: <secret>` or, for URLs used directly by `<img>`/pdf.js, as query
parameter `?token=<secret>`. Missing or wrong token → `401`. The server also
rejects requests whose `Host` header is not `127.0.0.1:<port>` or
`localhost:<port>` (`403`). Static UI files (`/`, `/assets/*`) need no token.

Development: `uv run python -m fundus --headless --port 8899 --token dev` runs
only the server. The Vite dev server proxies `/api` to it.

## Types

```ts
type Kind = "pdf" | "docx" | "xlsx" | "pptx" | "image" | "text";
type Status = "queued" | "processing" | "ready" | "error";
// encrypted = password-protected; unreadable = damaged or not what the extension says;
// empty = no readable text found; internal = unexpected failure (details in the log file)
type ErrorCode = "encrypted" | "unreadable" | "empty" | "internal";

interface Document {
  id: number;
  filename: string;
  kind: Kind;
  size: number;            // bytes
  pages: number | null;    // PDF pages / slides / sheets; null for docx/text
  status: Status;
  progress: number;        // 0..1, meaningful while processing
  error: ErrorCode | null; // only when status = "error"; the UI shows a localized message
  chunks: number;
  added_at: string;        // ISO 8601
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
}
```

The UI composes the human label from `kind`, `page` and `location`, e.g.
"Seite 12" / "Page 12" (pdf), "Folie 3" / "Slide 3" (pptx), "Tabelle: Service" /
"Sheet: Service" (xlsx), the heading path (docx).

All text fields are plain text. The UI must escape them; highlighting of query
words in `snippet` happens client-side.

## Endpoints

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/api/status` | – | `{ version: string, documents: number, chunks: number, busy: boolean }` (`busy` = something queued/processing) |
| GET | `/api/documents` | – | `Document[]`, newest first |
| POST | `/api/documents` | multipart, field `files` (repeatable); `.zip` files are unpacked | `{ results: UploadResult[] }`, see below |
| DELETE | `/api/documents/{id}` | – | `204` |
| GET | `/api/documents/{id}/file` | `?token=` | the original file with its content type |
| POST | `/api/documents/{id}/open` | – | `204`; opens the original in the OS default app |
| GET | `/api/search` | `?q=<text>&limit=20` | `{ results: Hit[] }` (empty `q` → empty list) |
| GET | `/api/settings` | – | `Settings` |
| PUT | `/api/settings` | `{ provider?, model?, language? }` | `Settings` |
| PUT | `/api/settings/key` | `{ provider: "anthropic" \| "openai", key: string }` | `{ ok: true }` or `400 { ok: false, code: AskErrorCode, error: string }` (key is checked against the provider before it is stored) |
| DELETE | `/api/settings/key/{provider}` | – | `204` |
| GET | `/api/models` | `?provider=anthropic\|openai` | `{ models: Array<{ id: string, name: string }> }` (needs a stored key; `400 {error}` otherwise) |
| POST | `/api/ask` | `{ question: string, history?: Array<{ role: "user" \| "assistant", content: string }> }` | `text/event-stream`, see below |

```ts
interface Settings {
  provider: "anthropic" | "openai" | null;   // null until the user picks one
  model: string | null;                      // null → provider default
  language: "auto" | "de" | "en";
  has_key: { anthropic: boolean; openai: boolean };
  default_models: { anthropic: string; openai: string };
}
```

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
| `done` | `{}` | end of answer |
| `error` | `{ message: string, code: AskErrorCode }` | instead of / after deltas |

```ts
// no_provider/no_key → send the user to Settings; auth = key rejected; model = the chosen model is not
// available for this key (pick another in Settings); rate_limit = too many requests or provider
// overloaded, try again shortly; network = no internet connection; refusal = the AI declined to
// answer; provider = any other provider error. `message` is technical detail for the log, not for display.
type AskErrorCode = "no_provider" | "no_key" | "auth" | "model" | "rate_limit" | "network" | "refusal" | "provider";
```

The answer cites sources inline as `[1]`, `[2]` … matching `n`. If nothing
relevant was found the stream still sends `sources` (empty) and an answer that
says so.
