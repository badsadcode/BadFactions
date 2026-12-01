/**
 * Every tuning number of the simulation, in one place. A pack can override any of them
 * (`ThemePack.rules`), so a slow medieval world and a frantic zombie outbreak can share the engine.
 */
export interface Rules {
  /** share of the population that works (the rest are children, the old, guards) */
  workShare: number;
  /** share of the population that can fight */
  fightShare: number;
  /** price elasticity: how hard prices react to scarcity */
  priceElasticity: number;
  priceMin: number;
  priceMax: number;
  /** days of stock a settlement wants to keep of anything it eats */
  reserveDays: number;
  /** daily population growth when fed and housed */
  growthDaily: number;
  /** daily share of the population lost per day of missing an essential (grows with each day) */
  starvationDaily: number;
  /** when an essential runs out, idle hands go foraging: units per worker per day of the missing thing */
  forageDaily: number;
  /** opinion lost per day between factions whose settlements sit within `frictionHours` of each other */
  frictionDaily: number;
  frictionHours: number;
  /** daily chance per settlement of a random pack event */
  eventChanceDaily: number;
  /** half-life of remembered incidents, in days */
  incidentHalfLifeDays: number;
  /** how fast opinion moves toward its target each day (0 … 1) */
  relationDrift: number;
  /** stance thresholds: [enter, leave] */
  allianceAt: [number, number];
  tradeAt: [number, number];
  hostileAt: [number, number];
  warAt: [number, number];
  /** max travel hours for caravans and raids */
  caravanRangeHours: number;
  raidRangeHours: number;
  /** hours between raids on the same settlement */
  raidCooldownHours: number;
  /** share of a defeated settlement's goods the raiders carry off */
  lootShare: number;
  /** chance per dangerous node passed that a group meets trouble, scaled by node danger */
  wildernessLoss: number;
  /** how much of a deed against one faction rubs off on its friends (and, inverted, on its enemies) */
  repSpillover: number;
  /** player reputation drifts back toward the faction's starting attitude, per day */
  repForgiveDaily: number;
  logLimit: number;
  /** entries kept per place in its chronicle */
  chronicleLimit: number;
  /** a raid handed to the game at a focused place is auto-resolved after this many hours */
  focusTimeoutHours: number;
  /** how many named people a settlement keeps (capped by its kind's titles) */
  notablesPerSettlement: number;
}

export const DEFAULT_RULES: Rules = {
  workShare: 0.55,
  fightShare: 0.25,
  priceElasticity: 0.75,
  priceMin: 0.3,
  priceMax: 5,
  reserveDays: 6,
  growthDaily: 0.003,
  starvationDaily: 0.006,
  forageDaily: 0.8,
  frictionDaily: 0.6,
  frictionHours: 12,
  eventChanceDaily: 0.03,
  incidentHalfLifeDays: 30,
  relationDrift: 0.08,
  allianceAt: [60, 45],
  tradeAt: [15, 5],
  hostileAt: [-25, -15],
  warAt: [-55, -40],
  caravanRangeHours: 40,
  raidRangeHours: 30,
  raidCooldownHours: 24 * 5,
  lootShare: 0.3,
  wildernessLoss: 0.03,
  repSpillover: 0.4,
  repForgiveDaily: 0.15,
  logLimit: 400,
  chronicleLimit: 30,
  focusTimeoutHours: 3,
  notablesPerSettlement: 4,
};
