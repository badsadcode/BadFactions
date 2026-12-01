/**
 * BadFactions: public surface of the engine. Games import from here and nowhere deeper.
 * Nothing in src/core touches the DOM, a renderer or the clock: it runs the same in a browser,
 * Node, a worker, or (ported) in Godot/Unity.
 */
export * from './types';
export { Rng, hashSeed } from './rng';
export { DEFAULT_RULES, type Rules } from './rules';
export { Graph } from './graph';
export { Simulation } from './sim';
export { validateScenario } from './validate';
export { generateScenario, starterStock, type GenerateOptions } from './generate';
export { resolveGroup, resolveRaid, groupPosition, type RaidOutcome } from './systems/groups';
export { historyAt, tracesAt, ago } from './chronicle';
export { killNotables, remember, titlesFor } from './systems/people';
export { applyEvent } from './systems/events';
export { playerDeed, playerPrice, playerTrade, canPlayerTrade, hostileToPlayer, standing, type Standing } from './systems/player';
export { LocalArea, type LocalNpc, type LocalRole, type LocalOptions } from './local';
export { WorldClock, type ClockOptions } from './clock';
