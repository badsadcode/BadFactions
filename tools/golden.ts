/**
 * Record "golden" runs of the BadFactions engine for the C# port to replay and match exactly:
 * the generated scenario, the RNG state every day, every event, and the final save.
 *   npx tsx tools/golden.ts      → engine/golden/*.json
 */
import fs from 'node:fs';
import { generateScenario, playerDeed, playerTrade, resolveRaid, Simulation, type Scenario, type ThemePack } from '../src/core';
import { PACKS } from '../src/packs';
import { buildWarsaw, parseGeo } from '../src/game/warsaw';

interface Script { day: number; act: (sim: Simulation) => void }

function record(name: string, pack: ThemePack, scenario: Scenario, days: number, script: Script[] = [], focus: string[] = []) {
  const sim = Simulation.create(pack, scenario);
  if (focus.length) sim.setFocus(focus);
  const events: [number, string, string][] = [];
  sim.on('*', (e) => events.push([e.hour, e.type, e.text]));
  // a game defending the focused place: answer every raid that arrives there
  sim.on('raid.arrive', (e) => { if (e.group) resolveRaid(sim, e.group, { attackersWon: false, attackersKilled: 2, defendersKilled: 1, playerSide: 'defenders' }); });
  const daily: { hour: number; rng: number[]; settlements: number; groups: number }[] = [];
  for (let d = 0; d < days; d++) {
    for (const s of script) if (s.day === d) s.act(sim);
    sim.advance(24);
    daily.push({ hour: sim.hour, rng: sim.rng.state, settlements: sim.state.settlements.length, groups: sim.state.groups.length });
  }
  fs.writeFileSync(`engine/golden/${name}.json`, JSON.stringify({ pack: pack.id, days, scenario, focus, daily, events, final: sim.save() }));
  console.log(`${name}: ${events.length} events over ${days} days`);
}

const player: Script[] = [
  { day: 3, act: (sim) => playerDeed(sim, sim.state.factions[0].id, -30, 'robbed their convoy', 'theft') },
  { day: 6, act: (sim) => playerDeed(sim, sim.state.factions[1].id, 25, 'saved a child', 'charity') },
  { day: 9, act: (sim) => { const s = sim.state.settlements.find((x) => !sim.isMonstrous(x.faction)); if (s) playerTrade(sim, s.id, { [sim.pack.resources[0].id]: 3 }, {}, 500, true); } },
];

for (const pack of Object.values(PACKS)) {
  for (const seed of [1, 7]) {
    record(`${pack.id}-${seed}`, pack, generateScenario(pack, { seed }), 120, seed === 7 ? player : []);
  }
  // the generator alone, with a text seed and different sizes
  fs.writeFileSync(`engine/golden/gen-${pack.id}.json`, JSON.stringify({ pack: pack.id, cases: [
    { opts: { seed: 'abc', places: 12, factions: 3 }, scenario: generateScenario(pack, { seed: 'abc', places: 12, factions: 3 }) },
    { opts: { seed: 42, places: 40, factions: 7, monsters: false, size: 60 }, scenario: generateScenario(pack, { seed: 42, places: 40, factions: 7, monsters: false, size: 60 }) },
  ] }));
}

// real Warsaw, with the player standing at Wilson Square (raids there are played out by "the game")
const geo = parseGeo(JSON.parse(fs.readFileSync('public/data/warsaw.geo.json', 'utf8')));
record('warsaw', PACKS.postapoc, buildWarsaw(geo).scenario, 180, player, ['plac_wilsona']);
