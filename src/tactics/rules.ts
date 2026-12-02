/**
 * The battlefield: tiles, sight, cover, hit chances and paths. Pure geometry and arithmetic, no
 * clock and no rendering; the real-time fight (realtime.ts) asks these questions many times a
 * second, and the 3D view (src/game/battle3d.ts) only draws.
 *
 *   Tiles are 2 m squares: floor, wall (blocks movement and sight), low cover (−20 % to be hit),
 *   high cover (−40 %), rubble (slow to cross), water (blocks movement, not sight).
 *   Positions are continuous: tile (i, j) spans i … i+1, so its centre is (i + 0.5, j + 0.5).
 */

/** water: can't be crossed, but you can see and shoot over it */
export type Tile = 'floor' | 'wall' | 'low' | 'high' | 'rubble' | 'water';
export type Team = 'player' | 'enemy' | 'neutral';

export interface Weapon {
  name: string;
  damage: [number, number];
  /** tiles; beyond it accuracy drops 3 % per tile */
  range: number;
  clip: number;
  /** aim bonus up close (shotguns) */
  closeBonus?: number;
  /** claws, knives, pipes: only hits whoever is right next to you, never runs out */
  melee?: boolean;
  /** seconds between attacks (default from the kind of weapon, see realtime.ts) */
  cooldown?: number;
  /** seconds to reload (default 2.5) */
  reload?: number;
  icon?: string;
}

export interface Unit {
  id: string;
  name: string;
  team: Team;
  faction?: string;
  /** position in tiles (continuous; the tile is floor(x), floor(y)) */
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** base hit chance %, before cover and range */
  aim: number;
  /** how quick on their feet: tiles a second is mobility × 0.35 unless `speed` says otherwise */
  mobility: number;
  speed?: number;
  weapon: Weapon;
  ammo: number;
  medkits: number;
  /** anything the game wants to keep with the fighter (portrait seed, faction…) */
  meta?: Record<string, unknown>;
}

export interface BattleMap {
  w: number;
  h: number;
  tiles: Tile[];          // row-major, y * w + x
  /** optional decoration hints for renderers: building blocks, cars, trees… */
  props: { kind: string; x: number; y: number; w: number; h: number; height?: number }[];
  /** optional, for renderers of maps cut from a real place: what each cell's ground is */
  ground?: string[];
  /** optional real outlines (in cell units) to draw instead of per-tile blocks, e.g. buildings */
  shapes?: { kind: 'building'; points: [number, number][]; height: number; request?: unknown }[];
  /** optional name of where this is ("Marcina Kasprzaka") */
  place?: string;
}

export interface ShotPreview { chance: number; cover: 0 | 20 | 40; flanked: boolean; distance: number; crit: number }

export const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export class Field {
  constructor(readonly map: BattleMap) {}

  tile(x: number, y: number): Tile { return x < 0 || y < 0 || x >= this.map.w || y >= this.map.h ? 'wall' : this.map.tiles[y * this.map.w + x]; }
  passable(x: number, y: number) { const t = this.tile(x, y); return t === 'floor' || t === 'rubble'; }

  /** clear line of sight between tile centres: walls, and high cover not right next to either end, block it */
  los(ax: number, ay: number, bx: number, by: number): boolean {
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 3;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = Math.round(ax + (bx - ax) * t), y = Math.round(ay + (by - ay) * t);
      if ((x === ax && y === ay) || (x === bx && y === by)) continue;
      const tile = this.tile(x, y);
      if (tile === 'wall') return false;
      // you can lean out from cover next to you, and shoot at someone hugging theirs
      if (tile === 'high' && Math.max(Math.abs(x - ax), Math.abs(y - ay)) > 1 && Math.max(Math.abs(x - bx), Math.abs(y - by)) > 1) return false;
    }
    return true;
  }

  /** the best cover someone on tile (tx, ty) has against a shot from tile (ax, ay) */
  coverAgainst(tx: number, ty: number, ax: number, ay: number): 0 | 20 | 40 {
    const dx = Math.sign(ax - tx), dy = Math.sign(ay - ty);
    let best: 0 | 20 | 40 = 0;
    for (const [cx, cy] of [[dx, 0], [0, dy]] as const) {
      if (cx === 0 && cy === 0) continue;
      const t = this.tile(tx + cx, ty + cy);
      if (t === 'high' || t === 'wall') best = 40;
      else if (t === 'low' && best < 20) best = 20;
    }
    return best;
  }

  /** chance (%) that a shooter with `aim` and weapon `w` on tile (ax, ay) hits someone on (tx, ty) */
  preview(aim: number, w: Weapon, ax: number, ay: number, tx: number, ty: number): ShotPreview {
    const distance = Math.hypot(tx - ax, ty - ay);
    const cover = this.coverAgainst(tx, ty, ax, ay);
    const flanked = cover === 0;
    let chance = aim - cover;
    if (distance > w.range) chance -= (distance - w.range) * 3;
    if (distance <= 3) chance += w.closeBonus ?? 0;
    if (flanked) chance += 10;
    chance = Math.max(5, Math.min(95, Math.round(chance)));
    return { chance, cover, flanked, distance, crit: flanked ? 35 : 5 };
  }

  /** what crossing a tile costs (rubble is slow going) */
  cost(x: number, y: number) { return this.tile(x, y) === 'rubble' ? 2 : 1; }

  /**
   * Shortest walk between tiles (A*, diagonals without cutting wall corners). `blocked` marks tiles
   * to avoid (where others stand). Returns tile centres after the start, or undefined if unreachable.
   */
  path(sx: number, sy: number, tx: number, ty: number, blocked?: (x: number, y: number) => boolean, maxNodes = 4000): [number, number][] | undefined {
    if (!this.passable(tx, ty)) return undefined;
    const W = this.map.w, key = (x: number, y: number) => y * W + x;
    const g = new Map<number, number>([[key(sx, sy), 0]]);
    const prev = new Map<number, number>();
    const open: [number, number, number][] = [[sx, sy, Math.hypot(tx - sx, ty - sy)]];
    const closed = new Set<number>();
    while (open.length && closed.size < maxNodes) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][2] < open[bi][2]) bi = i;
      const [x, y] = open.splice(bi, 1)[0];
      const k = key(x, y);
      if (closed.has(k)) continue;
      closed.add(k);
      if (x === tx && y === ty) {
        const out: [number, number][] = [];
        for (let c = k; c !== key(sx, sy); c = prev.get(c)!) out.unshift([(c % W) + 0.5, Math.floor(c / W) + 0.5]);
        return out;
      }
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (!this.passable(nx, ny)) continue;
        if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
        if (blocked?.(nx, ny) && !(nx === tx && ny === ty)) continue;
        const nk = key(nx, ny);
        const ng = g.get(k)! + (dx && dy ? 1.414 : 1) * this.cost(nx, ny);
        if (ng < (g.get(nk) ?? Infinity)) { g.set(nk, ng); prev.set(nk, k); open.push([nx, ny, ng + Math.hypot(tx - nx, ty - ny)]); }
      }
    }
    return undefined;
  }

  /** the free, walkable tile nearest to (x, y) */
  nearestFree(x: number, y: number, taken: (x: number, y: number) => boolean): [number, number] | undefined {
    for (let r = 0; r < Math.max(this.map.w, this.map.h); r++) {
      let best: [number, number] | undefined; let bd = Infinity;
      for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) {
        if (Math.max(Math.abs(i - x), Math.abs(j - y)) !== r || !this.passable(i, j) || taken(i, j)) continue;
        const d = Math.hypot(i - x, j - y);
        if (d < bd) { bd = d; best = [i, j]; }
      }
      if (best) return best;
    }
    return undefined;
  }
}
