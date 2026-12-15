import { ApiError } from "./api";
import { askErrorCode, askErrorMessage, keyErrorMessage, ASK_ERROR_CODES } from "./errors";
import { createT } from "./i18n";

describe("askErrorMessage / keyErrorMessage", () => {
  it("has a localized message for every ask error code in both languages", () => {
    for (const t of [createT("de"), createT("en")]) {
      for (const code of ASK_ERROR_CODES) {
        expect(askErrorMessage(code, t)).not.toMatch(/^chat\.error\./);
        expect(keyErrorMessage(code, t)).not.toMatch(/^settings\.key\.error\./);
      }
    }
  });

  it("falls back to the generic provider message for unknown codes", () => {
    const t = createT("en");
    expect(askErrorMessage("nonsense", t)).toBe(askErrorMessage("provider", t));
    expect(keyErrorMessage(undefined, t)).toBe(keyErrorMessage("provider", t));
  });

  it("never shows the technical message", () => {
    const t = createT("en");
    expect(keyErrorMessage("auth", t)).not.toContain("x-api-key");
  });
});

describe("askErrorCode", () => {
  it("maps request failures to ask error codes", () => {
    expect(askErrorCode(new ApiError(0, "network", "network"))).toBe("network");
    expect(askErrorCode(new ApiError(400, "x", "no_key"))).toBe("no_key");
    expect(askErrorCode(new ApiError(500, "boom"))).toBe("provider");
    expect(askErrorCode(new TypeError("stream broke"))).toBe("network");
  });
});

describe("budget", () => {
  it("explains the monthly limit and sends the user to Settings", async () => {
    const { SETTINGS_ERROR_CODES } = await import("./errors");
    expect(ASK_ERROR_CODES).toContain("budget");
    expect(SETTINGS_ERROR_CODES.has("budget")).toBe(true);
    expect(askErrorMessage("budget", createT("de"))).toMatch(/Monatslimit/);
    expect(askErrorMessage("budget", createT("en"))).toMatch(/monthly limit/);
  });
});
