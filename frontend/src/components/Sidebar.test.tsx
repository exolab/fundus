import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { INTERNAL_DRAG_TYPE } from "../lib/moves";
import type { Doc } from "../lib/types";
import { Sidebar } from "./Sidebar";

let id = 1;
const doc = (filename: string, folder = "", over: Partial<Doc> = {}): Doc => ({
  id: id++, filename, folder, kind: "pdf", size: 1000, pages: 2, status: "ready", progress: 1, error: null,
  chunks: 1, added_at: "", pictures: 0, pictures_status: "none", pictures_done: 0, pictures_error: null,
  pictures_cost_usd: null, error_detail: null, ...over,
});

function setup(docs: Doc[], extra: { hasKey?: boolean; selectedDocId?: number; folders?: string[]; trashCount?: number } = {}) {
  const props = {
    docs,
    folders: extra.folders ?? [],
    onCreateFolder: vi.fn(async () => {}),
    trashCount: extra.trashCount ?? 0,
    trashActive: false,
    onTrash: vi.fn(),
    selectedDocId: extra.selectedDocId ?? null,
    onAdd: vi.fn(),
    onOpenDoc: vi.fn(),
    onRemove: vi.fn(async () => {}),
    onRetry: vi.fn(async () => {}),
    onRemoveFolder: vi.fn(async () => {}),
    onMove: vi.fn(async () => {}),
    onRenameFolder: vi.fn(async () => {}),
    onSettings: vi.fn(),
    pictures: {
      hasKey: extra.hasKey ?? true,
      estimate: vi.fn(async () => ({ pictures: 14, cost_usd: 0.21, model: "claude-opus-5-5", provider: "anthropic" })),
      describe: vi.fn(async () => {}),
    },
  };
  const view = render(
    <I18nProvider lang="de">
      <Sidebar {...props} />
    </I18nProvider>,
  );
  return { props, view };
}

/** A DataTransfer stand-in that remembers what was set. */
function dataTransfer() {
  const data = new Map<string, string>();
  return {
    data,
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    get types() {
      return [...data.keys()];
    },
    effectAllowed: "all",
    dropEffect: "none",
  };
}

const row = (name: RegExp | string) => screen.getByRole("button", { name: typeof name === "string" ? new RegExp(`^${name}`) : name });
const openMenu = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Aktionen für ${name}` }));

beforeEach(() => sessionStorage.clear());

describe("Sidebar tree", () => {
  it("shows folders first as compact rows with a count; documents after opening", () => {
    setup([doc("lose.pdf"), doc("Handbuch.pdf", "Auto"), doc("Service.pdf", "Auto/Golf")]);
    const auto = row("Auto");
    expect(auto).toHaveAttribute("aria-expanded", "false");
    expect(auto).toHaveTextContent("2");
    expect(screen.queryByText("Handbuch.pdf")).toBeNull();
    expect(screen.getByText("lose.pdf")).toBeInTheDocument();
    fireEvent.click(auto);
    expect(auto).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Handbuch.pdf")).toBeInTheDocument();
    expect(row("Golf")).toBeInTheDocument();
  });

  it("does not show file sizes, but shows status only while not ready", () => {
    setup([
      doc("fertig.pdf"),
      doc("lesen.pdf", "", { status: "processing", progress: 0.45 }),
      doc("warten.pdf", "", { status: "queued" }),
      doc("kaputt.pdf", "", { status: "error", error: "encrypted" }),
    ]);
    expect(screen.queryByText(/KB|B$/)).toBeNull();
    expect(row("fertig.pdf")).toHaveTextContent(/^fertig\.pdf$/);
    expect(row("lesen.pdf")).toHaveTextContent("liest … 45 %");
    expect(row("warten.pdf")).toHaveTextContent("wartet");
    expect(screen.getByText(/Mit einem Passwort geschützt/)).toBeInTheDocument();
  });

  it("offers another try when reading went wrong", () => {
    const broken = doc("Ulmia.pdf", "", { status: "error", error: "internal" });
    const { props } = setup([broken]);
    fireEvent.click(screen.getByRole("button", { name: "Ulmia.pdf noch einmal lesen" }));
    expect(props.onRetry).toHaveBeenCalledWith(broken);
  });

  it("offers no retry where it cannot help", () => {
    setup([
      doc("geheim.pdf", "", { status: "error", error: "encrypted" }),
      doc("leer.pdf", "", { status: "error", error: "empty" }),
      doc("link.pdf", "", { status: "error", error: "link", error_detail: "https://shop.example/a.pdf" }),
    ]);
    expect(screen.queryByRole("button", { name: /noch einmal lesen/ })).toBeNull();
  });

  it("shows the address when a file only contains a link", () => {
    setup([doc("router_lift.pdf", "", { status: "error", error: "link", error_detail: "https://shop.example/a.pdf" })]);
    expect(screen.getByText(/nur einen Link/)).toHaveTextContent("https://shop.example/a.pdf");
  });

  it("shows picture progress", () => {
    setup([doc("Katalog.pdf", "", { pictures: 14, pictures_status: "processing", pictures_done: 3 })]);
    expect(row("Katalog.pdf")).toHaveTextContent("Bilder 3/14");
  });

  it("opens a document by clicking it and marks the open one", () => {
    const d = doc("Handbuch.pdf");
    const { props } = setup([d, doc("Andere.pdf")], { selectedDocId: d.id });
    expect(row("Handbuch.pdf")).toHaveAttribute("aria-current", "true");
    expect(row("Andere.pdf")).not.toHaveAttribute("aria-current");
    fireEvent.click(row("Andere.pdf"));
    expect(props.onOpenDoc).toHaveBeenCalledWith(expect.objectContaining({ filename: "Andere.pdf" }));
  });

  it("remembers opened folders for the session", () => {
    const docs = [doc("a.pdf", "Auto")];
    const first = setup(docs);
    fireEvent.click(row("Auto"));
    first.view.unmount();
    setup(docs);
    expect(row("Auto")).toHaveAttribute("aria-expanded", "true");
  });
});

describe("Sidebar folders and trash", () => {
  it("keeps adding a folder from the computer apart from creating one", () => {
    setup([doc("a.pdf")]);
    const add = screen.getByRole("button", { name: "Ganzen Ordner hinzufügen" });
    expect(add).toHaveAttribute("title", expect.stringContaining("von deinem Computer"));
    const heading = screen.getByRole("heading", { name: "Meine Dokumente" });
    expect(heading.parentElement).toContainElement(screen.getByRole("button", { name: "Neuer Ordner" }));
    expect(heading.parentElement).not.toContainElement(add);
  });

  it("creates a folder at the top and lets you name it right away", async () => {
    const { props, view } = setup([doc("a.pdf")], { folders: ["Neuer Ordner"] });
    fireEvent.click(screen.getByRole("button", { name: "Neuer Ordner" }));
    await waitFor(() => expect(props.onCreateFolder).toHaveBeenCalledWith("Neuer Ordner 2"));
    view.rerender(
      <I18nProvider lang="de">
        <Sidebar {...props} folders={["Neuer Ordner", "Neuer Ordner 2"]} />
      </I18nProvider>,
    );
    const input = await screen.findByRole("textbox", { name: "Neuer Name für den Ordner Neuer Ordner 2" });
    fireEvent.change(input, { target: { value: "Werkstatt" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(props.onRenameFolder).toHaveBeenCalledWith(expect.objectContaining({ path: "Neuer Ordner 2" }), "Werkstatt"));
  });

  it("creates a folder inside another one from its menu", async () => {
    const { props } = setup([doc("a.pdf", "Auto")], { folders: ["Auto"] });
    openMenu("Auto");
    fireEvent.click(screen.getByRole("menuitem", { name: "Neuer Ordner" }));
    await waitFor(() => expect(props.onCreateFolder).toHaveBeenCalledWith("Auto/Neuer Ordner"));
    expect(row("Auto")).toHaveAttribute("aria-expanded", "true");
  });

  it("shows an empty folder and says so", () => {
    setup([], { folders: ["Werkstatt"] });
    expect(screen.queryByText(/Noch nichts da/)).toBeNull();
    fireEvent.click(row("Werkstatt"));
    expect(screen.getByText(/Noch leer/)).toBeInTheDocument();
  });

  it("adds documents straight into a folder", () => {
    const { props, view } = setup([], { folders: ["Auto"] });
    openMenu("Auto");
    fireEvent.click(screen.getByRole("menuitem", { name: "Dokumente hier hinzufügen …" }));
    const file = new File(["x"], "Golf.pdf");
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(props.onAdd).toHaveBeenCalledWith([{ file, path: "Auto/Golf.pdf" }]);
    // the next normal upload goes to the top level again
    fireEvent.click(screen.getByRole("button", { name: "Dokumente hinzufügen" }));
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    expect(props.onAdd).toHaveBeenLastCalledWith([{ file, path: "Golf.pdf" }]);
  });

  it("opens the trash and shows how much is in it", () => {
    const { props } = setup([], { trashCount: 3 });
    const trash = screen.getByRole("button", { name: /^Papierkorb/ });
    expect(trash).toHaveTextContent("3");
    fireEvent.click(trash);
    expect(props.onTrash).toHaveBeenCalled();
  });
});

describe("Sidebar actions", () => {
  it("offers move, rename and remove for folders in the ⋯ menu", () => {
    setup([doc("a.pdf", "Auto")]);
    openMenu("Auto");
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      "Dokumente hier hinzufügen …", "Neuer Ordner", "Verschieben …", "Umbenennen", "Löschen",
    ]);
  });

  it("opens the same menu with a right click, and closes it with Escape", () => {
    setup([doc("Handbuch.pdf")]);
    fireEvent.contextMenu(row("Handbuch.pdf"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("deletes a whole folder right away; it can be undone", async () => {
    const { props } = setup([doc("a.pdf", "Auto"), doc("b.pdf", "Auto/Golf")]);
    openMenu("Auto");
    fireEvent.click(screen.getByRole("menuitem", { name: "Löschen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(props.onRemoveFolder).toHaveBeenCalledWith(expect.objectContaining({ path: "Auto", count: 2 })));
  });

  it("deletes a document right away, from the menu or with the Delete key", async () => {
    const { props } = setup([doc("Handbuch.pdf")]);
    openMenu("Handbuch.pdf");
    fireEvent.click(screen.getByRole("menuitem", { name: "Löschen" }));
    await waitFor(() => expect(props.onRemove).toHaveBeenCalledWith(expect.objectContaining({ filename: "Handbuch.pdf" })));
    fireEvent.keyDown(row("Handbuch.pdf"), { key: "Delete" });
    await waitFor(() => expect(props.onRemove).toHaveBeenCalledTimes(2));
  });

  it("describes pictures after showing the estimate", async () => {
    const d = doc("Prospekt.pdf", "", { pictures: 14, pictures_status: "skipped" });
    const { props } = setup([d]);
    openMenu("Prospekt.pdf");
    fireEvent.click(screen.getByRole("menuitem", { name: "Bilder beschreiben" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText(/14 Bilder an Anthropic schicken und beschreiben lassen\?/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Ca\. 0,21\s\$ mit Claude Opus 5\.5/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Beschreiben" }));
    await waitFor(() => expect(props.pictures.describe).toHaveBeenCalledWith(d));
  });

  it("points to Settings for pictures when no AI service is connected", () => {
    const { props } = setup([doc("Prospekt.pdf", "", { pictures: 2, pictures_status: "skipped" })], { hasKey: false });
    openMenu("Prospekt.pdf");
    fireEvent.click(screen.getByRole("menuitem", { name: "Bilder beschreiben" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Einstellungen öffnen" }));
    expect(props.onSettings).toHaveBeenCalled();
    expect(props.pictures.estimate).not.toHaveBeenCalled();
  });
});

describe("Sidebar move dialog", () => {
  it("moves a document into a chosen folder", async () => {
    const d = doc("Rechnung.pdf");
    const { props } = setup([d, doc("x.pdf", "Haus/Bank")]);
    openMenu("Rechnung.pdf");
    fireEvent.click(screen.getByRole("menuitem", { name: "Verschieben …" }));
    const dialog = screen.getByRole("dialog");
    // jsdom would fire change even on a disabled radio, so check the state itself
    expect(within(dialog).getByRole("radio", { name: /Oberste Ebene/ })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Oberste Ebene/ }));
    expect(within(dialog).getByRole("button", { name: "Verschieben" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Bank/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Verschieben" }));
    await waitFor(() => expect(props.onMove).toHaveBeenCalledWith({ type: "doc", id: d.id, folder: "", name: "Rechnung.pdf" }, "Haus/Bank"));
  });

  it("creates a new folder by moving into it", async () => {
    const { props } = setup([doc("Rechnung.pdf"), doc("x.pdf", "Haus")]);
    openMenu("Rechnung.pdf");
    fireEvent.click(screen.getByRole("menuitem", { name: "Verschieben …" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Haus/ }));
    fireEvent.change(within(dialog).getByLabelText(/Neuer Ordner/), { target: { value: "Steuer 2026" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verschieben" }));
    await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(expect.objectContaining({ type: "doc" }), "Haus/Steuer 2026"));
  });

  it("creates a new folder inside the current place", async () => {
    const { props } = setup([doc("Typenschild.png", "Auto")]);
    fireEvent.click(row("Auto"));
    openMenu("Typenschild.png");
    fireEvent.click(screen.getByRole("menuitem", { name: "Verschieben …" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /^Auto/ })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Auto/ }));
    fireEvent.change(within(dialog).getByLabelText(/Neuer Ordner/), { target: { value: "Fotos" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verschieben" }));
    await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(expect.objectContaining({ type: "doc" }), "Auto/Fotos"));
  });

  it("never offers a folder itself or its subfolders as destination", () => {
    setup([doc("a.pdf", "Haus/Bank"), doc("b.pdf", "Haus/Bank/2026"), doc("c.pdf", "Auto")]);
    fireEvent.click(row("Haus"));
    openMenu("Bank");
    fireEvent.click(screen.getByRole("menuitem", { name: "Verschieben …" }));
    const names = within(screen.getByRole("dialog")).getAllByRole("radio").map((r) => r.closest("label")?.textContent);
    expect(names.some((n) => n?.startsWith("Bank"))).toBe(false);
    expect(names.some((n) => n?.startsWith("2026"))).toBe(false);
    expect(names.some((n) => n?.startsWith("Auto"))).toBe(true);
  });
});

describe("Sidebar rename", () => {
  it("renames a folder inline", async () => {
    const { props } = setup([doc("a.pdf", "Rezepte")]);
    openMenu("Rezepte");
    fireEvent.click(screen.getByRole("menuitem", { name: "Umbenennen" }));
    const input = screen.getByRole("textbox", { name: /Neuer Name/ });
    expect(input).toHaveValue("Rezepte");
    fireEvent.change(input, { target: { value: "Kochen" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(props.onRenameFolder).toHaveBeenCalledWith(expect.objectContaining({ path: "Rezepte" }), "Kochen"));
  });

  it("refuses names with a slash and cancels with Escape", () => {
    const { props } = setup([doc("a.pdf", "Rezepte")]);
    openMenu("Rezepte");
    fireEvent.click(screen.getByRole("menuitem", { name: "Umbenennen" }));
    const input = screen.getByRole("textbox", { name: /Neuer Name/ });
    fireEvent.change(input, { target: { value: "a/b" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText(/kein „\/“ enthalten/)).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: /Neuer Name/ })).toBeNull();
    expect(props.onRenameFolder).not.toHaveBeenCalled();
  });
});

describe("Sidebar drag and drop", () => {
  it("moves a dragged document onto a folder, using the custom drag type", async () => {
    const d = doc("Rechnung.pdf");
    const { props } = setup([d, doc("x.pdf", "Haus")]);
    const dt = dataTransfer();
    fireEvent.dragStart(row("Rechnung.pdf"), { dataTransfer: dt });
    expect(dt.types).toEqual([INTERNAL_DRAG_TYPE]);
    const target = row("Haus");
    fireEvent.dragOver(target, { dataTransfer: dt });
    expect(target.closest(".row")).toHaveClass("is-drop-target");
    fireEvent.drop(target, { dataTransfer: dt });
    await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(expect.objectContaining({ type: "doc", id: d.id }), "Haus"));
    expect(target.closest(".row")).not.toHaveClass("is-drop-target");
  });

  it("does not highlight a folder's own subfolder as a target", () => {
    setup([doc("a.pdf", "Haus/Bank")]);
    fireEvent.click(row("Haus"));
    const dt = dataTransfer();
    fireEvent.dragStart(row("Haus"), { dataTransfer: dt });
    fireEvent.dragOver(row("Bank"), { dataTransfer: dt });
    expect(row("Bank").closest(".row")).not.toHaveClass("is-drop-target");
  });

  it("moves to the top level when dropped on the 'Meine Dokumente' header", async () => {
    const { props } = setup([doc("a.pdf", "Haus/Bank")]);
    fireEvent.click(row("Haus"));
    const dt = dataTransfer();
    fireEvent.dragStart(row("Bank"), { dataTransfer: dt });
    const header = screen.getByRole("heading", { name: "Meine Dokumente" });
    fireEvent.dragOver(header, { dataTransfer: dt });
    expect(header.parentElement).toHaveClass("is-drop-target");
    fireEvent.drop(header, { dataTransfer: dt });
    await waitFor(() => expect(props.onMove).toHaveBeenCalledWith(expect.objectContaining({ type: "folder", path: "Haus/Bank" }), ""));
  });
});

describe("Sidebar adding", () => {
  it("offers adding documents and folders, with the file types as a tooltip", () => {
    setup([]);
    const add = screen.getByRole("button", { name: /Dokumente hinzufügen/ });
    expect(add).toHaveAttribute("title", expect.stringContaining("ZIP"));
    expect(screen.getByRole("button", { name: /Ordner hinzufügen/ })).toBeInTheDocument();
    expect(document.querySelector("input[webkitdirectory]")).not.toBeNull();
  });
});

// act is used implicitly by testing-library; keep the import for clarity in async drag tests
void act;
