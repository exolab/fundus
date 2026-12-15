import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import type { Api } from "../lib/api";
import type { Costs, Doc, Settings } from "../lib/types";
import { SettingsDialog } from "./SettingsDialog";

const settings: Settings = {
  provider: "anthropic", model: null, language: "de",
  has_key: { anthropic: true, openai: false },
  default_models: { anthropic: "claude-opus-5-5", openai: "gpt-5-mini" },
  answer_depth: "normal", describe_pictures: "ask", picture_model: null, monthly_limit_usd: 10,
  default_picture_models: { anthropic: "claude-haiku-5-5", openai: "gpt-5-mini" },
};

const costs: Costs = {
  currency: "USD", this_month_usd: 4.12, total_usd: 9.5, average_answer_usd: 0.028, limit_usd: 10,
  unknown_cost_calls: 2, estimated: false,
  months: [{ month: "2026-12", answers_usd: 3.9, pictures_usd: 0.22, total_usd: 4.12, calls: 150 }],
};

const docWithPictures = { id: 7, pictures: 3 } as Doc;

function setup(over: Partial<Settings> = {}) {
  const current = { ...settings, ...over };
  const api = {
    models: vi.fn(async () => [{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }, { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }]),
    costs: vi.fn(async () => costs),
    pictureEstimate: vi.fn(async () => ({ pictures: 3, cost_usd: 0.045, model: "claude-opus-5-5", provider: "anthropic" })),
    updateSettings: vi.fn(async (patch: object) => ({ ...current, ...patch })),
    saveKey: vi.fn(), removeKey: vi.fn(), settings: vi.fn(async () => current),
  };
  const onChange = vi.fn();
  render(
    <I18nProvider lang="de">
      <SettingsDialog api={api as unknown as Api} settings={current} docs={[docWithPictures]} onChange={onChange} onClose={() => {}} />
    </I18nProvider>,
  );
  return { api, onChange };
}

describe("SettingsDialog — answers", () => {
  it("switches to thorough answers", async () => {
    const { api } = setup();
    expect(screen.getByLabelText(/Normal \(empfohlen\)/)).toBeChecked();
    expect(screen.getByText(/kostet etwa das Doppelte/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Gründlich/));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ answer_depth: "thorough" }));
  });
});

describe("SettingsDialog — pictures", () => {
  it("explains, shows the cost per picture and lets the user choose", async () => {
    const { api } = setup();
    expect(screen.getByLabelText(/Nach dem Hochladen fragen/)).toBeChecked();
    expect(await screen.findByText(/Das kostet etwa 1,5 Cent pro Bild mit Claude Opus 5\.5\./)).toBeInTheDocument();
    expect(api.pictureEstimate).toHaveBeenCalledWith([7]);
    fireEvent.click(screen.getByLabelText(/^Immer/));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ describe_pictures: "always" }));
  });

  it("recommends the small picture model and explains why", async () => {
    const { api } = setup();
    const select = (await screen.findByLabelText("Modell für Bildbeschreibungen")) as HTMLSelectElement;
    expect(select.value).toBe("");
    await waitFor(() => expect(Array.from(select.options).length).toBeGreaterThan(1));
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels[0]).toBe("Empfohlen: Claude Haiku 5.5 (günstig)");
    expect(labels.filter((l) => l?.includes("Haiku"))).toHaveLength(1);
    expect(labels).not.toContain("Wie oben");
    expect(screen.getByText(/braucht es nicht das stärkste Modell/)).toBeInTheDocument();
    expect(screen.getByText(/Vierzigstel/)).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "claude-opus-5-5" } });
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ picture_model: "claude-opus-5-5" }));
  });
});

describe("SettingsDialog — costs", () => {
  it("shows this month, total, average, the limit and the months", async () => {
    setup();
    expect(await screen.findByText(/4,12\s\$ von 10\s\$ diesen Monat/)).toBeInTheDocument();
    expect(screen.getByText("Dezember 2026")).toBeInTheDocument();
    expect(screen.getByText("2,8 Cent")).toBeInTheDocument();
    expect(screen.getByText(/Maßgeblich ist die Rechnung/)).toBeInTheDocument();
    expect(screen.getByText(/Bei 2 Anfragen war der Preis unbekannt/)).toBeInTheDocument();
  });

  it("saves, removes and rejects monthly limits", async () => {
    const { api } = setup();
    const input = (await screen.findByLabelText("Monatslimit in US-Dollar")) as HTMLInputElement;
    expect(input.value).toBe("10");
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Limit speichern" }));
    expect(screen.getByText(/Bitte geben Sie einen Betrag/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "7,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Limit speichern" }));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ monthly_limit_usd: 7.5 }));
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Limit speichern" }));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ monthly_limit_usd: null }));
  });
});
