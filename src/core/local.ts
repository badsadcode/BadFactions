/**
 * Level of detail: the local layer.
 *
 * Far from the player, a settlement is numbers (population, stock, morale). When the player comes
 * close, the game asks for a `LocalArea` and gets individual people with names, jobs and a daily
 * routine: sleeping, eating at the fire, working, on watch, trading, chatting. Visitors (caravans,
 * raiders) appear too. When the player leaves, the area is simply dropped: nothing in it is the
 * source of truth, the simulation is. Re-materialize later and the same people (same ids, names
 * and faces) are there, minus whoever died meanwhile.
 *
 *   const area = new LocalArea(sim, 'cytadela');
 *   area.update(minutes);            // each frame, with game minutes passed
 *   for (const n of area.npcs) draw(n.x, n.y, n.activity);   // metres from the node's centre
 *
 * Engine-agnostic: positions are metres in a flat local frame (+x east, +y south). A 3D game uses
 * them as navigation targets; a 2D map draws dots.
 */
import { Rng } from './rng';
import type { Simulation } from './sim';
import type { Group, Id, SettlementState } from './types';
import { personName } from './systems/people';

export type LocalRole = 'leader' | 'notable' | 'worker' | 'guard' | 'trader' | 'child' | 'elder' | 'visitor' | 'raider' | 'monster';

export interface LocalNpc {
  id: Id;
  name: string;
  faction: Id;
  role: LocalRole;
  /** Person id for named people (their memory and opinion live in the simulation) */
  person?: Id;
  title?: string;
  group?: Id;
  x: number; y: number;      // metres from the node centre
  tx: number; ty: number;    // where they're walking to
  activity: string;
  seed: number;
  /** schedule slot the current activity was chosen for */
  slot: number;
}

export interface Spots { homes: [number, number][]; hearth: [number, number]; work: [number, number][]; posts: [number, number][]; stalls: [number, number][]; gate: [number, number] }

export interface LocalOptions {
  /** most individuals to show; a bigger population is represented by this many */
  maxPeople?: number;
  /** settlement radius in metres */
  radius?: number;
}

export class LocalArea {
  readonly node: Id;
  npcs: LocalNpc[] = [];
  readonly radius: number;
  private maxPeople: number;
  /** the little town plan people move between (homes, fire, work, watch posts, stalls, gate); renderers may draw it */
  readonly spots: Spots;
  private lastHour = -1;
  /** minutes into the current simulation hour (games that keep sub-hour time pass it to update) */
  private minuteOfHour = 0;

  constructor(private sim: Simulation, node: Id, opts: LocalOptions = {}) {
    this.node = node;
    this.radius = opts.radius ?? 80;
    this.maxPeople = opts.maxPeople ?? 28;
    this.spots = layout(node, this.radius, this.settlement()?.kind);
    this.sync();
    // start everyone where their schedule says they are, not all piled at the centre
    for (const n of this.npcs) { this.plan(n, true); n.x = n.tx; n.y = n.ty; }
  }

  settlement(): SettlementState | undefined { return this.sim.settlementsAt(this.node)[0]; }

  /** reconcile the cast with the simulation: births, deaths, new leaders, arriving groups */
  sync() {
    const s = this.settlement();
    const want = new Map<Id, LocalNpc>();
    if (s) {
      const monstrous = this.sim.isMonstrous(s.faction);
      const people = monstrous ? [] : s.people.filter((p) => p.alive);
      const n = Math.min(this.maxPeople, Math.max(people.length, s.population));
      for (const p of people) {
        want.set(p.id, this.keep(p.id) ?? this.spawn({ id: p.id, name: p.name, faction: s.faction, role: p.role === 0 ? 'leader' : 'notable', person: p.id, title: p.title, seed: p.seed }));
      }
      // anonymous folk: stable ids by index, so the same people come back next time
      const guards = Math.round(n * this.sim.rules.fightShare);
      const trader = this.sim.kinds.get(s.kind)?.id === 'market' ? 3 : 0;
      for (let i = 0; want.size < n; i++) {
        const id = `${s.id}:${i}`;
        const rng = new Rng(id);
        const role: LocalRole = monstrous ? 'monster' : i < guards ? 'guard' : i < guards + trader ? 'trader' : i % 7 === 3 ? 'child' : i % 9 === 5 ? 'elder' : 'worker';
        want.set(id, this.keep(id) ?? this.spawn({ id, name: monstrous ? 'Infected' : personName(this.sim, rng), faction: s.faction, role, seed: rng.int(1, 1e9) }));
      }
    }
    // groups in or arriving at this place
    for (const g of this.sim.state.groups) {
      if (!this.groupHere(g)) continue;
      const k = Math.min(8, Math.max(1, Math.round(g.strength)));
      for (let i = 0; i < k; i++) {
        const id = `${g.id}:${i}`;
        const rng = new Rng(id);
        const role: LocalRole = g.kind === 'raid' ? 'raider' : 'visitor';
        want.set(id, this.keep(id) ?? this.spawn({ id, name: this.sim.isMonstrous(g.faction) ? 'Infected' : personName(this.sim, rng), faction: g.faction, role, group: g.id, seed: rng.int(1, 1e9) }, true));
      }
    }
    this.npcs = [...want.values()];
  }

  private groupHere(g: Group) {
    const at = g.path[g.leg] === this.node && g.progress === 0;
    const coming = g.path[g.leg + 1] === this.node && g.progress > 0.75;
    return at || coming || (g.waitingSince !== undefined && this.sim.settlement(g.to)?.node === this.node);
  }

  private keep(id: Id) { return this.npcs.find((n) => n.id === id); }

  private spawn(base: Omit<LocalNpc, 'x' | 'y' | 'tx' | 'ty' | 'activity' | 'slot'>, atGate = false): LocalNpc {
    const [gx, gy] = this.spots.gate;
    const n: LocalNpc = { ...base, x: atGate ? gx : 0, y: atGate ? gy : 0, tx: 0, ty: 0, activity: '', slot: -1 };
    if (atGate) { const r = new Rng(base.id); n.x += r.range(-15, 15); n.y += r.range(0, 20); }
    return n;
  }

  /**
   * Advance the local scene by game minutes. The cast is re-synced with the simulation whenever
   * the simulation hour changes.
   */
  update(minutes: number, minuteOfHour = 0) {
    this.minuteOfHour = minuteOfHour;
    if (this.sim.hour !== this.lastHour) { this.lastHour = this.sim.hour; this.sync(); }
    for (const n of this.npcs) {
      this.plan(n);
      const dx = n.tx - n.x, dy = n.ty - n.y, d = Math.hypot(dx, dy);
      const speed = (n.role === 'raider' || n.activity === 'running for cover' ? 3 : n.role === 'monster' ? 0.8 : 1.3) * 60 * minutes; // m per game minute
      if (d <= speed) { n.x = n.tx; n.y = n.ty; } else { n.x += (dx / d) * speed; n.y += (dy / d) * speed; }
    }
  }

  /** choose what someone is doing for the current part of the day */
  private plan(n: LocalNpc, force = false) {
    const hour = this.sim.hour % 24;
    const raid = this.sim.state.groups.find((g) => g.waitingSince !== undefined && this.sim.settlement(g.to)?.node === this.node);
    // half-hour slots: a fresh decision every 30 minutes (or when an emergency changes things)
    const slot = (this.sim.hour * 2 + (this.minuteOfHour >= 30 ? 1 : 0)) * 2 + (raid ? 1 : 0);
    if (!force && slot === n.slot) return;
    n.slot = slot;
    const r = new Rng(`${n.id}:${slot}`);
    const S = this.spots;
    const near = ([x, y]: [number, number], j = 6): [number, number] => [x + r.range(-j, j), y + r.range(-j, j)];
    const home = S.homes[hashIndex(n.id, S.homes.length)];
    const go = (p: [number, number], activity: string) => { [n.tx, n.ty] = p; n.activity = activity; };
    const work = this.sim.kinds.get(this.settlement()?.kind ?? '')?.work ?? 'working';

    if (n.role === 'monster') return go(near([0, 0], this.radius * 0.8), r.pick(['shambling', 'standing still', 'gnawing on something', 'swaying']));
    if (n.role === 'raider') return go(raid ? near(S.posts[hashIndex(n.id, S.posts.length)], 12) : near(S.gate, 10), raid ? 'attacking' : 'looking around');
    if (n.role === 'visitor') return go(near(S.stalls.length ? r.pick(S.stalls) : S.hearth, 8), r.pick(['haggling', 'unloading crates', 'resting the mules', 'trading gossip']));
    if (raid) {
      if (n.role === 'guard' || n.role === 'leader') return go(near(S.posts[hashIndex(n.id, S.posts.length)], 3), 'defending the wall');
      return go(near(home, 2), 'hiding');
    }
    const night = hour >= 22 || hour < 6;
    const meal = hour === 7 || hour === 12 || hour === 18;
    if (n.role === 'guard') {
      const onShift = (hashIndex(n.id, 2) === 0) === (hour >= 6 && hour < 18);
      if (onShift) return go(near(S.posts[hashIndex(n.id + slot, S.posts.length)], 3), r.chance(0.3) ? 'patrolling' : 'on watch');
      return night ? go(near(home, 1), 'sleeping') : go(near(S.hearth, 10), meal ? 'eating' : 'cleaning a rifle');
    }
    if (night) return go(near(home, 1), 'sleeping');
    if (meal) return go(near(S.hearth, 10), 'eating');
    if (hour >= 19) return go(near(S.hearth, 12), r.pick(['chatting by the fire', 'telling stories', 'arguing about politics', 'sharing a bottle']));
    switch (n.role) {
      case 'leader': return go(near(r.chance(0.5) ? S.hearth : r.pick(S.posts), 6), r.pick(['giving orders', 'inspecting the defences', 'counting supplies', 'listening to complaints']));
      case 'notable': return go(near(S.stalls.length ? r.pick(S.stalls) : S.hearth, 8), r.pick(['keeping the books', 'treating someone', 'repairing gear', 'talking to visitors']));
      case 'trader': return go(near(r.pick(S.stalls.length ? S.stalls : [S.hearth]), 2), 'minding the stall');
      case 'child': return go(near(S.hearth, 20), r.pick(['playing', 'chasing a dog', 'carrying water']));
      case 'elder': return go(near(S.hearth, 6), r.pick(['sitting in the sun', 'mending clothes', 'complaining']));
      default: return go(near(r.pick(S.work), 8), work);
    }
  }
}

/** a deterministic little town plan around the node: homes, fire, work area, watch posts, stalls, gate */
function layout(node: Id, R: number, kind?: string): Spots {
  const rng = new Rng(`layout:${node}`);
  const rot = rng.range(0, Math.PI * 2);
  const at = (a: number, d: number): [number, number] => [Math.cos(a + rot) * d, Math.sin(a + rot) * d];
  const homes = Array.from({ length: 10 }, (_, i) => at((i / 10) * Math.PI * 2 + rng.range(-0.15, 0.15), R * rng.range(0.45, 0.65)));
  const work = Array.from({ length: 4 }, () => at(rng.range(-0.6, 0.6), R * rng.range(0.6, 0.95)));
  const posts = Array.from({ length: 6 }, (_, i) => at((i / 6) * Math.PI * 2, R));
  const stalls = kind === 'market' ? Array.from({ length: 5 }, (_, i) => at((i / 5) * Math.PI * 2, R * 0.25)) : [at(Math.PI * 0.5, R * 0.3)];
  return { homes, hearth: [0, 0], work, posts, stalls, gate: at(Math.PI, R * 1.1) };
}

function hashIndex(s: string, n: number) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h % Math.max(1, n);
}
