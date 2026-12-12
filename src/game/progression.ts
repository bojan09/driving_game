/**
 * Progression: XP -> level, with a gentle curve so exploring and playing
 * activities levels you up without grinding.
 */
export const MAX_LEVEL = 50;

/** Total XP required to reach `level` (level 1 = 0 XP). */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  const n = level - 1;
  return Math.round(400 * n + 60 * n * n);
}

export function levelFromXp(xp: number): number {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level++;
  return level;
}

/** Progress within the current level, 0..1. */
export function levelProgress(xp: number): number {
  const level = levelFromXp(xp);
  if (level >= MAX_LEVEL) return 1;
  const lo = xpForLevel(level);
  const hi = xpForLevel(level + 1);
  return (xp - lo) / (hi - lo);
}

export interface Reward {
  credits: number;
  xp: number;
}

/** Credits awarded on level-up. */
export const levelUpBonus = (level: number) => 1000 + level * 250;
