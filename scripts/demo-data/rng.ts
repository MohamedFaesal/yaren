let state = Number(process.env.DEMO_SEED ?? 20261213);
/** Seeded, so a run with the same seed makes the same people and cases. */
export function rand() { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
export const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
export const real = (a: number, b: number, d = 1) => Number((a + rand() * (b - a)).toFixed(d));
export const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
export const chance = (p: number) => rand() < p;
export function weighted<T>(xs: readonly T[], w: (x: T, i: number) => number): T { const total = xs.reduce((s, x, i) => s + w(x, i), 0); let r = rand() * total; for (let i = 0; i < xs.length; i += 1) { r -= w(xs[i]!, i); if (r < 0) return xs[i]!; } return xs[xs.length - 1]!; }
