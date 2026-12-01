/**
 * Named people. Each settlement keeps a handful (leader first) who persist while the place is
 * only numbers: they live through raids and famines, remember them, can die, get replaced, and
 * have their own opinion of the player. Everyone else is anonymous until a game materializes the
 * place (see local.ts).
 */
import type { Simulation } from '../sim';
import { Rng } from '../rng';
import type { Person, SettlementState } from '../types';

const DEFAULT_TITLES = ['Leader', 'Trader', 'Guard captain', 'Healer', 'Scout'];
const DEFAULT_NAMES: { first: string[]; last: string[]; nick?: string[] } = {
  first: ['Alex', 'Sam', 'Jo', 'Robin', 'Kim', 'Lee', 'Max', 'Nico', 'Ari', 'Dana', 'Mika', 'Rene'],
  last: ['Stone', 'Reed', 'Ash', 'Marsh', 'Vale', 'Cross', 'Hart', 'Wells'],
};

export function titlesFor(sim: Simulation, s: SettlementState): string[] {
  return sim.kinds.get(s.kind)?.notables ?? DEFAULT_TITLES;
}

export function personName(sim: Simulation, rng: Rng): string {
  const n = sim.pack.names ?? DEFAULT_NAMES;
  const nick = n.nick && rng.chance(0.25) ? ` "${rng.pick(n.nick)}"` : '';
  return `${rng.pick(n.first)}${nick} ${rng.pick(n.last)}`;
}

export function newPerson(sim: Simulation, s: SettlementState, role: number): Person {
  const rng = new Rng(`${s.id}:person:${sim.state.nextId}`);
  const titles = titlesFor(sim, s);
  const p: Person = {
    id: sim.newId('p'), name: personName(sim, rng), role, title: titles[role] ?? titles[titles.length - 1], faction: s.faction,
    alive: true, born: sim.state.hour, likesPlayer: rng.int(-10, 10), memory: [], seed: rng.int(1, 1e9),
  };
  return p;
}

/** give every settlement its named people (at world creation) */
export function seedPeople(sim: Simulation) {
  for (const s of sim.state.settlements) {
    if (s.people?.length) continue;
    s.people = [];
    if (sim.isMonstrous(s.faction)) continue;
    const n = Math.min(titlesFor(sim, s).length, sim.rules.notablesPerSettlement, Math.max(1, Math.floor(s.population / 10)));
    for (let r = 0; r < n; r++) s.people.push(newPerson(sim, s, r));
  }
}

/** some of the dead were people with names */
export function killNotables(sim: Simulation, s: SettlementState, dead: number, how: string) {
  if (!dead || !s.people?.length) return;
  for (const p of s.people) {
    if (!p.alive) continue;
    // each death has a share of hitting someone known; guards and captains are in front
    const exposure = p.role === 2 ? 2 : p.role === 0 ? 0.7 : 1;
    if (sim.rng.chance(Math.min(0.6, (dead / Math.max(1, s.population + dead)) * exposure * 1.5))) {
      p.alive = false; p.died = sim.state.hour; p.fate = `killed ${how}`;
      sim.emit('person.died', `${p.title} ${p.name} of ${s.name} was killed ${how}.`, { settlement: s.id, node: s.node, factions: [s.faction], data: { person: p.id } });
    }
  }
}

/** add a line to the memory of everyone alive in a settlement */
export function remember(s: SettlementState, line: string) {
  for (const p of s.people ?? []) if (p.alive) { p.memory.push(line); if (p.memory.length > 6) p.memory.shift(); }
}

/** daily: empty posts get filled by someone new, the dead are eventually forgotten */
export function runPeople(sim: Simulation) {
  for (const s of sim.state.settlements) {
    if (sim.isMonstrous(s.faction)) continue;
    s.people ??= [];
    const titles = titlesFor(sim, s);
    const want = Math.min(titles.length, sim.rules.notablesPerSettlement, Math.max(1, Math.floor(s.population / 10)));
    for (let r = 0; r < want; r++) {
      if (s.people.some((p) => p.alive && p.role === r)) continue;
      // mourning takes a few days
      const last = s.people.filter((p) => p.role === r && !p.alive).sort((a, b) => (b.died ?? 0) - (a.died ?? 0))[0];
      if (last && sim.state.hour - (last.died ?? 0) < 24 * 3) continue;
      const p = newPerson(sim, s, r);
      if (last) p.memory.push(`took over after ${last.name} was ${last.fate ?? 'lost'}`);
      s.people.push(p);
      sim.emit('person.new', `${p.name} is the new ${p.title.toLowerCase()} of ${s.name}.`, { settlement: s.id, node: s.node, factions: [s.faction], data: { person: p.id } });
    }
    // keep the dead for a while (graves, stories), then let them go
    s.people = s.people.filter((p) => p.alive || sim.state.hour - (p.died ?? 0) < 24 * 60);
  }
}
