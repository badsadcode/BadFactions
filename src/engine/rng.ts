/**
 * The game's dice: deterministic RNG (sfc32), the same generator the C# engine uses (Rng.cs).
 * Used by game-side code (battle maps, portraits, encounters); the simulation has its own inside
 * the engine.
 *
 * Deterministic RNG (sfc32). The whole simulation draws from one of these, and its 4-word state is
 * part of the saved game, so a save + the same inputs always replays the same history.
 *
 * Port note: sfc32 is trivial to reimplement in C# (uint arithmetic) and produces identical
 * sequences, see docs/SIM.md "Determinism".
 */
export class Rng {
  private a: number; private b: number; private c: number; private d: number;

  constructor(seed: number | string | number[] = 1) {
    if (Array.isArray(seed)) {
      [this.a, this.b, this.c, this.d] = seed.map((x) => x >>> 0);
      return;
    }
    const h = hashSeed(seed);
    this.a = h ^ 0x9e3779b9; this.b = h ^ 0x243f6a88; this.c = h ^ 0xb7e15162; this.d = 1;
    for (let i = 0; i < 12; i++) this.u32(); // warm up
  }

  /** raw 32-bit unsigned */
  u32(): number {
    const t = (((this.a + this.b) >>> 0) + this.d) >>> 0;
    this.d = (this.d + 1) >>> 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) >>> 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) >>> 0;
    return t;
  }
  /** [0, 1) */
  next(): number { return this.u32() / 4294967296; }
  range(min: number, max: number): number { return min + (max - min) * this.next(); }
  /** integer in [min, max] inclusive */
  int(min: number, max: number): number { return min + Math.floor(this.next() * (max - min + 1)); }
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(xs: readonly T[]): T { return xs[Math.floor(this.next() * xs.length)]; }
  /** pick by weight; `weight` returns >= 0 */
  weighted<T>(xs: readonly T[], weight: (x: T) => number): T | undefined {
    let total = 0;
    for (const x of xs) total += Math.max(0, weight(x));
    if (total <= 0) return undefined;
    let r = this.next() * total;
    for (const x of xs) { r -= Math.max(0, weight(x)); if (r < 0) return x; }
    return xs[xs.length - 1];
  }
  shuffle<T>(xs: T[]): T[] {
    for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(this.next() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    return xs;
  }
  /** a child generator for a named purpose, without disturbing this one's sequence much */
  fork(label: string): Rng { return new Rng([this.u32() ^ hashSeed(label), this.u32(), this.u32(), this.u32()]); }
  get state(): number[] { return [this.a, this.b, this.c, this.d]; }
}

/** FNV-1a over the string form; numbers hash as their decimal text so C# can match it exactly */
export function hashSeed(seed: number | string): number {
  const s = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
