import { describe, expect, it } from "vitest";
import { levelFromXp, levelProgress, xpForLevel, MAX_LEVEL } from "./progression";

describe("progression", () => {
  it("level thresholds increase monotonically", () => {
    for (let l = 2; l <= MAX_LEVEL; l++) expect(xpForLevel(l)).toBeGreaterThan(xpForLevel(l - 1));
  });
  it("maps xp to level and progress", () => {
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(xpForLevel(2))).toBe(2);
    expect(levelFromXp(xpForLevel(5) - 1)).toBe(4);
    expect(levelProgress(xpForLevel(3))).toBe(0);
    expect(levelFromXp(1e12)).toBe(MAX_LEVEL);
    expect(levelProgress(1e12)).toBe(1);
  });
});
