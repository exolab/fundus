import {
  DEFAULT_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  clampSidebarWidth,
  effectiveSidebarWidth,
  maxSidebarWidth,
  resizeByKey,
} from "./sidebarWidth";

describe("sidebar width", () => {
  it("allows at most 560 px or half the window", () => {
    expect(maxSidebarWidth(1600)).toBe(560);
    expect(maxSidebarWidth(1000)).toBe(500);
    expect(maxSidebarWidth(300)).toBe(MIN_SIDEBAR_WIDTH);
  });

  it("clamps to the allowed range and rounds", () => {
    expect(clampSidebarWidth(100, 1600)).toBe(220);
    expect(clampSidebarWidth(900, 1600)).toBe(560);
    expect(clampSidebarWidth(700, 1000)).toBe(500);
    expect(clampSidebarWidth(333.6, 1600)).toBe(334);
  });

  it("uses the stored width, or the default when none is stored", () => {
    expect(effectiveSidebarWidth(null, 1280)).toBe(DEFAULT_SIDEBAR_WIDTH);
    expect(effectiveSidebarWidth(420, 1280)).toBe(420);
    expect(effectiveSidebarWidth(800, 1000)).toBe(500);
  });

  it("changes by 16 px with the arrow keys and jumps with Home/End", () => {
    expect(resizeByKey(300, "ArrowRight", 1600)).toBe(316);
    expect(resizeByKey(300, "ArrowLeft", 1600)).toBe(284);
    expect(resizeByKey(225, "ArrowLeft", 1600)).toBe(220);
    expect(resizeByKey(300, "Home", 1600)).toBe(220);
    expect(resizeByKey(300, "End", 1600)).toBe(560);
    expect(resizeByKey(300, "Enter", 1600)).toBeNull();
  });
});
