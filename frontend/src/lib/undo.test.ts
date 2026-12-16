import { createT } from "./i18n";
import { isTextField, travelMessage, undoShortcut, type Travelled } from "./undo";

const de = createT("de");
const key = (k: string, mods: Partial<KeyboardEventInit> = {}) => new KeyboardEvent("keydown", { key: k, ...mods });

describe("undoShortcut", () => {
  it("knows the Mac and the Windows keys", () => {
    expect(undoShortcut(key("z", { metaKey: true }), true)).toBe("undo");
    expect(undoShortcut(key("Z", { metaKey: true, shiftKey: true }), true)).toBe("redo");
    expect(undoShortcut(key("z", { ctrlKey: true }), false)).toBe("undo");
    expect(undoShortcut(key("Z", { ctrlKey: true, shiftKey: true }), false)).toBe("redo");
    expect(undoShortcut(key("y", { ctrlKey: true }), false)).toBe("redo");
  });

  it("ignores everything else", () => {
    expect(undoShortcut(key("z"), true)).toBeNull();
    expect(undoShortcut(key("z", { ctrlKey: true }), true)).toBeNull();
    expect(undoShortcut(key("z", { metaKey: true, altKey: true }), true)).toBeNull();
    expect(undoShortcut(key("y", { metaKey: true }), true)).toBeNull();
    expect(undoShortcut(key("a", { ctrlKey: true }), false)).toBeNull();
  });
});

describe("isTextField", () => {
  it("leaves typing alone", () => {
    const input = document.createElement("input");
    const radio = Object.assign(document.createElement("input"), { type: "radio" });
    expect(isTextField(input)).toBe(true);
    expect(isTextField(document.createElement("textarea"))).toBe(true);
    expect(isTextField(radio)).toBe(false);
    expect(isTextField(document.createElement("button"))).toBe(false);
    expect(isTextField(null)).toBe(false);
  });
});

describe("travelMessage", () => {
  const step = (over: Partial<Travelled>): Travelled => ({ kind: "delete", name: "a.pdf", folder: "", count: 1, of: "documents", ...over });

  it("says what came back, went to the trash, moved, or was renamed", () => {
    expect(travelMessage(step({}), "undo", de)).toBe("„a.pdf“ ist wieder da.");
    expect(travelMessage(step({}), "redo", de)).toBe("„a.pdf“ liegt jetzt im Papierkorb.");
    expect(travelMessage(step({ kind: "add" }), "undo", de)).toBe("„a.pdf“ liegt jetzt im Papierkorb.");
    expect(travelMessage(step({ kind: "add" }), "redo", de)).toBe("„a.pdf“ ist wieder da.");
    expect(travelMessage(step({ kind: "restore" }), "undo", de)).toBe("„a.pdf“ liegt jetzt im Papierkorb.");
    expect(travelMessage(step({ kind: "move", folder: "Auto/Golf" }), "undo", de)).toBe("„a.pdf“ liegt wieder in „Golf“.");
    expect(travelMessage(step({ kind: "move" }), "undo", de)).toBe("„a.pdf“ liegt wieder auf der obersten Ebene.");
    expect(travelMessage(step({ kind: "rename", name: "Haus" }), "undo", de)).toBe("Der Ordner heißt wieder „Haus“.");
    expect(travelMessage(step({ kind: "create", name: "Neu" }), "undo", de)).toBe("Der Ordner „Neu“ ist wieder weg.");
    expect(travelMessage(step({ kind: "create", name: "Neu" }), "redo", de)).toBe("„Neu“ ist wieder da.");
  });

  it("counts when it was more than one thing", () => {
    expect(travelMessage(step({ kind: "add", name: "", count: 3 }), "undo", de)).toBe("3 Dokumente liegen jetzt im Papierkorb.");
    expect(travelMessage(step({ kind: "add", name: "", count: 3 }), "redo", de)).toBe("3 Dokumente sind wieder da.");
    expect(travelMessage(step({ name: "", count: 2, of: "conversations" }), "undo", de)).toBe("2 Gespräche sind wieder da.");
    expect(travelMessage(step({ name: "", count: 1, of: "conversations" }), "redo", de)).toBe("1 Gespräch liegt jetzt im Papierkorb.");
  });
});
