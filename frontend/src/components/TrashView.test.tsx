import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { TrashItem } from "../lib/types";
import { TrashView } from "./TrashView";

const item = (id: number, name: string, over: Partial<TrashItem> = {}): TrashItem => ({
  id, name, kind: "document", file_kind: "pdf", folder: "", deleted_at: new Date().toISOString(),
  documents: 1, conversations: 0, size: 1000, ...over,
});

function setup(items: TrashItem[]) {
  let current = items;
  const api = {
    trash: vi.fn(async () => current),
    restoreTrash: vi.fn(async (id: number) => void (current = current.filter((i) => i.id !== id))),
    deleteTrash: vi.fn(async (id: number) => void (current = current.filter((i) => i.id !== id))),
    emptyTrash: vi.fn(async () => {
      current = [];
      return { deleted: items.length };
    }),
  };
  const onChanged = vi.fn();
  render(
    <I18nProvider lang="de">
      <TrashView api={api} revision={0} onChanged={onChanged} />
    </I18nProvider>,
  );
  return { api, onChanged };
}

describe("TrashView", () => {
  it("lists what was deleted and where it was", async () => {
    setup([
      item(3, "Auto", { kind: "folder", file_kind: null, documents: 4 }),
      item(2, "Golf.pdf", { folder: "Auto/Golf" }),
      item(1, "", { kind: "conversations", file_kind: null, documents: 0, conversations: 5 }),
    ]);
    expect((await screen.findByText("Auto")).closest("li")).toHaveTextContent("4 Dokumente");
    expect(screen.getByText("Golf.pdf").closest("li")).toHaveTextContent("aus Auto/Golf");
    expect(screen.getByText("5 Gespräche")).toBeInTheDocument();
  });

  it("names an undone upload by its number of documents", async () => {
    setup([item(1, "", { kind: "documents", file_kind: null, documents: 3 })]);
    expect(await screen.findByRole("button", { name: "„3 Dokumente“ wiederherstellen" })).toBeInTheDocument();
  });

  it("puts an item back", async () => {
    const { api, onChanged } = setup([item(1, "Golf.pdf")]);
    fireEvent.click(await screen.findByRole("button", { name: "„Golf.pdf“ wiederherstellen" }));
    await waitFor(() => expect(api.restoreTrash).toHaveBeenCalledWith(1));
    expect(await screen.findByText(/Der Papierkorb ist leer/)).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("deletes one item for good only after confirming", async () => {
    const { api } = setup([item(1, "Golf.pdf"), item(2, "Polo.pdf")]);
    fireEvent.click(await screen.findByRole("button", { name: "„Golf.pdf“ endgültig löschen" }));
    expect(api.deleteTrash).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Das lässt sich nicht rückgängig machen");
    fireEvent.click(within(dialog).getByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(api.deleteTrash).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByText("Golf.pdf")).toBeNull());
    expect(screen.getByText("Polo.pdf")).toBeInTheDocument();
  });

  it("empties the trash only after confirming", async () => {
    const { api } = setup([item(1, "Golf.pdf"), item(2, "Polo.pdf")]);
    fireEvent.click(await screen.findByRole("button", { name: "Papierkorb leeren" }));
    expect(api.emptyTrash).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("2 Einträge");
    fireEvent.click(within(dialog).getByRole("button", { name: "Papierkorb leeren" }));
    await waitFor(() => expect(api.emptyTrash).toHaveBeenCalled());
    expect(await screen.findByText(/Der Papierkorb ist leer/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Papierkorb leeren" })).toBeNull();
  });
});
