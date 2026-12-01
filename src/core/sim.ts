/**
 * The Simulation: owns a SimState and advances it hour by hour.
 *
 *   const sim = Simulation.create(pack, scenario);
 *   sim.on('raid.result', (e) => console.log(e.text));
 *   sim.advance(24);                 // one day passes
 *   const save = sim.save();         // plain JSON
 *   const again = Simulation.load(pack, save);
 *
 * Each hour: groups move. Each day (at midnight): economy, diplomacy, trade, raids, random events,
 * player-reputation drift. Systems live in ./systems/*, each a plain function over (sim) so they can
 * be read, tested and ported one by one.
 */
import { Graph } from './graph';
import { Rng } from './rng';
import { DEFAULT_RULES, type Rules } from './rules';
import type {
  FactionState, Group, Id, ResourceDef, Scenario, SettlementKindDef, SettlementState, SimEvent,
  SimEventType, SimState, Stance, ThemePack, TraitDef,
} from './types';
import { relKey } from './types';
import { runEconomy } from './systems/economy';
import { runDiplomacy, stanceFor } from './systems/diplomacy';
import { moveGroups, planCaravans, planRaids } from './systems/groups';
import { runRandomEvents } from './systems/events';
import { driftPlayerRep } from './systems/player';
import { validateScenario } from './validate';
import { record, pruneTraces } from './chronicle';
import { runPeople, seedPeople } from './systems/people';

type Listener = (e: SimEvent) => void;

export class Simulation {
  readonly pack: ThemePack;
  readonly rules: Rules;
  readonly state: SimState;
  readonly graph: Graph;
  rng: Rng;

  // fast lookups (rebuilt on load)
  readonly resources = new Map<Id, ResourceDef>();
  readonly traits = new Map<Id, TraitDef>();
  readonly kinds = new Map<Id, SettlementKindDef>();
  private listeners = new Map<string, Listener[]>();

  private constructor(pack: ThemePack, state: SimState) {
    this.pack = pack;
    this.rules = { ...DEFAULT_RULES, ...pack.rules, ...state.scenario.rules };
    this.state = state;
    this.graph = new Graph(state.scenario.nodes, state.scenario.edges);
    this.rng = new Rng(state.rng);
    for (const r of pack.resources) this.resources.set(r.id, r);
    for (const t of pack.traits) this.traits.set(t.id, t);
    for (const k of pack.settlementKinds) this.kinds.set(k.id, k);
  }

  /** a fresh world from a scenario; throws if the scenario doesn't fit the pack */
  static create(pack: ThemePack, scenario: Scenario): Simulation {
    const problems = validateScenario(pack, scenario);
    if (problems.errors.length) throw new Error('invalid scenario:\n' + problems.errors.join('\n'));
    const { factions, settlements, relations, ...rest } = scenario;
    const state: SimState = {
      format: 'badfactions-state',
      version: 1,
      scenario: rest,
      hour: scenario.startHour ?? 0,
      rng: new Rng(scenario.seed).state,
      nextId: 1,
      factions: factions.map((f): FactionState => ({
        ...f,
        traits: [...f.traits],
        behaviour: { aggression: 0.3, trade: 0.5, expansion: 0.3, ...f.behaviour },
        playerRep: f.playerRep ?? 0,
        startRep: f.playerRep ?? 0,
        wealth: f.wealth ?? 0,
        stats: { raidsLaunched: 0, raidsSuffered: 0, caravansSent: 0, caravansLost: 0, deaths: 0 },
        alive: true,
      })),
      settlements: settlements.map((s): SettlementState => ({
        ...s,
        stock: { ...s.stock },
        defense: s.defense ?? 0,
        morale: s.morale ?? 60,
        popAcc: 0,
        shortage: {},
        lastRaided: -1e9,
        people: [],
      })),
      relations: {},
      stances: {},
      groups: [],
      incidents: [],
      log: [],
      chronicle: {},
      traces: [],
      focus: [],
    };
    const sim = new Simulation(pack, state);
    seedPeople(sim);
    // starting opinions: what the traits say, overridden by the scenario's explicit relations
    const fs = state.factions;
    for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) {
      state.relations[relKey(fs[i].id, fs[j].id)] = sim.baseline(fs[i], fs[j]);
    }
    for (const r of relations ?? []) state.relations[relKey(r.a, r.b)] = r.value;
    for (const k of Object.keys(state.relations)) state.stances[k] = stanceFor(sim, k, 'neutral', true);
    for (const s of state.settlements) {
      // defenders start at the settlement kind's strength unless the scenario says otherwise
      if (!s.defense) s.defense = Math.round(s.population * (sim.kinds.get(s.kind)?.defense ?? 1) * sim.rules.fightShare);
    }
    return sim;
  }

  static load(pack: ThemePack, save: SimState | string): Simulation {
    const state = typeof save === 'string' ? (JSON.parse(save) as SimState) : structuredClone(save);
    if (state.format !== 'badfactions-state') throw new Error('not a BadFactions save');
    // saves from before the living-world update
    state.chronicle ??= {}; state.traces ??= []; state.focus ??= [];
    const sim = new Simulation(pack, state);
    for (const s of state.settlements) s.people ??= [];
    seedPeople(sim);
    return sim;
  }

  save(): SimState {
    this.state.rng = this.rng.state;
    return structuredClone(this.state);
  }

  // ───────────────────────────────────────────────────────── time

  get hour() { return this.state.hour; }
  get day() { return Math.floor(this.state.hour / 24); }

  /** advance by whole hours (fractions accumulate in the game, not here) */
  advance(hours: number) {
    for (let i = 0; i < Math.floor(hours); i++) this.tick();
  }

  private tick() {
    this.state.hour += 1;
    moveGroups(this);
    if (this.state.hour % 24 === 0) {
      runEconomy(this);
      runDiplomacy(this);
      planCaravans(this);
      planRaids(this);
      runRandomEvents(this);
      runPeople(this);
      driftPlayerRep(this);
      pruneTraces(this);
      this.pruneIncidents();
    }
  }

  // ───────────────────────────────────────────────────────── lookups

  faction(id: Id): FactionState | undefined { return this.state.factions.find((f) => f.id === id); }
  settlement(id: Id): SettlementState | undefined { return this.state.settlements.find((s) => s.id === id); }
  settlementsOf(faction: Id): SettlementState[] { return this.state.settlements.filter((s) => s.faction === faction); }
  settlementsAt(node: Id): SettlementState[] { return this.state.settlements.filter((s) => s.node === node); }
  groupsAt(node: Id): Group[] { return this.state.groups.filter((g) => g.path[g.leg] === node && g.progress === 0); }

  relation(a: Id, b: Id): number {
    if (a === b) return 100;
    return this.state.relations[relKey(a, b)] ?? 0;
  }
  stance(a: Id, b: Id): Stance {
    if (a === b) return 'alliance';
    return this.state.stances[relKey(a, b)] ?? 'neutral';
  }
  /** factions that will happily shoot each other's people on sight */
  atWar(a: Id, b: Id) { const s = this.stance(a, b); return s === 'war' || (s === 'hostile' && (this.isMonstrous(a) || this.isMonstrous(b))); }
  canTrade(a: Id, b: Id) {
    if (a === b) return true;
    if (this.isMonstrous(a) || this.isMonstrous(b)) return false;
    const s = this.stance(a, b);
    return s !== 'war' && s !== 'hostile';
  }
  isMonstrous(id: Id) { return !!this.faction(id)?.monstrous; }

  // ───────────────────────────────────────────────────────── level of detail

  /**
   * Tell the simulation which places the game is simulating in detail (where the player is).
   * Raids that reach a focused place wait for the game (`raid.arrive` → `resolveRaid`) instead of
   * being decided by dice. Everything else keeps running as usual.
   */
  setFocus(nodes: Id[]) { this.state.focus = [...new Set(nodes)].sort(); }
  isFocused(node: Id) { return this.state.focus.includes(node); }

  /** opinion two factions "naturally" have of each other, from their traits alone */
  baseline(a: FactionState, b: FactionState): number {
    if (a.monstrous || b.monstrous) return -100;
    let v = 0;
    for (const [x, y] of [[a, b], [b, a]] as const) {
      for (const t of x.traits) {
        const def = this.traits.get(t);
        if (!def) continue;
        for (const u of y.traits) v += (def.opinions?.[u] ?? 0) / 2;
        if (def.kinship && y.traits.includes(t)) v += def.kinship / 2;
      }
    }
    return Math.max(-100, Math.min(100, v));
  }

  /** behaviour after traits are applied, clamped 0 … 1 */
  behaviour(f: FactionState) {
    const b = { ...f.behaviour };
    for (const t of f.traits) {
      const d = this.traits.get(t);
      if (!d) continue;
      b.aggression += d.aggression ?? 0; b.trade += d.trade ?? 0; b.expansion += d.expansion ?? 0;
    }
    const c = (x: number) => Math.max(0, Math.min(1, x));
    return { aggression: c(b.aggression), trade: c(b.trade), expansion: c(b.expansion) };
  }

  // ───────────────────────────────────────────────────────── economy queries

  /** units per day the settlement eats/uses of a resource */
  dailyNeed(s: SettlementState, res: Id): number {
    if (this.isMonstrous(s.faction)) return 0;
    return s.population * (this.resources.get(res)?.perCapitaDaily ?? 0);
  }

  /** what the settlement thinks one unit is worth right now, in currency */
  price(s: SettlementState, res: Id): number {
    const def = this.resources.get(res);
    if (!def) return 0;
    if (res === this.pack.currency) return 1;
    const need = this.dailyNeed(s, res);
    // things nobody eats still have demand: a nominal "want" scaled by population
    const want = need > 0 ? need * this.rules.reserveDays : Math.max(2, s.population * 0.1);
    const have = s.stock[res] ?? 0;
    const ratio = (want + 3) / (have + 3);
    const f = Math.pow(ratio, this.rules.priceElasticity);
    return def.basePrice * Math.max(this.rules.priceMin, Math.min(this.rules.priceMax, f));
  }

  /** spare units beyond the settlement's reserve (what it is willing to part with) */
  surplus(s: SettlementState, res: Id): number {
    const keep = this.dailyNeed(s, res) * this.rules.reserveDays;
    const nominal = this.dailyNeed(s, res) > 0 ? 0 : Math.max(2, s.population * 0.1);
    return Math.max(0, Math.floor((s.stock[res] ?? 0) - keep - nominal));
  }

  // ───────────────────────────────────────────────────────── mutation helpers (used by systems)

  newId(prefix: string) { return `${prefix}${this.state.nextId++}`; }

  addStock(s: SettlementState, res: Id, amount: number) {
    s.stock[res] = Math.max(0, (s.stock[res] ?? 0) + amount);
  }

  /** remember a deed; it moves opinion now and fades over time */
  incident(actor: Id, target: Id, amount: number, reason: string) {
    if (actor === target) return;
    this.state.incidents.push({ hour: this.state.hour, actor, target, amount, reason });
    if (actor !== 'player') {
      const k = relKey(actor, target);
      this.state.relations[k] = Math.max(-100, Math.min(100, (this.state.relations[k] ?? 0) + amount));
    }
  }

  /** sum of remembered deeds between two factions, faded by age */
  memory(a: Id, b: Id): number {
    const half = this.rules.incidentHalfLifeDays * 24;
    let v = 0;
    for (const i of this.state.incidents) {
      if ((i.actor === a && i.target === b) || (i.actor === b && i.target === a)) {
        v += i.amount * Math.pow(0.5, (this.state.hour - i.hour) / half);
      }
    }
    // memories matter, but a hundred caravans don't make two clans blood brothers
    return Math.max(-60, Math.min(40, v));
  }

  private pruneIncidents() {
    const half = this.rules.incidentHalfLifeDays * 24;
    this.state.incidents = this.state.incidents.filter((i) => Math.abs(i.amount) * Math.pow(0.5, (this.state.hour - i.hour) / half) > 0.5);
  }

  // ───────────────────────────────────────────────────────── events

  on(type: SimEventType | '*', fn: Listener): () => void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
    return () => { const l = this.listeners.get(type); if (l) l.splice(l.indexOf(fn), 1); };
  }

  emit(type: SimEventType, text: string, extra: Omit<SimEvent, 'hour' | 'type' | 'text'> = {}) {
    const e: SimEvent = { hour: this.state.hour, type, text, ...extra };
    this.state.log.push(e);
    record(this, e);
    if (this.state.log.length > this.rules.logLimit) this.state.log.splice(0, this.state.log.length - this.rules.logLimit);
    for (const fn of this.listeners.get(type) ?? []) fn(e);
    for (const fn of this.listeners.get('*') ?? []) fn(e);
  }
}
