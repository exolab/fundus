"""Folders, and the trash: deleting hides things under a trash item until it is restored or emptied."""

from datetime import UTC, datetime

from .undo import Change

SCHEMA = """
create table if not exists trash (
    id integer primary key,
    kind text not null,                 -- document | documents | folder | conversation | conversations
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

    @staticmethod
    def _folder_exists(db, path: str) -> bool:
        row = db.execute("select 1 from folders where path = ? and trash_id is null", (path,)).fetchone()
        return row is not None

    def _adopt_folders(self, db):
        """Make sure the folder of every document exists, also in libraries from before 0.3.0."""
        for (path,) in db.execute("select distinct folder from documents where trash_id is null").fetchall():
            self._ensure_folder(db, path)

    def list_folders(self) -> list[str]:
        return [
            r[0] for r in self._db().execute("select path from folders where trash_id is null order by path")
        ]

    def create_folder(self, path: str) -> Change | None:
        """None when it already exists."""
        with self._step("create") as step:
            if self._folder_exists(step.db, path):
                return None
            self._ensure_folder(step.db, path)
            step.folder, step.name = _split(path)
        return Change(step.undo_id)

    def move_document(self, doc_id: int, folder: str) -> Change | None:
        """None if there is no such document."""
        with self._step("move") as step:
            row = step.db.execute(
                "select filename, folder from documents where id = ? and trash_id is null", (doc_id,)
            ).fetchone()
            if row is None:
                return None
            step.name, step.folder, step.new_folder = row["filename"], row["folder"], folder
            step.db.execute("update documents set folder = ? where id = ?", (folder, doc_id))
            self._ensure_folder(step.db, folder)
        return Change(step.undo_id, int(step.undo_id is not None))

    def move_folder(self, source: str, target: str) -> Change:
        """Move or rename a folder: `target` is its new full path; subfolders come along."""
        if target == source:
            return Change(None, 0)
        if target.startswith(source + "/"):
            raise ValueError("a folder cannot move into itself")
        with self._step("move") as step:
            db = step.db
            where, params = _inside("path", source)
            rows = db.execute(
                f"select rowid, path from folders where {where} and trash_id is null", params
            ).fetchall()
            for row_id, path in rows:
                moved = target + path[len(source) :]
                if self._folder_exists(db, moved):  # merge
                    db.execute("delete from folders where rowid = ?", (row_id,))
                else:
                    db.execute("update folders set path = ? where rowid = ?", (moved, row_id))
            if rows:
                self._ensure_folder(db, target)
            where, params = _inside("folder", source)
            documents = db.execute(
                f"update documents set folder = ? || substr(folder, ?) where {where} and trash_id is null",
                (target, len(source) + 1, *params),
            ).rowcount
            (step.folder, step.name), (step.new_folder, step.new_name) = _split(source), _split(target)
            if step.folder == step.new_folder:
                step.kind = "rename"
        return Change(step.undo_id, documents)

    # -- moving to the trash -----------------------------------------------------------------------

    @staticmethod
    def _new_trash_item(db, kind: str, name: str, folder: str = "") -> int:
        return db.execute(
            "insert into trash(kind, name, folder, deleted_at) values (?,?,?,?)",
            (kind, name, folder, datetime.now(UTC).isoformat(timespec="seconds")),
        ).lastrowid

    def trash_document(self, doc_id: int) -> Change | None:
        """None if there is no such document."""
        with self._step("delete") as step:
            row = step.db.execute(
                "select filename, folder from documents where id = ? and trash_id is null", (doc_id,)
            ).fetchone()
            if row is None:
                return None
            step.name, step.folder = row["filename"], row["folder"]
            trash_id = self._new_trash_item(step.db, "document", step.name, step.folder)
            step.db.execute("update documents set trash_id = ? where id = ?", (trash_id, doc_id))
        return Change(step.undo_id, 1, trash_id)

    def trash_folder(self, path: str) -> Change | None:
        """None if there is no such folder; count = documents in it."""
        with self._step("delete") as step:
            if not self._folder_exists(step.db, path):
                return None
            step.folder, step.name = _split(path)
            trash_id = self._new_trash_item(step.db, "folder", step.name, step.folder)
            where, params = _inside("path", path)
            step.db.execute(
                f"update folders set trash_id = ? where {where} and trash_id is null", (trash_id, *params)
            )
            where, params = _inside("folder", path)
            documents = step.db.execute(
                f"update documents set trash_id = ? where {where} and trash_id is null", (trash_id, *params)
            ).rowcount
        return Change(step.undo_id, documents, trash_id)

    def trash_conversation(self, conversation_id: int) -> Change | None:
        with self._step("delete") as step:
            row = step.db.execute(
                "select title from conversations where id = ? and trash_id is null", (conversation_id,)
            ).fetchone()
            if row is None:
                return None
            step.name = row["title"]
            trash_id = self._new_trash_item(step.db, "conversation", step.name)
            step.db.execute("update conversations set trash_id = ? where id = ?", (trash_id, conversation_id))
        return Change(step.undo_id, 1, trash_id)

    def trash_all_conversations(self) -> Change | None:
        with self._step("delete") as step:
            if not step.db.execute("select 1 from conversations where trash_id is null limit 1").fetchone():
                return None
            trash_id = self._new_trash_item(step.db, "conversations", "")
            count = step.db.execute(
                "update conversations set trash_id = ? where trash_id is null", (trash_id,)
            ).rowcount
        return Change(step.undo_id, count, trash_id)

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

    def restore(self, trash_id: int) -> Change | None:
        """Put everything back where it was; folders deleted or recreated meanwhile are no problem."""
        with self._step("restore") as step:
            db = step.db
            item = db.execute("select name, folder from trash where id = ?", (trash_id,)).fetchone()
            if item is None:
                return None
            step.name, step.folder = item["name"], item["folder"]
            db.execute("delete from trash where id = ?", (trash_id,))
            paths = db.execute("select path from folders where trash_id = ?", (trash_id,)).fetchall()
            db.execute("update or ignore folders set trash_id = null where trash_id = ?", (trash_id,))
            db.execute("delete from folders where trash_id = ?", (trash_id,))  # exists again meanwhile
            for (path,) in paths:
                self._ensure_folder(db, path)
            db.execute("update documents set trash_id = null where trash_id = ?", (trash_id,))
            db.execute("update conversations set trash_id = null where trash_id = ?", (trash_id,))
            self._adopt_folders(db)
        return Change(step.undo_id)

    def restore_document(self, doc_id: int, folder: str):
        """Take one document out of the trash into `folder` (the same file was added again)."""
        db = self._db()
        with self._write_lock, db:
            trash_id = db.execute("select trash_id from documents where id = ?", (doc_id,)).fetchone()[0]
            db.execute("update documents set trash_id = null, folder = ? where id = ?", (folder, doc_id))
            self._ensure_folder(db, folder)
            # The item goes with its last document; a deleted folder stays, with the rest or empty.
            db.execute(
                "delete from trash where id = ? and kind != 'folder' "
                "and not exists (select 1 from documents where trash_id = ?)",
                (trash_id, trash_id),
            )

    def purge(self, trash_id: int | None = None) -> tuple[int, list]:
        """Delete one trash item, or all of them, for good. Returns (items, documents whose files can go)."""
        db = self._db()
        items = {r[0] for r in db.execute("select id from trash") if trash_id in (None, r[0])}
        gone = {"trash": items}
        for table, key in (("documents", "id"), ("conversations", "id"), ("folders", "rowid")):
            rows = db.execute(f"select {key}, trash_id from {table} where trash_id is not null")
            gone[table] = {r[0] for r in rows if r[1] in items}
        documents = [self.delete_document(doc_id) for doc_id in gone["documents"]]
        for conversation_id in gone["conversations"]:
            self.delete_conversation(conversation_id)
        with self._write_lock, db:
            db.executemany("delete from folders where rowid = ?", [(i,) for i in gone["folders"]])
            db.executemany("delete from trash where id = ?", [(i,) for i in items])
            self._forget(db, gone)
        return len(items), [d for d in documents if d is not None]
