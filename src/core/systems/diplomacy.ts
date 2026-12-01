/**
 * Daily diplomacy. Each pair of factions has an opinion (-100 … 100) that drifts toward a target:
 *
 *   target = baseline(traits) + memory(incidents, fading) + shared-enemy bonus
 *
 * and a stance that follows the opinion with hysteresis, so factions don't flip between war and
 * peace every other day. War also needs someone willing to fight (aggression).
 */
import type { Simulation } from '../sim';
import type { Stance } from '../types';
import { relKey } from '../types';

export function runDiplomacy(sim: Simulation) {
  const fs = sim.state.factions.filter((f) => f.alive);
  for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) {
    const a = fs[i], b = fs[j];
    const k = relKey(a.id, b.id);
    let target = sim.baseline(a, b) + sim.memory(a.id, b.id);
    // the enemy of my enemy: shared wars pull two factions together
    for (const c of fs) {
      if (c === a || c === b) continue;
      if (sim.stance(a.id, c.id) === 'war' && sim.stance(b.id, c.id) === 'war') target += 8;
    }
    // neighbours rub each other the wrong way: grazing, scavenging grounds, "that's our tower"
    target -= friction(sim, a.id, b.id);
    target = Math.max(-100, Math.min(100, target));
    const cur = sim.state.relations[k] ?? 0;
    const noise = (sim.rng.next() - 0.5) * 2;
    sim.state.relations[k] = Math.max(-100, Math.min(100, cur + (target - cur) * sim.rules.relationDrift + noise));

    const before = sim.state.stances[k] ?? 'neutral';
    const after = stanceFor(sim, k, before);
    if (after !== before) {
      sim.state.stances[k] = after;
      sim.emit('stance', stanceText(a.name, b.name, before, after), { factions: [a.id, b.id], data: { from: before, to: after } });
    }
  }
}

/** accumulated border pressure between two factions (opinion points), from how close their settlements sit */
function friction(sim: Simulation, a: string, b: string) {
  const R = sim.rules;
  let close = 0;
  for (const s of sim.settlementsOf(a)) for (const t of sim.settlementsOf(b)) {
    const h = sim.graph.hours(s.node, t.node);
    if (h <= R.frictionHours) close += 1 - h / (R.frictionHours + 1);
  }
  if (!close) return 0;
  const fa = sim.faction(a)!, fb = sim.faction(b)!;
  const pushy = 0.5 + sim.behaviour(fa).expansion + sim.behaviour(fb).expansion;
  return Math.min(60, close * R.frictionDaily * pushy * 20);
}

const ORDER: Stance[] = ['war', 'hostile', 'neutral', 'trade', 'alliance'];

/** the stance a relation value implies, given the current one (hysteresis) */
export function stanceFor(sim: Simulation, key: string, current: Stance, initial = false): Stance {
  const v = sim.state.relations[key] ?? 0;
  const R = sim.rules;
  const [ia, ib] = key.split('|');
  const fa = sim.faction(ia), fb = sim.faction(ib);
  if (fa?.monstrous || fb?.monstrous) return 'war';
  const pick = (enter: number, leave: number, above: boolean, held: boolean) =>
    above ? v >= (held && !initial ? leave : enter) : v <= (held && !initial ? leave : enter);
  const warlike = fa && fb ? Math.max(sim.behaviour(fa).aggression, sim.behaviour(fb).aggression) > 0.3 : true;
  if (warlike && pick(R.warAt[0], R.warAt[1], false, current === 'war')) return 'war';
  if (pick(R.hostileAt[0], R.hostileAt[1], false, current === 'hostile' || current === 'war')) return 'hostile';
  if (pick(R.allianceAt[0], R.allianceAt[1], true, current === 'alliance')) return 'alliance';
  if (pick(R.tradeAt[0], R.tradeAt[1], true, current === 'trade' || current === 'alliance')) return 'trade';
  return 'neutral';
}

function stanceText(a: string, b: string, from: Stance, to: Stance) {
  const up = ORDER.indexOf(to) > ORDER.indexOf(from);
  switch (to) {
    case 'war': return `${a} and ${b} are now at war.`;
    case 'hostile': return up ? `${a} and ${b} have stopped shooting, for now.` : `${a} and ${b} are at each other's throats.`;
    case 'neutral': return up ? `${a} and ${b} have cooled off.` : `${a} and ${b} have stopped trading.`;
    case 'trade': return up ? `${a} and ${b} have opened trade.` : `The alliance between ${a} and ${b} has cooled to plain trade.`;
    case 'alliance': return `${a} and ${b} are now allies.`;
  }
}
