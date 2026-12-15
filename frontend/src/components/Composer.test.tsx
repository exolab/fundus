import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { Composer } from "./Composer";

function setup(busy = false) {
  const props = { busy, onSend: vi.fn(), onStop: vi.fn() };
  const view = render(
    <I18nProvider lang="de">
      <Composer {...props} />
    </I18nProvider>,
  );
  return { props, view, box: screen.getByRole("textbox", { name: "Frage stellen …" }) as HTMLTextAreaElement };
}

describe("Composer", () => {
  it("sends the question with Enter and clears the box", () => {
    const { props, box } = setup();
    expect(box).toHaveAttribute("placeholder", "Frage stellen …");
    fireEvent.change(box, { target: { value: "  Und das Drehmoment?  " } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(props.onSend).toHaveBeenCalledWith("Und das Drehmoment?");
    expect(box.value).toBe("");
  });

  it("keeps Shift+Enter for a new line and ignores Enter while typing with an input method", () => {
    const { props, box } = setup();
    fireEvent.change(box, { target: { value: "Zeile 1" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("sends with the button and ignores empty questions", () => {
    const { props, box } = setup();
    const send = screen.getByRole("button", { name: "Senden" });
    expect(send).toBeDisabled();
    fireEvent.change(box, { target: { value: "Frage" } });
    fireEvent.click(send);
    expect(props.onSend).toHaveBeenCalledWith("Frage");
  });

  it("does not send while an answer is being written, and offers stop", () => {
    const { props, box } = setup(true);
    fireEvent.change(box, { target: { value: "Noch eine Frage" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(props.onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Senden" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Antwort anhalten" }));
    expect(props.onStop).toHaveBeenCalled();
    expect(box.value).toBe("Noch eine Frage");
  });

  it("explains the keys in plain words", () => {
    setup();
    expect(screen.getByText(/Enter sendet/)).toBeInTheDocument();
  });
});
