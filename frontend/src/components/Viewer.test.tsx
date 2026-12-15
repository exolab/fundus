import { render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { Viewer } from "./Viewer";

const hit = {
  chunk_id: 1, document_id: 9, filename: "Alt.docx", kind: "docx" as const, page: null, location: "",
  snippet: "Radmuttern lösen", text: "Radmuttern lösen", score: 1, origin: "text" as const,
};

describe("Viewer", () => {
  it("explains a removed document, still shows the passage and offers no 'open original'", () => {
    render(
      <I18nProvider lang="de">
        <Viewer target={{ hit, query: "Radmuttern" }} removed fileUrl={() => "/x"} onOpenOriginal={() => {}} onClose={() => {}} />
      </I18nProvider>,
    );
    expect(screen.getByText(/Dieses Dokument wurde entfernt/)).toBeInTheDocument();
    expect(screen.getByText("Radmuttern")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Original öffnen" })).toBeNull();
  });
});
