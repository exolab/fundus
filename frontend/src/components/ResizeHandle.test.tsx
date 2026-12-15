import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { ResizeHandle } from "./ResizeHandle";

function setup(value = 300) {
  const props = { value, min: 220, max: 560, onChange: vi.fn(), onCommit: vi.fn(), onReset: vi.fn() };
  render(
    <I18nProvider lang="de">
      <ResizeHandle {...props} />
    </I18nProvider>,
  );
  return props;
}

describe("ResizeHandle", () => {
  it("is a focusable vertical separator with its value", () => {
    setup();
    const handle = screen.getByRole("separator", { name: "Breite der Seitenleiste" });
    expect(handle).toHaveAttribute("aria-orientation", "vertical");
    expect(handle).toHaveAttribute("aria-valuenow", "300");
    expect(handle).toHaveAttribute("aria-valuemin", "220");
    expect(handle).toHaveAttribute("aria-valuemax", "560");
    expect(handle).toHaveAttribute("tabindex", "0");
  });

  it("changes width by 16 px with the arrow keys and saves it", () => {
    const props = setup();
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });
    expect(props.onChange).toHaveBeenCalledWith(316);
    expect(props.onCommit).toHaveBeenCalledWith(316);
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowLeft" });
    expect(props.onChange).toHaveBeenLastCalledWith(284);
  });

  it("resets on double-click", () => {
    const props = setup();
    fireEvent.doubleClick(screen.getByRole("separator"));
    expect(props.onReset).toHaveBeenCalled();
  });

  it("follows the pointer while dragging and saves on release", () => {
    const props = setup(300);
    const handle = screen.getByRole("separator");
    fireEvent.pointerDown(handle, { clientX: 300, pointerId: 1, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 360, pointerId: 1 });
    expect(props.onChange).toHaveBeenLastCalledWith(360);
    fireEvent.pointerUp(handle, { clientX: 360, pointerId: 1 });
    expect(props.onCommit).toHaveBeenCalledWith(360);
  });
});
