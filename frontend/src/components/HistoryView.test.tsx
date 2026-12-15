import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { ConversationSummary } from "../lib/types";
import { HistoryView } from "./HistoryView";

const conv = (id: number, title: string): ConversationSummary => ({
  id, title, updated_at: new Date().toISOString(), messages: 4, snippet: `Snippet ${title}`,
});

function setup(list: ConversationSummary[]) {
  const api = {
    conversations: vi.fn(async (q: string) => (q ? list.filter((c) => c.title.includes(q)) : list)),
    deleteConversation: vi.fn(async () => undefined),
    deleteAllConversations: vi.fn(async () => undefined),
  };
  const onOpen = vi.fn();
  const onDeleted = vi.fn();
  render(
    <I18nProvider lang="de">
      <HistoryView api={api} onOpen={onOpen} onDeleted={onDeleted} />
    </I18nProvider>,
  );
  return { api, onOpen, onDeleted };
}

describe("HistoryView", () => {
  it("lists conversations with title, snippet and question count, and opens one", async () => {
    const { onOpen } = setup([conv(1, "Reifen wechseln"), conv(2, "Ölwechsel")]);
    expect(await screen.findByText("Reifen wechseln")).toBeInTheDocument();
    expect(screen.getByText("Snippet Ölwechsel")).toBeInTheDocument();
    expect(screen.getAllByText(/2 Fragen/)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^Ölwechsel/ }));
    expect(onOpen).toHaveBeenCalledWith(2);
  });

  it("searches as the user types", async () => {
    vi.useFakeTimers();
    try {
      const { api } = setup([conv(1, "Reifen wechseln"), conv(2, "Ölwechsel")]);
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Reifen" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(api.conversations).toHaveBeenLastCalledWith("Reifen");
      expect(screen.queryByText("Ölwechsel")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes one conversation only after confirming", async () => {
    const { api, onDeleted } = setup([conv(1, "Reifen wechseln"), conv(2, "Ölwechsel")]);
    await screen.findByText("Reifen wechseln");
    fireEvent.click(screen.getByRole("button", { name: "Gespräch „Reifen wechseln“ löschen" }));
    expect(api.deleteConversation).not.toHaveBeenCalled();
    expect(screen.getByText(/Dieses Gespräch löschen\?/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByText("Reifen wechseln")).toBeNull());
    expect(onDeleted).toHaveBeenCalledWith(1);
  });

  it("deletes all conversations after confirming", async () => {
    const { api, onDeleted } = setup([conv(1, "Reifen wechseln")]);
    await screen.findByText("Reifen wechseln");
    fireEvent.click(screen.getByRole("button", { name: "Alle Gespräche löschen" }));
    expect(screen.getByText(/Alle Gespräche löschen\? Das lässt sich nicht/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Alle Gespräche löschen" }).at(-1)!);
    await waitFor(() => expect(api.deleteAllConversations).toHaveBeenCalled());
    expect(await screen.findByText(/Noch keine Gespräche/)).toBeInTheDocument();
    expect(onDeleted).toHaveBeenCalledWith(null);
  });

  it("explains an empty history", async () => {
    setup([]);
    expect(await screen.findByText(/Noch keine Gespräche/)).toBeInTheDocument();
  });
});
