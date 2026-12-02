/**
 * BadFactions in the browser. The engine is C# (engine/BadFactions.Core), compiled to WebAssembly
 * by tools/build_engine.sh into public/engine/. This module is a thin, same-shaped front for it:
 * games keep calling sim.advance(), sim.faction(), playerDeed()… and every rule runs in C#.
 *
 *   await initEngine();                               // once, before anything else (~0.3 s)
 *   const sim = Simulation.create(pack, scenario);
 *   sim.on('raid.result', (e) => console.log(e.text));
 *   sim.advance(24);
 *
 * `sim.state` is a snapshot the engine sends back whenever the world changes (without the long
 * logs: ask sim.log() / historyAt() for those). Treat it as read-only: change the world through the
 * functions here, so the engine hears about it.
 */
import type {
  ChronicleEntry, FactionState, Group, Id, NodeDef, ResourceDef, Scenario, SettlementKindDef, SettlementState,
  SimEvent, SimEventType, SimState, Stance, ThemePack, Trace, TraitDef,
} from './types';
import { relKey } from './types';

export * from './types';
export { Rng, hashSeed } from './rng';

// ───────────────────────────────────────────────────────── loading the WebAssembly runtime

interface Exports {
  Engine: {
    Create(pack: string, scenario: string): number;
    Load(pack: string, save: string): number;
    Dispose(h: number): void;
    Generate(pack: string, options: string): string;
    Check(pack: string, scenario: string): string;
    Call(h: number, json: string): string;
  };
  Buildings: { Generate(json: string): Uint8Array; LastInfo(): string };
}

let exportsP: Promise<Exports> | undefined;
let ex: Exports | undefined;

/** where public/engine lives: next to the page in a browser, in the repository under Node (tests) */
function engineUrl() {
  if (typeof document !== 'undefined') return new URL('engine/_framework/dotnet.js', document.baseURI).href;
  return new URL('../../public/engine/_framework/dotnet.js', import.meta.url).href;
}

/** start the engine (once); everything else here needs it */
export function initEngine(): Promise<Exports> {
  exportsP ??= (async () => {
    const { dotnet } = await import(/* @vite-ignore */ engineUrl());
    const runtime = await dotnet.create();
    ex = (await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName)) as Exports;
    return ex;
  })();
  return exportsP;
}

function api(): Exports {
  if (!ex) throw new Error('BadFactions engine not started: await initEngine() first');
  return ex;
}

/** BadBuilding lives in the same WebAssembly runtime (see src/game/badbuilding.ts) */
export async function buildingsApi() { return (await initEngine()).Buildings; }

// ───────────────────────────────────────────────────────── the world

type Listener = (e: SimEvent) => void;
interface Answer { r?: unknown; e?: SimEvent[]; s?: Partial<SimState> }

export class Simulation {
  readonly pack: ThemePack;
  /** the latest snapshot of the world (read-only; refreshed after every change) */
  state: SimState;
  readonly graph: GraphView;
  readonly resources = new Map<Id, ResourceDef>();
  readonly traits = new Map<Id, TraitDef>();
  readonly kinds = new Map<Id, SettlementKindDef>();
  private listeners = new Map<string, Listener[]>();
  private disposed = false;

  private constructor(pack: ThemePack, private h: number, scenario: SimState['scenario']) {
    this.pack = pack;
    for (const r of pack.resources) this.resources.set(r.id, r);
    for (const t of pack.traits) this.traits.set(t.id, t);
    for (const k of pack.settlementKinds) this.kinds.set(k.id, k);
    this.state = { scenario, log: [], incidents: [], chronicle: {} } as unknown as SimState;
    this.graph = new GraphView(this, scenario.nodes);
    this.call({ op: 'state' });
  }

  /** a fresh world from a scenario; throws if the scenario doesn't fit the pack */
  static create(pack: ThemePack, scenario: Scenario): Simulation {
    const h = api().Engine.Create(JSON.stringify(pack), JSON.stringify(scenario));
    const { factions: _f, settlements: _s, relations: _r, ...rest } = scenario;
    return new Simulation(pack, h, rest);
  }

  static load(pack: ThemePack, save: SimState | string): Simulation {
    const json = typeof save === 'string' ? save : JSON.stringify(save);
    const h = api().Engine.Load(JSON.stringify(pack), json);
    const parsed = (typeof save === 'string' ? JSON.parse(save) : save) as SimState;
    return new Simulation(pack, h, parsed.scenario);
  }

  /** the whole world as plain JSON (a save game), including logs */
  save(): SimState { return this.call<SimState>({ op: 'save' }); }

  dispose() { if (!this.disposed) { api().Engine.Dispose(this.h); this.disposed = true; } }

  /** send a command; apply the new snapshot and pass on the events it caused */
  call<T = unknown>(q: Record<string, unknown>): T {
    const a = JSON.parse(api().Engine.Call(this.h, JSON.stringify(q))) as Answer;
    if (a.s) this.state = { ...this.state, ...a.s } as SimState;
    for (const e of a.e ?? []) {
      for (const fn of this.listeners.get(e.type) ?? []) fn(e);
      for (const fn of this.listeners.get('*') ?? []) fn(e);
    }
    return a.r as T;
  }

  // ── time
  get hour() { return this.state.hour; }
  get day() { return Math.floor(this.state.hour / 24); }
  advance(hours: number) { if (hours >= 1) this.call({ op: 'advance', hours: Math.floor(hours) }); }

  // ── looking things up (plain reads of the snapshot)
  faction(id: Id): FactionState | undefined { return this.state.factions.find((f) => f.id === id); }
  settlement(id: Id): SettlementState | undefined { return this.state.settlements.find((s) => s.id === id); }
  settlementsOf(faction: Id): SettlementState[] { return this.state.settlements.filter((s) => s.faction === faction); }
  settlementsAt(node: Id): SettlementState[] { return this.state.settlements.filter((s) => s.node === node); }
  relation(a: Id, b: Id): number { return a === b ? 100 : this.state.relations[relKey(a, b)] ?? 0; }
  stance(a: Id, b: Id): Stance { return a === b ? 'alliance' : (this.state.stances[relKey(a, b)] as Stance) ?? 'neutral'; }
  isMonstrous(id: Id) { return !!this.faction(id)?.monstrous; }
  /** factions that shoot each other's people on sight */
  atWar(a: Id, b: Id) { const s = this.stance(a, b); return s === 'war' || (s === 'hostile' && (this.isMonstrous(a) || this.isMonstrous(b))); }
  canTrade(a: Id, b: Id) {
    if (a === b) return true;
    if (this.isMonstrous(a) || this.isMonstrous(b)) return false;
    const s = this.stance(a, b);
    return s !== 'war' && s !== 'hostile';
  }

  // ── asking the engine (rules)
  behaviour(f: FactionState): { aggression: number; trade: number; expansion: number } { return this.call({ op: 'behaviour', faction: f.id }); }
  price(s: SettlementState, res: Id): number { return this.call({ op: 'price', settlement: s.id, res }); }
  surplus(s: SettlementState, res: Id): number { return this.call({ op: 'surplus', settlement: s.id, res }); }
  dailyNeed(s: SettlementState, res: Id): number { return this.call({ op: 'dailyNeed', settlement: s.id, res }); }
  /** recent events, newest last (the radio) */
  log(): SimEvent[] { return this.call({ op: 'log' }); }

  // ── changing the world
  addStock(s: SettlementState, res: Id, amount: number) { this.call({ op: 'addStock', settlement: s.id, res, amount }); }
  /** which places the game simulates in detail (raids there wait for the game: 'raid.arrive') */
  setFocus(nodes: Id[]) {
    const next = [...new Set(nodes)].sort();
    if (next.join('|') !== (this.state.focus ?? []).join('|')) this.call({ op: 'setFocus', nodes: next });
  }
  isFocused(node: Id) { return (this.state.focus ?? []).includes(node); }

  on(type: SimEventType | '*', fn: Listener): () => void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
    return () => { const l = this.listeners.get(type); if (l) l.splice(l.indexOf(fn), 1); };
  }
}

/** the route network: node positions locally (they never change), distances from the engine */
export class GraphView {
  readonly nodes = new Map<Id, NodeDef>();
  private hoursCache = new Map<string, number>();
  constructor(private sim: Simulation, nodes: NodeDef[]) { for (const n of nodes) this.nodes.set(n.id, n); }
  hours(a: Id, b: Id): number {
    const k = `${a}|${b}`;
    let h = this.hoursCache.get(k);
    if (h === undefined) { h = this.sim.call<number>({ op: 'hours', a, b }); if (h < 0) h = Infinity; this.hoursCache.set(k, h); }
    return h;
  }
  path(a: Id, b: Id): Id[] { return this.sim.call({ op: 'path', a, b }); }
}

// ───────────────────────────────────────────────────────── worlds from nothing

export interface GenerateOptions { seed?: number | string; places?: number; factions?: number; monsters?: boolean; size?: number }

export function generateScenario(pack: ThemePack, opts: GenerateOptions = {}): Scenario {
  return JSON.parse(api().Engine.Generate(JSON.stringify(pack), JSON.stringify(opts)));
}

export function validateScenario(pack: ThemePack, sc: Scenario): { errors: string[]; warnings: string[] } {
  return JSON.parse(api().Engine.Check(JSON.stringify(pack), JSON.stringify(sc)));
}

// ───────────────────────────────────────────────────────── the player

export type Standing = 'hated' | 'hostile' | 'wary' | 'neutral' | 'friendly' | 'trusted' | 'family';

/** the word for a reputation (the same thresholds as Player.Standing in C#) */
export function standing(rep: number): Standing {
  if (rep <= -60) return 'hated';
  if (rep <= -25) return 'hostile';
  if (rep < -5) return 'wary';
  if (rep < 15) return 'neutral';
  if (rep < 45) return 'friendly';
  if (rep < 80) return 'trusted';
  return 'family';
}

export function playerDeed(sim: Simulation, faction: Id, amount: number, reason: string, tag?: string) { sim.call({ op: 'deed', faction, amount, reason, tag }); }
export function playerPrice(sim: Simulation, s: SettlementState, res: Id, side: 'buy' | 'sell'): number { return sim.call({ op: 'playerPrice', settlement: s.id, res, side }); }
export function canPlayerTrade(sim: Simulation, s: SettlementState): boolean { return sim.call({ op: 'canPlayerTrade', settlement: s.id }); }
export function hostileToPlayer(sim: Simulation, faction: Id): boolean { return sim.call({ op: 'hostileToPlayer', faction }); }
export function playerTrade(sim: Simulation, settlementId: Id, buy: Record<Id, number>, sell: Record<Id, number>, playerCurrency: number, commit = true): { cost: number; error?: string } {
  return sim.call({ op: 'trade', settlement: settlementId, buy, sell, currency: playerCurrency, commit });
}
/** the player's side killed `killed` defenders of a settlement; if none are left, it is cleared */
export function assault(sim: Simulation, settlementId: Id, killed: number) { sim.call({ op: 'assault', settlement: settlementId, killed }); }

// ───────────────────────────────────────────────────────── fights the game played out

export interface RaidOutcome { attackersWon: boolean; attackersKilled: number; defendersKilled: number; playerSide?: 'defenders' | 'attackers' }
export function resolveRaid(sim: Simulation, groupId: Id, outcome?: RaidOutcome) { sim.call({ op: 'resolveRaid', group: groupId, outcome }); }
export function resolveGroup(sim: Simulation, groupId: Id, outcome: { killed: number; lootTaken?: Record<Id, number>; destroyed?: boolean; byPlayer?: boolean }) {
  sim.call({ op: 'resolveGroup', group: groupId, ...outcome });
}

/** where a group is: the two nodes it is between and how far along (a plain read) */
export function groupPosition(g: Group) {
  const a = g.path[g.leg], b = g.path[Math.min(g.leg + 1, g.path.length - 1)];
  return { a, b, t: g.progress };
}

// ───────────────────────────────────────────────────────── what places remember

export function historyAt(sim: Simulation, node: Id, sinceHours?: number): ChronicleEntry[] { return sim.call({ op: 'history', node, since: sinceHours }); }
export function tracesAt(sim: Simulation, node: Id): Trace[] {
  return (sim.state.traces ?? []).filter((t) => t.node === node && t.until > sim.state.hour);
}

/** "3 days ago" (presentation only) */
export function ago(nowHour: number, hour: number): string {
  const h = nowHour - hour;
  if (h < 1) return 'just now';
  if (h < 6) return `${Math.round(h)} hour${Math.round(h) === 1 ? '' : 's'} ago`;
  if (h < 24) return 'earlier today';
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  return `${Math.round(d / 7)} weeks ago`;
}

// ───────────────────────────────────────────────────────── places in detail

export type LocalRole = 'leader' | 'notable' | 'worker' | 'guard' | 'trader' | 'child' | 'elder' | 'visitor' | 'raider' | 'monster';
export interface LocalNpc { id: Id; name: string; faction: Id; role: LocalRole; person?: Id; title?: string; group?: Id; x: number; y: number; tx: number; ty: number; activity: string; seed: number }
export interface Spots { homes: [number, number][]; hearth: [number, number]; work: [number, number][]; posts: [number, number][]; stalls: [number, number][]; gate: [number, number] }

/** a place near the player, as individuals with routines (LocalArea.cs); dispose() when you leave */
export class LocalArea {
  readonly node: Id;
  readonly radius: number;
  readonly spots: Spots;
  npcs: LocalNpc[];
  private id: number;
  constructor(private sim: Simulation, node: Id, opts: { maxPeople?: number; radius?: number } = {}) {
    this.node = node;
    this.radius = opts.radius ?? 80;
    const r = sim.call<{ id: number; spots: Spots; npcs: LocalNpc[] }>({ op: 'local.create', node, maxPeople: opts.maxPeople ?? 28, radius: this.radius });
    this.id = r.id; this.spots = r.spots; this.npcs = r.npcs;
  }
  update(minutes: number, minuteOfHour = 0) { this.npcs = this.sim.call({ op: 'local.update', id: this.id, minutes, minuteOfHour }); }
  dispose() { this.sim.call({ op: 'local.dispose', id: this.id }); }
}
