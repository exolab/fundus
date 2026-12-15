import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { SearchResults } from "./SearchResults";
import type { Hit } from "../lib/types";

const hit = (over: Partial<Hit> = {}): Hit => ({
  chunk_id: 1,
  document_id: 7,
  filename: "Betriebsanleitung.pdf",
  kind: "pdf",
  page: 212,
  location: "Räder",
  snippet: "Zum Reifenwechsel zuerst die Radmuttern lösen.",
  text: "Zum Reifenwechsel zuerst die Radmuttern lösen.",
  score: 1,
  origin: "text",
  ...over,
});

function renderResults(hits: Hit[], query: string, onOpen = vi.fn()) {
  render(
    <I18nProvider lang="de">
      <SearchResults hits={hits} query={query} onOpen={onOpen} />
    </I18nProvider>,
  );
  return onOpen;
}

describe("SearchResults", () => {
  it("shows file name, composed location label and highlighted query words", () => {
    renderResults([hit()], "reifen radmuttern");
    expect(screen.getByText("Betriebsanleitung.pdf")).toBeInTheDocument();
    expect(screen.getByText("Seite 212 · Räder")).toBeInTheDocument();
    const marks = Array.from(document.querySelectorAll("mark")).map((m) => m.textContent);
    expect(marks).toEqual(["Reifen", "Radmuttern"]);
    expect(screen.getByText("An 1 Stelle gefunden")).toBeInTheDocument();
  });

  it("renders markup in document text as plain text", () => {
    renderResults([hit({ snippet: '<script>alert("x")</script> <b>Reifen</b>' })], "reifen");
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("b")).toBeNull();
    expect(screen.getByText(/<script>alert\("x"\)<\/script>/)).toBeInTheDocument();
    expect(document.querySelector("mark")?.textContent).toBe("Reifen");
  });

  it("opens the hit when clicked", () => {
    const h = hit();
    const onOpen = renderResults([h], "reifen");
    fireEvent.click(screen.getByRole("button", { name: /Betriebsanleitung\.pdf/ }));
    expect(onOpen).toHaveBeenCalledWith(h);
  });

  it("tags AI picture descriptions", () => {
    renderResults([hit({ origin: "picture" })], "reifen");
    expect(screen.getByText("KI-Bildbeschreibung")).toBeInTheDocument();
  });

  it("explains when nothing was found", () => {
    renderResults([], "Vergaser");
    expect(screen.getByText(/Nichts gefunden für „Vergaser“/)).toBeInTheDocument();
  });
});
