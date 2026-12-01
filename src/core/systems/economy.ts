/**
 * Daily economy: every settlement works, eats, rots, grows or starves.
 *
 *   produce:  workers × kind.produces (workers = population × workShare × morale factor)
 *   consume:  population × resource.perCapitaDaily, for every resource that is eaten
 *   spoil:    stock × resource.spoilDaily
 *   store:    capped at population × kind.storagePerCapita
 *   forage:   if something essential ran out, workers scrounge for it (slow, but nobody just sits and dies)
 *   people:   missing an essential → morale falls and people die (worse each day it lasts);
 *             fed, housed and reasonably happy → slow growth
 */
import type { Simulation } from '../sim';

export function runEconomy(sim: Simulation) {
  const R = sim.rules;
  for (const s of [...sim.state.settlements]) {
    const kind = sim.kinds.get(s.kind);
    const monstrous = sim.isMonstrous(s.faction);
    const workers = s.population * R.workShare * (0.5 + s.morale / 200);

    for (const [res, rate] of Object.entries(kind?.produces ?? {})) sim.addStock(s, res, workers * rate);

    // whatever ran out yesterday, people go out looking for today
    for (const [res, days] of Object.entries(s.shortage)) if (days > 0) sim.addStock(s, res, workers * R.forageDaily);

    let starving = 0;
    for (const def of sim.pack.resources) {
      const need = sim.dailyNeed(s, def.id);
      if (need > 0) {
        const have = s.stock[def.id] ?? 0;
        if (have >= need) {
          s.stock[def.id] = have - need;
          if (def.essential) s.shortage[def.id] = 0;
        } else {
          s.stock[def.id] = 0;
          if (def.essential) { s.shortage[def.id] = (s.shortage[def.id] ?? 0) + 1; starving = Math.max(starving, s.shortage[def.id]); }
        }
      }
      if (def.spoilDaily) s.stock[def.id] = (s.stock[def.id] ?? 0) * (1 - def.spoilDaily);
      if (kind?.storagePerCapita) s.stock[def.id] = Math.min(s.stock[def.id] ?? 0, Math.max(20, s.population * kind.storagePerCapita));
    }

    const housing = kind?.housing ?? Infinity;
    if (starving > 0 && !monstrous) {
      s.morale = Math.max(0, s.morale - 6 - 2 * starving);
      s.popAcc -= s.population * R.starvationDaily * Math.min(starving, 6);
      if (starving === 1 || starving % 5 === 0) {
        sim.emit('famine', `${s.name} is running out of ${missing(sim, s)}.`, { settlement: s.id, factions: [s.faction] });
      }
    } else {
      // morale recovers toward 70; growth only when there is room and spirits are decent
      s.morale += (70 - s.morale) * 0.08;
      if (s.population < housing && s.morale > 40) s.popAcc += s.population * R.growthDaily;
    }

    // whole people only
    if (Math.abs(s.popAcc) >= 1) {
      const d = Math.trunc(s.popAcc);
      s.popAcc -= d;
      s.population = Math.max(0, s.population + d);
      if (d < 0) { const f = sim.faction(s.faction); if (f) f.stats.deaths -= d; }
    }
    // defenders slowly return to strength
    const target = s.population * R.fightShare * (kind?.defense ?? 1);
    s.defense += (target - s.defense) * 0.1;

    if (s.population <= 0) abandon(sim, s.id, 'its last survivors are gone');
  }
}

function missing(sim: Simulation, s: { shortage: Record<string, number> }) {
  return Object.entries(s.shortage).filter(([, d]) => d > 0).map(([r]) => sim.resources.get(r)?.name.toLowerCase() ?? r).join(' and ') || 'supplies';
}

/** remove a settlement; if that was the faction's last, the faction is gone */
export function abandon(sim: Simulation, id: string, why: string) {
  const i = sim.state.settlements.findIndex((s) => s.id === id);
  if (i < 0) return;
  const [s] = sim.state.settlements.splice(i, 1);
  sim.emit('settlement.abandoned', `${s.name} has been abandoned: ${why}.`, { settlement: s.id, node: s.node, factions: [s.faction] });
  checkFaction(sim, s.faction);
}

export function checkFaction(sim: Simulation, id: string) {
  const f = sim.faction(id);
  if (f && f.alive && sim.settlementsOf(id).length === 0) {
    f.alive = false;
    sim.state.groups = sim.state.groups.filter((g) => g.faction !== id);
    sim.emit('faction.destroyed', `${f.name} is no more.`, { factions: [id] });
  }
}
