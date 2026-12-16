# Fundus

A desktop app for macOS and Windows: drop in documents — or whole folders and zips —
search them, and, with your own Claude or ChatGPT key, ask questions about them.
*"How do I change a tire?"* → a step-by-step answer citing the manual's pages.

- **Reads** PDF (incl. scans), Word (.docx and old .doc), OpenDocument (.odt/.ods/.odp),
  RTF, Excel (.xlsx/.xls), PowerPoint, web pages, e-books (.epub), e-mails (.eml with
  their attachments), text/CSV/JSON/XML and photos incl. iPhone HEIC — plus zips of
  all of these. Folders and zips keep their structure in *My documents*.
- **German and English** interface: it follows the system language and can be switched in
  Settings. Search works across both languages (a German question finds English pages).
- **Your documents stay on your computer.** Reading, indexing and searching work offline.
  Data goes to an AI provider only when you use the chat or the optional picture
  descriptions — see [Privacy](#privacy-what-leaves-your-computer).
- **Conversations** are saved and searchable by meaning; answers can be saved as **PDF**
  with their sources.
- **Costs are visible**: each answer shows what it cost, Settings shows the month and
  total, and an optional monthly limit stops AI use once reached.
- Optional **AI picture descriptions** make photos and figures searchable — off, ask
  after each upload (default), or always; the estimate is shown before anything is sent.
  They use a small model by default (Claude Haiku 5.5 or GPT-5 mini, about 0.04 cents per
  picture with Haiku); a stronger one can be chosen in Settings.

## Privacy: what leaves your computer

```mermaid
flowchart LR
  subgraph local["Your computer · works offline"]
    docs["Documents, folders, zips"] --> read["Read + OCR"]
    read --> index[("Index: full text + vectors")]
    search["Search"] --> index
    chat["Chat question"] --> index
    index --> results["Results and answers with sources"]
  end
  subgraph cloud["AI provider · only when you use it"]
    llm["Claude or ChatGPT, with your API key"]
  end
  index -- "question + matching passages" --> llm
  llm -- "answer" --> results
  read -. "pictures, if you choose" .-> llm
  llm -. "picture descriptions" .-> index
```

Adding, reading, indexing and searching documents happens **entirely on your computer** and
works offline. Your documents, Fundus's copies of them, the search index, saved conversations
and settings stay in the local data folder. Fundus has no account, no telemetry and no
analytics. The only connections it ever makes go to the AI provider you chose in Settings
(Anthropic or OpenAI), and only when you use an AI feature:

| When you … | … this is sent to the AI provider |
|---|---|
| add or search documents | **nothing** |
| ask a question in the **chat** | the question, the earlier messages of that conversation, and the matching passages from your documents (12, or 30 with *thorough*) with their file names and page numbers — never whole documents |
| have **pictures described** — optional: off, ask after each upload (default), or always | each picture — a photo, a PDF page with a figure, or an image from a Word/PowerPoint file — with its file name and page |
| save an **API key** in Settings | the key, to check it and list the available models |

Without an API key, nothing ever leaves your computer. What the provider does with data sent
under your key is governed by your agreement with that provider.

(The Windows *installer* downloads Microsoft's WebView2 runtime if Windows lacks it; Fundus
itself does not.)

## Status

Finished as it is: Fundus is **not developed further** and will **not be signed** (see the
one-time steps below to open it). Forks are welcome — the Apache-2.0 license allows using,
changing and redistributing it.

## Disclaimer

Fundus is provided **"as is", without warranty of any kind and without liability**, as set out in
sections 7 and 8 of the [Apache License](LICENSE). In plain words:

- **Use at your own risk.** You install and run it yourself; nobody operates a service behind
  it and there is no support.
- **AI answers can be wrong or incomplete.** Check the original document before acting on an
  answer — especially for anything safety-related, such as setting up, adjusting or repairing
  machines.
- **AI costs are yours.** Questions and picture descriptions are billed by the provider to
  your own API key. The costs Fundus shows are calculated from a price list; the provider's
  invoice is what counts.
- Fundus is not affiliated with Anthropic, OpenAI or any manufacturer whose documents you add.

## For the person using it

### Install on a Mac (Apple Silicon)

1. Open `Fundus-…-macOS-arm64.dmg` and drag **Fundus** onto **Applications**.
2. Open Fundus from Applications. The first time, macOS says it cannot check the app —
   click **Done**, then open **System Settings → Privacy & Security**, scroll down and click
   **Open Anyway** next to "Fundus", confirm with your password. Only needed once.
   (Not needed if the app is copied over from a USB stick instead of downloaded.)

### Install on Windows 10/11

1. Run `Fundus-Setup-….exe`. If Windows shows *"Windows protected your PC"*, click
   **More info → Run anyway**.
2. No administrator password is needed. Fundus appears in the Start menu and on the desktop.

### Linux

I am confident that if you are on Linux, you will be able to figure out how to use it on your
OS. (Start with *For developers* below.)

### Use it

1. **Add documents**: click *Add documents* / *Add a whole folder* or drag files and folders into
   the window. A zip or e-mail adds every document inside it. Each file shows its progress
   while it is read; scans and photos take longer (text recognition).
   *New folder*, next to *My documents*, creates an empty folder to sort them into; drop
   files onto a folder to add them there.
2. **Search**: type words or a question and press Enter. Click a result to see the page.
3. **Ask** (optional): open *Settings*, choose Claude or ChatGPT and paste an API key from
   console.anthropic.com or platform.openai.com. Questions are billed by the provider to
   that key (typically 2–5 cents per question with Claude Opus 5.5; *thorough* answers read
   more passages and cost about twice as much). *History* reopens earlier conversations;
   *Save as PDF* keeps an answer with its sources.
4. **Delete**: deleted documents, folders and conversations go to the *Trash*, from where you
   can restore them. Fundus's copies stay on your computer until you empty the trash. Your
   original files are never touched.
5. **Undo**: Cmd-Z (Windows: Ctrl-Z) takes back the last change — deleting, moving, renaming,
   creating a folder, adding documents — and, pressed again, the ones before it, even after a
   restart. Shift-Cmd-Z (Ctrl-Y) redoes. Only emptying the trash is final.

Data lives in `~/Library/Application Support/Fundus` (Mac) or
`%LOCALAPPDATA%\Fundus` (Windows): copies of the documents, the search index and a
log file in `logs/`. API keys are kept in the Keychain / Windows Credential Manager.

## For developers

Requirements: [uv](https://docs.astral.sh/uv/), Node.js 22.13 or newer.

```bash
uv sync
uv run python scripts/fetch_models.py          # embedding model (≈130 MB, checksummed)
(cd frontend && npm ci && npm run build)       # UI → src/fundus/static
uv run python -m fundus                        # opens the app window

uv run pytest                                  # backend tests (-m "not slow" skips real models)
(cd frontend && npm test)                      # UI tests
```

Check a packaged build: `Fundus --selftest report.json` (exit code 0 = everything works).
For UI work without a key or costs, `FUNDUS_FAKE_AI=1` with `--headless` returns canned AI
answers and picture descriptions.

UI development with hot reload: `uv run python -m fundus --headless --port 8899 --token dev`
in one terminal, `npm run dev` in `frontend/`, then open `http://localhost:5173/#token=dev`.

### How it works

| Part | Choice |
|---|---|
| Window | pywebview (WKWebView on macOS, Edge WebView2 on Windows) around a React UI |
| Server | FastAPI on `127.0.0.1:<random port>`; every API call needs a per-launch token |
| Reading files | pypdfium2 (PDF), RapidOCR PP-OCRv6 for scans/photos, python-docx, openpyxl/xlrd, python-pptx, pi-heif |
| Passages | ~1200 characters, sentence-aligned, never across pages, remember page/sheet/heading |
| Embeddings | multilingual-e5-small, int8 ONNX, on the CPU (German and English, cross-lingual) |
| Index | one SQLite file: FTS5 trigram full-text + sqlite-vec vectors, fused by reciprocal rank |
| Answers | Claude (default `claude-opus-5-5`) or ChatGPT with the user's key, citing `[n]` sources |
| Picture descriptions | optional; default `claude-haiku-5-5` / `gpt-5-mini`, low effort, resumable, cost-tracked |

The UI ⇄ backend contract is in [docs/api.md](docs/api.md).

### Building the installers

- **macOS**: `bash packaging/build_macos.sh` → `dist/Fundus-<version>-macOS-arm64.dmg`.
- **Windows**: `pwsh packaging/build_windows.ps1` on a Windows machine with Inno Setup 6 →
  `dist/Fundus-Setup-<version>.exe`. PyInstaller cannot cross-compile, so from a Mac use the
  GitHub Actions workflow (`.github/workflows/build.yml`), which builds both and attaches
  them as artifacts.

### Signing (for forks)

The published builds are unsigned and stay that way, so macOS and Windows show the one-time
warnings described above. A fork that wants to remove them can sign its own builds:

- **macOS**: with an Apple Developer ID, set `MACOS_SIGN_IDENTITY="Developer ID Application: …"` and
  `MACOS_NOTARY_PROFILE=<name>` (created with `xcrun notarytool store-credentials`) before running
  `build_macos.sh`; it signs with the hardened runtime, notarizes and staples.
- **Windows**: sign `Fundus.exe` and the setup with a code-signing certificate.

## License

Apache License 2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE). The app bundles third-party
software and models under their own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
