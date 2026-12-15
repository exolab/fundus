import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { Doc, Settings } from "../lib/types";
import { PictureBanner } from "./PictureBanner";

const doc = (id: number, pictures: number): Doc => ({
  id, filename: `d${id}.pdf`, folder: "", kind: "pdf", size: 1, pages: 1, status: "ready", progress: 1, error: null,
  chunks: 1, added_at: "", pictures, pictures_status: "pending", pictures_done: 0, pictures_error: null, pictures_cost_usd: null, error_detail: null,
});

const settings = (hasKey: boolean): Settings => ({
  provider: hasKey ? "anthropic" : null, model: null, language: "de",
  has_key: { anthropic: hasKey, openai: false },
  default_models: { anthropic: "claude-opus-5-5", openai: "gpt-5-mini" },
  answer_depth: "normal", describe_pictures: "ask", picture_model: null, monthly_limit_usd: null,
});

function setup(hasKey: boolean) {
  const api = {
    pictureEstimate: vi.fn(async () => ({ pictures: 14, cost_usd: 0.21, model: "claude-opus-5-5", provider: "anthropic" })),
    // the backend counts queued documents, not pictures
    describePictures: vi.fn(async () => ({ queued: 2 })),
    skipPictures: vi.fn(async () => undefined),
  };
  const props = { onSettings: vi.fn(), onChanged: vi.fn(), notify: vi.fn() };
  render(
    <I18nProvider lang="de">
      <PictureBanner docs={[doc(1, 4), doc(2, 10)]} settings={settings(hasKey)} api={api} {...props} />
    </I18nProvider>,
  );
  return { api, ...props };
}

describe("PictureBanner", () => {
  it("asks with the estimated cost and where the pictures go", async () => {
    const { api } = setup(true);
    expect(screen.getByText(/2 Dokumente enthalten 14 Bilder\./)).toBeInTheDocument();
    expect(await screen.findByText(/Ca\. 0,21\s\$ mit Claude Opus 5\.5 · Die Bilder werden dazu an Anthropic geschickt\./)).toBeInTheDocument();
    expect(api.pictureEstimate).toHaveBeenCalledWith([1, 2]);
  });

  it("describes or skips exactly the pending documents", async () => {
    const { api, onChanged, notify } = setup(true);
    fireEvent.click(screen.getByRole("button", { name: "Beschreiben" }));
    await waitFor(() => expect(api.describePictures).toHaveBeenCalledWith([1, 2]));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    // the progress line shows that pictures are being described; no extra notice
    expect(notify).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Nicht jetzt" }));
    await waitFor(() => expect(api.skipPictures).toHaveBeenCalledWith([1, 2]));
  });

  it("leads to Settings to make it automatic", () => {
    const { onSettings } = setup(true);
    fireEvent.click(screen.getByRole("button", { name: "Immer so machen …" }));
    expect(onSettings).toHaveBeenCalled();
  });

  it("explains that a key is needed when no AI service is connected", () => {
    const { api, onSettings } = setup(false);
    expect(screen.getByText(/Mit einem KI-Dienst könntest du auch nach Bildinhalten suchen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Beschreiben" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Einstellungen öffnen" }));
    expect(onSettings).toHaveBeenCalled();
    expect(api.pictureEstimate).not.toHaveBeenCalled();
  });
});
