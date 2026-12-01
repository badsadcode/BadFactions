import { describe, expect, it } from 'vitest';
import { generateScenario, historyAt, LocalArea, resolveRaid, Simulation, tracesAt, WorldClock, playerDeed } from '../src/core';
import type { Scenario } from '../src/core';
import { PACKS } from '../src/packs';

const pack = PACKS.postapoc;

/** raiders next door to a weak farm, so a raid comes quickly */
function frontier(): Scenario {
  return {
    format: 'badfactions-scenario', version: 1, id: 'f', name: 'frontier', pack: 'postapoc', seed: 3,
    nodes: [{ id: 'farm', name: 'Farm', x: 0, y: 0 }, { id: 'den', name: 'Den', x: 5, y: 0 }],
    edges: [{ a: 'farm', b: 'den', hours: 2 }],
    factions: [
      { id: 'vil', name: 'Villagers', color: '#0f0', traits: ['communal'], behaviour: { aggression: 0, trade: 0.5, expansion: 0 } },
      { id: 'dog', name: 'Dogs', color: '#f00', traits: ['raiders'], behaviour: { aggression: 1, trade: 0, expansion: 0 } },
    ],
    settlements: [
      { id: 'sf', name: 'Farm', faction: 'vil', node: 'farm', kind: 'allotments', population: 40, defense: 2, stock: { food: 400, water: 400, talony: 200 } },
      { id: 'sd', name: 'Den', faction: 'dog', node: 'den', kind: 'den', population: 60, stock: { food: 20, water: 100 } },
    ],
    relations: [{ a: 'vil', b: 'dog', value: -90 }],
  };
}

const firstRaid = (sim: Simulation) => { for (let h = 0; h < 24 * 60; h++) { sim.advance(1); if (sim.state.groups.some((g) => g.kind === 'raid')) return true; } return false; };

describe('living world', () => {
  it('settlements have named people who persist through save/load', () => {
    const sim = Simulation.create(pack, frontier());
    const farm = sim.settlement('sf')!;
    expect(farm.people.length).toBeGreaterThan(0);
    expect(farm.people[0].title).toBe('Chairwoman of the plots');
    const again = Simulation.load(pack, JSON.stringify(sim.save()));
    expect(again.settlement('sf')!.people[0].name).toBe(farm.people[0].name);
  });

  it('places remember: raids are written into the chronicle and leave traces', () => {
    const sim = Simulation.create(pack, frontier());
    expect(firstRaid(sim)).toBe(true);
    sim.advance(24);
    const h = historyAt(sim, 'farm');
    expect(h.some((e) => e.type === 'raid.result')).toBe(true);
    expect(tracesAt(sim, 'farm').length).toBeGreaterThan(0);
  });

  it('a raid on a focused place waits for the game, then applies the game\'s outcome', () => {
    const sim = Simulation.create(pack, frontier());
    sim.setFocus(['farm']);
    const arrived: string[] = [];
    sim.on('raid.arrive', (e) => arrived.push(e.group!));
    for (let h = 0; h < 24 * 60 && !arrived.length; h++) sim.advance(1);
    expect(arrived.length).toBe(1);
    const g = sim.state.groups.find((x) => x.id === arrived[0])!;
    expect(g.waitingSince).toBeDefined();
    const pop = sim.settlement('sf')!.population;
    resolveRaid(sim, g.id, { attackersWon: false, attackersKilled: 3, defendersKilled: 1, playerSide: 'defenders' });
    expect(sim.settlement('sf')!.population).toBe(pop - 1);
    expect(historyAt(sim, 'farm').at(-1)!.text).toMatch(/stranger/);
  });

  it('nobody resolves it: the dice decide after the timeout', () => {
    const sim = Simulation.create(pack, frontier());
    sim.setFocus(['farm']);
    let id = '';
    sim.on('raid.arrive', (e) => { id = e.group!; });
    for (let h = 0; h < 24 * 60 && !id; h++) sim.advance(1);
    sim.advance(sim.rules.focusTimeoutHours + 1);
    expect(sim.state.groups.find((g) => g.id === id)?.waitingSince).toBeUndefined();
    expect(historyAt(sim, 'farm').some((e) => e.type === 'raid.result')).toBe(true);
  });

  it('a materialized place has individuals with routines, stable across visits', () => {
    const sim = Simulation.create(pack, frontier());
    sim.advance(10); // 10:00, work time
    const a = new LocalArea(sim, 'farm');
    expect(a.npcs.length).toBe(Math.min(28, sim.settlement('sf')!.population));
    expect(a.npcs.some((n) => n.activity === 'tending the plots')).toBe(true);
    expect(a.npcs.find((n) => n.role === 'leader')?.person).toBe(sim.settlement('sf')!.people[0].id);
    sim.advance(13); // 23:00
    a.update(30);
    expect(a.npcs.filter((n) => n.activity === 'sleeping').length).toBeGreaterThan(a.npcs.length / 3);
    const b = new LocalArea(sim, 'farm');
    expect(b.npcs.map((n) => n.name)).toEqual(a.npcs.map((n) => n.name));
  });

  it('people remember what the player did to them', () => {
    const sim = Simulation.create(pack, frontier());
    const p = sim.settlement('sf')!.people[0];
    const before = p.likesPlayer;
    playerDeed(sim, 'vil', 20, 'saved their harvest', 'charity');
    expect(p.likesPlayer).toBeGreaterThan(before);
    expect(p.memory.at(-1)).toMatch(/harvest/);
  });

  it('the world clock runs on its own and matches advance()', () => {
    const a = Simulation.create(pack, generateScenario(pack, { seed: 9 }));
    const b = Simulation.create(pack, generateScenario(pack, { seed: 9 }));
    const clock = new WorldClock(a, { minutesPerSecond: 120 });
    for (let i = 0; i < 600; i++) clock.tick(1 / 60); // 10 real seconds = 20 game hours
    b.advance(20);
    expect(a.hour).toBe(b.hour);
    expect(JSON.stringify(a.save())).toBe(JSON.stringify(b.save()));
  });
});
