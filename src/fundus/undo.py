"""Undo and redo: every change to the library is stored as the rows it touched, before and after.

Undo writes the "before" values back, redo the "after" values. Steps survive a restart; a new change
drops what was undone, and whatever is deleted for good disappears from the steps as well.
"""

import json
from contextlib import contextmanager
from dataclasses import dataclass
from types import SimpleNamespace

SCHEMA = """
create table if not exists undo_steps (
    id integer primary key autoincrement,
    kind text not null,                 -- delete | restore | move | rename | create | add
    label text not null,                -- JSON: name and folder before and after, for the message
    changes text not null,              -- JSON: {table: [[row id, before, after], ...]}, null = no such row
    batch text,                         -- an upload sent in several requests is one step
    undone integer                      -- null = done; otherwise the order in which steps were undone
);
"""

# What can change, per table: the row id and the columns.
TRACKED = {
    "documents": ("id", ("folder", "trash_id")),
    "conversations": ("id", ("trash_id",)),
    "folders": ("rowid", ("path", "trash_id")),
    "trash": ("id", ("kind", "name", "folder", "deleted_at")),
}
BEFORE, AFTER = 1, 2


@dataclass(frozen=True)
class Change:
    """What a change did. undo_id is None when there was nothing to change."""

    undo_id: int | None
    count: int = 1
    trash_id: int | None = None


def _dump(value) -> str:
    return json.dumps(value, ensure_ascii=False)


def _snapshot(db) -> dict:
    return {
        table: {
            row[0]: list(row)[1:] for row in db.execute(f"select {key}, {', '.join(columns)} from {table}")
        }
        for table, (key, columns) in TRACKED.items()
    }


def _differences(before: dict, after: dict) -> dict:
    changes = {}
    for table in TRACKED:
        old, new = before[table], after[table]
        rows = [
            [i, old.get(i), new.get(i)] for i in sorted(old.keys() | new.keys()) if old.get(i) != new.get(i)
        ]
        if rows:
            changes[table] = rows
    return changes


def _apply(db, changes: dict, source: int, target: int) -> int:
    """Take rows from their `source` to their `target` values; rows that changed since are left alone."""
    applied = 0
    for table, rows in changes.items():
        key, columns = TRACKED[table]
        wanted = {"delete": [], "update": [], "insert": []}
        for row in rows:
            found = db.execute(
                f"select {', '.join(columns)} from {table} where {key} = ?", (row[0],)
            ).fetchone()
            if (list(found) if found else None) == row[source]:
                action = "delete" if row[target] is None else "insert" if row[source] is None else "update"
                wanted[action].append((row[0], row[target]))
        # In this order, a folder's path is free again before another one takes it.
        for row_id, _ in wanted["delete"]:
            applied += db.execute(f"delete from {table} where {key} = ?", (row_id,)).rowcount
        for row_id, values in wanted["update"]:
            assignments = ", ".join(f"{c} = ?" for c in columns)
            applied += db.execute(
                f"update or ignore {table} set {assignments} where {key} = ?", (*values, row_id)
            ).rowcount
        for row_id, values in wanted["insert"]:
            marks = ", ".join("?" * len(columns))
            applied += db.execute(
                f"insert or ignore into {table}({key}, {', '.join(columns)}) values (?, {marks})",
                (row_id, *values),
            ).rowcount
    return applied


class UndoSteps:
    """Part of Library, next to FoldersAndTrash."""

    @contextmanager
    def _step(self, kind: str):
        """Wraps a change. The body sets the label and gets the undo id afterwards, if anything changed."""
        db = self._db()
        step = SimpleNamespace(
            db=db, kind=kind, name="", folder="", new_name=None, new_folder=None, undo_id=None
        )
        with self._write_lock, db:
            before = _snapshot(db)
            yield step
            changes = _differences(before, _snapshot(db))
            if changes:
                step.undo_id = self._save_step(db, step.kind, self._label(step), changes)

    @staticmethod
    def _label(step) -> dict:
        new_name = step.name if step.new_name is None else step.new_name
        new_folder = step.folder if step.new_folder is None else step.new_folder
        return {"before": [step.name, step.folder], "after": [new_name, new_folder]}

    @staticmethod
    def _save_step(db, kind: str, label: dict, changes: dict, batch: str | None = None) -> int:
        db.execute("delete from undo_steps where undone is not null")
        return db.execute(
            "insert into undo_steps(kind, label, changes, batch) values (?,?,?,?)",
            (kind, _dump(label), _dump(changes), batch),
        ).lastrowid

    # -- added documents ---------------------------------------------------------------------------

    def before_adding(self) -> dict:
        return _snapshot(self._db())

    def record_added(self, ids: list[int], before: dict, batch: str | None = None) -> int | None:
        """Remember an upload: these documents, the folders that came with them, and what the trash lost
        because a file in it was added again. (Anything else that changed meanwhile is another step.)"""
        if not ids:
            return None
        db = self._db()
        with self._write_lock, db:
            changes = _differences(before, _snapshot(db))
            documents = [row for row in changes.get("documents", []) if row[0] in ids]
            places = {row[AFTER][0] for row in documents}
            from_trash = {row[BEFORE][1] for row in documents if row[BEFORE]}
            changes = {
                "documents": documents,
                "folders": [
                    row
                    for row in changes.get("folders", [])
                    if (row[BEFORE] is None and any(f"{p}/".startswith(f"{row[AFTER][0]}/") for p in places))
                    or (row[AFTER] is None and row[BEFORE][1] in from_trash)
                ],
                "trash": [r for r in changes.get("trash", []) if r[AFTER] is None and r[0] in from_trash],
            }
            last = db.execute("select * from undo_steps order by id desc limit 1").fetchone()
            if batch is None or last is None or last["batch"] != batch or last["undone"] is not None:
                return self._save_step(db, "add", {}, changes, batch)
            saved = json.loads(last["changes"])
            merged = {table: saved.get(table, []) + rows for table, rows in changes.items()}
            db.execute("update undo_steps set changes = ? where id = ?", (_dump(merged), last["id"]))
            return last["id"]

    def _trash_new_documents(self, db, changes: dict):
        """Undoing an upload: new documents go to the trash instead of being deleted."""
        rows = [row for row in changes.get("documents", []) if row[BEFORE] is None]
        found = [
            doc
            for doc_id, _, after in rows
            if (doc := db.execute(
                "select id, filename, folder, trash_id from documents where id = ?", (doc_id,)
            ).fetchone())
            and [doc["folder"], doc["trash_id"]] == after
        ]  # fmt: skip
        if not found:
            return
        if len(found) == 1:
            trash_id = self._new_trash_item(db, "document", found[0]["filename"], found[0]["folder"])
        else:
            trash_id = self._new_trash_item(db, "documents", "")
        db.executemany("update documents set trash_id = ? where id = ?", [(trash_id, d["id"]) for d in found])

    # -- undo and redo -----------------------------------------------------------------------------

    def undo(self, step_id: int | None = None) -> dict | None:
        """Take back one particular change, or the latest that still applies. None = nothing to undo."""
        return self._travel(
            "undone is null and (? is null or id = ?) order by id desc", (step_id, step_id), AFTER
        )

    def redo(self) -> dict | None:
        """Do again what was undone last."""
        return self._travel("undone is not null order by undone desc", (), BEFORE)

    def _travel(self, which: str, params: tuple, source: int) -> dict | None:
        target = BEFORE if source == AFTER else AFTER
        db = self._db()
        with self._write_lock, db:
            while row := db.execute(f"select * from undo_steps where {which} limit 1", params).fetchone():
                changes, label = json.loads(row["changes"]), json.loads(row["label"])
                before = _snapshot(db)
                if target == BEFORE:
                    self._trash_new_documents(db, changes)
                existing = {
                    table: [r for r in rows if table != "documents" or r[BEFORE] is not None]
                    for table, rows in changes.items()
                }
                _apply(db, existing, source, target)
                self._adopt_folders(db)  # a folder that still has documents in it stays
                done = _differences(before, _snapshot(db))
                if not done:  # no longer applies, e.g. deleted for good meanwhile
                    db.execute("delete from undo_steps where id = ?", (row["id"],))
                    continue
                if row["kind"] == "add" and target == BEFORE:
                    # From now on the step leads from the trash to the library and back.
                    changes = {t: [[i, new, old] for i, old, new in rows] for t, rows in done.items()}
                db.execute(
                    "update undo_steps set changes = ?, undone = case ? when 1 then "
                    "(select coalesce(max(undone), 0) + 1 from undo_steps) end where id = ?",
                    (_dump(changes), int(target == BEFORE), row["id"]),
                )
                return self._describe(db, row["kind"], label, changes, target)
        return None

    @staticmethod
    def _describe(db, kind: str, label: dict, changes: dict, target: int) -> dict:
        count = len(changes.get("documents", [])) + len(changes.get("conversations", []))
        if kind == "add":  # its name is looked up, so that it is stored nowhere else
            first = changes["documents"][0][0]
            row = db.execute("select filename, folder from documents where id = ?", (first,)).fetchone()
            name, folder = (row["filename"] if count == 1 else ""), row["folder"]
        else:
            name, folder = label["before" if target == BEFORE else "after"]
        of = "conversations" if changes.get("conversations") else "documents"
        return {"kind": kind, "name": name, "folder": folder, "count": count, "of": of}

    # -- when things are deleted for good ----------------------------------------------------------

    @staticmethod
    def _forget(db, gone: dict[str, set]):
        """Remove purged rows from all steps: their names must not live on, and SQLite gives their ids to
        new rows, which an old step would otherwise change."""
        for row in db.execute("select id, changes from undo_steps").fetchall():
            changes = json.loads(row["changes"])
            kept = {t: [r for r in rows if r[0] not in gone.get(t, ())] for t, rows in changes.items()}
            if kept == changes:
                continue
            if any(kept.values()):
                db.execute("update undo_steps set changes = ? where id = ?", (_dump(kept), row["id"]))
            else:
                db.execute("delete from undo_steps where id = ?", (row["id"],))
