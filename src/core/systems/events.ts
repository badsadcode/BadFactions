/**
 * Random events from the pack ("a well is poisoned", "a dragon eats the sheep"). Each settlement
 * rolls once a day; the effects are plain data (types.ts EventEffect).
 */
import type { Simulation } from '../sim';
import type { EventDef, SettlementState } from '../types';

export function runRandomEvents(sim: Simulation) {
  for (const s of [...sim.state.settlements]) {
    if (!sim.rng.chance(sim.rules.eventChanceDaily)) continue;
    const f = sim.faction(s.faction);
    const tags = new Set([s.kind, ...(f?.traits ?? []), ...(f?.monstrous ? ['monstrous'] : [])]);
    const pool = sim.pack.events.filter((e) => !e.requires || e.requires.some((t) => tags.has(t)));
    const ev = sim.rng.weighted(pool, (e) => e.weight);
    if (ev) applyEvent(sim, s, ev);
  }
}

export function applyEvent(sim: Simulation, s: SettlementState, ev: EventDef) {
  for (const fx of ev.effects) {
    switch (fx.type) {
      case 'stock': sim.addStock(s, fx.resource, fx.amount); break;
      case 'stockPct': sim.addStock(s, fx.resource, (s.stock[fx.resource] ?? 0) * fx.pct); break;
      case 'population': s.popAcc += s.population * fx.pct; break;
      case 'morale': s.morale = Math.max(0, Math.min(100, s.morale + fx.amount)); break;
      case 'defense': s.defense = Math.max(0, s.defense + fx.amount); break;
    }
  }
  sim.emit('event', ev.text.replace(/\{settlement\}/g, s.name).replace(/\{faction\}/g, sim.faction(s.faction)?.name ?? ''), {
    settlement: s.id, node: s.node, factions: [s.faction], data: { event: ev.id },
  });
}
