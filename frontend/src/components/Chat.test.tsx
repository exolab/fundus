import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { ChatTurn } from "../lib/types";
import { Chat } from "./Chat";

const source = {
  chunk_id: 1, document_id: 9, filename: "Handbuch.pdf", kind: "pdf" as const, page: 3, location: "",
  snippet: "s", text: "t", score: 1, origin: "picture" as const, n: 1,
};

const turns: ChatTurn[] = [
  { id: 1, question: "Wie wechsle ich Reifen?", answer: "So [1].", sources: [source], status: "done",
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

  it("tags sources that come from AI picture descriptions", () => {
    renderChat(5);
    expect(screen.getByText("KI-Bildbeschreibung")).toBeInTheDocument();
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
