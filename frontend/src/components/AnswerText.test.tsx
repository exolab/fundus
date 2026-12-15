import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../i18n-context";
import { AnswerText } from "./AnswerText";

describe("AnswerText", () => {
  it("turns citations into buttons that report the source number", () => {
    const onCite = vi.fn();
    render(
      <I18nProvider lang="en">
        <AnswerText text={"Loosen the nuts [1][2].\nThen lift the car [3] <img src=x>."} sources={2} onCite={onCite} />
      </I18nProvider>,
    );
    const chips = screen.getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual(["1", "2"]);
    fireEvent.click(screen.getByRole("button", { name: "Show source 2" }));
    expect(onCite).toHaveBeenCalledWith(2);
    expect(screen.getByText(/Then lift the car \[3\] <img src=x>\./)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("AnswerText punctuation", () => {
  it("keeps punctuation right after a citation together with it", () => {
    render(
      <I18nProvider lang="en">
        <AnswerText text={"Lift the car [1]. Done [1], ok"} sources={1} onCite={() => {}} />
      </I18nProvider>,
    );
    const groups = Array.from(document.querySelectorAll(".cites")).map((g) => g.textContent);
    expect(groups).toEqual(["1.", "1,"]);
    expect(document.querySelector(".answer-text")?.textContent).toBe("Lift the car 1. Done 1, ok");
  });
});
