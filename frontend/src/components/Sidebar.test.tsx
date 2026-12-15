import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { Doc } from "../lib/types";
import { Sidebar } from "./Sidebar";

let id = 1;
const doc = (filename: string, folder = "", over: Partial<Doc> = {}): Doc => ({
  id: id++, filename, folder, kind: "pdf", size: 1000, pages: 2, status: "ready", progress: 1, error: null,
  chunks: 1, added_at: "", pictures: 0, pictures_status: "none", pictures_done: 0, pictures_error: null,
  pictures_cost_usd: null, ...over,
});

function setup(docs: Doc[], hasKey = true) {
  const props = {
    docs,
    onAdd: vi.fn(),
    onRemove: vi.fn(async () => {}),
    onRemoveFolder: vi.fn(async () => {}),
    onSettings: vi.fn(),
    pictures: {
      hasKey,
      estimate: vi.fn(async () => ({ pictures: 14, cost_usd: 0.21, model: "claude-opus-5-5", provider: "anthropic" })),
      describe: vi.fn(async () => {}),
    },
  };
  render(
    <I18nProvider lang="de">
      <Sidebar {...props} />
    </I18nProvider>,
  );
  return props;
}

describe("Sidebar folder tree", () => {
  it("shows folders first with a count and status, documents inside after opening", () => {
    setup([
      doc("lose.pdf"),
      doc("Handbuch.pdf", "Auto", { status: "processing", progress: 0.5 }),
      doc("Service.pdf", "Auto/Golf"),
    ]);
    const folder = screen.getByRole("button", { name: /^Auto/ });
    expect(folder).toHaveAttribute("aria-expanded", "false");
    expect(folder).toHaveTextContent("2 Dokumente");
    expect(folder).toHaveTextContent("1 wird gelesen");
    expect(screen.queryByText("Handbuch.pdf")).toBeNull();
    expect(screen.getByText("lose.pdf")).toBeInTheDocument();
    fireEvent.click(folder);
    expect(folder).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Handbuch.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Golf/ })).toBeInTheDocument();
  });

  it("removes a whole folder after confirming with the count", async () => {
    const props = setup([doc("a.pdf", "Auto"), doc("b.pdf", "Auto/Golf")]);
    fireEvent.click(screen.getByRole("button", { name: "Ordner Auto entfernen" }));
    expect(screen.getByText(/Den Ordner „Auto“ und die 2 Dokumente darin/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Entfernen" }));
    await waitFor(() => expect(props.onRemoveFolder).toHaveBeenCalledWith(expect.objectContaining({ path: "Auto", count: 2 })));
  });
});

describe("Sidebar pictures", () => {
  it("shows picture progress and offers describing with the estimated cost", async () => {
    const skipped = doc("Prospekt.pdf", "", { pictures: 14, pictures_status: "skipped" });
    const props = setup([skipped, doc("Katalog.pdf", "", { pictures: 14, pictures_status: "processing", pictures_done: 3 })]);
    expect(screen.getByText("Bilder werden beschrieben … 3/14")).toBeInTheDocument();
    expect(screen.getByText("14 Bilder, nicht beschrieben")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bilder beschreiben" }));
    expect(await screen.findByText(/14 Bilder an Anthropic schicken und beschreiben lassen\?/)).toBeInTheDocument();
    expect(screen.getByText(/Ca\. 0,21\s\$ mit Claude Opus 5\.5/)).toBeInTheDocument();
    expect(props.pictures.estimate).toHaveBeenCalledWith([skipped.id]);
    fireEvent.click(screen.getByRole("button", { name: "Beschreiben" }));
    await waitFor(() => expect(props.pictures.describe).toHaveBeenCalledWith(skipped));
  });

  it("points to Settings when no AI service is connected", async () => {
    const props = setup([doc("Prospekt.pdf", "", { pictures: 2, pictures_status: "skipped" })], false);
    fireEvent.click(screen.getByRole("button", { name: "Bilder beschreiben" }));
    expect(screen.getByText(/hinterlegen Sie zuerst in den Einstellungen einen Schlüssel/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen öffnen" }));
    expect(props.onSettings).toHaveBeenCalled();
    expect(props.pictures.estimate).not.toHaveBeenCalled();
  });
});

describe("Sidebar adding", () => {
  it("offers adding documents and whole folders", () => {
    setup([]);
    expect(screen.getByRole("button", { name: /Dokumente hinzufügen/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ordner hinzufügen/ })).toBeInTheDocument();
    const folderInput = document.querySelector("input[webkitdirectory]");
    expect(folderInput).not.toBeNull();
  });
});
