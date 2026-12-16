import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { Notices } from "./Notices";

describe("Notices", () => {
  it("offers an action such as undo", () => {
    const run = vi.fn();
    render(
      <I18nProvider lang="de">
        <Notices
          notices={[{ id: 1, text: "„a.pdf“ liegt im Papierkorb.", tone: "info", action: { label: "Rückgängig", run } }]}
          onDismiss={vi.fn()}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    expect(run).toHaveBeenCalledTimes(1);
  });
});
