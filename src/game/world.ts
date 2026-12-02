/**
 * POPIÓŁ game rules on top of the BadFactions simulation: the survivor (needs, inventory, squad),
 * travelling across real Warsaw, scavenging, crafting, trading, jobs and encounters.
 *
 * The UI calls methods here and renders `Game` state; it never changes state directly. Time only
 * moves through `passMinutes`, which also advances the faction simulation hour by hour.
 */
import { Rng } from '../engine/rng';
import { canPlayerTrade, hostileToPlayer, LocalArea, playerDeed, playerPrice, resolveGroup, resolveRaid, Simulation, standing, groupPosition, assault } from '../engine';
import type { Group, SettlementState, SimEvent, SimState, ThemePack } from '../engine';
import { FISTS, ITEMS, LOOT, RECIPES, type Recipe } from './items';
import { buildWarsaw, crossesRiver, districtAt, type Geo, type Place, type WarsawWorld } from './warsaw';
import type { Setting } from '../tactics/mapgen';
import type { Unit, Weapon } from '../tactics/rules';
import type { StreetRouter } from './streets';

export const SAVE_KEY = 'popiol.save.v1';
const WALK_KMH = 4;

export interface Companion { id: string; name: string; seed: number; health: number; aim: number; weapon: string | null; faction: string }

export interface Job {
  id: string;
  kind: 'supply' | 'bounty' | 'courier';
  giver: string;          // settlement id
  faction: string;
  text: string;
  item?: string; count?: number;
  target?: string;        // faction (bounty) or settlement (courier)
  progress?: number;
  reward: number;
  rep: number;
  expires: number;        // hour
}

export interface Player {
  name: string;
  seed: number;
  x: number; y: number;
  health: number; food: number; water: number; energy: number; sick: number;
  inv: Record<string, number>;
  weapon: string | null;
  squad: Companion[];
  jobs: Job[];
  route: [number, number][];
  explored: string[];
  kills: number;
  daysSurvived: number;
}

export interface Encounter {
  id: string;
  title: string;
  text: string;
  faction?: string;       // undefined = wild animals
  hostile: boolean;
  enemies: EnemySpec[];
  setting: Setting;
  group?: string;         // sim group id
  place?: string;
  /** a raid on a settlement the player is at: fight for the defenders */
  raid?: string;          // sim group id of the raid
  defend?: string;        // settlement id
  allies?: EnemySpec[];
  canBribe?: number;      // talony
  fleeChance: number;
}

/** speed: tiles (2 m) a second; leave it out for the usual ~2 (a brisk run) */
export interface EnemySpec { name: string; hp: number; aim: number; mobility: number; speed?: number; weapon: Weapon; seed: number }

export interface BattleOutcome { won: boolean; fled: boolean; killed: number; playerHp: number; playerMaxHp: number; squad: { id: string; hp: number; maxHp: number }[]; ammoUsed: number }

export type Notice = { text: string; kind: 'info' | 'good' | 'bad' | 'radio' | 'loot' };

export class Game {
  sim: Simulation;
  world: WarsawWorld;
  geo: Geo;
  player: Player;
  places: Place[];
  rng: Rng;
  minute = 0;              // minutes into the current sim hour
  notices: Notice[] = [];
  onNotice?: (n: Notice) => void;
  /** an encounter waiting for the player's decision (the UI shows it and pauses travel) */
  pending?: Encounter;
  dead = false;
  private nextEnc = 1;
  /** places near the player, materialized into individual people (level of detail) */
  locals = new Map<string, LocalArea>();
  private localMinutes = 0;
  private localAt = -1e9;
  /** real streets to walk along (loaded after start; without it you walk cross-country) */
  router?: StreetRouter;
  static FOCUS_KM = 1.2;

  constructor(pack: ThemePack, geo: Geo, save?: GameSave, opts: { seed?: number } = {}) {
    this.geo = geo;
    this.world = buildWarsaw(geo, save?.seed ?? 'warszawa');
    if (save) {
      this.sim = Simulation.load(pack, save.sim);
      this.player = save.player;
      this.places = this.world.places.map((p) => ({ ...p, loot: save.loot[p.id] ?? p.loot }));
      this.rng = new Rng(save.rng);
      this.minute = save.minute;
    } else {
      this.sim = Simulation.create(pack, this.world.scenario);
      this.places = this.world.places;
      this.rng = new Rng(opts.seed ?? Date.now() % 1e9);
      const start = this.places.find((p) => p.id === 'muzeum_pow')!;
      this.player = {
        name: 'Survivor', seed: this.rng.int(1, 1e9),
        x: start.x - 0.6, y: start.y + 0.4,
        health: 85, food: 70, water: 60, energy: 80, sick: 0,
        inv: { canned_food: 2, water_bottle: 2, bandage: 2, knife: 1, pistol: 1, ammo_pistol: 12, talony: 30, matches: 1 },
        weapon: 'pistol', squad: [], jobs: [], route: [], explored: [], kills: 0, daysSurvived: 0,
      };
      this.reveal();
    }
    this.sim.on('*', (e) => this.radio(e));
    this.sim.on('raid.arrive', (e) => this.onRaidArrive(e.group!, e.settlement!));
    this.updateFocus();
  }

  // ───────────────────────────────────────────── level of detail

  /** materialize the places around the player; let go of the ones left behind */
  updateFocus() {
    const p = this.player;
    const near = this.sim.state.settlements
      .map((s) => this.sim.graph.nodes.get(s.node)!)
      .filter((n) => Math.hypot(n.x - p.x, n.y - p.y) < Game.FOCUS_KM)
      .map((n) => n.id);
    this.sim.setFocus(near);
    for (const [id, area] of [...this.locals]) if (!near.includes(id)) { area.dispose(); this.locals.delete(id); }
    for (const id of near) if (!this.locals.has(id)) this.locals.set(id, new LocalArea(this.sim, id, { maxPeople: 30, radius: 70 }));
  }

  /** raiders reached a place the player is close to: the player gets to decide */
  private onRaidArrive(groupId: string, settlementId: string) {
    const s = this.sim.settlement(settlementId);
    const g = this.sim.state.groups.find((x) => x.id === groupId);
    if (!s || !g) return;
    if (this.pending || this.dead) { resolveRaid(this.sim, groupId); return; }
    const att = this.sim.faction(g.faction)!;
    const n = this.sim.graph.nodes.get(s.node)!;
    const here = Math.hypot(n.x - this.player.x, n.y - this.player.y) < 0.45;
    const local = this.locals.get(s.node);
    const guards = (local?.npcs ?? []).filter((x) => x.role === 'guard' || x.role === 'leader').slice(0, 3);
    const k = Math.max(2, Math.min(7, Math.round(g.strength)));
    this.player.route = [];
    this.pending = {
      id: `e${this.nextEnc++}`,
      title: `${att.name} attack ${s.name}!`,
      text: here
        ? `Shouting at the gate. ${att.name} are storming ${s.name}. ${guards[0] ? `${guards[0].name} shoves a spare magazine at you: "You! Can you shoot?"` : 'The defenders are few.'}`
        : `Gunfire from ${s.name}, ${Math.round(Math.hypot(n.x - this.player.x, n.y - this.player.y) * 1000)} m away: ${att.name} are attacking it. You could run and help.`,
      faction: g.faction, hostile: true, enemies: Array.from({ length: k }, (_, i) => this.enemy(g.faction, i)), setting: 'city',
      raid: groupId, defend: s.id, fleeChance: 1,
      allies: guards.map((x) => ({ name: x.name, hp: 8, aim: 60, mobility: 6, weapon: { ...ITEMS[x.role === 'leader' ? 'pistol' : 'rifle'].weapon! }, seed: x.seed })),
    };
  }

  /** the player stays out of it: the dice decide what happens to the settlement */
  stayOut() {
    const e = this.pending;
    if (!e?.raid) return;
    this.pending = undefined;
    resolveRaid(this.sim, e.raid);
    this.say(`You keep your head down. Whatever happens at ${this.sim.settlement(e.defend ?? '')?.name ?? 'the gate'} happens without you.`, 'info');
  }

  // ───────────────────────────────────────────── time

  get hour() { return this.sim.hour; }
  clock() {
    const h = this.sim.hour % 24;
    return { day: Math.floor(this.sim.hour / 24) + 1, h, m: Math.floor(this.minute), night: h >= 21 || h < 5 };
  }

  /** the one way time moves: needs drain, the city simulates, places recover */
  passMinutes(min: number, activity: 'idle' | 'walk' | 'work' | 'rest' | 'sleep' = 'idle') {
    const p = this.player;
    const hours = min / 60;
    const drain = { idle: 1, walk: 1.6, work: 1.8, rest: 0.8, sleep: 0.6 }[activity];
    p.food = clamp(p.food - 1.3 * hours * drain);
    p.water = clamp(p.water - 2.0 * hours * drain);
    const e = { idle: -1.5, walk: -3, work: -4, rest: 6, sleep: 11 }[activity];
    p.energy = clamp(p.energy + e * hours);
    if (p.food <= 0) p.health -= 2 * hours;
    if (p.water <= 0) p.health -= 3 * hours;
    if (p.energy <= 0) p.health -= 1 * hours;
    if (p.sick > 50) p.health -= 0.6 * hours;
    p.sick = clamp(p.sick - 0.4 * hours);
    if ((activity === 'rest' || activity === 'sleep') && p.food > 20 && p.water > 20 && p.sick < 40) p.health += 1.5 * hours * (activity === 'sleep' ? 2 : 1);
    p.health = clamp(p.health);
    for (const c of p.squad) c.health = clamp(c.health + (activity === 'sleep' ? 3 : 0.5) * hours);
    if (p.health <= 0 && !this.dead) { this.dead = true; this.say('You collapse in the ash. Warsaw takes one more.', 'bad'); }

    this.minute += min;
    while (this.minute >= 60) {
      this.minute -= 60;
      const before = this.sim.day;
      this.sim.advance(1);
      if (this.sim.day !== before) this.newDay();
    }
    // people in materialized places move on; asking the engine ~10 times a second is plenty
    this.localMinutes += min;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (now - this.localAt >= 100 || this.localMinutes >= 30) {
      for (const a of this.locals.values()) a.update(this.localMinutes, this.minute);
      this.localMinutes = 0; this.localAt = now;
    }
  }

  private newDay() {
    this.player.daysSurvived++;
    for (const pl of this.places) pl.loot = Math.min(1, pl.loot + 0.015);
    this.player.jobs = this.player.jobs.filter((j) => {
      if (j.expires > this.hour) return true;
      this.say(`Job expired: ${j.text}`, 'bad');
      playerDeed(this.sim, j.faction, -2, 'let them down');
      return false;
    });
  }

  // ───────────────────────────────────────────── travel

  /** plan a walk to (x, y); crossing the Vistula goes over the nearest sensible bridge */
  travelTo(x: number, y: number) {
    const p = this.player;
    const streets = this.router?.route(p.x, p.y, x, y);
    if (streets) { p.route = streets; return; }
    if (!crossesRiver(this.geo, p.x, p.y, x, y)) { p.route = [[x, y]]; return; }
    let best: [number, number] | undefined; let bd = Infinity;
    for (const b of this.world.bridges) {
      const n = this.sim.graph.nodes.get(b.id)!;
      const d = Math.hypot(n.x - p.x, n.y - p.y) + Math.hypot(n.x - x, n.y - y);
      if (d < bd) { bd = d; best = [n.x, n.y]; }
    }
    p.route = best ? [best, [x, y]] : [[x, y]];
  }

  carried() { return Object.entries(this.player.inv).reduce((a, [id, n]) => a + (ITEMS[id]?.weight ?? 0) * n, 0); }
  capacity() { return 25 + (this.player.inv.backpack ? 15 : 0); }
  speedKmh() {
    let s = WALK_KMH;
    if (this.carried() > this.capacity()) s *= 0.5;
    if (this.player.energy < 15) s *= 0.7;
    if (this.player.health < 25) s *= 0.7;
    return s;
  }

  /**
   * Walk for up to `min` game minutes along the route. Returns the minutes actually used (an
   * encounter or arrival stops the walk early).
   */
  walk(min: number): number {
    const p = this.player;
    if (!p.route.length || this.pending || this.dead) return 0;
    let used = 0;
    while (used < min && p.route.length && !this.pending) {
      const step = Math.min(5, min - used);
      const [tx, ty] = p.route[0];
      const dist = Math.hypot(tx - p.x, ty - p.y);
      const can = (this.speedKmh() * step) / 60;
      if (can >= dist) { p.x = tx; p.y = ty; p.route.shift(); }
      else { p.x += ((tx - p.x) / dist) * can; p.y += ((ty - p.y) / dist) * can; }
      used += step;
      this.passMinutes(step, 'walk');
      this.reveal();
      this.updateFocus();
      this.rollTravelEncounter(step);
    }
    if (!p.route.length && !this.pending) {
      const s = this.nearbySettlement(), pl = this.nearbyPlace();
      if (s) this.say(`You arrive at ${s.name}.`);
      else if (pl) this.say(`You reach ${pl.name}.`);
    }
    return used;
  }

  private reveal() {
    const p = this.player;
    const set = new Set(this.player.explored);
    const r = 1.6;
    for (let gx = Math.floor((p.x - r) / 0.5); gx <= Math.ceil((p.x + r) / 0.5); gx++) {
      for (let gy = Math.floor((p.y - r) / 0.5); gy <= Math.ceil((p.y + r) / 0.5); gy++) {
        if (Math.hypot(gx * 0.5 - p.x, gy * 0.5 - p.y) <= r) set.add(`${gx},${gy}`);
      }
    }
    this.player.explored = [...set];
  }
  isExplored(x: number, y: number) { return this.exploredSet().has(`${Math.round(x / 0.5)},${Math.round(y / 0.5)}`); }
  private _ex?: { n: number; s: Set<string> };
  exploredSet() {
    if (!this._ex || this._ex.n !== this.player.explored.length) this._ex = { n: this.player.explored.length, s: new Set(this.player.explored) };
    return this._ex.s;
  }

  district() { return districtAt(this.geo, this.player.x, this.player.y); }
  dangerHere() {
    const d = this.district();
    const nearPlace = this.places.filter((pl) => pl.district === d?.id);
    const base = nearPlace.length ? nearPlace.reduce((a, pl) => a + pl.danger, 0) / nearPlace.length : 0.3;
    return base * (this.clock().night ? 1.5 : 1);
  }

  nearbySettlement(r = 0.45): SettlementState | undefined {
    const p = this.player;
    return this.sim.state.settlements.find((s) => { const n = this.sim.graph.nodes.get(s.node)!; return Math.hypot(n.x - p.x, n.y - p.y) < r; });
  }
  nearbyPlace(r = 0.35): Place | undefined {
    const p = this.player;
    let best: Place | undefined; let bd = r;
    for (const pl of this.places) { const d = Math.hypot(pl.x - p.x, pl.y - p.y); if (d < bd) { bd = d; best = pl; } }
    return best;
  }

  /** where a sim group is on the map, in km */
  groupXY(g: Group): [number, number] {
    const { a, b, t } = groupPosition(g);
    const na = this.sim.graph.nodes.get(a)!, nb = this.sim.graph.nodes.get(b)!;
    return [na.x + (nb.x - na.x) * t, na.y + (nb.y - na.y) * t];
  }

  private rollTravelEncounter(min: number) {
    const p = this.player;
    // faction groups on the road
    for (const g of this.sim.state.groups) {
      const [gx, gy] = this.groupXY(g);
      if (Math.hypot(gx - p.x, gy - p.y) > 0.5) continue;
      if (this.rng.chance(0.5)) continue; // you might slip past
      this.pending = this.groupEncounter(g);
      return;
    }
    const chance = this.dangerHere() * 0.035 * (min / 15);
    if (this.rng.chance(chance)) this.pending = this.randomEncounter();
  }

  // ───────────────────────────────────────────── encounters

  private enemy(faction: string | undefined, i: number): EnemySpec {
    const r = this.rng;
    const seed = r.int(1, 1e9);
    const gun = (id: string) => ({ ...ITEMS[id].weapon! });
    switch (faction) {
      case 'zarazeni': {
        const kind = r.pick(['Infected', 'Shambler', 'Runner', 'Bloated one', 'Infected']);
        const speed = kind === 'Runner' ? 2.3 : kind === 'Bloated one' ? 0.45 : r.range(0.55, 0.8);
        return { name: kind, hp: kind === 'Bloated one' ? r.int(9, 12) : r.int(5, 8), aim: 62, mobility: 6, speed, weapon: { name: 'Claws', damage: [2, 4], range: 1, clip: 1, melee: true, cooldown: 1.3 }, seed };
      }
      case undefined: return { name: 'Stray dog', hp: r.int(3, 5), aim: 60, mobility: 9, speed: 3.4, weapon: { name: 'Bite', damage: [1, 3], range: 1, clip: 1, melee: true }, seed };
      case 'psy': return { name: r.pick(['Dog', 'Mongrel', 'Pitbull', 'Rottweiler']) + ` ${i + 1}`, hp: r.int(6, 8), aim: 52, mobility: 6, weapon: r.pick([gun('pistol'), gun('pipe_club'), gun('shotgun'), gun('pistol')]), seed };
      case 'straz': return { name: `Guardsman ${i + 1}`, hp: 8, aim: 66, mobility: 6, weapon: r.chance(0.6) ? gun('rifle') : gun('pistol'), seed };
      case 'syrena': return { name: r.pick(['Sister', 'Brother', 'Acolyte']) + ` ${i + 1}`, hp: 7, aim: 55, mobility: 7, weapon: r.chance(0.5) ? { name: 'Sabre', damage: [3, 5], range: 1, clip: 1, melee: true } : gun('shotgun'), seed };
      default: return { name: `Militia ${i + 1}`, hp: 7, aim: 55, mobility: 6, weapon: r.pick([gun('pistol'), gun('rifle'), gun('shotgun')]), seed };
    }
  }

  private setting(): Setting {
    const d = this.district()?.id ?? '';
    if (['srodmiescie', 'wola', 'praga_pln', 'ochota', 'zoliborz'].includes(d)) return 'city';
    if (['wawer', 'wesola', 'bielany', 'wilanow'].includes(d)) return this.rng.chance(0.5) ? 'park' : 'suburb';
    if (['ursus', 'targowek', 'wlochy'].includes(d)) return 'industrial';
    return 'suburb';
  }

  randomEncounter(): Encounter {
    const d = this.district()?.id ?? '';
    const night = this.clock().night;
    const infectedLand = ['srodmiescie', 'praga_pld', 'targowek', 'rembertow', 'wola'].includes(d);
    const dogsLand = ['targowek', 'bialoleka', 'praga_pln'].includes(d);
    const roll = this.rng.next();
    const n = (a: number, b: number) => this.rng.int(a, b);
    if ((infectedLand && roll < 0.6) || (night && roll < 0.4)) {
      const k = n(2, 5);
      return { id: `e${this.nextEnc++}`, title: 'The Infected', text: `${k} infected stumble out of a doorway. They have seen you. They are hungry.`, faction: 'zarazeni', hostile: true, enemies: Array.from({ length: k }, (_, i) => this.enemy('zarazeni', i)), setting: this.setting(), fleeChance: 0.55 };
    }
    if (dogsLand && hostileToPlayer(this.sim, 'psy') && roll < 0.85) {
      const k = n(2, 4);
      return { id: `e${this.nextEnc++}`, title: 'Wild Dogs', text: `A Wild Dogs patrol blocks the street. "Nice boots. Hand them over. And everything else."`, faction: 'psy', hostile: true, enemies: Array.from({ length: k }, (_, i) => this.enemy('psy', i)), setting: this.setting(), canBribe: 25 + k * 10, fleeChance: 0.4 };
    }
    if (roll < 0.75) {
      const k = n(2, 4);
      return { id: `e${this.nextEnc++}`, title: 'Stray dogs', text: `A pack of ${k} half-starved dogs circles you, growling.`, hostile: true, enemies: Array.from({ length: k }, (_, i) => this.enemy(undefined, i)), setting: this.setting(), fleeChance: 0.3 };
    }
    // nothing hostile: a moment of quiet with a reward
    const finds = [['canned_food', 1], ['dirty_water', 2], ['talony', 6], ['cigarettes', 1], ['bandage', 1]] as const;
    const [item, k] = this.rng.pick(finds);
    this.give(item, k);
    return { id: `e${this.nextEnc++}`, title: 'A quiet moment', text: `You find a dead courier under a tram shelter. In the bag: ${k}× ${ITEMS[item].name}. You say a few words for them.`, hostile: false, enemies: [], setting: 'city', fleeChance: 1 };
  }

  private groupEncounter(g: Group): Encounter {
    const f = this.sim.faction(g.faction)!;
    const hostile = hostileToPlayer(this.sim, g.faction);
    const k = Math.max(2, Math.min(6, Math.round(g.strength)));
    const what = g.kind === 'caravan' ? this.sim.pack.terms.caravan.toLowerCase() : g.kind === 'raid' ? 'war band' : 'group';
    const cargo = Object.entries(g.cargo).filter(([, v]) => v > 0).map(([r, v]) => `${Math.round(v)} ${this.sim.resources.get(r)?.name.toLowerCase()}`).slice(0, 3).join(', ');
    return {
      id: `e${this.nextEnc++}`, title: `${f.name} ${what}`,
      text: hostile
        ? `A ${what} of ${f.name} spots you. They are not friendly.${cargo ? ` They carry ${cargo}.` : ''}`
        : `You meet a ${what} of ${f.name} (${standing(f.playerRep)}). ${k} armed people.${cargo ? ` They carry ${cargo}.` : ''} You could let them pass, or...`,
      faction: g.faction, hostile, enemies: Array.from({ length: k }, (_, i) => this.enemy(g.faction, i)), setting: this.setting(), group: g.id,
      canBribe: hostile && !f.monstrous ? 30 + k * 10 : undefined, fleeChance: 0.45,
    };
  }

  /** player chose not to fight */
  flee(): boolean {
    const e = this.pending;
    if (!e) return true;
    if (e.raid) { this.stayOut(); return true; }
    const ok = this.rng.chance(e.fleeChance * (this.player.energy > 30 ? 1 : 0.6));
    this.passMinutes(10, 'walk');
    if (ok || !e.hostile) {
      this.say(e.hostile ? 'You run until your lungs burn. They lose you in the ruins.' : 'You move on.', e.hostile ? 'good' : 'info');
      this.pending = undefined; this.player.route = [];
      return true;
    }
    this.say("You can't shake them. Fight!", 'bad');
    e.fleeChance = 0;
    return false;
  }

  bribe(): boolean {
    const e = this.pending;
    if (!e?.canBribe || (this.player.inv.talony ?? 0) < e.canBribe) return false;
    this.take('talony', e.canBribe);
    this.say(`You pay ${e.canBribe} talony. They laugh and let you go.`, 'info');
    if (e.faction) playerDeed(this.sim, e.faction, 2, 'paid tribute');
    this.pending = undefined;
    return true;
  }

  /** the player decided to attack a non-hostile group */
  provoke() {
    const e = this.pending;
    if (!e || !e.faction) return;
    playerDeed(this.sim, e.faction, -15, 'ambushed their people', 'murder');
    e.hostile = true;
  }

  /** build the units for a battle from the encounter and the player's squad */
  battleUnits(e: Encounter): { player: Unit[]; enemies: Unit[] } {
    const p = this.player;
    const weaponOf = (id: string | null) => (id && ITEMS[id]?.weapon) ? { ...ITEMS[id].weapon! } : { ...FISTS };
    const ammoFor = (w: Weapon & { ammoItem?: string }) => w.melee ? 1 : Math.min(w.clip, p.inv[w.ammoItem ?? ''] ?? 0);
    const vest = p.inv.armor_vest ? 4 : 0;
    const maxHp = 10 + vest;
    const me: Unit = {
      id: 'player', name: p.name, team: 'player', x: 0, y: 0, hp: Math.max(1, Math.round((p.health / 100) * maxHp)), maxHp, aim: 68, mobility: 6,
      weapon: weaponOf(p.weapon), ammo: 0, medkits: (p.inv.medkit ?? 0) + Math.floor((p.inv.bandage ?? 0) / 2), meta: { seed: p.seed, player: true },
    };
    me.ammo = ammoFor(me.weapon);
    const squad: Unit[] = p.squad.map((c) => {
      const w = weaponOf(c.weapon);
      return { id: c.id, name: c.name, team: 'player', x: 0, y: 0, hp: Math.max(1, Math.round(c.health / 10)), maxHp: 10, aim: c.aim, mobility: 6, weapon: w, ammo: w.melee ? 1 : w.clip, medkits: 0, meta: { seed: c.seed, faction: c.faction } };
    });
    for (const [i, a] of (e.allies ?? []).entries()) {
      squad.push({ id: `ally${i}`, name: a.name, team: 'player', faction: this.sim.settlement(e.defend ?? '')?.faction, x: 0, y: 0, hp: a.hp, maxHp: a.hp, aim: a.aim, mobility: a.mobility, weapon: a.weapon, ammo: a.weapon.clip, medkits: 0, meta: { seed: a.seed, ally: true } });
    }
    const enemies: Unit[] = e.enemies.map((s, i) => ({
      id: `en${i}`, name: s.name, team: 'enemy', faction: e.faction, x: 0, y: 0, hp: s.hp, maxHp: s.hp, aim: s.aim, mobility: s.mobility, speed: s.speed,
      weapon: s.weapon, ammo: s.weapon.clip, medkits: e.faction === 'straz' ? 1 : 0, meta: { seed: s.seed, faction: e.faction },
    }));
    return { player: [me, ...squad], enemies };
  }

  /**
   * Gunfire draws more of the infected (Project Zomboid rules): for a fight with them, who comes
   * next when the noise builds up. Undefined for fights where nobody else is listening.
   */
  reinforcements(e: Encounter): ((n: number) => Unit | undefined) | undefined {
    if (e.faction !== 'zarazeni') return undefined;
    return (n) => {
      const s = this.enemy('zarazeni', n);
      return {
        id: `late${n}`, name: s.name, team: 'enemy', faction: 'zarazeni', x: 0, y: 0, hp: s.hp, maxHp: s.hp, aim: s.aim, mobility: s.mobility, speed: s.speed,
        weapon: s.weapon, ammo: 1, medkits: 0, meta: { seed: s.seed, faction: 'zarazeni' },
      };
    };
  }

  /** apply what happened in a battle */
  finishBattle(e: Encounter, r: BattleOutcome) {
    const p = this.player;
    const me = r.squad.find((s) => s.id === 'player');
    p.health = clamp(Math.round(((me?.hp ?? 0) / Math.max(1, me?.maxHp ?? 10)) * 100));
    // companions
    p.squad = p.squad.filter((c) => {
      const u = r.squad.find((s) => s.id === c.id);
      if (!u || u.hp <= 0) { this.say(`${c.name} died in the fight.`, 'bad'); return false; }
      c.health = clamp(Math.round((u.hp / u.maxHp) * 100));
      return true;
    });
    // ammo spent
    const w = p.weapon ? ITEMS[p.weapon]?.weapon : undefined;
    if (w?.ammoItem) this.take(w.ammoItem, Math.min(r.ammoUsed, p.inv[w.ammoItem] ?? 0));
    p.kills += r.killed;
    this.passMinutes(30, 'work');

    if (r.won) {
      this.say(`You won. ${r.killed} enemies down.`, 'good');
      this.battleLoot(e);
      for (const j of p.jobs) if (j.kind === 'bounty' && j.target === e.faction) j.progress = (j.progress ?? 0) + r.killed;
    } else if (r.fled) this.say('You got away, barely.', 'info');
    if (e.faction && !this.sim.isMonstrous(e.faction) && r.killed > 0) playerDeed(this.sim, e.faction, -4 * r.killed, `killed ${r.killed} of them`, 'murder');
    if (e.faction === 'zarazeni' && r.killed > 0) {
      // everybody likes the people who thin out the infected
      for (const f of this.sim.state.factions) if (!f.monstrous) playerDeed(this.sim, f.id, 0.4 * r.killed, 'killed infected');
    }
    if (e.raid) {
      // the game played the raid out; tell the world how it went
      const alliesDead = r.squad.filter((s) => s.id.startsWith('ally') && s.hp <= 0).length;
      const s = this.sim.settlement(e.defend ?? '');
      resolveRaid(this.sim, e.raid, { attackersWon: !r.won, attackersKilled: r.killed, defendersKilled: alliesDead + (r.won ? 0 : 2), playerSide: 'defenders' });
      if (s && r.won) {
        playerDeed(this.sim, s.faction, 15, `defended ${s.name}`, 'charity');
        this.give('talony', 20 + r.killed * 5);
        this.say(`${s.name} cheers. The ${s.people.find((p) => p.alive && p.role === 0)?.title.toLowerCase() ?? 'leader'} presses ${20 + r.killed * 5} talony into your hand.`, 'good');
      }
    } else if (e.group) resolveGroup(this.sim, e.group, { killed: r.killed, destroyed: r.won, byPlayer: true });
    if (e.place) { const pl = this.places.find((x) => x.id === e.place); if (pl && r.won) pl.danger = Math.max(0.05, pl.danger - 0.1); }
    if (p.health <= 0) { this.dead = true; this.say('You fall. The ash settles over you.', 'bad'); }
    this.pending = undefined;
  }

  private battleLoot(e: Encounter) {
    const loot: Record<string, number> = {};
    const add = (id: string, n: number) => { if (n > 0) loot[id] = (loot[id] ?? 0) + n; };
    for (const s of e.enemies) {
      if (!e.faction) { if (this.rng.chance(0.6)) add('rat_meat', 1); continue; }
      if (e.faction === 'zarazeni') { if (this.rng.chance(0.25)) add(this.rng.pick(['bandage', 'talony', 'cigarettes', 'canned_food']), 1); continue; }
      if (s.weapon.name === 'P-64 pistol' || s.weapon.name === 'Pistol') add('ammo_pistol', this.rng.int(1, 4));
      if (s.weapon.name === 'Shotgun') add('ammo_shells', this.rng.int(1, 3));
      if (s.weapon.name === 'Kałasznikow') add('ammo_rifle', this.rng.int(1, 4));
      add('talony', this.rng.int(0, 6));
      if (this.rng.chance(0.15)) { const gun = Object.entries(ITEMS).find(([, d]) => d.weapon?.name === s.weapon.name)?.[0]; if (gun) add(gun, 1); }
      if (this.rng.chance(0.3)) add(this.rng.pick(['canned_food', 'water_bottle', 'bandage', 'vodka', 'cigarettes']), 1);
    }
    if (e.group) {
      const g = this.sim.state.groups.find((x) => x.id === e.group);
      if (g) for (const [res, n] of Object.entries(g.cargo)) {
        const item = Object.values(ITEMS).find((d) => d.res === res);
        if (item) add(item.id, Math.min(20, Math.floor(n * 0.5)));
      }
    }
    for (const [id, n] of Object.entries(loot)) this.give(id, n);
    const list = Object.entries(loot).map(([id, n]) => `${n}× ${ITEMS[id].name}`).join(', ');
    if (list) this.say(`Loot: ${list}`, 'loot');
  }

  // ───────────────────────────────────────────── actions in place

  scavenge(): { ok: boolean; found?: Record<string, number> } {
    const pl = this.nearbyPlace();
    if (!pl || this.pending || this.dead) return { ok: false };
    const s = this.nearbySettlement();
    if (s && !this.sim.isMonstrous(s.faction)) { this.say(`${s.name} belongs to ${this.sim.faction(s.faction)?.name}. Scavenging here would be stealing.`, 'bad'); return { ok: false }; }
    const hours = this.player.inv.crowbar ? 1.5 : 2;
    this.passMinutes(hours * 60, 'work');
    if (!this.player.inv.gas_mask && pl.danger > 0.55) this.player.sick = clamp(this.player.sick + 6);
    const table = LOOT[pl.type] ?? LOOT.flats;
    const rolls = Math.round(pl.loot * 3 + (this.player.inv.lockpick ? 1 : 0) + this.rng.next());
    const found: Record<string, number> = {};
    for (let i = 0; i < rolls; i++) {
      const [id, , a, b] = this.rng.weighted(table, (t) => t[1])!;
      found[id] = (found[id] ?? 0) + this.rng.int(a, b);
    }
    pl.loot = Math.max(0, pl.loot - 0.3);
    for (const [id, n] of Object.entries(found)) this.give(id, n);
    const list = Object.entries(found).map(([id, n]) => `${n}× ${ITEMS[id].name}`).join(', ');
    this.say(list ? `${pl.name}: you find ${list}.` : `${pl.name} has been picked clean.`, list ? 'loot' : 'info');
    // something lives here
    if (this.rng.chance(pl.danger * 0.35)) {
      const e = this.randomEncounter();
      if (e.hostile) { e.place = pl.id; e.text = `While you search ${pl.name}: ` + e.text; this.pending = e; }
    }
    return { ok: true, found };
  }

  rest(hours: number, safe = false) {
    if (this.pending || this.dead) return;
    const act = hours >= 4 ? 'sleep' : 'rest';
    for (let h = 0; h < hours; h++) {
      this.passMinutes(60, act);
      if (!safe && this.rng.chance(this.dangerHere() * 0.04)) {
        this.pending = this.randomEncounter();
        if (this.pending.hostile) { this.pending.text = 'You wake to noises. ' + this.pending.text; this.pending.fleeChance *= 0.6; return; }
        this.pending = undefined;
      }
    }
    this.say(act === 'sleep' ? `You sleep ${hours} hours.` : `You rest for ${hours} hour${hours > 1 ? 's' : ''}.`);
  }

  /** pay for a safe bed in a friendly settlement */
  innRest(): boolean {
    const s = this.nearbySettlement();
    if (!s || !canPlayerTrade(this.sim, s)) return false;
    const cost = Math.round(5 * playerPrice(this.sim, s, 'food', 'buy') / 4);
    if ((this.player.inv.talony ?? 0) < cost) { this.say(`A bed costs ${cost} talony.`, 'bad'); return false; }
    this.take('talony', cost);
    this.sim.addStock(s, 'talony', cost);
    this.rest(8, true);
    this.player.food = clamp(this.player.food + 15); this.player.water = clamp(this.player.water + 20);
    this.say(`A cot, a bowl of soup and a locked door at ${s.name} (${cost} talony).`, 'good');
    return true;
  }

  use(id: string): boolean {
    const d = ITEMS[id];
    if (!d?.use || !this.player.inv[id]) return false;
    const p = this.player;
    p.food = clamp(p.food + (d.use.food ?? 0));
    p.water = clamp(p.water + (d.use.water ?? 0));
    p.health = clamp(p.health + (d.use.health ?? 0));
    p.energy = clamp(p.energy + (d.use.energy ?? 0));
    p.sick = clamp(p.sick + (d.use.sick ?? 0));
    this.take(id, 1);
    this.passMinutes(5);
    this.say(d.use.text);
    return true;
  }

  equip(id: string | null) { if (id === null || (this.player.inv[id] && ITEMS[id]?.weapon)) this.player.weapon = id; }

  canCraft(r: Recipe) {
    if (r.tool && !this.player.inv[r.tool]) return false;
    return Object.entries(r.needs).every(([id, n]) => (this.player.inv[id] ?? 0) >= n);
  }
  craft(id: string): boolean {
    const r = RECIPES.find((x) => x.id === id);
    if (!r || !this.canCraft(r) || this.pending) return false;
    for (const [i, n] of Object.entries(r.needs)) this.take(i, n);
    this.passMinutes(r.hours * 60, 'work');
    this.give(r.out, r.n);
    this.say(`Crafted ${r.n}× ${ITEMS[r.out].name}.`, 'good');
    return true;
  }

  give(id: string, n: number) { if (n > 0) this.player.inv[id] = (this.player.inv[id] ?? 0) + n; }
  take(id: string, n: number) {
    const left = (this.player.inv[id] ?? 0) - n;
    if (left > 0) this.player.inv[id] = left; else delete this.player.inv[id];
    if (left <= 0 && this.player.weapon === id) this.player.weapon = null;
  }

  // ───────────────────────────────────────────── trading

  /** what the settlement sells (items for its resources) and buys, with prices */
  market(s: SettlementState) {
    const rows: { item: string; res?: string; buy: number; sell: number; stock: number }[] = [];
    const seen = new Set<string>();
    for (const d of Object.values(ITEMS)) {
      if (d.id === 'talony') continue;
      if (d.res) {
        const stock = d.res === 'ammo' ? Math.floor((s.stock.ammo ?? 0) / 3) : Math.floor(s.stock[d.res] ?? 0);
        rows.push({ item: d.id, res: d.res, buy: Math.max(1, Math.round(playerPrice(this.sim, s, d.res, 'buy'))), sell: Math.max(0, Math.round(playerPrice(this.sim, s, d.res, 'sell'))), stock });
      } else if (d.value) {
        const k = this.sim.kinds.get(s.kind)?.id;
        const offers = k === 'market' || (k === 'workshop' && (d.weapon || ['scrap_metal', 'nails', 'duct_tape', 'battery', 'electronics'].includes(d.id))) || (k === 'fort' && d.weapon);
        const repF = 1 - Math.max(-0.4, Math.min(0.25, (this.sim.faction(s.faction)?.playerRep ?? 0) / 300));
        rows.push({ item: d.id, buy: Math.round(d.value * 1.3 * repF), sell: Math.max(1, Math.round(d.value * 0.6 / repF)), stock: offers ? 2 + (hash(s.id + d.id + this.sim.day) % 4) : 0 });
      }
      seen.add(d.id);
    }
    return rows;
  }

  buy(s: SettlementState, item: string, n = 1): boolean {
    const row = this.market(s).find((r) => r.item === item);
    if (!row || row.stock < n) return false;
    const cost = row.buy * n;
    if ((this.player.inv.talony ?? 0) < cost) { this.say('Not enough talony.', 'bad'); return false; }
    this.take('talony', cost);
    this.sim.addStock(s, 'talony', cost);
    if (row.res) this.sim.addStock(s, row.res, -n * (row.res === 'ammo' ? 3 : 1));
    this.give(item, n);
    playerDeed(this.sim, s.faction, Math.min(1, cost / 80), 'trade', 'trade');
    return true;
  }

  sell(s: SettlementState, item: string, n = 1): boolean {
    const row = this.market(s).find((r) => r.item === item);
    if (!row || (this.player.inv[item] ?? 0) < n) return false;
    const pay = row.sell * n;
    if ((s.stock.talony ?? 0) < pay) { this.say(`${s.name} can't pay that much.`, 'bad'); return false; }
    this.take(item, n);
    this.sim.addStock(s, 'talony', -pay);
    if (row.res) this.sim.addStock(s, row.res, n);
    this.give('talony', pay);
    playerDeed(this.sim, s.faction, Math.min(1, pay / 80), 'trade', 'trade');
    return true;
  }

  // ───────────────────────────────────────────── jobs & recruits

  /** jobs come from the simulation: what the settlement actually lacks, who it is actually fighting */
  jobsAt(s: SettlementState): Job[] {
    const out: Job[] = [];
    const rng = new Rng(`${s.id}:${this.sim.day}`);
    const days = 3;
    // supply: whatever they are shortest of
    let worst: string | undefined; let wd = 4;
    for (const r of this.sim.pack.resources) {
      const need = this.sim.dailyNeed(s, r.id);
      if (!need) continue;
      const d = (s.stock[r.id] ?? 0) / need;
      if (d < wd) { wd = d; worst = r.id; }
    }
    if (worst) {
      const item = Object.values(ITEMS).find((d) => d.res === worst && !d.weapon)!;
      const count = rng.int(4, 10);
      out.push({ id: `${s.id}:supply:${this.sim.day}`, kind: 'supply', giver: s.id, faction: s.faction, item: item.id, count,
        text: `Bring ${count}× ${item.name} to ${s.name}. They are running out.`, reward: Math.round(count * this.sim.price(s, worst) * 1.4), rep: 6, expires: this.hour + 24 * days });
    }
    // bounty: someone they are at war with
    const enemies = this.sim.state.factions.filter((f) => f.alive && f.id !== s.faction && this.sim.atWar(s.faction, f.id));
    if (enemies.length) {
      const f = rng.pick(enemies);
      const count = f.monstrous ? rng.int(4, 8) : rng.int(2, 4);
      out.push({ id: `${s.id}:bounty:${f.id}:${this.sim.day}`, kind: 'bounty', giver: s.id, faction: s.faction, target: f.id, count, progress: 0,
        text: `Kill ${count} of ${f.name}. ${f.monstrous ? 'Burn them out.' : 'They had it coming.'}`, reward: count * (f.monstrous ? 8 : 15), rep: 8, expires: this.hour + 24 * (days + 2) });
    }
    // courier: to another settlement of the same faction or an ally
    const partners = this.sim.state.settlements.filter((t) => t !== s && (t.faction === s.faction || this.sim.stance(s.faction, t.faction) === 'alliance'));
    if (partners.length) {
      const t = rng.pick(partners);
      const km = Math.hypot(this.sim.graph.nodes.get(t.node)!.x - this.sim.graph.nodes.get(s.node)!.x, this.sim.graph.nodes.get(t.node)!.y - this.sim.graph.nodes.get(s.node)!.y);
      out.push({ id: `${s.id}:courier:${t.id}:${this.sim.day}`, kind: 'courier', giver: s.id, faction: s.faction, target: t.id,
        text: `Carry a sealed parcel to ${t.name}. Don't open it.`, reward: Math.round(12 + km * 4), rep: 5, expires: this.hour + 24 * days });
    }
    return out.filter((j) => !this.player.jobs.some((x) => x.id === j.id));
  }

  takeJob(j: Job) { if (this.player.jobs.length < 5) { this.player.jobs.push(j); this.say(`New job: ${j.text}`, 'info'); } }

  /** hand in whatever can be handed in here */
  turnIn(s: SettlementState): Job[] {
    const done: Job[] = [];
    this.player.jobs = this.player.jobs.filter((j) => {
      let ok = false;
      if (j.kind === 'supply' && j.giver === s.id && (this.player.inv[j.item!] ?? 0) >= j.count!) {
        this.take(j.item!, j.count!); this.sim.addStock(s, ITEMS[j.item!].res!, j.count!); ok = true;
      }
      if (j.kind === 'bounty' && j.giver === s.id && (j.progress ?? 0) >= j.count!) ok = true;
      if (j.kind === 'courier' && j.target === s.id) ok = true;
      if (!ok) return true;
      this.give('talony', j.reward);
      playerDeed(this.sim, j.faction, j.rep, 'did a job', 'charity');
      if (j.kind === 'courier' && s.faction !== j.faction) playerDeed(this.sim, s.faction, 3, 'delivered a parcel');
      this.say(`Job done: +${j.reward} talony, ${this.sim.faction(j.faction)?.name} are pleased.`, 'good');
      done.push(j);
      return false;
    });
    return done;
  }

  recruits(s: SettlementState): Companion[] {
    const f = this.sim.faction(s.faction);
    if (!f || f.monstrous || f.playerRep < 15) return [];
    const rng = new Rng(`${s.id}:hire:${Math.floor(this.sim.day / 3)}`);
    const first = ['Kasia', 'Marek', 'Ola', 'Bartek', 'Gosia', 'Tomek', 'Zosia', 'Piotr', 'Ania', 'Kuba', 'Ewa', 'Wojtek', 'Magda', 'Staszek', 'Basia', 'Janek'];
    const nick = ['the Plumber', 'Two-Shots', 'Grandma', 'the Student', 'Tram Driver', 'Pierogi', 'the Priest', 'Lucky', 'the Accountant', 'Sniper', 'Socks', 'the Bear'];
    return Array.from({ length: 2 }, (_, i) => ({
      id: `c_${s.id}_${Math.floor(this.sim.day / 3)}_${i}`, name: `${rng.pick(first)} "${rng.pick(nick)}"`, seed: rng.int(1, 1e9),
      health: 100, aim: rng.int(52, 72), weapon: rng.pick(['pistol', 'shotgun', 'rifle', 'pipe_club', 'pistol']), faction: s.faction,
    })).filter((c) => !this.player.squad.some((x) => x.id === c.id));
  }
  hireCost(c: Companion) { return 30 + (c.aim - 50) * 3 + (c.weapon === 'rifle' ? 40 : c.weapon === 'shotgun' ? 25 : 10); }
  hire(c: Companion): boolean {
    const cost = this.hireCost(c);
    if (this.player.squad.length >= 3 || (this.player.inv.talony ?? 0) < cost) return false;
    this.take('talony', cost);
    this.player.squad.push(c);
    this.say(`${c.name} joins you.`, 'good');
    return true;
  }

  /** attack a settlement (infected nests, enemy camps) */
  assault(s: SettlementState): Encounter {
    const f = this.sim.faction(s.faction)!;
    const k = Math.max(3, Math.min(8, Math.round(s.defense / 3)));
    const e: Encounter = {
      id: `e${this.nextEnc++}`, title: `Assault on ${s.name}`, text: `You move on ${s.name}. ${f.monstrous ? 'The smell hits you first.' : 'Someone shouts on the wall.'}`,
      faction: s.faction, hostile: true, enemies: Array.from({ length: k }, (_, i) => this.enemy(s.faction, i)), setting: 'city', fleeChance: 0.3,
    };
    if (!f.monstrous) playerDeed(this.sim, s.faction, -20, `attacked ${s.name}`, 'murder');
    this.pending = e;
    return e;
  }
  /** after a won assault: hurt the settlement in the simulation too */
  applyAssault(s: SettlementState, killed: number) {
    // the engine takes it from here: casualties, and if nobody is left the place is cleared,
    // its enemies are grateful and the chronicle remembers
    assault(this.sim, s.id, killed);
    if (!this.sim.settlement(s.id)) this.say(`${s.name} is cleared.`, 'good');
  }

  // ───────────────────────────────────────────── news

  private radio(e: SimEvent) {
    // you hear about things nearby, or everything if you carry a radio
    const near = (node?: string) => {
      if (!node) return false;
      const n = this.sim.graph.nodes.get(node);
      return !!n && Math.hypot(n.x - this.player.x, n.y - this.player.y) < 4;
    };
    const s = e.settlement ? this.sim.settlement(e.settlement) : undefined;
    const loud = ['stance', 'settlement.captured', 'faction.destroyed', 'settlement.abandoned', 'player.rep'].includes(e.type);
    if (loud || this.player.inv.radio || near(e.node ?? s?.node)) {
      if (e.type === 'caravan.depart' || e.type === 'caravan.arrive') return;
      this.say(e.text, e.type === 'player.rep' ? 'info' : 'radio');
    }
  }

  say(text: string, kind: Notice['kind'] = 'info') {
    const n = { text, kind };
    this.notices.push(n);
    if (this.notices.length > 200) this.notices.shift();
    this.onNotice?.(n);
  }

  // ───────────────────────────────────────────── save

  save(): GameSave {
    return { v: 1, seed: this.world.scenario.seed, sim: this.sim.save(), player: this.player, loot: Object.fromEntries(this.places.map((p) => [p.id, Math.round(p.loot * 100) / 100])), rng: this.rng.state, minute: this.minute };
  }
}

export interface GameSave { v: 1; seed: number | string; sim: SimState; player: Player; loot: Record<string, number>; rng: number[]; minute: number }

const clamp = (x: number) => Math.max(0, Math.min(100, x));
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; }
