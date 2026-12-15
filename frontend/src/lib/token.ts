const STORAGE_KEY = "fundus.token";

export function extractToken(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const token = params.get("token");
  return token ? token : null;
}

/** Reads the per-launch token from the URL fragment (once), remembers it for reloads, and removes it from the address. */
export function initToken(): string | null {
  const fresh = extractToken(window.location.hash);
  if (fresh) {
    sessionStorage.setItem(STORAGE_KEY, fresh);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return fresh;
  }
  return sessionStorage.getItem(STORAGE_KEY);
}

export function withToken(url: string, token: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}
