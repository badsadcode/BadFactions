import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { PACKS } from '../src/packs';
import { initEngine } from '../src/engine';
import { Game } from '../src/game/world';
import { parseGeo } from '../src/game/warsaw';

const geo = parseGeo(JSON.parse(fs.readFileSync('public/data/warsaw.geo.json', 'utf8')));

describe('POPIÓŁ survival rules', () => {
  beforeAll(async () => { await initEngine(); }, 60000);
  it('walking takes time, drains needs and reveals the map', () => {
    const g = new Game(PACKS.postapoc, geo, undefined, { seed: 11 });
    const seen = g.player.explored.length, t0 = g.hour * 60 + g.minute, food0 = g.player.food;
    g.travelTo(g.player.x + 2, g.player.y);
    for (let i = 0; i < 20 && g.player.route.length; i++) { g.walk(10); g.pending = undefined; }
    expect(g.hour * 60 + g.minute).toBeGreaterThanOrEqual(t0 + 25); // 2 km at 4 km/h ≈ 30 min
    expect(g.player.food).toBeLessThan(food0);
    expect(g.player.explored.length).toBeGreaterThan(seen);
  });
  it('crossing the Vistula routes over a bridge', () => {
    const g = new Game(PACKS.postapoc, geo, undefined, { seed: 11 });
    const bazar = g.sim.graph.nodes.get('rozyckiego')!;
    g.travelTo(bazar.x, bazar.y);
    expect(g.player.route.length).toBe(2);
  });
  it('scavenging finds loot and depletes the place; eating and crafting work', () => {
    const g = new Game(PACKS.postapoc, geo, undefined, { seed: 11 });
    const pl = g.places.find((p) => !p.landmark && p.type === 'garage')!;
    g.player.x = pl.x; g.player.y = pl.y;
    const before = pl.loot;
    expect(g.scavenge().ok).toBe(true);
    g.pending = undefined; // whatever lived in the garage, we ignore it here
    expect(pl.loot).toBeLessThan(before);
    const water = g.player.water;
    g.use('water_bottle');
    expect(g.player.water).toBeGreaterThan(water);
    g.player.inv.cloth = 2; g.player.inv.vodka = 1;
    expect(g.craft('bandage')).toBe(true);
    expect(g.player.inv.bandage).toBe(4);
  });
  it('save and load restore the survivor and the city', () => {
    const g = new Game(PACKS.postapoc, geo, undefined, { seed: 11 });
    g.rest(30);
    const save = JSON.parse(JSON.stringify(g.save()));
    const h = new Game(PACKS.postapoc, geo, save);
    expect(h.hour).toBe(g.hour);
    expect(h.player).toEqual(g.player);
    expect(h.sim.state.settlements.length).toBe(g.sim.state.settlements.length);
  });
  it('settlements offer jobs from real shortages and wars', () => {
    const g = new Game(PACKS.postapoc, geo, undefined, { seed: 11 });
    const citadel = g.sim.settlement('s_cytadela')!;
    citadel.stock.fuel = 0;
    const jobs = g.jobsAt(citadel);
    expect(jobs.some((j) => j.kind === 'bounty')).toBe(true); // they are at war with the infected
    expect(jobs.some((j) => j.kind === 'supply')).toBe(true);
  });
});
