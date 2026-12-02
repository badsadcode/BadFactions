/**
 * Turn-based tactical combat rules (XCOM / Jagged Alliance flavoured). Pure logic: no rendering,
 * no clock, deterministic through the core Rng. The 3D view (src/game/battle3d.ts) only *shows*
 * a Battle and sends it commands; another game could drive the same rules from Godot or a CLI.
 *
 *   Grid of tiles: floor, wall (blocks movement and sight), low cover (-20 % to be hit),
 *   high cover (-40 %), rubble (costs double to cross).
 *   Units get 2 action points per turn. Move (up to `mobility` tiles) = 1 AP, shoot = 1 AP,
 *   reload = 1 AP, heal = 1 AP, overwatch = all remaining AP (reaction shot at the first enemy
 *   that moves in sight).
 */
import { Rng } from '../engine/rng';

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
  /** claws, knives, pipes: only hits adjacent tiles, never runs out */
  melee?: boolean;
  icon?: string;
}

export interface Unit {
  id: string;
  name: string;
  team: Team;
  faction?: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  ap: number;
  aim: number;       // base hit chance %, before cover and range
  mobility: number;  // tiles per move action
  weapon: Weapon;
  ammo: number;
  overwatch: boolean;
  medkits: number;
  /** -1 left … 1 right, any extra the game wants to keep (portrait seed, BadCharacters recipe…) */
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

export type BattleLog = { text: string; kind: 'move' | 'shot' | 'hit' | 'miss' | 'kill' | 'info' | 'turn'; unit?: string; target?: string; from?: [number, number]; to?: [number, number]; path?: [number, number][] };

export interface ShotPreview { chance: number; cover: 0 | 20 | 40; flanked: boolean; distance: number; crit: number }

export class Battle {
  readonly map: BattleMap;
  readonly units: Unit[];
  turn: Team = 'player';
  round = 1;
  rng: Rng;
  log: BattleLog[] = [];
  /** listeners get each log entry as it happens (the renderer animates from these) */
  onLog?: (e: BattleLog) => void;

  constructor(map: BattleMap, units: Unit[], seed: number | string) {
    this.map = map; this.units = units; this.rng = new Rng(seed);
    for (const u of units) u.ap = u.team === 'player' ? 2 : 0;
  }

  // ───────────────────────────────────────────── map queries

  tile(x: number, y: number): Tile { return x < 0 || y < 0 || x >= this.map.w || y >= this.map.h ? 'wall' : this.map.tiles[y * this.map.w + x]; }
  unitAt(x: number, y: number) { return this.units.find((u) => u.hp > 0 && u.x === x && u.y === y); }
  alive(team?: Team) { return this.units.filter((u) => u.hp > 0 && (!team || u.team === team)); }
  passable(x: number, y: number) { const t = this.tile(x, y); return t === 'floor' || t === 'rubble'; }
  enemiesOf(u: Unit) { return this.alive().filter((o) => o.team !== u.team && o.team !== 'neutral' && u.team !== 'neutral'); }

  /** clear line of sight between tile centres: walls and high cover in between block it */
  los(ax: number, ay: number, bx: number, by: number): boolean {
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 3;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = Math.round(ax + (bx - ax) * t), y = Math.round(ay + (by - ay) * t);
      if ((x === ax && y === ay) || (x === bx && y === by)) continue;
      const tile = this.tile(x, y);
      if (tile === 'wall') return false;
      // high cover only blocks if it isn't right next to either end (you can lean out from it)
      if (tile === 'high' && Math.max(Math.abs(x - ax), Math.abs(y - ay)) > 1 && Math.max(Math.abs(x - bx), Math.abs(y - by)) > 1) return false;
    }
    return true;
  }

  /** the best cover the target has against a shot from (ax, ay) */
  coverAgainst(target: { x: number; y: number }, ax: number, ay: number): 0 | 20 | 40 {
    const dx = Math.sign(ax - target.x), dy = Math.sign(ay - target.y);
    let best: 0 | 20 | 40 = 0;
    for (const [cx, cy] of [[dx, 0], [0, dy]] as const) {
      if (cx === 0 && cy === 0) continue;
      const t = this.tile(target.x + cx, target.y + cy);
      if (t === 'high' || t === 'wall') best = 40;
      else if (t === 'low' && best < 20) best = 20;
    }
    return best;
  }

  /** tiles a unit can reach with one move action, with the path to each (BFS, diagonals allowed) */
  reachable(u: Unit): Map<string, [number, number][]> {
    const out = new Map<string, [number, number][]>();
    if (u.ap < 1) return out;
    const cost = new Map<string, number>([[`${u.x},${u.y}`, 0]]);
    const prev = new Map<string, string>();
    const queue: [number, number][] = [[u.x, u.y]];
    while (queue.length) {
      // cheapest first (tiny maps: a sort is fine)
      queue.sort((a, b) => cost.get(`${a[0]},${a[1]}`)! - cost.get(`${b[0]},${b[1]}`)!);
      const [x, y] = queue.shift()!;
      const c = cost.get(`${x},${y}`)!;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (!this.passable(nx, ny) || this.unitAt(nx, ny)) continue;
        // no corner cutting past walls
        if (dx && dy && (!this.passable(x + dx, y) || !this.passable(x, y + dy))) continue;
        const step = (dx && dy ? 1.5 : 1) * (this.tile(nx, ny) === 'rubble' ? 2 : 1);
        const nc = c + step;
        if (nc > u.mobility) continue;
        const k = `${nx},${ny}`;
        if (nc < (cost.get(k) ?? Infinity)) { cost.set(k, nc); prev.set(k, `${x},${y}`); queue.push([nx, ny]); }
      }
    }
    for (const k of cost.keys()) {
      if (k === `${u.x},${u.y}`) continue;
      const path: [number, number][] = [];
      let cur: string | undefined = k;
      while (cur && cur !== `${u.x},${u.y}`) { const [px, py] = cur.split(',').map(Number); path.unshift([px, py]); cur = prev.get(cur); }
      out.set(k, path);
    }
    return out;
  }

  preview(u: Unit, t: Unit, fromX = u.x, fromY = u.y): ShotPreview {
    const distance = Math.hypot(t.x - fromX, t.y - fromY);
    const cover = this.coverAgainst(t, fromX, fromY);
    const flanked = cover === 0;
    let chance = u.aim - cover;
    if (distance > u.weapon.range) chance -= (distance - u.weapon.range) * 3;
    if (distance <= 3) chance += u.weapon.closeBonus ?? 0;
    if (flanked) chance += 10;
    chance = Math.max(5, Math.min(95, Math.round(chance)));
    return { chance, cover, flanked, distance, crit: flanked ? 35 : 5 };
  }

  canShoot(u: Unit, t: Unit) {
    if (u.ap < 1 || t.hp <= 0 || t.team === u.team) return false;
    if (u.weapon.melee) return Math.max(Math.abs(u.x - t.x), Math.abs(u.y - t.y)) <= 1;
    return u.ammo > 0 && this.los(u.x, u.y, t.x, t.y);
  }

  // ───────────────────────────────────────────── commands

  move(u: Unit, x: number, y: number): boolean {
    if (this.turn !== u.team || u.hp <= 0) return false;
    const path = this.reachable(u).get(`${x},${y}`);
    if (!path) return false;
    const from: [number, number] = [u.x, u.y];
    u.ap -= 1;
    u.overwatch = false;
    // walk tile by tile so overwatchers get their chance
    let walked: [number, number][] = [];
    for (const [px, py] of path) {
      u.x = px; u.y = py; walked.push([px, py]);
      const watcher = this.alive().find((o) => o.overwatch && !o.weapon.melee && o.team !== u.team && o.ammo > 0 && this.los(o.x, o.y, u.x, u.y) && Math.hypot(o.x - u.x, o.y - u.y) <= o.weapon.range + 6);
      if (watcher) {
        this.emit({ kind: 'move', text: `${u.name} moves.`, unit: u.id, from, to: [u.x, u.y], path: walked });
        walked = [];
        watcher.overwatch = false;
        this.fire(watcher, u, -15, 'reaction shot');
        if (u.hp <= 0) return true;
      }
    }
    if (walked.length) this.emit({ kind: 'move', text: `${u.name} moves.`, unit: u.id, from, to: [u.x, u.y], path: walked });
    return true;
  }

  shoot(u: Unit, t: Unit): boolean {
    if (this.turn !== u.team || !this.canShoot(u, t)) return false;
    u.ap -= 1;
    u.overwatch = false;
    this.fire(u, t, 0);
    return true;
  }

  reload(u: Unit) {
    if (this.turn !== u.team || u.ap < 1 || u.ammo === u.weapon.clip) return false;
    u.ap -= 1; u.ammo = u.weapon.clip;
    this.emit({ kind: 'info', text: `${u.name} reloads.`, unit: u.id });
    return true;
  }

  heal(u: Unit, t: Unit = u) {
    if (this.turn !== u.team || u.ap < 1 || u.medkits < 1 || t.hp <= 0 || t.hp >= t.maxHp) return false;
    if (Math.max(Math.abs(u.x - t.x), Math.abs(u.y - t.y)) > 1) return false;
    u.ap -= 1; u.medkits -= 1;
    const amount = Math.min(t.maxHp - t.hp, 4 + this.rng.int(0, 3));
    t.hp += amount;
    this.emit({ kind: 'info', text: `${u.name} patches up ${t === u ? 'their wounds' : t.name} (+${amount}).`, unit: u.id, target: t.id });
    return true;
  }

  overwatch(u: Unit) {
    if (this.turn !== u.team || u.ap < 1 || u.ammo < 1 || u.weapon.melee) return false;
    u.ap = 0; u.overwatch = true;
    this.emit({ kind: 'info', text: `${u.name} is on overwatch.`, unit: u.id });
    return true;
  }

  /** skip the rest of this unit's turn */
  wait(u: Unit) { u.ap = 0; }

  private fire(u: Unit, t: Unit, modifier: number, what = 'shoots') {
    const p = this.preview(u, t);
    const chance = Math.max(5, Math.min(95, p.chance + modifier));
    if (!u.weapon.melee) u.ammo -= 1;
    const roll = this.rng.int(1, 100);
    if (roll <= chance) {
      let dmg = this.rng.int(u.weapon.damage[0], u.weapon.damage[1]);
      const crit = this.rng.int(1, 100) <= p.crit;
      if (crit) dmg = Math.round(dmg * 1.5);
      t.hp = Math.max(0, t.hp - dmg);
      if (u.weapon.melee) what = what === 'shoots' ? 'strikes' : what;
      this.emit({ kind: 'hit', text: `${u.name} ${what}: hit ${t.name} for ${dmg}${crit ? ' (critical!)' : ''}.`, unit: u.id, target: t.id, from: [u.x, u.y], to: [t.x, t.y] });
      if (t.hp <= 0) { t.overwatch = false; this.emit({ kind: 'kill', text: `${t.name} is down.`, unit: u.id, target: t.id }); }
    } else {
      if (u.weapon.melee) what = what === 'shoots' ? 'swings' : what;
      this.emit({ kind: 'miss', text: `${u.name} ${what}: missed ${t.name} (${chance}%).`, unit: u.id, target: t.id, from: [u.x, u.y], to: [t.x, t.y] });
    }
  }

  // ───────────────────────────────────────────── turns

  /** finish the current side's turn; returns the outcome if the battle is over */
  endTurn(): Team | undefined {
    const next: Team = this.turn === 'player' ? 'enemy' : 'player';
    for (const u of this.units) if (u.team === this.turn) u.ap = 0;
    this.turn = next;
    if (next === 'player') this.round++;
    for (const u of this.alive(next)) { u.ap = 2; u.overwatch = false; }
    this.emit({ kind: 'turn', text: next === 'player' ? `Round ${this.round}: your move.` : 'Enemy turn.' });
    return this.winner();
  }

  winner(): Team | undefined {
    if (this.alive('player').length === 0) return 'enemy';
    if (this.alive('enemy').length === 0) return 'player';
    return undefined;
  }

  /** player retreat: everyone still alive escapes, battle over */
  retreatPossible(): boolean {
    // anyone standing on the map edge can slip away
    return this.alive('player').some((u) => u.x === 0 || u.y === 0 || u.x === this.map.w - 1 || u.y === this.map.h - 1);
  }

  emit(e: BattleLog) { this.log.push(e); this.onLog?.(e); }
}

export const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
