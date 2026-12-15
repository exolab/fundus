import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { PictureProgressLine } from "./PictureProgressLine";

const progress = { active: true, done: 41, total: 215, documents: 3, current: "Handbuch_DOMINO.pdf", cost_usd: 0.019 };

function setup(stopping = false) {
  const onStop = vi.fn();
  render(
    <I18nProvider lang="de">
      <PictureProgressLine progress={progress} stopping={stopping} onStop={onStop} />
    </I18nProvider>,
  );
  return onStop;
}

describe("PictureProgressLine", () => {
  it("shows progress, the current file, the cost so far and the queue", () => {
    setup();
    expect(screen.getByText("KI beschreibt Bilder … 41 von 215")).toBeInTheDocument();
    expect(screen.getByText("Handbuch_DOMINO.pdf")).toBeInTheDocument();
    expect(screen.getByText("bisher 1,9 Cent")).toBeInTheDocument();
    expect(screen.getByText("3 Dokumente in der Warteschlange")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "41");
  });

  it("stops on request and shows that it is stopping", () => {
    const onStop = setup();
    fireEvent.click(screen.getByRole("button", { name: "Anhalten" }));
    expect(onStop).toHaveBeenCalled();
  });

  it("disables the button while stopping", () => {
    setup(true);
    expect(screen.getByRole("button", { name: "Wird angehalten …" })).toBeDisabled();
  });
});
