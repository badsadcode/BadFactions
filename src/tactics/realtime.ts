/**
 * Real-time fights (Project Zomboid pace, Kenshi-style squad orders). Pure logic driven by
 * step(dt): no rendering, deterministic for the same seed and the same steps. The 3D view calls
 * step() every frame (paused = no steps), sends orders, and draws from `units` and `onEvent`.
 *
 *   Everyone moves continuously along tile paths. Guns have a fire rate, a clip and a reload;
 *   you can't shoot while running. Cover, flanking and range set the odds (rules.ts).
 *   The player's people shoot back on their own at whatever they can see ("fire at will");
 *   orders (move here, attack that one) take precedence.
 *   Noise draws more of the infected: every few shots, another one stumbles in.
 */
import { Rng } from '../engine/rng';
import { Field, type BattleMap, type Team, type Unit } from './rules';

export interface Fighter extends Unit {
  state: 'idle' | 'moving' | 'reloading' | 'healing' | 'dead' | 'fled';
  /** waypoints still to walk (tile centres) */
  path: [number, number][];
  /** who they are going after (ordered, or picked by the AI / fire at will) */
  target?: string;
  /** the player told them to do this (don't override with automatic behaviour) */
  ordered: boolean;
  cooldown: number;
  /** seconds left of a reload or a heal */
  busy: number;
  facing: number;
  think: number;
  shots: number;
}

export type FightEvent = {
  kind: 'shot' | 'hit' | 'miss' | 'kill' | 'reload' | 'heal' | 'arrive' | 'info';
  text: string;
  unit?: string;
  target?: string;
  from?: [number, number];
  to?: [number, number];
  damage?: number;
  crit?: boolean;
  melee?: boolean;
};

export interface SkirmishOptions {
  /** how hard the enemy pushes (0 cautious … 1 reckless) */
  aggression?: number;
  /** more enemies drawn by noise (the infected); return one to spawn at the far edge */
  reinforcement?: (n: number) => Unit | undefined;
  /** noise needed per newcomer, and the most that can come */
  noisePerSpawn?: number;
  maxSpawns?: number;
}

const STEP = 0.05;

/** seconds between attacks, from the kind of weapon */
export function cooldownOf(u: Unit) {
  const w = u.weapon;
  if (w.cooldown) return w.cooldown;
  if (w.melee) return 1.1;
  if (w.range <= 4) return 2.0;   // shotguns: slow and brutal
  if (w.range >= 10) return 1.8;  // rifles (aimed shots)
  return 1.2;                     // pistols
}

export class Skirmish {
  readonly field: Field;
  readonly units: Fighter[];
  readonly rng: Rng;
  time = 0;
  noise = 0;
  spawned = 0;
  onEvent?: (e: FightEvent) => void;
  private acc = 0;
  private opts: Required<Omit<SkirmishOptions, 'reinforcement'>> & Pick<SkirmishOptions, 'reinforcement'>;
  private outcome?: 'player' | 'enemy' | 'fled';

  constructor(map: BattleMap, units: Unit[], seed: number | string, opts: SkirmishOptions = {}) {
    this.field = new Field(map);
    this.rng = new Rng(`skirmish:${seed}`);
    this.opts = { aggression: 0.5, noisePerSpawn: 5, maxSpawns: 6, ...opts };
    this.units = units.map((u) => this.fighter(u));
  }

  private fighter(u: Unit): Fighter {
    return { ...u, state: 'idle', path: [], ordered: false, cooldown: this.rng.range(0, 0.6), busy: 0, facing: u.team === 'player' ? 0 : Math.PI, think: this.rng.range(0, 0.8), shots: 0 };
  }

  get map() { return this.field.map; }
  alive(team?: Team) { return this.units.filter((u) => u.state !== 'dead' && u.state !== 'fled' && (!team || u.team === team)); }
  unit(id: string) { return this.units.find((u) => u.id === id); }
  foes(u: Fighter) { return this.alive().filter((o) => o.team !== u.team && o.team !== 'neutral' && u.team !== 'neutral'); }
  tileOf(u: { x: number; y: number }): [number, number] { return [Math.floor(u.x), Math.floor(u.y)]; }
  speedOf(u: Fighter) {
    const base = u.speed ?? u.mobility * 0.35;
    const [tx, ty] = this.tileOf(u);
    return base * (u.hp <= u.maxHp * 0.3 ? 0.7 : 1) * (this.field.tile(tx, ty) === 'rubble' ? 0.6 : 1);
  }

  /** chance for `u` to hit `t` from where they stand now */
  chance(u: Fighter, t: Fighter) {
    const [ax, ay] = this.tileOf(u), [bx, by] = this.tileOf(t);
    return this.field.preview(u.aim, u.weapon, ax, ay, bx, by);
  }
  canSee(u: Fighter, t: Fighter) { const [ax, ay] = this.tileOf(u), [bx, by] = this.tileOf(t); return this.field.los(ax, ay, bx, by); }
  inReach(u: Fighter, t: Fighter) {
    const d = Math.hypot(t.x - u.x, t.y - u.y);
    return u.weapon.melee ? d <= 1.6 : d <= u.weapon.range + 6 && this.canSee(u, t);
  }

  winner(): 'player' | 'enemy' | 'fled' | undefined { return this.outcome; }

  // ───────────────────────────────────────────── orders (from the player)

  /** walk there; a group spreads out over the nearest free tiles */
  move(ids: string[], x: number, y: number) {
    const claimed = new Set<string>();
    for (const id of ids) {
      const u = this.unit(id);
      if (!u || u.state === 'dead' || u.state === 'fled') continue;
      const spot = this.field.nearestFree(Math.floor(x), Math.floor(y), (i, j) => claimed.has(`${i},${j}`) || this.standing(i, j, u));
      if (!spot) continue;
      claimed.add(`${spot[0]},${spot[1]}`);
      this.interrupt(u);
      this.walkTo(u, spot[0], spot[1]);
      u.ordered = true; u.target = undefined;
    }
  }

  /** go after one enemy until it's down */
  attack(ids: string[], targetId: string) {
    for (const id of ids) {
      const u = this.unit(id);
      if (!u || u.state === 'dead' || u.state === 'fled') continue;
      this.interrupt(u);
      u.target = targetId; u.ordered = true; u.path = [];
      if (u.state === 'moving') u.state = 'idle';
    }
  }

  /** a new order cuts a reload or a heal short */
  private interrupt(u: Fighter) { if (u.busy > 0) { u.busy = 0; u.state = 'idle'; } }

  stop(ids: string[]) { for (const id of ids) { const u = this.unit(id); if (u && u.state === 'moving') { u.path = []; u.state = 'idle'; u.ordered = false; u.target = undefined; } } }

  reload(id: string) {
    const u = this.unit(id);
    if (!u || u.weapon.melee || u.ammo >= u.weapon.clip || u.state === 'dead' || u.busy > 0) return false;
    u.state = 'reloading'; u.busy = u.weapon.reload ?? 2.5; u.path = [];
    this.emit({ kind: 'reload', text: `${u.name} reloads.`, unit: u.id });
    return true;
  }

  heal(id: string) {
    const u = this.unit(id);
    if (!u || u.medkits < 1 || u.hp >= u.maxHp || u.state === 'dead' || u.busy > 0) return false;
    u.state = 'healing'; u.busy = 3; u.path = [];
    return true;
  }

  /** everyone runs for the near edge; once all the living get there, the fight is over */
  retreat() {
    for (const u of this.alive('player')) {
      const [, ty] = this.tileOf(u);
      const spot = this.field.nearestFree(0, ty, (i, j) => i !== 0 || this.standing(i, j, u));
      if (spot) { this.walkTo(u, spot[0], spot[1]); u.ordered = true; u.target = undefined; }
    }
  }

  // ───────────────────────────────────────────── time

  step(dt: number) {
    if (this.outcome) return;
    this.acc += Math.min(dt, 0.5);
    while (this.acc >= STEP && !this.outcome) { this.acc -= STEP; this.tick(STEP); }
  }

  private tick(dt: number) {
    this.time += dt;
    for (const u of this.units) {
      if (u.state === 'dead' || u.state === 'fled') continue;
      u.cooldown = Math.max(0, u.cooldown - dt);
      if (u.busy > 0) { u.busy -= dt; if (u.busy <= 0) this.finishBusy(u); continue; }
      if (u.team === 'enemy' || u.team === 'neutral') { u.think -= dt; if (u.think <= 0) { u.think = this.rng.range(0.6, 1.2); this.decide(u); } }
      this.act(u, dt);
    }
    this.checkEnd();
  }

  private finishBusy(u: Fighter) {
    if (u.state === 'reloading') u.ammo = u.weapon.clip;
    if (u.state === 'healing') {
      const amount = Math.min(u.maxHp - u.hp, 4 + this.rng.int(0, 3));
      u.hp += amount; u.medkits -= 1;
      this.emit({ kind: 'heal', text: `${u.name} patches up (+${amount}).`, unit: u.id });
    }
    u.state = 'idle'; u.busy = 0;
  }

  /** what a fighter does this instant: walk, or fight whatever is in reach */
  private act(u: Fighter, dt: number) {
    let t = u.target ? this.unit(u.target) : undefined;
    if (t && (t.state === 'dead' || t.state === 'fled')) { t = undefined; u.target = undefined; if (u.ordered && !u.path.length) u.ordered = false; }

    // the player's people shoot back at whatever they can see, unless told otherwise
    if (!t && u.team === 'player' && !(u.ordered && u.path.length)) {
      t = this.bestTarget(u);
      // a lull: your people top up an empty gun on their own
      if (!t && !u.weapon.melee && u.ammo <= 0 && !u.path.length) { this.reload(u.id); return; }
    }

    if (t) {
      if (this.inReach(u, t) && (!u.weapon.melee || Math.hypot(t.x - u.x, t.y - u.y) <= 1.6)) {
        // stop and fight (finish the step onto the tile centre first)
        if (u.path.length && !u.ordered) u.path = [];
        if (!u.path.length) {
          u.state = 'idle';
          u.facing = Math.atan2(t.y - u.y, t.x - u.x);
          if (!u.weapon.melee && u.ammo <= 0) { this.reload(u.id); return; }
          if (u.cooldown <= 0) this.attackOnce(u, t);
          return;
        }
      } else if (u.target === t.id && !u.path.length) {
        // ordered (or decided) to go after someone out of reach: close in
        this.chase(u, t);
      }
    }
    this.walk(u, dt);
  }

  private bestTarget(u: Fighter): Fighter | undefined {
    let best: Fighter | undefined; let bs = -1;
    for (const f of this.foes(u)) {
      if (!this.inReach(u, f)) continue;
      const s = u.weapon.melee ? 10 - Math.hypot(f.x - u.x, f.y - u.y) : this.chance(u, f).chance * (1 + (f.maxHp - f.hp) / f.maxHp);
      if (s > bs) { bs = s; best = f; }
    }
    return best;
  }

  private chase(u: Fighter, t: Fighter) {
    const [tx, ty] = this.tileOf(t);
    const [ux, uy] = this.tileOf(u);
    const p = this.field.path(ux, uy, tx, ty, (i, j) => this.standing(i, j, u, t), 1500);
    if (!p) return;
    // melee: stop next to them; guns: a few steps at a time, then look again
    u.path = u.weapon.melee ? p.slice(0, Math.max(1, p.length - 1)) : p.slice(0, Math.min(p.length, 3));
    u.state = 'moving';
  }

  private walk(u: Fighter, dt: number) {
    if (!u.path.length) { if (u.state === 'moving') u.state = 'idle'; return; }
    u.state = 'moving';
    let left = this.speedOf(u) * dt;
    while (left > 0 && u.path.length) {
      const [wx, wy] = u.path[0];
      const dx = wx - u.x, dy = wy - u.y, d = Math.hypot(dx, dy);
      u.facing = Math.atan2(dy, dx);
      if (d <= left) { u.x = wx; u.y = wy; u.path.shift(); left -= d; }
      else { u.x += (dx / d) * left; u.y += (dy / d) * left; left = 0; }
    }
    if (!u.path.length) {
      u.state = 'idle';
      if (u.ordered && !u.target) { u.ordered = false; this.emit({ kind: 'arrive', text: '', unit: u.id }); }
    }
  }

  private walkTo(u: Fighter, tx: number, ty: number) {
    const [ux, uy] = this.tileOf(u);
    if (ux === tx && uy === ty) { u.path = [[tx + 0.5, ty + 0.5]]; u.state = 'moving'; return; }
    const p = this.field.path(ux, uy, tx, ty);
    if (p) { u.path = p; u.state = 'moving'; }
  }

  /** is someone (other than `me`, ignoring `except`) standing on or heading for this tile? */
  private standing(x: number, y: number, me?: Fighter, except?: Fighter) {
    return this.alive().some((o) => o !== me && o !== except && ((Math.floor(o.x) === x && Math.floor(o.y) === y) || (o.path.length && Math.floor(o.path[o.path.length - 1][0]) === x && Math.floor(o.path[o.path.length - 1][1]) === y)));
  }

  private attackOnce(u: Fighter, t: Fighter) {
    const melee = !!u.weapon.melee;
    const p = this.chance(u, t);
    u.cooldown = cooldownOf(u) * this.rng.range(0.9, 1.1);
    if (!melee) { u.ammo -= 1; u.shots += 1; }
    this.noise += melee ? 0.15 : 1;
    const from: [number, number] = [u.x, u.y], to: [number, number] = [t.x, t.y];
    if (this.rng.int(1, 100) <= p.chance) {
      let dmg = this.rng.int(u.weapon.damage[0], u.weapon.damage[1]);
      const crit = this.rng.int(1, 100) <= p.crit;
      if (crit) dmg = Math.round(dmg * 1.5);
      t.hp = Math.max(0, t.hp - dmg);
      this.emit({ kind: 'hit', text: `${u.name} hits ${t.name} for ${dmg}${crit ? ' (critical!)' : ''}.`, unit: u.id, target: t.id, from, to, damage: dmg, crit, melee });
      // getting hurt makes you look for whoever did it
      if (t.team !== 'player' && !t.target) t.target = u.id;
      if (t.hp <= 0) {
        t.state = 'dead'; t.path = [];
        this.emit({ kind: 'kill', text: `${t.name} is down.`, unit: u.id, target: t.id });
      }
    } else {
      this.emit({ kind: 'miss', text: `${u.name} misses ${t.name} (${p.chance}%).`, unit: u.id, target: t.id, from, to, melee });
    }
    this.maybeSpawn();
  }

  /** gunfire carries: more of them come to see */
  private maybeSpawn() {
    const r = this.opts.reinforcement;
    while (r && this.spawned < this.opts.maxSpawns && this.noise >= (this.spawned + 1) * this.opts.noisePerSpawn) {
      const n = r(this.spawned);
      this.spawned++;
      if (!n) continue;
      const spot = this.field.nearestFree(this.map.w - 1, this.rng.int(0, this.map.h - 1), (i, j) => this.standing(i, j));
      if (!spot) continue;
      const f = this.fighter({ ...n, x: spot[0] + 0.5, y: spot[1] + 0.5 });
      this.units.push(f);
      this.emit({ kind: 'info', text: `${n.name} stumbles in, drawn by the noise.`, unit: f.id });
    }
  }

  // ───────────────────────────────────────────── the other side

  private decide(u: Fighter) {
    const foes = this.foes(u);
    if (!foes.length) return;
    if (u.hp <= u.maxHp * 0.35 && u.medkits > 0 && this.heal(u.id)) return;
    if (u.weapon.melee) {
      // claws and pipes: the nearest one, and keep coming
      let near = foes[0]; let nd = Infinity;
      for (const f of foes) { const d = Math.hypot(f.x - u.x, f.y - u.y); if (d < nd) { nd = d; near = f; } }
      u.target = near.id;
      if (nd > 1.6) this.chase(u, near);
      return;
    }
    if (u.ammo <= 0) { this.reload(u.id); return; }
    const here = this.bestTarget(u);
    if (here && this.chance(u, here).chance >= 40 + (1 - this.opts.aggression) * 10) { u.target = here.id; u.path = []; return; }
    // find a better spot nearby: cover against them, a shot from there, not too far from the fight
    const [ux, uy] = this.tileOf(u);
    let best: { x: number; y: number; s: number } | undefined;
    const scoreHere = this.scoreTile(u, ux, uy, foes);
    for (let k = 0; k < 24; k++) {
      const x = ux + this.rng.int(-5, 5), y = uy + this.rng.int(-5, 5);
      if (!this.field.passable(x, y) || this.standing(x, y, u)) continue;
      const s = this.scoreTile(u, x, y, foes);
      if (!best || s > best.s) best = { x, y, s };
    }
    if (best && best.s > scoreHere + 2) { u.target = undefined; this.walkTo(u, best.x, best.y); }
    else if (here) u.target = here.id;
    else {
      // nobody in sight: move toward the nearest of them
      let near = foes[0]; let nd = Infinity;
      for (const f of foes) { const d = Math.hypot(f.x - u.x, f.y - u.y); if (d < nd) { nd = d; near = f; } }
      u.target = near.id; this.chase(u, near);
    }
  }

  private scoreTile(u: Fighter, x: number, y: number, foes: Fighter[]) {
    const ag = this.opts.aggression;
    let s = 0;
    for (const f of foes) {
      const [fx, fy] = this.tileOf(f);
      if (!this.field.los(fx, fy, x, y)) { s += 4; continue; }
      const c = this.field.coverAgainst(x, y, fx, fy);
      s += c === 40 ? 10 : c === 20 ? 5 : -8 * (1 - ag);
      s += this.field.preview(u.aim, u.weapon, x, y, fx, fy).chance / 10;
    }
    const d = Math.min(...foes.map((f) => Math.hypot(f.x - (x + 0.5), f.y - (y + 0.5))));
    s -= Math.max(0, d - u.weapon.range) * (0.6 + ag);
    s -= Math.hypot(x + 0.5 - u.x, y + 0.5 - u.y) * 0.3;
    return s;
  }

  // ───────────────────────────────────────────── the end

  private checkEnd() {
    const mine = this.alive('player');
    if (!mine.length) { this.outcome = this.units.some((u) => u.team === 'player' && u.state === 'fled') ? 'fled' : 'enemy'; return; }
    if (this.retreating) for (const u of mine) if (u.x < 1 && !u.path.length) u.state = 'fled';
    if (this.retreating && !this.alive('player').length) { this.outcome = 'fled'; return; }
    const pending = !!this.opts.reinforcement && this.spawned < this.opts.maxSpawns && this.noise > 0 && this.alive('enemy').length > 0;
    if (!this.alive('enemy').length && !pending) this.outcome = 'player';
  }

  private retreating = false;
  /** like retreat(), and remembers that leaving the map now ends the fight */
  fallBack() { this.retreating = true; this.retreat(); }

  private emit(e: FightEvent) { this.onEvent?.(e); }
}

