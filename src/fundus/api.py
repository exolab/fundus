"""HTTP API for the UI (see docs/api.md). Only reachable from this computer, with the launch token."""

import hmac
import io
import json
import logging
import mimetypes
import re
import shutil
from collections.abc import Callable, Iterator
from dataclasses import asdict
from pathlib import Path, PurePosixPath
from typing import Annotated, Literal

from fastapi import FastAPI, File, Form, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from platformdirs import user_downloads_dir
from pydantic import BaseModel, Field

from . import __version__, llm
from .archive import ArchiveError, is_archive, is_email, iter_email_attachments, iter_members, join_folder
from .extract import detect_kind
from .ingest import Ingestor, UnsupportedFile
from .library import (
    ANSWER_VECTOR_MARGIN,
    ANSWER_VECTOR_MAX_DISTANCE,
    VECTOR_MARGIN,
    VECTOR_MAX_DISTANCE,
)
from .osfiles import mark_from_internet, open_with_os, safe_filename

log = logging.getLogger(__name__)

# Passages per question: normal reads enough for most answers; thorough suits answers spread over a manual.
ANSWER_DEPTH = {"normal": 12, "thorough": 30}
CONVERT_FOR_DISPLAY = {".heic", ".heif", ".tif", ".tiff"}
# Originals shown inside the app; everything else is a sandboxed download, so an uploaded .html can
# never run with the app's origin (and its token).
INLINE_TYPES = {"application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"}
FILE_PATH = re.compile(r"^/api/documents/\d+/file$")
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; "
        "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}
WEB_TYPES = (
    ("text/javascript", ".js"),
    ("text/javascript", ".mjs"),
    ("text/css", ".css"),
    ("application/json", ".json"),
    ("image/svg+xml", ".svg"),
    ("font/woff2", ".woff2"),
    ("font/woff", ".woff"),
    ("application/wasm", ".wasm"),
)


class SettingsUpdate(BaseModel):
    provider: Literal["anthropic", "openai"] | None = None
    model: str | None = Field(default=None, max_length=200)
    language: Literal["auto", "de", "en"] | None = None
    monthly_limit_usd: float | None = Field(default=None, ge=0, le=100_000)
    answer_depth: Literal["normal", "thorough"] | None = None
    describe_pictures: Literal["off", "ask", "always"] | None = None
    picture_model: str | None = Field(default=None, max_length=200)
    sidebar_width: int | None = Field(default=None, ge=200, le=800)


class DocumentUpdate(BaseModel):
    folder: str = Field(max_length=2000)


class UndoRequest(BaseModel):
    id: int | None = None  # None = the latest change


class FolderPath(BaseModel):
    path: str = Field(max_length=4000)


class FolderMove(BaseModel):
    path: str = Field(max_length=2000)
    to: str = Field(max_length=2000)


class PictureIds(BaseModel):
    ids: list[int] = Field(max_length=10_000)


class KeyUpdate(BaseModel):
    provider: Literal["anthropic", "openai"]
    key: str = Field(min_length=1, max_length=500)


class ExportRequest(BaseModel):
    message: int | None = None
    language: Literal["de", "en"] | None = None


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    conversation_id: int | None = None


def is_supported(name: str) -> bool:
    return detect_kind(name) is not None


def clean_folder(path: str) -> str:
    """A folder path from the client, safe to store: no '..', no control characters, sane lengths."""
    parts = []
    for part in path.replace("\\", "/").split("/"):
        part = "".join(ch for ch in part if ch.isprintable()).strip()
        if part and part not in (".", ".."):
            parts.append(part[:120])
    return "/".join(parts[:20])


def _event(name: str, data) -> str:
    return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def create_app(
    *,
    library,
    ingestor: Ingestor,
    embedder,
    secrets,
    token: str,
    allowed_hosts: set[str],
    static_dir: Path | None,
    scratch_dir: Path,
    open_file: Callable[[Path], None] = open_with_os,
    mark_file: Callable[[Path], None] = mark_from_internet,
    downloads_dir: Path | None = None,
    pictures_worker=None,
) -> FastAPI:
    # Python's mimetypes reads the Windows registry, which sometimes maps .js to text/plain;
    # WebView2 then refuses to run the UI's scripts.
    for media_type, extension in WEB_TYPES:
        mimetypes.add_type(media_type, extension)

    app = FastAPI(title="Fundus", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)

    def secured(response):
        for name, value in SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        return response

    @app.middleware("http")
    async def guard(request, call_next):
        if allowed_hosts and request.headers.get("host", "") not in allowed_hosts:
            return secured(JSONResponse({"error": "forbidden"}, status_code=403))
        if request.url.path.startswith("/api/"):
            supplied = request.headers.get("x-fundus-token") or ""
            # Only viewing a file may carry the token in the URL (pdf.js and <img> cannot set headers);
            # every other call needs the header, which pages on other origins cannot send.
            if not supplied and request.method == "GET" and FILE_PATH.match(request.url.path):
                supplied = request.query_params.get("token") or ""
            if not hmac.compare_digest(supplied.encode(), token.encode()):
                return secured(JSONResponse({"error": "unauthorized"}, status_code=401))
        return secured(await call_next(request))

    def settings_payload() -> dict:
        return {
            "provider": library.get_setting("provider"),
            "model": library.get_setting("model"),
            "language": library.get_setting("language") or "auto",
            "has_key": {p: secrets.get(p) is not None for p in llm.PROVIDERS},
            "default_models": dict(llm.DEFAULT_MODELS),
            "default_picture_models": dict(llm.DEFAULT_PICTURE_MODELS),
            "monthly_limit_usd": monthly_limit(),
            "answer_depth": library.get_setting("answer_depth") or "normal",
            "describe_pictures": library.get_setting("describe_pictures") or "ask",
            "picture_model": library.get_setting("picture_model"),
            "sidebar_width": int(width) if (width := library.get_setting("sidebar_width")) else None,
        }

    def monthly_limit() -> float | None:
        return library.monthly_limit()

    def document_or_404(doc_id: int):
        doc = library.get_document(doc_id)
        if doc is None or doc.trash_id is not None:
            return None, JSONResponse({"error": "not found"}, status_code=404)
        return doc, None

    # -- status & documents ------------------------------------------------------------------------

    @app.get("/api/status")
    def status():
        return {"version": __version__, **library.stats(), "pictures": library.picture_progress()}

    @app.get("/api/documents")
    def documents():
        return [d.public() for d in library.list_documents()]

    def submit(data: bytes, filename: str, folder: str, archive: str | None = None) -> dict:
        entry: dict = {"filename": filename}
        if archive is not None:
            entry["archive"] = archive
        try:
            doc, duplicate = ingestor.submit(data, filename, folder)
        except UnsupportedFile:
            return {**entry, "error": "unsupported"}
        entry["document"] = doc.public()
        if duplicate:
            entry["duplicate"] = True
        return entry

    def submit_members(members, folder: str) -> list[dict]:
        results = []
        for member in members:
            if member.error:
                results.append({"filename": member.name, "archive": member.archive, "error": member.error})
            else:
                target = clean_folder(join_folder(folder, member.folder))  # same rules as dropped folders
                results.append(submit(member.data, member.name, target, member.archive))
        return results

    def submit_archive(fileobj, filename: str, folder: str) -> list[dict]:
        target = join_folder(folder, PurePosixPath(filename).stem)
        try:
            return submit_members(iter_members(fileobj, filename, wanted=is_supported), target)
        except ArchiveError as exc:
            return [{"filename": filename, "error": exc.code}]

    def submit_email(data: bytes, filename: str, folder: str) -> list[dict]:
        results = [submit(data, filename, folder)]
        attachments = iter_email_attachments(data, filename, wanted=is_supported)
        return results + submit_members(attachments, join_folder(folder, PurePosixPath(filename).stem))

    @app.post("/api/documents")
    async def upload(
        files: Annotated[list[UploadFile], File()],
        paths: Annotated[list[str] | None, Form()] = None,
        batch: Annotated[str | None, Form(max_length=100)] = None,
    ):
        results = []
        before = library.before_adding()
        for index, upload_file in enumerate(files):
            filename = Path(upload_file.filename or "unnamed").name
            relative = paths[index] if paths and index < len(paths) else filename
            folder = clean_folder(str(PurePosixPath(relative.replace("\\", "/")).parent))
            if is_archive(filename):
                # The spooled upload is seekable, so large zips are read entry by entry, not all at once.
                upload_file.file.seek(0)
                results.extend(await run_in_threadpool(submit_archive, upload_file.file, filename, folder))
                continue
            data = await upload_file.read()
            if is_email(filename):
                results.extend(await run_in_threadpool(submit_email, data, filename, folder))
            else:
                results.append(await run_in_threadpool(submit, data, filename, folder))
        added = [r["document"]["id"] for r in results if "document" in r and not r.get("duplicate")]
        return {"results": results, "undo_id": library.record_added(added, before, batch)}

    @app.patch("/api/documents/{doc_id}")
    def update_document(doc_id: int, update: DocumentUpdate):
        change = library.move_document(doc_id, clean_folder(update.folder))
        if change is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return {**library.get_document(doc_id).public(), "undo_id": change.undo_id}

    @app.post("/api/documents/{doc_id}/retry")
    def retry(doc_id: int):
        _, missing = document_or_404(doc_id)
        return missing or ingestor.retry(doc_id).public()

    @app.get("/api/folders")
    def folders():
        return library.list_folders()

    @app.post("/api/folders")
    def create_folder(folder: FolderPath):
        path = clean_folder(folder.path)
        if not path:
            return JSONResponse({"error": "path required"}, status_code=400)
        change = library.create_folder(path)
        if change is None:
            return JSONResponse({"error": "exists"}, status_code=409)
        return JSONResponse({"path": path, "undo_id": change.undo_id}, status_code=201)

    @app.post("/api/folders/move")
    def move_folder(move: FolderMove):
        source, target = clean_folder(move.path), clean_folder(move.to)
        if not source or not target:
            return JSONResponse({"error": "path and to are required"}, status_code=400)
        try:
            change = library.move_folder(source, target)
            return {"moved": change.count, "undo_id": change.undo_id}
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)

    @app.delete("/api/folders")
    def delete_folder(path: str):
        folder = clean_folder(path)
        if not folder:
            return JSONResponse({"error": "path required"}, status_code=400)
        trashed = library.trash_folder(folder)
        if trashed is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"trash_id": trashed.trash_id, "undo_id": trashed.undo_id, "deleted": trashed.count}

    @app.delete("/api/documents/{doc_id}")
    def delete(doc_id: int):
        trashed = library.trash_document(doc_id)
        if trashed is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"trash_id": trashed.trash_id, "undo_id": trashed.undo_id}

    # -- undo and trash ----------------------------------------------------------------------------

    def wake_workers():
        """Documents that came back may still have to be read or have pictures to describe."""
        ingestor.wake()
        if pictures_worker is not None:
            pictures_worker.wake()

    @app.post("/api/undo")
    def undo(request: UndoRequest):
        undone = library.undo(request.id)
        if undone is None:
            return JSONResponse({"error": "nothing to undo"}, status_code=404)
        wake_workers()
        return undone

    @app.post("/api/redo")
    def redo():
        redone = library.redo()
        if redone is None:
            return JSONResponse({"error": "nothing to redo"}, status_code=404)
        wake_workers()
        return redone

    @app.get("/api/trash")
    def trash():
        return library.list_trash()

    @app.post("/api/trash/{trash_id}/restore")
    def restore(trash_id: int):
        if not library.restore(trash_id):
            return JSONResponse({"error": "not found"}, status_code=404)
        wake_workers()
        return Response(status_code=204)

    def purge(trash_id: int | None = None) -> int:
        items, documents = ingestor.purge(trash_id)
        for doc in documents:
            shutil.rmtree(scratch_dir / str(doc.id), ignore_errors=True)  # copies made by "open original"
        return items

    @app.delete("/api/trash/{trash_id}")
    def delete_for_good(trash_id: int):
        if not purge(trash_id):
            return JSONResponse({"error": "not found"}, status_code=404)
        return Response(status_code=204)

    @app.delete("/api/trash")
    def empty_trash():
        return {"deleted": purge()}

    @app.get("/api/documents/{doc_id}/file")
    def original(doc_id: int):
        doc, missing = document_or_404(doc_id)
        if missing:
            return missing
        path = ingestor.path_of(doc)
        if path.suffix.lower() in CONVERT_FOR_DISPLAY:
            from .extract.plain import open_image

            buffer = io.BytesIO()
            open_image(path).save(buffer, "JPEG", quality=90)
            return Response(buffer.getvalue(), media_type="image/jpeg")
        media_type = mimetypes.guess_type(doc.filename)[0] or "application/octet-stream"
        if media_type in INLINE_TYPES:
            return FileResponse(
                path, media_type=media_type, filename=doc.filename, content_disposition_type="inline"
            )
        return FileResponse(
            path,
            media_type="application/octet-stream",
            filename=doc.filename,
            content_disposition_type="attachment",
            headers={"Content-Security-Policy": "sandbox"},
        )

    @app.post("/api/documents/{doc_id}/open")
    def open_original(doc_id: int):
        doc, missing = document_or_404(doc_id)
        if missing:
            return missing
        target = scratch_dir / str(doc.id) / safe_filename(doc.filename)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ingestor.path_of(doc), target)
        mark_file(target)  # keeps Office's Protected View etc. for files from mail or the web
        open_file(target)
        return Response(status_code=204)

    # -- search ------------------------------------------------------------------------------------

    def retrieve(text: str, limit: int, margin: float, maximum: float):
        if not text.strip():
            return []
        return library.search(
            text, embedder.embed_query(text), limit=limit, vector_margin=margin, vector_max=maximum
        )

    @app.get("/api/search")
    def search(q: str = "", limit: int = Query(20, ge=1, le=100)):
        hits = retrieve(q, limit, VECTOR_MARGIN, VECTOR_MAX_DISTANCE)
        return {"results": [asdict(h) for h in hits]}

    # -- pictures ----------------------------------------------------------------------------------

    def picture_target() -> tuple[str | None, str]:
        provider = library.get_setting("provider")
        if provider not in llm.PROVIDERS:
            return None, ""
        model = library.get_setting("picture_model") or llm.DEFAULT_PICTURE_MODELS[provider]
        return provider, model

    @app.get("/api/pictures/estimate")
    def picture_estimate(ids: str = ""):
        from .pictures import estimate_cost

        wanted = [int(i) for i in ids.split(",") if i.strip().isdigit()]
        docs = [d for d in (library.get_document(i) for i in wanted) if d is not None]
        pictures = sum(max(0, d.pictures - d.pictures_done) for d in docs)
        provider, model = picture_target()
        cost = estimate_cost(model, pictures)[0] if provider else None
        return {"pictures": pictures, "cost_usd": cost, "model": model, "provider": provider}

    @app.post("/api/pictures/describe")
    def describe_pictures(request: PictureIds):
        provider, _ = picture_target()
        if provider is None:
            return JSONResponse({"code": "no_provider"}, status_code=400)
        if secrets.get(provider) is None:
            return JSONResponse({"code": "no_key"}, status_code=400)
        queued = library.queue_pictures(request.ids)
        if pictures_worker is not None:
            pictures_worker.wake()
        return {"queued": queued}

    @app.post("/api/pictures/skip")
    def skip_pictures(request: PictureIds):
        library.skip_pictures(request.ids)
        return Response(status_code=204)

    # -- costs -------------------------------------------------------------------------------------

    @app.get("/api/costs")
    def costs():
        return {**library.cost_summary(), "limit_usd": monthly_limit()}

    # -- settings ----------------------------------------------------------------------------------

    @app.get("/api/settings")
    def get_settings():
        return settings_payload()

    @app.put("/api/settings")
    def put_settings(update: SettingsUpdate):
        for name in update.model_fields_set:
            value = getattr(update, name)
            library.set_setting(name, None if value is None else str(value))
        return settings_payload()

    @app.put("/api/settings/key")
    def put_key(update: KeyUpdate):
        key = update.key.strip()
        try:
            llm.check_key(update.provider, key)
        except llm.LlmError as exc:
            # The provider's message can quote the (masked) key; the UI only needs the code.
            return JSONResponse({"ok": False, "code": exc.code, "error": exc.code}, status_code=400)
        secrets.set(update.provider, key)
        return {"ok": True}

    @app.delete("/api/settings/key/{provider}")
    def delete_key(provider: Literal["anthropic", "openai"]):
        secrets.delete(provider)
        return Response(status_code=204)

    @app.get("/api/models")
    def models(provider: Literal["anthropic", "openai"]):
        key = secrets.get(provider)
        if key is None:
            return JSONResponse({"error": "no_key"}, status_code=400)
        try:
            return {"models": llm.list_models(provider, key)}
        except llm.LlmError as exc:
            return JSONResponse({"error": exc.code}, status_code=400)

    # -- ask ---------------------------------------------------------------------------------------

    @app.post("/api/ask")
    def ask(request: AskRequest):
        provider = library.get_setting("provider")
        model = library.get_setting("model")
        conversation_id = request.conversation_id
        history = library.conversation_history(conversation_id) if conversation_id is not None else []
        depth = ANSWER_DEPTH.get(library.get_setting("answer_depth") or "normal", ANSWER_DEPTH["normal"])

        def events() -> Iterator[str]:
            if provider not in llm.PROVIDERS:
                yield _event("error", {"code": "no_provider", "message": "no provider selected"})
                return
            key = secrets.get(provider)
            if key is None:
                yield _event("error", {"code": "no_key", "message": f"no key stored for {provider}"})
                return
            limit = monthly_limit()
            if limit is not None and library.month_spend() >= limit:
                yield _event(
                    "error", {"code": "budget", "message": f"monthly limit of {limit:.2f} USD reached"}
                )
                return
            previous = [t["content"] for t in history if t["role"] == "user"][-1:]
            hits = retrieve(
                " ".join([*previous, request.question]),
                depth,
                ANSWER_VECTOR_MARGIN,
                ANSWER_VECTOR_MAX_DISTANCE,
            )
            sources = [{**asdict(h), "n": n} for n, h in enumerate(hits, start=1)]
            yield _event("sources", sources)
            reported, parts = [], []
            try:
                for text in llm.stream_answer(
                    provider, model, key, request.question, hits, history, on_usage=reported.append
                ):
                    parts.append(text)
                    yield _event("delta", {"text": text})
            except llm.LlmError as exc:
                yield _event("error", {"code": exc.code, "message": str(exc)})
                return
            except Exception as exc:
                log.exception("ask failed")
                yield _event("error", {"code": "provider", "message": type(exc).__name__})
                return
            usage = reported[-1] if reported else None
            answer = "".join(parts)
            saved_id, title = library.save_exchange(
                conversation_id,
                request.question,
                answer,
                sources=sources,
                usage=usage,
                vectors=embedder.embed_passages([request.question, answer]),
            )
            if usage is not None:
                library.record_usage("answer", provider, usage, conversation_id=saved_id)
            yield _event(
                "done",
                {"conversation_id": saved_id, "title": title, "usage": usage.public() if usage else None},
            )

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # -- conversations -----------------------------------------------------------------------------

    @app.get("/api/conversations")
    def conversations(q: str = "", limit: int = Query(50, ge=1, le=500)):
        if q.strip():
            found = library.search_conversations(q, embedder.embed_query(q), limit=limit)
        else:
            found = library.list_conversations(limit=limit)
        return {"conversations": found}

    @app.get("/api/conversations/{conversation_id}")
    def conversation(conversation_id: int):
        found = library.get_conversation(conversation_id)
        if found is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return found

    @app.delete("/api/conversations/{conversation_id}")
    def delete_conversation(conversation_id: int):
        trashed = library.trash_conversation(conversation_id)
        if trashed is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"trash_id": trashed.trash_id, "undo_id": trashed.undo_id}

    @app.delete("/api/conversations")
    def delete_all_conversations():
        trashed = library.trash_all_conversations()
        if trashed is None:
            return {"trash_id": None, "undo_id": None}
        return {"trash_id": trashed.trash_id, "undo_id": trashed.undo_id}

    @app.post("/api/conversations/{conversation_id}/export")
    def export(conversation_id: int, request: ExportRequest | None = None):
        from .export import conversation_pdf

        request = request or ExportRequest()
        found = library.get_conversation(conversation_id)
        if found is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        index = request.message
        if index is not None and not (
            0 <= index < len(found["messages"]) and found["messages"][index]["role"] == "assistant"
        ):
            return JSONResponse({"error": "message must be an answer in this conversation"}, status_code=400)
        language = request.language or ("en" if library.get_setting("language") == "en" else "de")
        target = downloads_dir or Path(user_downloads_dir())
        path = conversation_pdf(found, index, target, language=language)
        open_file(path)
        return {"filename": path.name, "path": str(path)}

    # -- UI ----------------------------------------------------------------------------------------

    if static_dir is not None and (static_dir / "index.html").exists():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="ui")
    else:

        @app.get("/")
        def placeholder():
            return HTMLResponse(
                "<p>The Fundus UI is not built. Run <code>npm run build</code> in frontend/.</p>"
            )

    return app
