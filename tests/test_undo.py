"""Undo (Cmd-Z): every change to the library can be taken back, newest first."""

import pytest
from test_trash import save_chat


@pytest.fixture
def places(library):
    return lambda: {d.filename: d.folder for d in library.list_documents()}


def upload(client, *paths, batch=None):
    files = [("files", (p.rsplit("/", 1)[-1], f"Inhalt von {p}".encode())) for p in paths]
    data = {"paths": list(paths)} | ({"batch": batch} if batch else {})
    return client.post("/api/documents", files=files, data=data).json()


def undo(client, undo_id=None):
    return client.post("/api/undo", json={"id": undo_id} if undo_id else {})


def test_nothing_to_undo(client):
    assert undo(client).status_code == 404


def test_undo_goes_back_step_by_step(client, library, add, places):
    doc = add("a.txt", "Auto")
    client.patch(f"/api/documents/{doc.id}", json={"folder": "Haus"})
    client.post("/api/folders/move", json={"path": "Haus", "to": "Heim"})
    client.post("/api/folders", json={"path": "Neuer Ordner"})
    client.delete(f"/api/documents/{doc.id}")

    done = [undo(client).json() for _ in range(4)]

    assert [(d["kind"], d["name"]) for d in done] == [
        ("delete", "a.txt"),
        ("create", "Neuer Ordner"),
        ("rename", "Haus"),
        ("move", "a.txt"),
    ]
    assert done[3]["folder"] == "Auto"
    assert (places(), library.list_folders()) == ({"a.txt": "Auto"}, ["Auto"])
    assert undo(client).status_code == 404


def test_one_particular_change_can_be_undone(client, add, places):
    a, b = add("a.txt"), add("b.txt")
    first = client.delete(f"/api/documents/{a.id}").json()["undo_id"]
    client.delete(f"/api/documents/{b.id}")

    assert undo(client, first).json()["name"] == "a.txt"
    assert list(places()) == ["a.txt"]
    assert undo(client, first).status_code == 404
    assert undo(client).json()["name"] == "b.txt"


def test_undoing_a_move_into_an_existing_folder_separates_them_again(client, library, add, places):
    add("a.txt", "Auto/Golf")
    add("b.txt", "Haus/Auto/Golf")
    library.create_folder("Auto/Leer")

    moved = client.post("/api/folders/move", json={"path": "Auto", "to": "Haus/Auto"}).json()
    assert moved["moved"] == 1
    undo(client, moved["undo_id"])

    assert places() == {"a.txt": "Auto/Golf", "b.txt": "Haus/Auto/Golf"}
    assert library.list_folders() == ["Auto", "Auto/Golf", "Auto/Leer", "Haus", "Haus/Auto", "Haus/Auto/Golf"]


def test_undoing_the_move_of_an_empty_folder_into_an_existing_one(client, library):
    library.create_folder("Auto")
    library.create_folder("Haus/Auto")

    client.post("/api/folders/move", json={"path": "Auto", "to": "Haus/Auto"})
    assert undo(client).json()["kind"] == "move"

    assert library.list_folders() == ["Auto", "Haus", "Haus/Auto"]


def test_moving_to_the_same_place_is_not_a_step(client, add):
    doc = add("a.txt", "Auto")

    assert client.patch(f"/api/documents/{doc.id}", json={"folder": "Auto"}).json()["undo_id"] is None
    assert undo(client).status_code == 404


def test_documents_added_to_a_new_folder_are_undone_before_the_folder(client, library, places):
    client.post("/api/folders", json={"path": "Werkstatt"})
    upload(client, "Werkstatt/a.txt")

    assert undo(client).json()["kind"] == "add"
    assert (places(), library.list_folders()) == ({}, ["Werkstatt"])
    assert undo(client).json()["kind"] == "create"
    assert library.list_folders() == []


def test_a_folder_stays_while_something_else_is_in_it(client, library, add, places):
    doc = add("a.txt")
    moved = client.patch(f"/api/documents/{doc.id}", json={"folder": "Neu"}).json()["undo_id"]
    upload(client, "Neu/b.txt")

    undo(client, moved)

    assert (places(), library.list_folders()) == ({"a.txt": "", "b.txt": "Neu"}, ["Neu"])


def test_undoing_an_upload_moves_it_to_the_trash_with_its_new_folders(client, library, places):
    library.create_folder("Auto")
    added = upload(client, "Auto/a.txt", "Auto/Golf/b.txt", "c.txt")

    done = undo(client, added["undo_id"]).json()

    assert (done["kind"], done["count"]) == ("add", 3)
    assert (places(), library.list_folders()) == ({}, ["Auto"])
    [item] = client.get("/api/trash").json()
    assert (item["kind"], item["documents"]) == ("documents", 3)
    client.post(f"/api/trash/{item['id']}/restore")
    assert places() == {"a.txt": "Auto", "b.txt": "Auto/Golf", "c.txt": ""}


def test_an_upload_sent_in_several_parts_is_one_step(client, places):
    upload(client, "Auto/a.txt", batch="x1")
    upload(client, "Auto/b.txt", batch="x1")
    upload(client, "c.txt", batch="x2")

    assert undo(client).json()["name"] == "c.txt"
    assert undo(client).json()["count"] == 2
    assert places() == {}
    assert undo(client).status_code == 404


def test_files_that_were_already_there_are_not_part_of_the_upload(client, places):
    upload(client, "a.txt")
    again = upload(client, "a.txt")

    assert again["results"][0]["duplicate"] is True and again["undo_id"] is None


def test_adding_one_file_of_an_undone_upload_again_keeps_the_rest_in_the_trash(client, places):
    upload(client, "a.txt", "b.txt")
    undo(client)

    upload(client, "a.txt")
    assert [i["documents"] for i in client.get("/api/trash").json()] == [1]
    upload(client, "b.txt")
    assert client.get("/api/trash").json() == []
    assert sorted(places()) == ["a.txt", "b.txt"]


def test_steps_that_no_longer_apply_are_skipped(client, add, places):
    a, b = add("a.txt"), add("b.txt")
    client.patch(f"/api/documents/{a.id}", json={"folder": "Auto"})
    client.delete(f"/api/documents/{b.id}")
    client.delete("/api/trash")  # b is gone for good: nothing left to undo there

    assert undo(client).json()["name"] == "a.txt"
    assert places() == {"a.txt": ""}


def test_deleted_conversations_are_undone_too(client, library, embedder):
    save_chat(library, embedder)
    save_chat(library, embedder, "Öl?", "5W-30")
    client.delete("/api/conversations")

    done = undo(client).json()

    assert (done["kind"], done["name"], done["count"], done["of"]) == ("delete", "", 2, "conversations")
    assert len(client.get("/api/conversations").json()["conversations"]) == 2


def test_undo_still_works_after_a_restart(tmp_path, embedder):
    from fundus.library import Library

    def open_library():
        return Library(tmp_path / "f.db", embedder_name=embedder.name, dim=embedder.dim)

    lib = open_library()
    doc = lib.add_document("a.pdf", "pdf", "x", 1, "x.pdf", "Auto")
    lib.move_document(doc.id, "Haus")
    lib.trash_document(doc.id)
    lib.close()

    lib = open_library()
    assert [lib.undo()["kind"] for _ in range(2)] == ["delete", "move"]
    assert (lib.get_document(doc.id).folder, lib.undo()) == ("Auto", None)
    lib.close()


def test_old_steps_never_touch_a_newer_document_with_the_same_number(client, add, places):
    old = add("alt.txt")
    client.patch(f"/api/documents/{old.id}", json={"folder": "Auto"})
    client.delete(f"/api/documents/{old.id}")
    client.delete("/api/trash")
    new = add("neu.txt", "Auto")
    assert new.id == old.id  # SQLite hands out the number again
    newest = client.delete(f"/api/documents/{new.id}").json()["undo_id"]
    undo(client, newest)

    assert undo(client).status_code == 404
    assert places() == {"neu.txt": "Auto"}


def test_emptying_the_trash_leaves_no_names_behind(client, library, add):
    doc = add("Geheim.txt", "Privat")
    add("bleibt.txt", "Auto")
    client.patch(f"/api/documents/{doc.id}", json={"folder": "Privat/Akte"})
    client.post("/api/folders/move", json={"path": "Privat", "to": "Tagebuch"})
    client.post("/api/folders/move", json={"path": "Auto", "to": "Wagen"})
    client.delete("/api/folders", params={"path": "Tagebuch"})

    client.delete("/api/trash")

    kept = str([tuple(r) for r in library._db().execute("select * from undo_steps")])
    assert "Wagen" in kept
    assert not [word for word in ("Geheim", "Privat", "Akte", "Tagebuch") if word in kept]
    assert undo(client).json()["name"] == "Auto"


# -- redo ------------------------------------------------------------------------------------------


def redo(client):
    return client.post("/api/redo")


def test_redo_repeats_every_kind_of_change(client, library, add, places):
    doc = add("a.txt", "Auto")
    client.patch(f"/api/documents/{doc.id}", json={"folder": "Haus"})
    client.post("/api/folders/move", json={"path": "Haus", "to": "Heim"})
    client.post("/api/folders", json={"path": "Neu"})
    upload(client, "Neu/b.txt", "Neu/Tief/c.txt")
    trash_id = client.delete("/api/folders", params={"path": "Heim"}).json()["trash_id"]
    client.post(f"/api/trash/{trash_id}/restore")

    def state():
        return (
            places(),
            library.list_folders(),
            [i["name"] for i in library.list_trash() if i["kind"] != "documents"],
        )

    states = [state()]
    while undo(client).status_code == 200:
        states.append(state())
    assert len(states) == 7 and states[-1] == ({"a.txt": "Auto"}, ["Auto"], [])

    again = [state()]
    done = []
    while (response := redo(client)).status_code == 200:
        again.append(state())
        done.append((response.json()["kind"], response.json()["name"], response.json()["folder"]))
    assert again == states[::-1]
    assert done[:3] == [("move", "a.txt", "Haus"), ("rename", "Heim", ""), ("create", "Neu", "")]
    assert [d[0] for d in done[3:]] == ["add", "delete", "restore"]
    while undo(client).status_code == 200:  # and all the way back once more
        pass
    assert state() == states[-1]


def test_a_new_change_ends_redo(client, add):
    a, b = add("a.txt"), add("b.txt")
    client.delete(f"/api/documents/{a.id}")
    undo(client)
    client.delete(f"/api/documents/{b.id}")

    assert redo(client).status_code == 404


def test_redo_never_brings_back_what_was_deleted_for_good(client, places):
    upload(client, "a.txt")
    undo(client)
    client.delete("/api/trash")

    assert redo(client).status_code == 404
    assert places() == {}


def test_undoing_an_upload_that_took_a_file_out_of_the_trash_puts_it_back_there(client, add, places):
    doc = add("a.txt", "Auto", text="Inhalt von Haus/a.txt")
    client.delete(f"/api/documents/{doc.id}")
    upload(client, "Haus/a.txt")
    assert places() == {"a.txt": "Haus"}

    undo(client)
    assert [(i["name"], i["folder"]) for i in client.get("/api/trash").json()] == [("a.txt", "Auto")]
    undo(client)
    assert (places(), client.get("/api/trash").json()) == ({"a.txt": "Auto"}, [])


@pytest.mark.parametrize("seed", range(12))
def test_any_sequence_of_changes_can_be_undone_and_redone(client, library, places, seed):
    import random

    rng = random.Random(seed)
    tops, subs = ["A", "B", "a", "A B"], ["", "/x", "/y", "/x/z"]

    def place():
        return rng.choice(tops) + rng.choice(subs)

    def change(step):
        documents, folders, trash = library.list_documents(), library.list_folders(), library.list_trash()
        action = rng.choice(
            ["add", "create", "move", "move", "folder", "folder", "delete", "drop", "restore"]
        )
        if action == "add":
            upload(client, *(f"{place()}/{step}-{n}.txt" for n in range(rng.randint(1, 3))))
        elif action == "create":
            client.post("/api/folders", json={"path": place()})
        elif action == "move" and documents:
            client.patch(
                f"/api/documents/{rng.choice(documents).id}", json={"folder": rng.choice(["", place()])}
            )
        elif action == "folder" and folders:
            client.post("/api/folders/move", json={"path": rng.choice(folders), "to": place()})
        elif action == "delete" and documents:
            client.delete(f"/api/documents/{rng.choice(documents).id}")
        elif action == "drop" and folders:
            client.delete("/api/folders", params={"path": rng.choice(folders)})
        elif action == "restore" and trash:
            client.post(f"/api/trash/{rng.choice(trash)['id']}/restore")

    def state():
        return places(), library.list_folders()

    def steps():
        return library._db().execute("select count(*) from undo_steps where undone is null").fetchone()[0]

    states = [state()]
    for step in range(40):
        before = steps()
        change(step)
        if steps() > before:
            states.append(state())

    assert len(states) > 15
    for _ in range(2):  # all the way back and forth, twice
        for expected in states[-2::-1]:
            assert undo(client).status_code == 200
            assert state() == expected
        assert undo(client).status_code == 404
        for expected in states[1:]:
            assert redo(client).status_code == 200
            assert state() == expected
        assert redo(client).status_code == 404
