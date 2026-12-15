import { describe, expect, it } from "vitest";
import { PATHS } from "./Icon";

const ARITY: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/** Arcs whose endpoints are farther apart than the diameter: browsers silently enlarge the radius. */
function overstretchedArcs(d: string): string[] {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/g) ?? [];
  const problems: string[] = [];
  let x = 0, y = 0, startX = 0, startY = 0, cmd = "", i = 0;
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const lower = cmd.toLowerCase();
    const rel = cmd === lower;
    if (lower === "z") { x = startX; y = startY; continue; }
    const p = tokens.slice(i, i + ARITY[lower]).map(Number);
    i += ARITY[lower];
    const end = (ex: number, ey: number) => (rel ? [x + ex, y + ey] : [ex, ey]);
    let nx = x, ny = y;
    if (lower === "m" || lower === "l" || lower === "t") [nx, ny] = end(p[0], p[1]);
    else if (lower === "h") nx = rel ? x + p[0] : p[0];
    else if (lower === "v") ny = rel ? y + p[0] : p[0];
    else if (lower === "c") [nx, ny] = end(p[4], p[5]);
    else if (lower === "s" || lower === "q") [nx, ny] = end(p[2], p[3]);
    else if (lower === "a") {
      [nx, ny] = end(p[5], p[6]);
      const chord = Math.hypot(nx - x, ny - y);
      if (chord > 2 * Math.min(p[0], p[1]) + 0.05) problems.push(`arc r=${p[0]} spans ${chord.toFixed(2)}`);
    }
    if (lower === "m") { startX = nx; startY = ny; cmd = rel ? "l" : "L"; }
    x = nx; y = ny;
  }
  return problems;
}

describe("icons", () => {
  it.each(Object.entries(PATHS))("%s draws every arc at its stated radius", (_name, d) => {
    expect(overstretchedArcs(d)).toEqual([]);
  });

  it("stays inside the 24×24 box", () => {
    for (const d of Object.values(PATHS)) {
      for (const n of (d.match(/-?(?:\d*\.\d+|\d+\.?)/g) ?? []).map(Number)) expect(Math.abs(n)).toBeLessThanOrEqual(24);
    }
  });
});
