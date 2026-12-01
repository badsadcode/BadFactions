import { describe, expect, it } from 'vitest';
import { generateScenario, playerDeed, playerTrade, Rng, Simulation, standing, validateScenario } from '../src/core';
import type { Scenario, ThemePack } from '../src/core';
import { PACKS } from '../src/packs';

const run = (pack: ThemePack, seed: number | string, days: number) => {
  const sim = Simulation.create(pack, generateScenario(pack, { seed }));
  sim.advance(days * 24);
  return sim;
};

describe('rng', () => {
  it('is deterministic and resumable from its state', () => {
    const a = new Rng(42); const seq = [a.u32(), a.u32()];
    const b = new Rng(42); expect([b.u32(), b.u32()]).toEqual(seq);
    const c = new Rng(a.state); const d = new Rng(a.state);
    expect(c.next()).toBe(d.next());
  });
  it('known first values (golden vector for ports)', () => {
    const r = new Rng('badfactions');
    expect([r.u32(), r.u32(), r.u32()]).toMatchInlineSnapshot(`
      [
        2579256879,
        686671232,
        749817310,
      ]
    `);
  });
});

describe('every built-in pack', () => {
  for (const pack of Object.values(PACKS)) {
    it(`${pack.id}: generated scenario is valid`, () => {
      const sc = generateScenario(pack, { seed: 7 });
      expect(validateScenario(pack, sc).errors).toEqual([]);
    });
    it(`${pack.id}: same seed → same history`, () => {
      const a = run(pack, 3, 60), b = run(pack, 3, 60);
      expect(JSON.stringify(a.save())).toBe(JSON.stringify(b.save()));
    });
    it(`${pack.id}: save + load continues identically`, () => {
      const a = run(pack, 5, 30);
      const b = Simulation.load(pack, JSON.stringify(a.save()));
      a.advance(24 * 30); b.advance(24 * 30);
      expect(JSON.stringify(b.save())).toBe(JSON.stringify(a.save()));
    });
    it(`${pack.id}: a year passes without NaN and someone is still alive`, () => {
      const sim = run(pack, 11, 365);
      for (const s of sim.state.settlements) {
        expect(Number.isFinite(s.population)).toBe(true);
        for (const v of Object.values(s.stock)) expect(Number.isFinite(v) && v >= 0).toBe(true);
      }
      for (const v of Object.values(sim.state.relations)) expect(v).toBeGreaterThanOrEqual(-100);
      expect(sim.state.settlements.length).toBeGreaterThan(0);
    });
  }
});

/** a tiny hand-made world to test exact behaviour */
function tiny(): Scenario {
  return {
    format: 'badfactions-scenario', version: 1, id: 't', name: 'tiny', pack: 'postapoc', seed: 1,
    nodes: [{ id: 'a', name: 'A', x: 0, y: 0 }, { id: 'b', name: 'B', x: 10, y: 0 }, { id: 'c', name: 'C', x: 20, y: 0 }],
    edges: [{ a: 'a', b: 'b', hours: 3 }, { a: 'b', b: 'c', hours: 3 }],
    factions: [
      { id: 'vil', name: 'Villagers', color: '#0f0', traits: ['communal'] },
      { id: 'war', name: 'Wardens', color: '#00f', traits: ['militarist'] },
      { id: 'dog', name: 'Dogs', color: '#f00', traits: ['raiders'] },
    ],
    settlements: [
      { id: 'sa', name: 'Farm', faction: 'vil', node: 'a', kind: 'allotments', population: 40, stock: { food: 200, water: 200, talony: 100 } },
      { id: 'sb', name: 'Fort', faction: 'war', node: 'b', kind: 'fort', population: 30, stock: { food: 100, water: 100, talony: 100 } },
      { id: 'sc', name: 'Den', faction: 'dog', node: 'c', kind: 'den', population: 30, stock: { food: 50, water: 50 } },
    ],
  };
}

describe('relations and the player', () => {
  const pack = PACKS.postapoc;
  it('traits set starting opinions (communal folk dislike raiders)', () => {
    const sim = Simulation.create(pack, tiny());
    expect(sim.relation('vil', 'dog')).toBeLessThan(-20);
    expect(['hostile', 'war']).toContain(sim.stance('vil', 'dog'));
  });
  it('a deed ripples: hurting the raiders pleases their enemies', () => {
    const sim = Simulation.create(pack, tiny());
    playerDeed(sim, 'dog', -30, 'killed a raider', 'murder');
    expect(sim.faction('dog')!.playerRep).toBeLessThan(-10);  // raiders weigh murder at 0.5
    expect(sim.faction('vil')!.playerRep).toBeGreaterThan(0);  // enemy of my enemy
    expect(standing(sim.faction('dog')!.playerRep)).not.toBe('neutral');
  });
  it('reputation drifts back to where it started', () => {
    const sim = Simulation.create(pack, tiny());
    playerDeed(sim, 'vil', 10, 'helped');
    const r0 = sim.faction('vil')!.playerRep;
    sim.advance(24 * 20);
    expect(sim.faction('vil')!.playerRep).toBeLessThan(r0);
  });
  it('trading: buy costs currency, scarce goods cost more, the deal moves stock', () => {
    const sim = Simulation.create(pack, tiny());
    const farm = sim.settlement('sa')!;
    const cheap = sim.price(farm, 'food');
    farm.stock.food = 5;
    expect(sim.price(farm, 'food')).toBeGreaterThan(cheap);
    farm.stock.food = 200;
    const q = playerTrade(sim, 'sa', { food: 10 }, {}, 1000, false);
    expect(q.error).toBeUndefined();
    expect(q.cost).toBeGreaterThan(0);
    playerTrade(sim, 'sa', { food: 10 }, {}, 1000, true);
    expect(farm.stock.food).toBe(190);
    expect(playerTrade(sim, 'sa', { food: 10 }, {}, 0, false).error).toMatch(/afford/);
  });
  it('rejects scenarios that reference things the pack lacks', () => {
    const sc = tiny();
    sc.settlements[0].kind = 'spaceport';
    expect(() => Simulation.create(pack, sc)).toThrow(/spaceport/);
  });
});
