export const DEFAULT_SIDEBAR_WIDTH = 288;
export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 560;
export const SIDEBAR_KEY_STEP = 16;

/** The sidebar may take at most 560 px or half the window, whichever is smaller. */
export function maxSidebarWidth(windowWidth: number): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.floor(windowWidth / 2)));
}

export function clampSidebarWidth(px: number, windowWidth: number): number {
  return Math.round(Math.min(maxSidebarWidth(windowWidth), Math.max(MIN_SIDEBAR_WIDTH, px)));
}

export function effectiveSidebarWidth(stored: number | null | undefined, windowWidth: number): number {
  return clampSidebarWidth(stored ?? DEFAULT_SIDEBAR_WIDTH, windowWidth);
}

/** New width for a key press on the resize handle, or null when the key does nothing. */
export function resizeByKey(current: number, key: string, windowWidth: number): number | null {
  switch (key) {
    case "ArrowLeft":
      return clampSidebarWidth(current - SIDEBAR_KEY_STEP, windowWidth);
    case "ArrowRight":
      return clampSidebarWidth(current + SIDEBAR_KEY_STEP, windowWidth);
    case "Home":
      return MIN_SIDEBAR_WIDTH;
    case "End":
      return maxSidebarWidth(windowWidth);
    default:
      return null;
  }
}
