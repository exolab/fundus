import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { ChatTurn } from "../lib/types";
import { Chat } from "./Chat";

const source = {
  chunk_id: 1, document_id: 9, filename: "Handbuch.pdf", kind: "pdf" as const, page: 3, location: "",
  snippet: "Radmuttern lösen", text: "t", score: 1, origin: "picture" as const, n: 1,
};
const uncited = { ...source, n: 2, chunk_id: 2, document_id: 10, filename: "Nicht zitiert.pdf", page: 7, origin: "text" as const };

const turns: ChatTurn[] = [
  { id: 1, question: "Wie wechsle ich Reifen?", answer: "So [1].", sources: [source, uncited], status: "done",
    usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0.028, estimated: true, model: "m" } },
  { id: 2, question: "Noch was?", answer: "", sources: [], status: "error", error: "budget" },
];

function renderChat(conversationId: number | null) {
  const props = {
    turns,
    title: "Reifen wechseln",
    conversationId,
    busy: false,
    onSend: vi.fn(),
    onStop: vi.fn(),
    onOpenSource: vi.fn(),
    onNew: vi.fn(),
    onSettings: vi.fn(),
    onExport: vi.fn(),
  };
  render(
    <I18nProvider lang="de">
      <Chat {...props} />
    </I18nProvider>,
  );
  return props;
}

describe("Chat", () => {
  it("shows what an answer cost", () => {
    renderChat(5);
    expect(screen.getByText("Diese Antwort hat ca. 2,8 Cent gekostet")).toBeInTheDocument();
  });

  it("offers saving an answer and the whole conversation as PDF once saved", () => {
    const props = renderChat(5);
    fireEvent.click(screen.getByRole("button", { name: "Als PDF speichern" }));
    expect(props.onExport).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Gespräch als PDF speichern" }));
    expect(props.onExport).toHaveBeenCalledWith(null);
  });

  it("hides PDF export for conversations that were not saved", () => {
    renderChat(null);
    expect(screen.queryByRole("button", { name: /als PDF speichern/i })).toBeNull();
  });

  it("explains the monthly limit with a way to Settings", () => {
    const props = renderChat(5);
    expect(screen.getByText(/Monatslimit/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen öffnen" }));
    expect(props.onSettings).toHaveBeenCalled();
  });

  it("has a box at the bottom for follow-up questions", () => {
    const props = renderChat(5);
    fireEvent.change(screen.getByRole("textbox", { name: "Frage stellen …" }), { target: { value: "Und dann?" } });
    fireEvent.click(screen.getByRole("button", { name: "Senden" }));
    expect(props.onSend).toHaveBeenCalledWith("Und dann?");
  });

  it("sums up the cited sources in one quiet line, details on request", () => {
    const props = renderChat(5);
    const line = screen.getByText("Quellen:").parentElement!;
    expect(line).toHaveTextContent("Handbuch.pdf");
    expect(line).toHaveTextContent("S. 3");
    expect(screen.queryByText("KI-Bildbeschreibung")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Seite 3 von Handbuch.pdf öffnen" }));
    expect(props.onOpenSource).toHaveBeenCalledWith(expect.objectContaining({ n: 1 }), "Wie wechsle ich Reifen?");
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("KI-Bildbeschreibung")).toBeInTheDocument();
    expect(screen.getByText("Radmuttern lösen")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Details ausblenden" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("Chat — stopped answer", () => {
  it("keeps what was written and says it was stopped, without cost or PDF", () => {
    const stopped: ChatTurn[] = [{ id: 9, question: "Lange Frage?", answer: "Erster Teil", sources: [], status: "stopped" }];
    render(
      <I18nProvider lang="de">
        <Chat turns={stopped} title={null} conversationId={null} busy={false} onSend={vi.fn()} onStop={vi.fn()}
          onOpenSource={vi.fn()} onNew={vi.fn()} onSettings={vi.fn()} onExport={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByText("Erster Teil")).toBeInTheDocument();
    expect(screen.getByText("Angehalten.")).toBeInTheDocument();
    expect(screen.queryByText(/gekostet/)).toBeNull();
  });
});

describe("Chat — only cited sources", () => {
  const base = { title: null, conversationId: 5, busy: false, onSend: vi.fn(), onStop: vi.fn(), onOpenSource: vi.fn(), onNew: vi.fn(), onSettings: vi.fn(), onExport: vi.fn() };

  it("leaves out passages the answer does not cite", () => {
    render(
      <I18nProvider lang="de">
        <Chat {...base} turns={turns} />
      </I18nProvider>,
    );
    expect(screen.queryByText(/Nicht zitiert\.pdf/)).toBeNull();
  });

  it("says quietly when an answer cites nothing", () => {
    const none: ChatTurn[] = [{ id: 3, question: "Hallo?", answer: "Dazu steht nichts in deinen Dokumenten.", sources: [source], status: "done" }];
    render(
      <I18nProvider lang="de">
        <Chat {...base} turns={none} />
      </I18nProvider>,
    );
    expect(screen.getByText("Keine Quelle zitiert.")).toBeInTheDocument();
    expect(screen.queryByText("Quellen:")).toBeNull();
  });
});
