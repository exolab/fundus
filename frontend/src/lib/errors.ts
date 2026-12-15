import { ApiError } from "./api";
import type { T } from "./i18n";
import type { AskErrorCode } from "./types";

export const ASK_ERROR_CODES: AskErrorCode[] = [
  "no_provider",
  "no_key",
  "auth",
  "model",
  "rate_limit",
  "network",
  "refusal",
  "budget",
  "provider",
];

const known = (code: unknown): code is AskErrorCode => ASK_ERROR_CODES.includes(code as AskErrorCode);

/** Codes for which the fix is in Settings. */
export const SETTINGS_ERROR_CODES = new Set<AskErrorCode>(["no_provider", "no_key", "auth", "model", "budget"]);

export function askErrorMessage(code: unknown, t: T): string {
  return t(`chat.error.${known(code) ? code : "provider"}`);
}

/** Message for a failed key check. The provider's technical message is deliberately never shown. */
export function keyErrorMessage(code: unknown, t: T): string {
  return t(`settings.key.error.${known(code) ? code : "provider"}`);
}

/** Error code for a failure while starting or reading an answer stream. */
export function askErrorCode(e: unknown): AskErrorCode {
  if (e instanceof ApiError) {
    if (known(e.code)) return e.code;
    return e.status === 0 ? "network" : "provider";
  }
  // A stream that breaks off mid-answer surfaces as a TypeError from fetch/reader.
  return "network";
}
