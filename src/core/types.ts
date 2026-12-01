/**
 * BadFactions data model.
 *
 * Three layers, all plain JSON (no classes, no functions), so any engine or language can read them:
 *
 *   ThemePack  - the *vocabulary* of a setting: which resources exist, which traits factions can
 *                have, which kinds of settlement, which random events. "Post-apocalypse",
 *                "fantasy kingdoms" and "modern military" are packs.
 *   Scenario   - one concrete starting world built from a pack: places (nodes), routes (edges),
 *                factions and their settlements. Hand-written or generated (see generate.ts).
 *   SimState   - the living world: the scenario plus everything that happened since. This is the
 *                save game. `Simulation` (sim.ts) advances it.
 *
 * Nothing in here knows about maps, rendering, the player's body or combat rules. A game plugs
 * those in through the Simulation's public methods and events.
 */

export type Id = string;
export type Stock = Record<Id, number>;

// ─────────────────────────────────────────────────────────────── theme pack

export interface ResourceDef {
  id: Id;
  name: string;
  /** trade value of one unit when supply exactly meets demand */
  basePrice: number;
  /** units one person consumes per day (0 = not consumed, e.g. ammo or gold) */
  perCapitaDaily?: number;
  /** fraction of the stockpile lost per day (food rots, fuel evaporates) */
  spoilDaily?: number;
  /** running out of an essential resource hurts morale and kills people */
  essential?: boolean;
  /** free-form: 'food', 'weapon', 'luxury', 'currency' … used by events and games */
  tags?: string[];
  icon?: string;
}

export interface TraitDef {
  id: Id;
  name: string;
  description?: string;
  /** opinion modifiers toward factions holding other traits, e.g. { "cannibal": -40 } */
  opinions?: Record<Id, number>;
  /** opinion toward any faction that shares this trait (birds of a feather) */
  kinship?: number;
  /** behaviour nudges, added to the faction's own (each roughly -1 … 1) */
  aggression?: number;
  trade?: number;
  expansion?: number;
  /** how this faction reacts to the player's deeds tagged with these words: { "theft": -2 } multiplies the hit */
  deedWeights?: Record<string, number>;
}

export interface SettlementKindDef {
  id: Id;
  name: string;
  /** production per *worker* per day */
  produces?: Stock;
  /** how much a settlement of this kind can store per resource, per head */
  storagePerCapita?: number;
  /** base defensive strength per head */
  defense?: number;
  /** soft cap on population */
  housing?: number;
}

/** A random event template. Effects are data, interpreted by events.ts. */
export interface EventDef {
  id: Id;
  text: string;
  /** relative chance per settlement per day */
  weight: number;
  /** only for settlements whose kind or faction traits include one of these */
  requires?: Id[];
  effects: EventEffect[];
}

export type EventEffect =
  | { type: 'stock'; resource: Id; amount: number }
  | { type: 'stockPct'; resource: Id; pct: number }
  | { type: 'population'; pct: number }
  | { type: 'morale'; amount: number }
  | { type: 'defense'; amount: number };

/** what the game should call things, so UIs stay theme-neutral */
export interface Terms {
  faction: string;
  factions: string;
  settlement: string;
  caravan: string;
  raid: string;
  currency: string;
  [k: string]: string;
}

export interface FactionTemplate {
  /** name patterns: "{adj} {noun}" is filled from the pools */
  names: string[];
  adjectives?: string[];
  nouns?: string[];
  traits: Id[][];
  emblems: string[];
  colors: string[];
  settlementKinds: Id[];
}

export interface ThemePack {
  format: 'badfactions-pack';
  version: 1;
  id: Id;
  name: string;
  description: string;
  terms: Terms;
  /** id of the resource used as money (may also be a tradeable good) */
  currency: Id;
  resources: ResourceDef[];
  traits: TraitDef[];
  settlementKinds: SettlementKindDef[];
  events: EventDef[];
  /** used by the scenario generator */
  factionTemplates?: FactionTemplate[];
  placeNames?: string[];
  /** overrides of the engine's tuning numbers (see rules.ts) */
  rules?: Partial<import('./rules').Rules>;
}

// ─────────────────────────────────────────────────────────────── scenario

export interface NodeDef {
  id: Id;
  name: string;
  /** any 2D coordinates the game likes: lon/lat, pixels, hex coords. Only used for distances. */
  x: number;
  y: number;
  /** region / district id (optional grouping) */
  region?: Id;
  tags?: string[];
  /** 0 … 1, how dangerous it is to pass through */
  danger?: number;
}

/** a route; hours = travel time for a normal group */
export interface EdgeDef { a: Id; b: Id; hours: number }

export interface Behaviour {
  /** 0 … 1 */
  aggression: number;
  trade: number;
  expansion: number;
}

export interface FactionDef {
  id: Id;
  name: string;
  color: string;
  emblem?: string;
  traits: Id[];
  behaviour?: Partial<Behaviour>;
  /** starting attitude toward the player (-100 … 100) */
  playerRep?: number;
  /** a faction that is everyone's problem (zombies, monsters): never trades, always hostile */
  monstrous?: boolean;
  /** treasury in the pack's currency */
  wealth?: number;
  description?: string;
  /** free-form data for the game (portrait style, unit types, BadCharacters faction id…) */
  meta?: Record<string, unknown>;
}

export interface SettlementDef {
  id: Id;
  name: string;
  faction: Id;
  node: Id;
  kind: Id;
  population: number;
  stock?: Stock;
  defense?: number;
  morale?: number;
}

export interface RelationDef { a: Id; b: Id; value: number }

export interface Scenario {
  format: 'badfactions-scenario';
  version: 1;
  id: Id;
  name: string;
  pack: Id;
  seed: number | string;
  nodes: NodeDef[];
  edges: EdgeDef[];
  factions: FactionDef[];
  settlements: SettlementDef[];
  relations?: RelationDef[];
  /** hours since the scenario's day 0 at which the simulation starts */
  startHour?: number;
  /** tuning for this world on top of the pack's (a dense city needs shorter ranges than a kingdom) */
  rules?: Partial<import('./rules').Rules>;
}

// ─────────────────────────────────────────────────────────────── live state

export type Stance = 'war' | 'hostile' | 'neutral' | 'trade' | 'alliance';

export interface FactionState extends FactionDef {
  behaviour: Behaviour;
  playerRep: number;
  /** where playerRep drifts back to over time (the starting attitude) */
  startRep: number;
  wealth: number;
  /** settlements lost and won, people lost: a running tally for UIs and AI */
  stats: { raidsLaunched: number; raidsSuffered: number; caravansSent: number; caravansLost: number; deaths: number };
  alive: boolean;
}

export interface SettlementState extends SettlementDef {
  stock: Stock;
  defense: number;
  /** 0 … 100 */
  morale: number;
  /** fractional people (growth/decline accumulates smoothly; UIs round it) */
  popAcc: number;
  /** days each essential resource has been missing */
  shortage: Record<Id, number>;
  /** hour of the last raid suffered (for cooldowns and AI) */
  lastRaided: number;
}

export type GroupKind = 'caravan' | 'raid' | 'patrol' | 'migrants';

/** anything travelling across the map: traders, war bands, refugees */
export interface Group {
  id: Id;
  kind: GroupKind;
  faction: Id;
  from: Id;          // settlement id
  to: Id;            // settlement id
  path: Id[];        // node ids, path[0] = current node once departed
  leg: number;       // index into path of the node we are travelling *from*
  progress: number;  // 0 … 1 along the current leg
  strength: number;  // fighters
  cargo: Stock;
  /** what the caravan should bring back (barter order) */
  order?: Stock;
  returning?: boolean;
  departed: number;  // hour
}

/** a remembered deed that colours relations until it fades */
export interface Incident {
  hour: number;
  actor: Id;      // faction id or 'player'
  target: Id;     // faction id
  amount: number; // opinion change at the time (decays)
  reason: string;
}

export interface SimEvent {
  hour: number;
  type: SimEventType;
  text: string;
  factions?: Id[];
  settlement?: Id;
  node?: Id;
  group?: Id;
  data?: Record<string, unknown>;
}

export type SimEventType =
  | 'caravan.depart' | 'caravan.arrive' | 'caravan.lost'
  | 'raid.depart' | 'raid.result'
  | 'stance' | 'event' | 'famine' | 'growth' | 'settlement.captured' | 'settlement.abandoned'
  | 'faction.destroyed' | 'player.rep' | 'player.trade';

export interface SimState {
  format: 'badfactions-state';
  version: 1;
  scenario: Omit<Scenario, 'factions' | 'settlements' | 'relations'>;
  hour: number;
  rng: number[];
  nextId: number;
  factions: FactionState[];
  settlements: SettlementState[];
  /** opinion between factions, key = relKey(a, b), symmetric, -100 … 100 */
  relations: Record<string, number>;
  stances: Record<string, Stance>;
  groups: Group[];
  incidents: Incident[];
  /** most recent last; trimmed to `logLimit` */
  log: SimEvent[];
}

export const relKey = (a: Id, b: Id) => (a < b ? `${a}|${b}` : `${b}|${a}`);
