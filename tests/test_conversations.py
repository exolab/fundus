from fundus.costs import make_usage
from fundus.library import Library

SOURCES = [
    {"n": 1, "chunk_id": 7, "document_id": 1, "filename": "Golf.pdf", "page": 212, "text": "Radmuttern lösen"}
]


def save(library, embedder, question, answer, conversation_id=None, usage=None):
    return library.save_exchange(
        conversation_id,
        question,
        answer,
        sources=SOURCES,
        usage=usage,
        vectors=embedder.embed_passages([question, answer]),
    )


def test_first_exchange_starts_a_conversation(library, embedder):
    usage = make_usage("claude-opus-5-5", 5200, 640)

    conversation_id, title = save(
        library, embedder, "Wie wechsle ich den Reifen?", "Radmuttern lösen [1].", usage=usage
    )

    conversation = library.get_conversation(conversation_id)
    assert title == "Wie wechsle ich den Reifen?"
    assert conversation["title"] == title
    assert [(m["role"], m["content"]) for m in conversation["messages"]] == [
        ("user", "Wie wechsle ich den Reifen?"),
        ("assistant", "Radmuttern lösen [1]."),
    ]
    assistant = conversation["messages"][1]
    assert assistant["sources"] == SOURCES
    assert assistant["usage"]["cost_usd"] == usage.cost_usd
    assert conversation["messages"][0]["sources"] is None and conversation["messages"][0]["usage"] is None


def test_follow_up_continues_the_same_conversation(library, embedder):
    conversation_id, _ = save(library, embedder, "Wie wechsle ich den Reifen?", "Erst Muttern lösen.")

    same, title = save(
        library, embedder, "Und dann?", "Wagenheber ansetzen.", conversation_id=conversation_id
    )

    assert same == conversation_id
    assert title == "Wie wechsle ich den Reifen?"
    assert library.conversation_history(conversation_id) == [
        {"role": "user", "content": "Wie wechsle ich den Reifen?"},
        {"role": "assistant", "content": "Erst Muttern lösen."},
        {"role": "user", "content": "Und dann?"},
        {"role": "assistant", "content": "Wagenheber ansetzen."},
    ]


def test_long_questions_get_a_short_title(library, embedder):
    question = (
        "Welche Reifengröße und welcher Luftdruck sind für den Golf im Winter "
        "mit voller Beladung vorgeschrieben?"
    )

    _, title = save(library, embedder, question, "205/55 R16, 2,7 bar.")

    assert len(title) <= 61
    assert title.endswith("…")
    assert question.startswith(title[:-1].rstrip())


def test_conversations_are_listed_newest_first_with_a_snippet(library, embedder):
    first, _ = save(library, embedder, "Reifen?", "Radmuttern lösen.")
    second, _ = save(library, embedder, "Öl?", "5W-30, 4,3 Liter.")

    listed = library.list_conversations(limit=10)

    assert [c["id"] for c in listed] == [second, first]
    assert listed[0]["messages"] == 2
    assert listed[0]["snippet"] == "5W-30, 4,3 Liter."


def test_search_finds_conversations_by_words_in_questions_or_answers(library, embedder):
    tire, _ = save(library, embedder, "Wie wechsle ich den Reifen?", "Zuerst die Radmuttern lösen.")
    save(library, embedder, "Welches Öl?", "5W-30.")
    save(library, embedder, "Radmuttern?", "120 Nm.", conversation_id=tire)

    found = library.search_conversations("Radmuttern", embedder.embed_query("Radmuttern"), limit=10)

    assert [c["id"] for c in found] == [tire]
    assert "Radmuttern" in found[0]["snippet"]


def test_deleting_conversations(library, embedder):
    keep, _ = save(library, embedder, "Öl?", "5W-30.")
    drop, _ = save(library, embedder, "Reifen?", "Radmuttern lösen.")

    library.delete_conversation(drop)

    assert library.get_conversation(drop) is None
    assert library.search_conversations("Radmuttern", embedder.embed_query("Radmuttern"), limit=5) == []
    library.delete_all_conversations()
    assert library.list_conversations(limit=5) == []
    assert library.get_conversation(keep) is None


def test_messages_are_reindexed_after_the_embedding_model_changes(tmp_path, embedder):
    lib = Library(tmp_path / "f.db", embedder_name="old", dim=embedder.dim)
    conversation_id, _ = save(lib, embedder, "Reifen?", "Radmuttern lösen.")
    lib.close()

    lib = Library(tmp_path / "f.db", embedder_name="new", dim=embedder.dim)
    assert lib.reembed_messages(embedder) == 2

    found = lib.search_conversations("zzz", embedder.embed_query("Radmuttern lösen"), limit=5)
    assert [c["id"] for c in found] == [conversation_id]
    assert lib.reembed_messages(embedder) == 0
    lib.close()
