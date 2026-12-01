/**
 * Places remember. Every event that happens somewhere is written into that node's chronicle,
 * and the bigger ones leave traces you can see when you arrive: smoke over a raided camp, fresh
 * graves after a famine, an empty gate where a settlement used to be.
 *
 * The game reads `historyAt(node)` and `tracesAt(node)` when the player arrives, so the world
 * they walk into shows what happened while they were away.
 */
import type { Simulation } from './sim';
import type { ChronicleEntry, Id, SimEvent, Trace } from './types';
import { remember } from './systems/people';

const DAY = 24;

/** called for every event the simulation emits */
export function record(sim: Simulation, e: SimEvent) {
  const s = e.settlement ? sim.settlement(e.settlement) : undefined;
  const node = e.node ?? s?.node;
  if (!node) return;
  if (e.type === 'caravan.depart' || e.type === 'caravan.arrive') return; // routine, not history
  const list = (sim.state.chronicle[node] ??= []);
  // a famine repeats daily: keep one line per week of it
  if (e.type === 'famine' && list.some((x) => x.type === 'famine' && e.hour - x.hour < DAY * 7)) return;
  const entry: ChronicleEntry = { hour: e.hour, type: e.type, text: e.text, factions: e.factions };
  list.push(entry);
  if (list.length > sim.rules.chronicleLimit) list.splice(0, list.length - sim.rules.chronicleLimit);

  const trace = (kind: Trace['kind'], text: string, days: number) => {
    // one trace of a kind per place; a new one refreshes it
    sim.state.traces = sim.state.traces.filter((t) => !(t.node === node && t.kind === kind));
    sim.state.traces.push({ node, kind, text, hour: e.hour, until: e.hour + days * DAY });
  };
  const won = (e.data as { won?: boolean } | undefined)?.won;
  switch (e.type) {
    case 'raid.result':
      if (won) { trace('smoke', 'Smoke still rises from burnt huts. People are clearing debris.', 4); trace('bodies', 'Bodies under sheets wait by the wall to be buried.', 2); trace('graves', 'A row of fresh graves, names scratched on boards.', 30); }
      else { trace('barricades', 'Fresh barricades and shell casings everywhere. The guards look pleased with themselves.', 6); trace('bodies', 'Dead raiders lie where they fell outside the gate.', 3); }
      if (s) remember(s, won ? 'the raid when they broke in' : 'the night we drove the raiders off');
      break;
    case 'raid.arrive': trace('smoke', 'Gunfire. Shouting. Something is burning.', 1); break;
    case 'settlement.captured': trace('banners', 'New banners hang over the gate. The old ones are in the mud.', 20); trace('graves', 'Fresh graves outside the wall.', 30); break;
    case 'settlement.abandoned': trace('abandoned', 'Empty. Doors hang open, the fire pit is cold. Whoever lived here is gone.', 120); break;
    case 'famine': trace('graves', 'Small graves. Too many of them. The people here are thin and quiet.', 20); if (s) remember(s, 'the hungry days'); break;
    case 'caravan.lost': trace('wreckage', 'An overturned cart and scattered crates. Someone did not make it home.', 10); break;
    case 'person.died': trace('graves', 'A grave with flowers and a name you might have heard.', 30); if (s) remember(s, e.text); break;
    case 'event': if (/wedding|festival/i.test(e.text)) trace('festive', 'Ribbons, bottles and a lot of hungover people.', 2); if (s) remember(s, e.text); break;
  }
}

export function historyAt(sim: Simulation, node: Id, sinceHours = Infinity): ChronicleEntry[] {
  return (sim.state.chronicle[node] ?? []).filter((x) => sim.state.hour - x.hour <= sinceHours);
}

export function tracesAt(sim: Simulation, node: Id): Trace[] {
  return sim.state.traces.filter((t) => t.node === node && t.until > sim.state.hour);
}

export function pruneTraces(sim: Simulation) {
  sim.state.traces = sim.state.traces.filter((t) => t.until > sim.state.hour);
}

/** "3 days ago", "this morning", for UIs */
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
