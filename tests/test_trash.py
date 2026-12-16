"""Folders as things of their own, and the trash: undo, restore, empty."""

import pytest
from fastapi.testclient import TestClient

from fundus import api as api_module
from fundus.chunk import Chunk
from fundus.describer import PictureWorker
from fundus.ingest import Ingestor
from fundus.keys import MemorySecrets
from fundus.library import CANDIDATES, Library


@pytest.fixture
def ingestor(library, embedder, fake_ocr, tmp_path):
    files = tmp_path / "files"
    files.mkdir()
    return Ingestor(library, files, embedder, fake_ocr)


@pytest.fixture
def client(library, ingestor, embedder, tmp_path):
    app = api_module.create_app(
        library=library,
        ingestor=ingestor,
        embedder=embedder,
        secrets=MemorySecrets(),
        token="t",
        allowed_hosts={"testserver"},
        static_dir=None,
        scratch_dir=tmp_path / "scratch",
        open_file=lambda path: None,
    )
    return TestClient(app, headers={"X-Fundus-Token": "t"})


@pytest.fixture
def add(ingestor, library):
    def _add(name, folder="", text=None, read=True):
        doc, _ = ingestor.submit((text or f"Inhalt von {name}: Radmuttern lösen.").encode(), name, folder)
        if read:
            ingestor.process_next()
        return library.get_document(doc.id)

    return _add


def names(library):
    return sorted(d.filename for d in library.list_documents())


def found(library, embedder, text="Radmuttern"):
    return sorted({h.filename for h in library.search(text, embedder.embed_query(text))})


def save_chat(library, embedder, question="Radmuttern?", answer="Lösen."):
    vectors = embedder.embed_passages([question, answer])
    return library.save_exchange(None, question, answer, sources=[], usage=None, vectors=vectors)[0]


# -- folders ---------------------------------------------------------------------------------------


def test_a_folder_can_be_created_empty_and_stays(client, library):
    assert client.post("/api/folders", json={"path": "Werkstatt/Fräse"}).status_code == 201
    assert client.get("/api/folders").json() == ["Werkstatt", "Werkstatt/Fräse"]


def test_creating_a_folder_twice_or_without_a_name_is_refused(client):
    client.post("/api/folders", json={"path": "Auto"})

    assert client.post("/api/folders", json={"path": "Auto"}).status_code == 409
    assert client.post("/api/folders", json={"path": " / "}).status_code == 400


def test_folders_outlive_their_last_document(library, add):
    doc = add("a.txt", "Auto/Golf")

    library.move_document(doc.id, "Haus")

    assert library.list_folders() == ["Auto", "Auto/Golf", "Haus"]


def test_moving_a_folder_takes_empty_subfolders_along_and_merges(library, add):
    library.create_folder("Auto/Leer")
    library.create_folder("Haus/Auto")
    add("a.txt", "Auto/Golf")

    assert library.move_folder("Auto", "Haus/Auto") == 1

    assert library.list_folders() == ["Haus", "Haus/Auto", "Haus/Auto/Golf", "Haus/Auto/Leer"]


def test_folder_names_differing_only_in_case_are_different_folders(library, add):
    add("a.txt", "Auto/Golf")
    add("b.txt", "auto/Polo")

    library.trash_folder("auto")

    assert names(library) == ["a.txt"]


def test_folders_of_an_older_library_are_taken_over(tmp_path, embedder):
    lib = Library(tmp_path / "f.db", embedder_name=embedder.name, dim=embedder.dim)
    lib.add_document("a.pdf", "pdf", "x", 1, "x.pdf", "Auto/Golf")
    lib._db().execute("drop table folders")
    lib._db().commit()
    lib.close()

    lib = Library(tmp_path / "f.db", embedder_name=embedder.name, dim=embedder.dim)
    assert lib.list_folders() == ["Auto", "Auto/Golf"]
    lib.close()


# -- trash: documents ------------------------------------------------------------------------------


def test_deleting_a_document_moves_it_to_the_trash_and_undo_brings_it_back(client, library, embedder, add):
    doc = add("a.txt", "Auto")

    trash_id = client.delete(f"/api/documents/{doc.id}").json()["trash_id"]

    assert client.get("/api/documents").json() == []
    assert found(library, embedder) == []
    assert client.get(f"/api/documents/{doc.id}/file").status_code == 404
    status = client.get("/api/status").json()
    assert (status["documents"], status["chunks"], status["trash"]) == (0, 0, 1)

    assert client.post(f"/api/trash/{trash_id}/restore").status_code == 204

    [back] = client.get("/api/documents").json()
    assert (back["id"], back["folder"], back["status"]) == (doc.id, "Auto", "ready")
    assert found(library, embedder) == ["a.txt"]
    assert client.get("/api/trash").json() == []


def test_the_trash_lists_what_was_deleted_newest_first(client, library, embedder, add):
    doc = add("a.txt", "Auto")
    add("b.txt", "Haus/Bad")
    add("c.txt", "Haus")
    chat = save_chat(library, embedder)
    client.delete(f"/api/documents/{doc.id}")
    client.delete("/api/folders", params={"path": "Haus"})
    client.delete(f"/api/conversations/{chat}")

    items = client.get("/api/trash").json()

    assert [(i["kind"], i["name"], i["folder"], i["documents"]) for i in items] == [
        ("conversation", "Radmuttern?", "", 0),
        ("folder", "Haus", "", 2),
        ("document", "a.txt", "Auto", 1),
    ]
    assert items[1]["size"] > 0 and items[0]["deleted_at"]
    assert [i["file_kind"] for i in items] == [None, None, "text"]


def test_emptying_the_trash_deletes_for_good(client, library, ingestor, add, tmp_path):
    keep, drop = add("keep.txt"), add("drop.txt")
    client.post(f"/api/documents/{drop.id}/open")
    client.delete(f"/api/documents/{drop.id}")

    assert ingestor.path_of(drop).exists()
    assert client.delete("/api/trash").json() == {"deleted": 1}

    assert not ingestor.path_of(drop).exists()
    assert not (tmp_path / "scratch" / str(drop.id)).exists()
    assert library.get_document(drop.id) is None
    assert ingestor.path_of(keep).exists() and names(library) == ["keep.txt"]
    assert library._db().execute("select count(*) from chunks").fetchone()[0] == 1


def test_one_trash_item_can_be_deleted_for_good(client, add):
    a, b = add("a.txt"), add("b.txt")
    first = client.delete(f"/api/documents/{a.id}").json()["trash_id"]
    client.delete(f"/api/documents/{b.id}")

    assert client.delete(f"/api/trash/{first}").status_code == 204

    assert [i["name"] for i in client.get("/api/trash").json()] == ["b.txt"]
    assert client.delete(f"/api/trash/{first}").status_code == 404
    assert client.post(f"/api/trash/{first}/restore").status_code == 404


def test_deleting_what_is_not_there_or_already_in_the_trash(client, add):
    doc = add("a.txt")
    client.delete(f"/api/documents/{doc.id}")

    assert client.delete(f"/api/documents/{doc.id}").status_code == 404
    assert client.patch(f"/api/documents/{doc.id}", json={"folder": "X"}).status_code == 404
    assert client.post(f"/api/documents/{doc.id}/retry").status_code == 404
    assert client.delete("/api/folders", params={"path": "Nirgends"}).status_code == 404


def test_adding_a_trashed_file_again_restores_it_where_it_is_dropped(
    client, ingestor, library, embedder, add
):
    doc = add("a.txt", "Auto", text="Radmuttern lösen.")
    client.delete(f"/api/documents/{doc.id}")

    again, duplicate = ingestor.submit("Radmuttern lösen.".encode(), "a.txt", "Haus")

    assert (again.id, again.folder, again.status, duplicate) == (doc.id, "Haus", "ready", False)
    assert found(library, embedder) == ["a.txt"]
    assert client.get("/api/trash").json() == []


def test_trashed_documents_do_not_take_up_search_places(library, embedder):
    def store(name, passages, text):
        doc = library.add_document(name, "text", name, 1, name)
        chunks = [Chunk(text=f"{text} {i}", page=None, location="") for i in range(passages)]
        library.replace_chunks(doc.id, chunks, embedder.embed_passages([c.text for c in chunks]))
        return doc

    crowd = store("crowd.txt", CANDIDATES + 20, "Radmuttern lösen")
    store("keep.txt", 1, "Radmuttern lösen und den Wagen anheben")
    library.trash_document(crowd.id)

    assert found(library, embedder, "Radmuttern lösen") == ["keep.txt"]


def test_waiting_documents_are_not_read_while_in_the_trash(library, ingestor, add):
    doc = add("a.txt", read=False)
    trash_id = library.trash_document(doc.id)

    assert ingestor.process_next() is False
    assert library.stats()["busy"] is False

    library.restore(trash_id)
    assert ingestor.process_next() is True
    assert library.get_document(doc.id).status == "ready"


# -- trash: folders --------------------------------------------------------------------------------


def test_undoing_a_folder_deletion_restores_subfolders_and_places(client, library, add):
    library.create_folder("Auto/Leer")
    add("a.txt", "Auto/Golf")
    add("b.txt", "Haus")

    response = client.delete("/api/folders", params={"path": "Auto"}).json()

    assert response["deleted"] == 1
    assert (library.list_folders(), names(library)) == (["Haus"], ["b.txt"])

    client.post(f"/api/trash/{response['trash_id']}/restore")
    assert library.list_folders() == ["Auto", "Auto/Golf", "Auto/Leer", "Haus"]
    assert {d.filename: d.folder for d in library.list_documents()} == {"a.txt": "Auto/Golf", "b.txt": "Haus"}


def test_restoring_merges_into_a_folder_created_meanwhile(library, add):
    add("alt.txt", "Auto")
    trash_id, _ = library.trash_folder("Auto")
    add("neu.txt", "Auto")

    library.restore(trash_id)

    assert (library.list_folders(), names(library)) == (["Auto"], ["alt.txt", "neu.txt"])


def test_restoring_a_document_recreates_its_deleted_folder(library, add):
    doc = add("a.txt", "Auto/Golf")
    trash_id = library.trash_document(doc.id)
    library.trash_folder("Auto")

    library.restore(trash_id)

    assert library.list_folders() == ["Auto", "Auto/Golf"]


def test_moving_a_folder_leaves_the_trash_alone(library, add):
    doc = add("a.txt", "Auto")
    trash_id = library.trash_document(doc.id)

    library.move_folder("Auto", "Wagen")
    library.restore(trash_id)

    assert library.get_document(doc.id).folder == "Auto"


# -- trash: conversations --------------------------------------------------------------------------


def test_deleted_conversations_can_be_restored(client, library, embedder):
    chat = save_chat(library, embedder)

    trash_id = client.delete(f"/api/conversations/{chat}").json()["trash_id"]

    assert client.get("/api/conversations").json()["conversations"] == []
    assert client.get("/api/conversations", params={"q": "Radmuttern"}).json()["conversations"] == []
    assert client.get(f"/api/conversations/{chat}").status_code == 404
    assert client.delete(f"/api/conversations/{chat}").status_code == 404
    client.post(f"/api/trash/{trash_id}/restore")
    assert [c["id"] for c in client.get("/api/conversations").json()["conversations"]] == [chat]


def test_deleting_all_conversations_is_one_trash_item(client, library, embedder):
    save_chat(library, embedder)
    save_chat(library, embedder, "Öl?", "5W-30")

    trash_id = client.delete("/api/conversations").json()["trash_id"]

    [item] = client.get("/api/trash").json()
    assert (item["id"], item["kind"], item["conversations"]) == (trash_id, "conversations", 2)
    assert client.delete("/api/conversations").json() == {"trash_id": None}
    client.delete("/api/trash")
    assert library._db().execute("select count(*) from messages").fetchone()[0] == 0


def test_a_follow_up_to_a_trashed_conversation_starts_a_new_one(library, embedder):
    chat = save_chat(library, embedder)
    library.trash_conversation(chat)

    vectors = embedder.embed_passages(["Und dann?", "Anheben."])
    new, _ = library.save_exchange(chat, "Und dann?", "Anheben.", sources=[], usage=None, vectors=vectors)

    assert new != chat


# -- trash: no AI costs ----------------------------------------------------------------------------


def test_pictures_of_trashed_documents_are_not_sent_to_the_ai(library, ingestor, embedder, tmp_path):
    from test_describer import FakeDescriber, figure_pdf

    doc, _ = ingestor.submit(figure_pdf(tmp_path, 3), "Handbuch.pdf")
    ingestor.process_next()
    library.queue_pictures([doc.id])
    trash_ids = []

    class TrashAfterFirst(FakeDescriber):
        def __call__(self, *args):
            result = super().__call__(*args)
            if len(self.calls) == 1:
                trash_ids.append(library.trash_document(doc.id))
            return result

    describer = TrashAfterFirst()
    worker = PictureWorker(library, ingestor, embedder, describer)
    worker.process_next()

    assert len(describer.calls) == 1
    assert worker.process_next() is False
    assert library.picture_progress()["active"] is False
    assert library.queue_pictures([doc.id]) == 0

    library.restore(trash_ids[0])  # undo: carries on where it stopped
    assert worker.process_next() is True
    assert (len(describer.calls), library.get_document(doc.id).pictures_status) == (3, "done")


def test_stopped_picture_descriptions_stay_stopped_after_a_restore(library, ingestor, embedder, tmp_path):
    from test_describer import FakeDescriber, figure_pdf

    doc, _ = ingestor.submit(figure_pdf(tmp_path, 3), "Handbuch.pdf")
    ingestor.process_next()
    library.queue_pictures([doc.id])
    trash_ids = []

    class StopThenTrash(FakeDescriber):
        def __call__(self, *args):
            library.skip_pictures([doc.id])
            trash_ids.append(library.trash_document(doc.id))
            return super().__call__(*args)

    worker = PictureWorker(library, ingestor, embedder, StopThenTrash())
    worker.process_next()
    library.restore(trash_ids[0])

    assert library.get_document(doc.id).pictures_status == "skipped"
    assert worker.process_next() is False
