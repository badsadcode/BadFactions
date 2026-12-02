/**
 * Run a generated world without any game on top and print what happened.
 *   npm run sim -- [pack] [days] [seed]
 */
import { generateScenario, initEngine, Simulation } from '../src/engine';
import { PACKS } from '../src/packs';

const [packId = 'postapoc', daysArg = '180', seed = '1'] = process.argv.slice(2);
const pack = PACKS[packId];
if (!pack) throw new Error(`unknown pack ${packId}; have ${Object.keys(PACKS).join(', ')}`);
await initEngine();
const sim = Simulation.create(pack, generateScenario(pack, { seed }));
const counts: Record<string, number> = {};
sim.on('*', (e) => { counts[e.type] = (counts[e.type] ?? 0) + 1; if (!['caravan.depart', 'caravan.arrive', 'raid.depart', 'famine'].includes(e.type)) console.log(`day ${String(Math.floor(e.hour / 24)).padStart(3)}  ${e.text}`); });
const days = Number(daysArg);
for (let d = 0; d < days; d++) sim.advance(24);
console.log('\nevent counts', counts);
console.log('\nfactions after', days, 'days:');
for (const f of sim.state.factions) {
  const ss = sim.settlementsOf(f.id);
  console.log(`  ${f.alive ? ' ' : '✝'} ${f.name.padEnd(28)} [${f.traits.join(',')}] settlements ${ss.length}, people ${ss.reduce((a, s) => a + s.population, 0)}, deaths ${f.stats.deaths}`);
}
