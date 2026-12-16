"""SQLite store for documents, chunks, full-text and vector indexes, and hybrid search."""

import json
import re
import sqlite3
import threading
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import sqlite_vec

from .trash import SCHEMA as FOLDERS_AND_TRASH_SCHEMA
from .trash import FoldersAndTrash
from .undo import SCHEMA as UNDO_SCHEMA
from .undo import UndoSteps

RRF_K = 60
CANDIDATES = 50
TITLE_CHARS = 60
# Conversation search: meaning-only matches must be close to the best one and close in absolute terms,
# else every conversation "matches a little". Tuned on multilingual-e5 distances (related ≈ 0.12–0.19,
# unrelated ≥ 0.17).
VECTOR_MARGIN = 0.025
VECTOR_MAX_DISTANCE = 0.19
# Answers: looser, missing a relevant passage is worse than reading a marginal one.
ANSWER_VECTOR_MARGIN = 0.06
ANSWER_VECTOR_MAX_DISTANCE = 0.23

STOPWORDS = set(
    """
    der die das den dem des ein eine einen einem einer eines und oder aber wie was wer wo wann warum wieso
    ich du er sie es wir ihr mein meine meinen dein deine bei mit von zu zum zur im in am an auf aus für ist
    sind war wird werden kann können muss müssen soll sollte nicht kein keine auch noch nur als wenn dass
    ob man sich habe hat haben welche welcher welches gibt mache macht machen bitte
    the and but how what who where when why which does did you she they your are was been can could
    should would will for with from this that these those there not yes have has had get
    """.split()
)


@dataclass
class Document:
    id: int
    filename: str
    kind: str
    size: int
    pages: int | None
    status: str
    progress: float
    error: str | None
    chunks: int
    added_at: str
    sha256: str
    stored_name: str
    folder: str = ""
    pictures: int = 0
    pictures_status: str = "none"
    pictures_done: int = 0
    pictures_error: str | None = None
    pictures_cost_usd: float | None = None
    error_detail: str | None = None
    trash_id: int | None = None

    PUBLIC = (
        "id", "filename", "kind", "size", "pages", "status", "progress", "error", "chunks", "added_at",
        "folder", "pictures", "pictures_status", "pictures_done", "pictures_error", "pictures_cost_usd",
        "error_detail",
    )  # fmt: skip

    def public(self) -> dict:
        return {k: getattr(self, k) for k in self.PUBLIC}


@dataclass
class Hit:
    chunk_id: int
    document_id: int
    filename: str
    kind: str
    page: int | None
    location: str
    snippet: str
    text: str
    score: float
    origin: str = "text"


SCHEMA = """
create table if not exists meta (key text primary key, value text);
create table if not exists documents (
    id integer primary key,
    filename text not null,
    kind text not null,
    sha256 text not null unique,
    size integer not null,
    stored_name text not null,
    pages integer,
    status text not null default 'queued',
    progress real not null default 0,
    error text,
    chunk_count integer not null default 0,
    added_at text not null,
    folder text not null default '',
    pictures integer not null default 0,
    pictures_status text not null default 'none',
    pictures_done integer not null default 0,
    pictures_error text,
    pictures_cost_usd real
);
create table if not exists chunks (
    id integer primary key,
    document_id integer not null references documents(id) on delete cascade,
    ord integer not null,
    page integer,
    location text not null default '',
    text text not null,
    origin text not null default 'text'
);
create index if not exists chunks_by_document on chunks(document_id);
create virtual table if not exists chunks_fts using fts5(text, tokenize='trigram remove_diacritics 1');
create table if not exists usage (
    id integer primary key,
    created_at text not null,
    purpose text not null,              -- answer | picture
    provider text not null,
    model text not null,
    input_tokens integer not null,
    output_tokens integer not null,
    cost_usd real,                      -- null when the model's price is unknown
    estimated integer not null default 0,
    conversation_id integer,
    document_id integer
);
create index if not exists usage_by_time on usage(created_at);
create table if not exists conversations (
    id integer primary key,
    title text not null,
    created_at text not null,
    updated_at text not null
);
create table if not exists messages (
    id integer primary key,
    conversation_id integer not null references conversations(id) on delete cascade,
    ord integer not null,
    role text not null,
    content text not null,
    sources text,                       -- JSON snapshot of the cited passages
    usage text,                         -- JSON
    created_at text not null
);
create index if not exists messages_by_conversation on messages(conversation_id, ord);
create virtual table if not exists messages_fts using fts5(content, tokenize='trigram remove_diacritics 1');
create table if not exists picture_descriptions (
    document_id integer not null references documents(id) on delete cascade,
    key text not null,                  -- stable per picture (page-3, image-<hash>, slide-2-0)
    page integer,
    location text not null default '',
    text text not null,
    created_at text not null,
    primary key (document_id, key)
);
"""

DOC_COLUMNS = (
    "id, filename, kind, size, pages, status, progress, error, chunk_count, added_at, sha256, stored_name, "
    "folder, pictures, pictures_status, pictures_done, pictures_error, pictures_cost_usd, "
    "error_detail, trash_id"
)

# Columns added after the first release: (table, column, definition). Existing libraries get them on open.
MIGRATIONS = [
    ("documents", "folder", "text not null default ''"),
    ("documents", "pictures", "integer not null default 0"),
    ("documents", "pictures_status", "text not null default 'none'"),
    ("documents", "pictures_done", "integer not null default 0"),
    ("documents", "pictures_error", "text"),
    ("documents", "pictures_cost_usd", "real"),
    ("chunks", "origin", "text not null default 'text'"),
    ("documents", "attempts", "integer not null default 0"),
    ("documents", "error_detail", "text"),
    ("documents", "trash_id", "integer"),
    ("conversations", "trash_id", "integer"),
]
# A document that was being read when the app died this many times is given up instead of retried.
MAX_ATTEMPTS = 2


def query_terms(query: str) -> list[str]:
    seen: list[str] = []
    for word in re.findall(r"\w+", query.lower()):
        if len(word) >= 3 and word not in STOPWORDS and word not in seen:
            seen.append(word)
    return seen


def search_stem(word: str) -> str:
    """Trim inflection so the trigram index matches other forms and compounds:
    wechsle → wechs (Reifenwechsel), tires → tire, change → chang (changing)."""
    if len(word) >= 7:
        return word[:-2]
    if len(word) >= 5:
        return word[:-1]
    return word


def make_snippet(text: str, terms: list[str], width: int = 300) -> str:
    if len(text) <= width:
        return text
    lowered = text.lower()
    positions = sorted(m.start() for t in terms for m in re.finditer(re.escape(t), lowered))
    start = 0
    if positions:
        best = max(positions, key=lambda p: sum(1 for q in positions if p <= q < p + width * 2 // 3))
        start = max(0, best - width // 3)
    end = min(len(text), start + width)
    start = max(0, end - width)
    if start > 0:
        space = text.find(" ", start, start + 30)
        start = space + 1 if space != -1 else start
    if end < len(text):
        space = text.rfind(" ", end - 30, end)
        end = space if space > start else end
    return ("…" if start > 0 else "") + text[start:end].strip() + ("…" if end < len(text) else "")


class Library(FoldersAndTrash, UndoSteps):
    def __init__(self, db_path: Path, embedder_name: str, dim: int):
        self.db_path = db_path
        self.embedder_name = embedder_name
        self.dim = dim
        self._local = threading.local()
        self._connections: list[sqlite3.Connection] = []
        self._connections_lock = threading.Lock()
        self._write_lock = threading.Lock()
        db = self._db()
        db.executescript(SCHEMA + FOLDERS_AND_TRASH_SCHEMA + UNDO_SCHEMA)
        self._migrate()
        self._ensure_vector_index()

    # -- connections -------------------------------------------------------------------------------

    def _db(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self.db_path, timeout=30, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.enable_load_extension(True)
            sqlite_vec.load(conn)
            conn.enable_load_extension(False)
            conn.execute("pragma journal_mode=wal")
            conn.execute("pragma foreign_keys=on")
            conn.execute("pragma busy_timeout=30000")
            self._local.conn = conn
            with self._connections_lock:
                self._connections.append(conn)
        return conn

    def close(self):
        with self._connections_lock:
            for conn in self._connections:
                conn.close()
            self._connections.clear()
        self._local = threading.local()

    def _migrate(self):
        db = self._db()
        with self._write_lock, db:
            for table, column, definition in MIGRATIONS:
                existing = {row[1] for row in db.execute(f"pragma table_info({table})")}
                if column not in existing:
                    db.execute(f"alter table {table} add column {column} {definition}")
            self._recheck_damaged_once(db)
            self._adopt_folders(db)

    @staticmethod
    def _recheck_damaged_once(db):
        """Up to 0.2.0 a failure of our own could be stored as "damaged"; read those files once more."""
        done = db.execute("insert or ignore into meta(key, value) values ('rechecked_damaged', '1')")
        if done.rowcount:
            db.execute(
                "update documents set status = 'queued', progress = 0, error = null, attempts = 0 "
                "where status = 'error' and error = 'unreadable'"
            )

    def _ensure_vector_index(self):
        db = self._db()
        current = self.get_setting("embed_model")
        with self._write_lock, db:
            if current is not None and current != f"{self.embedder_name}:{self.dim}":
                db.execute("drop table if exists vec_chunks")
                db.execute("drop table if exists vec_messages")
                db.execute("delete from chunks_fts")
                db.execute("delete from chunks")
                db.execute("update documents set status='queued', progress=0, chunk_count=0, error=null")
            for table in ("vec_chunks", "vec_messages"):
                db.execute(
                    f"create virtual table if not exists {table} using "
                    f"vec0(embedding float[{int(self.dim)}] distance_metric=cosine)"
                )
            db.execute(
                "insert into meta(key, value) values ('embed_model', ?) "
                "on conflict(key) do update set value=excluded.value",
                (f"{self.embedder_name}:{self.dim}",),
            )

    # -- settings ----------------------------------------------------------------------------------

    def monthly_limit(self) -> float | None:
        value = self.get_setting("monthly_limit_usd")
        return float(value) if value not in (None, "") else None

    def get_setting(self, key: str, default: str | None = None) -> str | None:
        row = self._db().execute("select value from meta where key = ?", (key,)).fetchone()
        return row["value"] if row else default

    def set_setting(self, key: str, value: str | None):
        db = self._db()
        with self._write_lock, db:
            if value is None:
                db.execute("delete from meta where key = ?", (key,))
            else:
                db.execute(
                    "insert into meta(key, value) values (?, ?) "
                    "on conflict(key) do update set value=excluded.value",
                    (key, value),
                )

    # -- documents ---------------------------------------------------------------------------------

    def _document(self, row) -> Document | None:
        if row is None:
            return None
        values = dict(row)
        values["chunks"] = values.pop("chunk_count")
        return Document(**values)

    def add_document(
        self, filename: str, kind: str, sha256: str, size: int, stored_name: str, folder: str = ""
    ) -> Document:
        db = self._db()
        with self._write_lock, db:
            cur = db.execute(
                "insert into documents(filename, kind, sha256, size, stored_name, added_at, folder) "
                "values (?,?,?,?,?,?,?)",
                (
                    filename, kind, sha256, size, stored_name,
                    datetime.now(UTC).isoformat(timespec="seconds"), folder,
                ),
            )  # fmt: skip
            self._ensure_folder(db, folder)
        return self.get_document(cur.lastrowid)

    def get_document(self, doc_id: int) -> Document | None:
        row = self._db().execute(f"select {DOC_COLUMNS} from documents where id = ?", (doc_id,)).fetchone()
        return self._document(row)

    def find_by_sha(self, sha256: str) -> Document | None:
        row = (
            self._db().execute(f"select {DOC_COLUMNS} from documents where sha256 = ?", (sha256,)).fetchone()
        )
        return self._document(row)

    def list_documents(self) -> list[Document]:
        rows = (
            self._db()
            .execute(f"select {DOC_COLUMNS} from documents where trash_id is null order by id desc")
            .fetchall()
        )
        return [self._document(r) for r in rows]

    def next_queued(self) -> Document | None:
        row = (
            self._db()
            .execute(
                f"select {DOC_COLUMNS} from documents "
                "where status = 'queued' and trash_id is null order by id limit 1"
            )
            .fetchone()
        )
        return self._document(row)

    def set_status(
        self,
        doc_id: int,
        status: str,
        progress: float | None = None,
        error: str | None = None,
        pages: int | None = None,
        error_detail: str | None = None,
    ):
        db = self._db()
        with self._write_lock, db:
            db.execute(
                "update documents set status = ?, progress = coalesce(?, progress), error = ?, "
                "error_detail = ?, pages = coalesce(?, pages), "
                "attempts = case when ? = 'ready' then 0 else attempts end where id = ?",
                (status, progress, error, error_detail, pages, status, doc_id),
            )

    def set_progress(self, doc_id: int, progress: float):
        db = self._db()
        with self._write_lock, db:
            db.execute("update documents set progress = ? where id = ?", (progress, doc_id))

    def start_processing(self, doc_id: int):
        db = self._db()
        with self._write_lock, db:
            db.execute(
                "update documents set status = 'processing', progress = 0, error = null, "
                "error_detail = null, attempts = attempts + 1 where id = ?",
                (doc_id,),
            )

    def requeue_failed(self, doc_id: int):
        db = self._db()
        with self._write_lock, db:
            db.execute(
                "update documents set status = 'queued', progress = 0, error = null, error_detail = null, "
                "attempts = 0 where id = ? and status = 'error'",
                (doc_id,),
            )

    def release_interrupted(self):
        """The app is closing normally: back into the queue, without counting it as a crash."""
        db = self._db()
        with self._write_lock, db:
            db.execute(
                "update documents set status = 'queued', progress = 0, attempts = max(attempts - 1, 0) "
                "where status = 'processing'"
            )

    def requeue_interrupted(self) -> int:
        db = self._db()
        with self._write_lock, db:
            db.execute(
                "update documents set status = 'error', error = 'internal' "
                "where status = 'processing' and attempts >= ?",
                (MAX_ATTEMPTS,),
            )
            return db.execute(
                "update documents set status = 'queued', progress = 0 where status = 'processing'"
            ).rowcount

    def _delete_chunks(self, db, doc_id: int, origin: str | None = None):
        where, params = "document_id = ?", [doc_id]
        if origin is not None:
            where, params = where + " and origin = ?", [doc_id, origin]
        ids = [r[0] for r in db.execute(f"select id from chunks where {where}", params)]
        for chunk_id in ids:
            db.execute("delete from chunks_fts where rowid = ?", (chunk_id,))
            db.execute("delete from vec_chunks where rowid = ?", (chunk_id,))
        db.execute(f"delete from chunks where {where}", params)

    def replace_chunks(self, doc_id: int, chunks: list, vectors: np.ndarray, origin: str = "text"):
        """Replace this document's passages of one origin (text or picture), keeping the others."""
        if len(chunks) != len(vectors):
            raise ValueError("one vector per chunk expected")
        db = self._db()
        with self._write_lock, db:
            self._delete_chunks(db, doc_id, origin)
            start = db.execute(
                "select coalesce(max(ord) + 1, 0) from chunks where document_id = ?", (doc_id,)
            ).fetchone()[0]
            for ord_, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True), start=start):
                cur = db.execute(
                    "insert into chunks(document_id, ord, page, location, text, origin) values (?,?,?,?,?,?)",
                    (doc_id, ord_, chunk.page, chunk.location, chunk.text, origin),
                )
                db.execute("insert into chunks_fts(rowid, text) values (?, ?)", (cur.lastrowid, chunk.text))
                db.execute(
                    "insert into vec_chunks(rowid, embedding) values (?, ?)",
                    (cur.lastrowid, sqlite_vec.serialize_float32(np.asarray(vector, dtype=np.float32))),
                )
            db.execute(
                "update documents set chunk_count = (select count(*) from chunks where document_id = ?) "
                "where id = ?",
                (doc_id, doc_id),
            )

    def add_chunks(self, doc_id: int, chunks: list, vectors, origin: str):
        """Append passages without touching existing ones (e.g. one new picture description)."""
        db = self._db()
        with self._write_lock, db:
            start = db.execute(
                "select coalesce(max(ord) + 1, 0) from chunks where document_id = ?", (doc_id,)
            ).fetchone()[0]
            for ord_, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True), start=start):
                cur = db.execute(
                    "insert into chunks(document_id, ord, page, location, text, origin) values (?,?,?,?,?,?)",
                    (doc_id, ord_, chunk.page, chunk.location, chunk.text, origin),
                )
                db.execute("insert into chunks_fts(rowid, text) values (?, ?)", (cur.lastrowid, chunk.text))
                db.execute(
                    "insert into vec_chunks(rowid, embedding) values (?, ?)",
                    (cur.lastrowid, sqlite_vec.serialize_float32(np.asarray(vector, dtype=np.float32))),
                )
            db.execute(
                "update documents set chunk_count = (select count(*) from chunks where document_id = ?) "
                "where id = ?",
                (doc_id, doc_id),
            )

    def delete_document(self, doc_id: int) -> Document | None:
        doc = self.get_document(doc_id)
        if doc is None:
            return None
        db = self._db()
        with self._write_lock, db:
            self._delete_chunks(db, doc_id)
            db.execute("delete from documents where id = ?", (doc_id,))
        return doc

    def stats(self) -> dict:
        db = self._db()
        documents, chunks, busy = db.execute(
            "select count(*), coalesce(sum(chunk_count), 0), "
            "coalesce(max(status in ('queued', 'processing')), 0) from documents where trash_id is null"
        ).fetchone()
        trash = db.execute("select count(*) from trash").fetchone()[0]
        return {"documents": documents, "chunks": chunks, "busy": bool(busy), "trash": trash}

    # -- picture descriptions ------------------------------------------------------------------------

    def _update_pictures(self, sql: str, params) -> int:
        db = self._db()
        with self._write_lock, db:
            return db.execute(sql, params).rowcount

    def set_pictures(self, doc_id: int, count: int, status: str, done: int = 0):
        self._update_pictures(
            "update documents set pictures = ?, pictures_status = ?, pictures_done = ?, "
            "pictures_error = null "
            "where id = ?",
            (count, status, done, doc_id),
        )

    def queue_pictures(self, ids: list[int]) -> int:
        marks = ",".join("?" * len(ids)) or "null"
        return self._update_pictures(
            "update documents set pictures_status = 'queued', pictures_error = null "
            f"where id in ({marks}) and trash_id is null and pictures > 0 and pictures_done < pictures "
            "and pictures_status not in ('processing', 'queued')",
            ids,
        )

    def skip_pictures(self, ids: list[int]) -> int:
        marks = ",".join("?" * len(ids)) or "null"
        return self._update_pictures(
            f"update documents set pictures_status = 'skipped' where id in ({marks}) "
            "and pictures_status in ('pending', 'queued', 'processing', 'error')",
            ids,
        )

    def picture_progress(self) -> dict:
        """Everything queued or being described right now, for an always-visible progress line."""
        db = self._db()
        documents, done, total = db.execute(
            "select count(*), coalesce(sum(pictures_done), 0), coalesce(sum(pictures), 0) from documents "
            "where trash_id is null and pictures_status in ('queued', 'processing')"
        ).fetchone()
        current = db.execute(
            "select filename from documents where trash_id is null and pictures_status = 'processing' "
            "order by id limit 1"
        ).fetchone()
        cost = db.execute(
            "select coalesce(sum(cost_usd), 0) from usage where purpose = 'picture' and document_id in "
            "(select id from documents where trash_id is null "
            "and pictures_status in ('queued', 'processing'))"
        ).fetchone()[0]
        return {
            "active": documents > 0,
            "done": done,
            "total": total,
            "documents": documents,
            "current": current[0] if current else None,
            "cost_usd": cost,
        }

    def next_picture_job(self) -> Document | None:
        row = (
            self._db()
            .execute(
                f"select {DOC_COLUMNS} from documents where trash_id is null "
                "and pictures_status = 'queued' order by id limit 1"
            )
            .fetchone()
        )
        return self._document(row)

    def requeue_interrupted_pictures(self) -> int:
        return self._update_pictures(
            "update documents set pictures_status = 'queued' where pictures_status = 'processing'", ()
        )

    def set_picture_status(self, doc_id: int, status: str, error: str | None = None):
        self._update_pictures(
            "update documents set pictures_status = ?, pictures_error = ? where id = ?",
            (status, error, doc_id),
        )

    def set_picture_progress(self, doc_id: int, done: int):
        self._update_pictures("update documents set pictures_done = ? where id = ?", (done, doc_id))

    def finish_pictures(self, doc_id: int, status: str, error: str | None, cost: float | None):
        self._update_pictures(
            "update documents set pictures_status = ?, pictures_error = ?, pictures_cost_usd = ? "
            "where id = ?",
            (status, error, cost, doc_id),
        )

    def save_picture_description(self, doc_id: int, key: str, page: int | None, location: str, text: str):
        self._update_pictures(
            "insert or replace into picture_descriptions(document_id, key, page, location, text, created_at) "
            "values (?,?,?,?,?,?)",
            (doc_id, key, page, location, text, datetime.now(UTC).isoformat(timespec="seconds")),
        )

    def picture_descriptions(self, doc_id: int) -> list[dict]:
        rows = (
            self._db()
            .execute(
                "select key, page, location, text from picture_descriptions where document_id = ? "
                "order by coalesce(page, 0), key",
                (doc_id,),
            )
            .fetchall()
        )
        return [dict(r) for r in rows]

    def picture_cost(self, doc_id: int) -> float | None:
        row = (
            self._db()
            .execute(
                "select count(*), sum(cost_usd is null), coalesce(sum(cost_usd), 0) from usage "
                "where document_id = ? and purpose = 'picture'",
                (doc_id,),
            )
            .fetchone()
        )
        return None if row[0] == 0 or row[1] else float(row[2])

    # -- costs -------------------------------------------------------------------------------------

    def record_usage(
        self,
        purpose: str,
        provider: str,
        usage,
        conversation_id: int | None = None,
        document_id: int | None = None,
        at: str | None = None,
    ):
        db = self._db()
        with self._write_lock, db:
            db.execute(
                "insert into usage(created_at, purpose, provider, model, input_tokens, output_tokens, "
                "cost_usd, estimated, conversation_id, document_id) values (?,?,?,?,?,?,?,?,?,?)",
                (
                    at or datetime.now(UTC).isoformat(timespec="seconds"), purpose, provider, usage.model,
                    usage.input_tokens, usage.output_tokens, usage.cost_usd, int(usage.estimated),
                    conversation_id, document_id,
                ),
            )  # fmt: skip

    def month_spend(self, now: str | None = None) -> float:
        month = (now or datetime.now(UTC).isoformat())[:7]
        row = (
            self._db()
            .execute(
                "select coalesce(sum(cost_usd), 0) from usage where substr(created_at, 1, 7) = ?", (month,)
            )
            .fetchone()
        )
        return float(row[0])

    def cost_summary(self, now: str | None = None) -> dict:
        db = self._db()
        month = (now or datetime.now(UTC).isoformat())[:7]
        months = [
            {
                "month": r["month"],
                "answers_usd": r["answers"],
                "pictures_usd": r["pictures"],
                "total_usd": r["total"],
                "calls": r["calls"],
            }
            for r in db.execute(
                "select substr(created_at, 1, 7) as month, "
                "coalesce(sum(case when purpose = 'answer' then cost_usd end), 0) as answers, "
                "coalesce(sum(case when purpose = 'picture' then cost_usd end), 0) as pictures, "
                "coalesce(sum(cost_usd), 0) as total, count(*) as calls "
                "from usage group by month order by month desc"
            )
        ]
        totals = db.execute(
            "select coalesce(sum(cost_usd), 0), sum(cost_usd is null), "
            "max(estimated and cost_usd is not null), "
            "avg(case when purpose = 'answer' then cost_usd end) from usage"
        ).fetchone()
        return {
            "currency": "USD",
            "this_month_usd": next((m["total_usd"] for m in months if m["month"] == month), 0),
            "total_usd": totals[0],
            "average_answer_usd": totals[3],
            "unknown_cost_calls": int(totals[1] or 0),
            "estimated": bool(totals[2]),
            "months": months,
        }

    # -- conversations -------------------------------------------------------------------------------

    @staticmethod
    def _title(question: str) -> str:
        text = " ".join(question.split())
        if len(text) <= TITLE_CHARS:
            return text
        cut = text[:TITLE_CHARS].rsplit(" ", 1)[0] or text[:TITLE_CHARS]
        return cut.rstrip(" ,;:.-–") + "…"

    def save_exchange(
        self, conversation_id, question: str, answer: str, sources, usage, vectors
    ) -> tuple[int, str]:
        """Store a question with its answer; starts a conversation when the id is None or unknown."""
        db = self._db()
        now = datetime.now(UTC).isoformat(timespec="seconds")
        with self._write_lock, db:
            row = None
            if conversation_id is not None:
                row = db.execute(
                    "select id, title from conversations where id = ? and trash_id is null",
                    (conversation_id,),
                ).fetchone()
            if row is None:
                title = self._title(question)
                conversation_id = db.execute(
                    "insert into conversations(title, created_at, updated_at) values (?,?,?)",
                    (title, now, now),
                ).lastrowid
            else:
                title = row["title"]
                db.execute("update conversations set updated_at = ? where id = ?", (now, conversation_id))
            ord_ = db.execute(
                "select coalesce(max(ord) + 1, 0) from messages where conversation_id = ?", (conversation_id,)
            ).fetchone()[0]
            usage_json = json.dumps(usage.public() if hasattr(usage, "public") else usage) if usage else None
            for offset, (role, content, src, use) in enumerate(
                (("user", question, None, None), ("assistant", answer, sources, usage_json))
            ):
                message_id = db.execute(
                    "insert into messages(conversation_id, ord, role, content, sources, usage, created_at) "
                    "values (?,?,?,?,?,?,?)",
                    (
                        conversation_id, ord_ + offset, role, content,
                        json.dumps(src, ensure_ascii=False) if src is not None else None, use, now,
                    ),
                ).lastrowid  # fmt: skip
                db.execute("insert into messages_fts(rowid, content) values (?, ?)", (message_id, content))
                db.execute(
                    "insert into vec_messages(rowid, embedding) values (?, ?)",
                    (message_id, sqlite_vec.serialize_float32(np.asarray(vectors[offset], dtype=np.float32))),
                )
        return conversation_id, title

    def conversation_history(self, conversation_id: int) -> list[dict]:
        rows = (
            self._db()
            .execute(
                "select role, content from messages where conversation_id = ? order by ord",
                (conversation_id,),
            )
            .fetchall()
        )
        return [{"role": r["role"], "content": r["content"]} for r in rows]

    def get_conversation(self, conversation_id: int) -> dict | None:
        db = self._db()
        row = db.execute(
            "select id, title, created_at, updated_at from conversations where id = ? and trash_id is null",
            (conversation_id,),
        ).fetchone()
        if row is None:
            return None
        messages = [
            {
                "role": m["role"],
                "content": m["content"],
                "created_at": m["created_at"],
                "sources": json.loads(m["sources"]) if m["sources"] else None,
                "usage": json.loads(m["usage"]) if m["usage"] else None,
            }
            for m in db.execute(
                "select * from messages where conversation_id = ? order by ord", (conversation_id,)
            )
        ]
        return {**dict(row), "messages": messages}

    def _summaries(self, ids: list[int], snippets: dict[int, str] | None = None) -> list[dict]:
        if not ids:
            return []
        placeholders = ",".join("?" * len(ids))
        rows = (
            self._db()
            .execute(
                "select c.id, c.title, c.updated_at, "
                "(select count(*) from messages m where m.conversation_id = c.id) as messages, "
                "(select content from messages m where m.conversation_id = c.id and m.role = 'assistant' "
                " order by ord desc limit 1) as last_answer "
                f"from conversations c where c.id in ({placeholders})",
                ids,
            )
            .fetchall()
        )
        by_id = {r["id"]: r for r in rows}
        return [
            {
                "id": i,
                "title": by_id[i]["title"],
                "updated_at": by_id[i]["updated_at"],
                "messages": by_id[i]["messages"],
                "snippet": (snippets or {}).get(i)
                or make_snippet(by_id[i]["last_answer"] or "", [], width=160),
            }
            for i in ids
            if i in by_id
        ]

    def list_conversations(self, limit: int = 50) -> list[dict]:
        ids = [
            r[0]
            for r in self._db().execute(
                "select id from conversations where trash_id is null "
                "order by updated_at desc, id desc limit ?",
                (limit,),
            )
        ]
        return self._summaries(ids)

    def _not_trashed(self, ids_in_use: str, trashable: str) -> str:
        """Extra search condition that keeps the trash out of the candidates; empty while nothing is in it."""
        exists = f"select 1 from {trashable} where trash_id is not null limit 1"
        return f" and rowid in ({ids_in_use})" if self._db().execute(exists).fetchone() else ""

    def search_conversations(self, query: str, query_vector: np.ndarray, limit: int = 50) -> list[dict]:
        db = self._db()
        in_use = self._not_trashed(
            "select m.id from messages m join conversations c on c.id = m.conversation_id "
            "where c.trash_id is null",
            "conversations",
        )
        terms = query_terms(query)
        scores: dict[int, float] = {}
        if terms:
            stems = list(dict.fromkeys(search_stem(t) for t in terms))
            rows = db.execute(
                f"select rowid from messages_fts where messages_fts match ?{in_use} "
                "order by bm25(messages_fts) limit ?",
                (" OR ".join(f'"{t}"' for t in stems), CANDIDATES),
            ).fetchall()
            for rank, row in enumerate(rows):
                scores[row[0]] = scores.get(row[0], 0) + 1 / (RRF_K + rank)
        rows = db.execute(
            f"select rowid, distance from vec_messages where embedding match ? and k = ?{in_use} "
            "order by distance",
            (sqlite_vec.serialize_float32(np.asarray(query_vector, dtype=np.float32)), CANDIDATES),
        ).fetchall()
        if rows:
            cutoff = min(rows[0]["distance"] + VECTOR_MARGIN, VECTOR_MAX_DISTANCE)
            for rank, row in enumerate(r for r in rows if r["distance"] <= cutoff):
                scores[row[0]] = scores.get(row[0], 0) + 1 / (RRF_K + rank)
        if not scores:
            return []
        placeholders = ",".join("?" * len(scores))
        messages = db.execute(
            f"select id, conversation_id, content from messages where id in ({placeholders})", list(scores)
        ).fetchall()
        best: dict[int, tuple[float, str]] = {}
        for m in messages:
            score = scores[m["id"]]
            if m["conversation_id"] not in best or score > best[m["conversation_id"]][0]:
                best[m["conversation_id"]] = (score, m["content"])
        ranked = sorted(best, key=lambda c: best[c][0], reverse=True)[:limit]
        stems = [search_stem(t) for t in terms]
        return self._summaries(ranked, {c: make_snippet(best[c][1], stems, width=160) for c in ranked})

    def _delete_message_index(self, db, where: str, params):
        for (message_id,) in db.execute(f"select id from messages where {where}", params).fetchall():
            db.execute("delete from messages_fts where rowid = ?", (message_id,))
            db.execute("delete from vec_messages where rowid = ?", (message_id,))

    def delete_conversation(self, conversation_id: int) -> bool:
        db = self._db()
        with self._write_lock, db:
            self._delete_message_index(db, "conversation_id = ?", (conversation_id,))
            db.execute("delete from messages where conversation_id = ?", (conversation_id,))
            return db.execute("delete from conversations where id = ?", (conversation_id,)).rowcount > 0

    def reembed_messages(self, embedder) -> int:
        """Embed messages that have no vector yet (e.g. after the embedding model changed)."""
        db = self._db()
        missing = db.execute(
            "select m.id, m.content from messages m "
            "left join vec_messages v on v.rowid = m.id where v.rowid is null"
        ).fetchall()
        for start in range(0, len(missing), 32):
            batch = missing[start : start + 32]
            vectors = embedder.embed_passages([m["content"] for m in batch])
            with self._write_lock, db:
                for m, vector in zip(batch, vectors, strict=True):
                    db.execute(
                        "insert into vec_messages(rowid, embedding) values (?, ?)",
                        (m["id"], sqlite_vec.serialize_float32(np.asarray(vector, dtype=np.float32))),
                    )
        return len(missing)

    # -- search ------------------------------------------------------------------------------------

    def search(
        self,
        query: str,
        query_vector: np.ndarray,
        limit: int = 20,
        vector_margin: float | None = None,
        vector_max: float | None = None,
    ) -> list[Hit]:
        """Hybrid search. With vector_margin/vector_max, meaning-only matches must be within the margin of
        the best match and below the maximum distance — otherwise everything "matches a little"."""
        db = self._db()
        terms = query_terms(query)
        ranked: dict[int, float] = {}
        in_use = self._not_trashed(
            "select c.id from chunks c join documents d on d.id = c.document_id where d.trash_id is null",
            "documents",
        )

        if terms:
            stems = list(dict.fromkeys(search_stem(t) for t in terms))
            fts_query = " OR ".join(f'"{t}"' for t in stems)
            rows = db.execute(
                f"select rowid from chunks_fts where chunks_fts match ?{in_use} "
                "order by bm25(chunks_fts) limit ?",
                (fts_query, CANDIDATES),
            ).fetchall()
            for rank, row in enumerate(rows):
                ranked[row[0]] = ranked.get(row[0], 0) + 1 / (RRF_K + rank)

        rows = db.execute(
            f"select rowid, distance from vec_chunks where embedding match ? and k = ?{in_use} "
            "order by distance",
            (sqlite_vec.serialize_float32(np.asarray(query_vector, dtype=np.float32)), CANDIDATES),
        ).fetchall()
        if rows and vector_margin is not None:
            cutoff = rows[0]["distance"] + vector_margin
            if vector_max is not None:
                cutoff = min(cutoff, vector_max)
            rows = [r for r in rows if r["distance"] <= cutoff]
        for rank, row in enumerate(rows):
            ranked[row[0]] = ranked.get(row[0], 0) + 1 / (RRF_K + rank)

        best = sorted(ranked.items(), key=lambda kv: kv[1], reverse=True)[:limit]
        if not best:
            return []
        placeholders = ",".join("?" * len(best))
        rows = db.execute(
            "select c.id, c.document_id, c.page, c.location, c.text, c.origin, d.filename, d.kind "
            f"from chunks c join documents d on d.id = c.document_id where c.id in ({placeholders})",
            [chunk_id for chunk_id, _ in best],
        ).fetchall()
        by_id = {r["id"]: r for r in rows}
        hits = []
        for chunk_id, score in best:
            r = by_id.get(chunk_id)
            if r is None:
                continue
            hits.append(
                Hit(
                    chunk_id=chunk_id,
                    document_id=r["document_id"],
                    filename=r["filename"],
                    kind=r["kind"],
                    page=r["page"],
                    location=r["location"],
                    snippet=make_snippet(r["text"], [search_stem(t) for t in terms]),
                    text=r["text"],
                    score=round(score * 1000, 3),
                    origin=r["origin"],
                )
            )
        return hits
