"""Folders, and the trash: deleting hides things under a trash item until it is restored or emptied."""

from datetime import UTC, datetime

SCHEMA = """
create table if not exists trash (
    id integer primary key,
    kind text not null,                 -- document | folder | conversation | conversations
    name text not null,
    folder text not null default '',    -- where it was
    deleted_at text not null
);
create table if not exists folders (
    path text not null,
    trash_id integer                    -- null = in use
);
create unique index if not exists folders_by_path on folders(path, coalesce(trash_id, 0));
"""


def _inside(column: str, folder: str) -> tuple[str, tuple]:
    """SQL condition: `column` is this folder or one below it. (LIKE would ignore upper and lower case.)"""
    prefix = folder + "/"
    return f"({column} = ? or substr({column}, 1, ?) = ?)", (folder, len(prefix), prefix)


def _split(path: str) -> tuple[str, str]:
    parent, _, name = path.rpartition("/")
    return parent, name


class FoldersAndTrash:
    """Part of Library; uses its connection, write lock and document helpers."""

    # -- folders -----------------------------------------------------------------------------------

    @staticmethod
    def _ensure_folder(db, path: str):
        """Register a folder and the ones above it."""
        while path:
            db.execute("insert or ignore into folders(path) values (?)", (path,))
            path = _split(path)[0]

    def _adopt_folders(self, db):
        """Libraries from before 0.3.0 know folders only from their documents."""
        for (path,) in db.execute("select distinct folder from documents where trash_id is null").fetchall():
            self._ensure_folder(db, path)

    def list_folders(self) -> list[str]:
        return [
            r[0] for r in self._db().execute("select path from folders where trash_id is null order by path")
        ]

    def create_folder(self, path: str) -> bool:
        """False when it already exists."""
        db = self._db()
        with self._write_lock, db:
            if db.execute("select 1 from folders where path = ? and trash_id is null", (path,)).fetchone():
                return False
            self._ensure_folder(db, path)
        return True

    def move_document(self, doc_id: int, folder: str) -> bool:
        db = self._db()
        with self._write_lock, db:
            moved = db.execute(
                "update documents set folder = ? where id = ? and trash_id is null", (folder, doc_id)
            ).rowcount
            if moved:
                self._ensure_folder(db, folder)
        return moved > 0

    def move_folder(self, source: str, target: str) -> int:
        """Move or rename a folder: `target` is its new full path; subfolders come along."""
        if target == source:
            return 0
        if target.startswith(source + "/"):
            raise ValueError("a folder cannot move into itself")
        db = self._db()
        with self._write_lock, db:
            where, params = _inside("path", source)
            paths = [
                r[0]
                for r in db.execute(f"select path from folders where {where} and trash_id is null", params)
            ]
            db.execute(f"delete from folders where {where} and trash_id is null", params)
            for path in paths:
                self._ensure_folder(db, target + path[len(source) :])
            where, params = _inside("folder", source)
            return db.execute(
                f"update documents set folder = ? || substr(folder, ?) where {where} and trash_id is null",
                (target, len(source) + 1, *params),
            ).rowcount

    # -- moving to the trash -----------------------------------------------------------------------

    @staticmethod
    def _new_trash_item(db, kind: str, name: str, folder: str = "") -> int:
        return db.execute(
            "insert into trash(kind, name, folder, deleted_at) values (?,?,?,?)",
            (kind, name, folder, datetime.now(UTC).isoformat(timespec="seconds")),
        ).lastrowid

    def trash_document(self, doc_id: int) -> int | None:
        """Returns the trash item's id, or None if there is no such document."""
        db = self._db()
        with self._write_lock, db:
            row = db.execute(
                "select filename, folder from documents where id = ? and trash_id is null", (doc_id,)
            ).fetchone()
            if row is None:
                return None
            trash_id = self._new_trash_item(db, "document", row["filename"], row["folder"])
            db.execute("update documents set trash_id = ? where id = ?", (trash_id, doc_id))
        return trash_id

    def trash_folder(self, path: str) -> tuple[int, int] | None:
        """Returns (trash item id, number of documents), or None if there is no such folder."""
        db = self._db()
        with self._write_lock, db:
            if not db.execute(
                "select 1 from folders where path = ? and trash_id is null", (path,)
            ).fetchone():
                return None
            parent, name = _split(path)
            trash_id = self._new_trash_item(db, "folder", name, parent)
            where, params = _inside("path", path)
            db.execute(
                f"update folders set trash_id = ? where {where} and trash_id is null", (trash_id, *params)
            )
            where, params = _inside("folder", path)
            documents = db.execute(
                f"update documents set trash_id = ? where {where} and trash_id is null", (trash_id, *params)
            ).rowcount
        return trash_id, documents

    def trash_conversation(self, conversation_id: int) -> int | None:
        db = self._db()
        with self._write_lock, db:
            row = db.execute(
                "select title from conversations where id = ? and trash_id is null", (conversation_id,)
            ).fetchone()
            if row is None:
                return None
            trash_id = self._new_trash_item(db, "conversation", row["title"])
            db.execute("update conversations set trash_id = ? where id = ?", (trash_id, conversation_id))
        return trash_id

    def trash_all_conversations(self) -> int | None:
        db = self._db()
        with self._write_lock, db:
            if not db.execute("select 1 from conversations where trash_id is null limit 1").fetchone():
                return None
            trash_id = self._new_trash_item(db, "conversations", "")
            db.execute("update conversations set trash_id = ? where trash_id is null", (trash_id,))
        return trash_id

    # -- the trash itself --------------------------------------------------------------------------

    def list_trash(self) -> list[dict]:
        rows = self._db().execute(
            "select t.*, "
            "(select count(*) from documents d where d.trash_id = t.id) as documents, "
            "(select coalesce(sum(size), 0) from documents d where d.trash_id = t.id) as size, "
            "(select count(*) from conversations c where c.trash_id = t.id) as conversations, "
            "case t.kind when 'document' then (select kind from documents d where d.trash_id = t.id) end "
            "as file_kind "
            "from trash t order by t.id desc"
        )
        return [dict(r) for r in rows]

    def restore(self, trash_id: int) -> bool:
        """Put everything back where it was; folders deleted or recreated meanwhile are no problem."""
        db = self._db()
        with self._write_lock, db:
            if not db.execute("delete from trash where id = ?", (trash_id,)).rowcount:
                return False
            places = db.execute(
                "select path from folders where trash_id = ? "
                "union select folder from documents where trash_id = ?",
                (trash_id, trash_id),
            ).fetchall()
            db.execute("delete from folders where trash_id = ?", (trash_id,))
            for (path,) in places:
                self._ensure_folder(db, path)
            db.execute("update documents set trash_id = null where trash_id = ?", (trash_id,))
            db.execute("update conversations set trash_id = null where trash_id = ?", (trash_id,))
        return True

    def restore_document(self, doc_id: int, folder: str):
        """Take one document out of the trash into `folder` (the same file was added again)."""
        db = self._db()
        with self._write_lock, db:
            trash_id = db.execute("select trash_id from documents where id = ?", (doc_id,)).fetchone()[0]
            db.execute("update documents set trash_id = null, folder = ? where id = ?", (folder, doc_id))
            self._ensure_folder(db, folder)
            db.execute(  # a deleted single document leaves nothing behind; a deleted folder keeps the rest
                "delete from trash where id = ? and kind = 'document'", (trash_id,)
            )

    def purge(self, trash_id: int | None = None) -> tuple[int, list]:
        """Delete one trash item, or all of them, for good. Returns (items, documents whose files can go)."""
        db = self._db()
        ids = [r[0] for r in db.execute("select id from trash") if trash_id in (None, r[0])]
        documents = []
        for item in ids:
            for (doc_id,) in db.execute("select id from documents where trash_id = ?", (item,)).fetchall():
                documents.append(self.delete_document(doc_id))
            for (chat_id,) in db.execute(
                "select id from conversations where trash_id = ?", (item,)
            ).fetchall():
                self.delete_conversation(chat_id)
            with self._write_lock, db:
                db.execute("delete from folders where trash_id = ?", (item,))
                db.execute("delete from trash where id = ?", (item,))
        return len(ids), [d for d in documents if d is not None]
