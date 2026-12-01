/**
 * The player as seen by the factions: reputation, deeds and trading.
 *
 * Reputation is per faction (-100 … 100). A deed against one faction ripples outward: its friends
 * think less of you, its enemies think more (rules.repSpillover × their opinion of the victim).
 * Over time, reputation drifts back toward the faction's starting attitude, so grudges fade.
 */
import type { Simulation } from '../sim';
import type { Id, SettlementState } from '../types';

export type Standing = 'hated' | 'hostile' | 'wary' | 'neutral' | 'friendly' | 'trusted' | 'family';

export function standing(rep: number): Standing {
  if (rep <= -60) return 'hated';
  if (rep <= -25) return 'hostile';
  if (rep < -5) return 'wary';
  if (rep < 15) return 'neutral';
  if (rep < 45) return 'friendly';
  if (rep < 80) return 'trusted';
  return 'family';
}

/** will they shoot the player on sight? */
export function hostileToPlayer(sim: Simulation, faction: Id) {
  const f = sim.faction(faction);
  return !!f && (f.monstrous || f.playerRep <= -25);
}

/**
 * The player did something. `amount` is the direct change for `faction`; `tag` (e.g. 'theft',
 * 'murder', 'charity', 'trade') lets traits weigh it (a raider clan cares less about theft).
 */
export function playerDeed(sim: Simulation, faction: Id, amount: number, reason: string, tag?: string) {
  const f = sim.faction(faction);
  if (!f || f.monstrous) return;
  const weigh = (fid: Id, a: number) => {
    const ff = sim.faction(fid)!;
    let m = 1;
    if (tag) for (const t of ff.traits) m *= sim.traits.get(t)?.deedWeights?.[tag] ?? 1;
    return a * m;
  };
  const direct = weigh(faction, amount);
  change(sim, faction, direct, reason);
  // the people of that faction take it personally (and remember)
  for (const s of sim.settlementsOf(faction)) for (const p of s.people) {
    if (!p.alive) continue;
    p.likesPlayer = Math.max(-100, Math.min(100, p.likesPlayer + direct * 0.6));
    if (Math.abs(direct) >= 5) { p.memory.push(`the stranger ${reason}`); if (p.memory.length > 6) p.memory.shift(); }
  }
  for (const o of sim.state.factions) {
    if (o.id === faction || o.monstrous || !o.alive) continue;
    const opinion = sim.relation(o.id, faction);
    const ripple = weigh(o.id, amount) * sim.rules.repSpillover * (opinion / 100);
    if (Math.abs(ripple) >= 0.5) change(sim, o.id, ripple, `${reason} (${f.name})`);
  }
}

function change(sim: Simulation, faction: Id, amount: number, reason: string) {
  const f = sim.faction(faction)!;
  const before = f.playerRep;
  f.playerRep = Math.max(-100, Math.min(100, f.playerRep + amount));
  sim.state.incidents.push({ hour: sim.state.hour, actor: 'player', target: faction, amount, reason });
  if (standing(before) !== standing(f.playerRep)) {
    sim.emit('player.rep', `${f.name} now consider you ${standing(f.playerRep)}.`, { factions: [faction], data: { from: before, to: f.playerRep } });
  }
}

export function driftPlayerRep(sim: Simulation) {
  for (const f of sim.state.factions) {
    if (f.monstrous) continue;
    const d = f.startRep - f.playerRep;
    if (Math.abs(d) > 0.01) f.playerRep += Math.sign(d) * Math.min(Math.abs(d), sim.rules.repForgiveDaily);
  }
}

/**
 * Price the player pays (buy) or gets (sell) per unit at a settlement. Friends get better deals,
 * strangers pay a markup, and the settlement keeps a margin either way.
 */
export function playerPrice(sim: Simulation, s: SettlementState, res: Id, side: 'buy' | 'sell'): number {
  const f = sim.faction(s.faction);
  const rep = f?.playerRep ?? 0;
  const base = sim.price(s, res);
  const repF = 1 - Math.max(-0.4, Math.min(0.25, rep / 300)); // −25 % … +40 %
  return side === 'buy' ? base * 1.15 * repF : base * 0.8 / repF;
}

/** can the player trade here at all? */
export function canPlayerTrade(sim: Simulation, s: SettlementState) {
  const f = sim.faction(s.faction);
  return !!f && !f.monstrous && f.playerRep > -25;
}

/**
 * Barter: the player buys and sells several goods at once; currency balances it. Returns the
 * currency the player must pay (negative = receives), or an error. Applies the deal when `commit`.
 */
export function playerTrade(sim: Simulation, settlementId: Id, buy: Record<Id, number>, sell: Record<Id, number>, playerCurrency: number, commit = true): { cost: number; error?: string } {
  const s = sim.settlement(settlementId);
  if (!s) return { cost: 0, error: 'no such place' };
  if (!canPlayerTrade(sim, s)) return { cost: 0, error: 'they will not trade with you' };
  let cost = 0;
  for (const [r, n] of Object.entries(buy)) {
    if (n <= 0) continue;
    const available = r === sim.pack.currency ? 0 : Math.floor(s.stock[r] ?? 0);
    if (n > available) return { cost: 0, error: `they only have ${available} ${sim.resources.get(r)?.name ?? r}` };
    cost += n * playerPrice(sim, s, r, 'buy');
  }
  for (const [r, n] of Object.entries(sell)) if (n > 0) cost -= n * playerPrice(sim, s, r, 'sell');
  cost = Math.round(cost);
  if (cost > playerCurrency) return { cost, error: 'you cannot afford that' };
  if (cost < 0 && -cost > (s.stock[sim.pack.currency] ?? 0)) return { cost, error: 'they cannot pay that much' };
  if (commit) {
    for (const [r, n] of Object.entries(buy)) sim.addStock(s, r, -n);
    for (const [r, n] of Object.entries(sell)) sim.addStock(s, r, n);
    sim.addStock(s, sim.pack.currency, cost);
    const volume = Math.abs(cost) + Object.values(sell).reduce((a, b) => a + b, 0);
    if (volume > 0) playerDeed(sim, s.faction, Math.min(3, volume / 40), 'traded', 'trade');
    sim.emit('player.trade', `You traded at ${s.name}.`, { settlement: s.id, factions: [s.faction], data: { buy, sell, cost } });
  }
  return { cost };
}
