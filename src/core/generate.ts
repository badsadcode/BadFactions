/**
 * A procedural starting world for any pack: scatter places, connect them with routes, found
 * factions from the pack's templates and give each a few settlements. Good for sandboxes, tests
 * and games that don't have a hand-made map.
 */
import { Rng } from './rng';
import type { EdgeDef, FactionDef, NodeDef, Scenario, SettlementDef, ThemePack } from './types';

export interface GenerateOptions {
  seed?: number | string;
  places?: number;       // nodes (default 30)
  factions?: number;     // (default 5)
  monsters?: boolean;    // add the pack's monstrous template if it has one (default true)
  size?: number;         // world is size × size km (default 100); routes take ~15 min per km
}

export function generateScenario(pack: ThemePack, opts: GenerateOptions = {}): Scenario {
  const seed = opts.seed ?? 1;
  const rng = new Rng(`${pack.id}:${seed}`);
  const size = opts.size ?? 100;
  const nPlaces = opts.places ?? 30;
  const names = rng.shuffle([...(pack.placeNames ?? [])]);

  // places: best-candidate sampling gives an even but organic spread
  const nodes: NodeDef[] = [];
  for (let i = 0; i < nPlaces; i++) {
    let best = { x: 0, y: 0, d: -1 };
    for (let k = 0; k < 12; k++) {
      const x = rng.range(5, size - 5), y = rng.range(5, size - 5);
      const d = Math.min(...nodes.map((n) => Math.hypot(n.x - x, n.y - y)), Infinity);
      if (d > best.d) best = { x, y, d };
    }
    nodes.push({ id: `n${i}`, name: names[i] ?? `Place ${i + 1}`, x: round(best.x), y: round(best.y), danger: round(rng.next() * 0.6) });
  }

  // routes: each place to its 3 nearest, then join any separate islands
  const edges: EdgeDef[] = [];
  const has = new Set<string>();
  const add = (a: NodeDef, b: NodeDef) => {
    const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (has.has(k) || a === b) return;
    has.add(k);
    edges.push({ a: a.id, b: b.id, hours: Math.max(1, Math.round(Math.hypot(a.x - b.x, a.y - b.y) / 4 * rng.range(1, 1.5))) });
  };
  for (const a of nodes) [...nodes].sort((p, q) => dist(a, p) - dist(a, q)).slice(1, 4).forEach((b) => add(a, b));
  const comp = new Map<string, number>();
  const find = (id: string): number => comp.get(id)!;
  nodes.forEach((n, i) => comp.set(n.id, i));
  const merge = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) for (const [k, v] of comp) if (v === y) comp.set(k, x); };
  for (const e of edges) merge(e.a, e.b);
  for (;;) {
    const groups = new Set(comp.values());
    if (groups.size <= 1) break;
    let best: [NodeDef, NodeDef] | undefined; let bd = Infinity;
    for (const a of nodes) for (const b of nodes) if (find(a.id) !== find(b.id) && dist(a, b) < bd) { bd = dist(a, b); best = [a, b]; }
    add(best![0], best![1]); merge(best![0].id, best![1].id);
  }

  // factions
  const templates = pack.factionTemplates ?? [];
  const normal = templates.filter((t) => !t.traits.some((ts) => ts.includes('monstrous')));
  const monster = templates.find((t) => t.traits.some((ts) => ts.includes('monstrous')));
  const factions: FactionDef[] = [];
  const settlements: SettlementDef[] = [];
  const free = rng.shuffle([...nodes]);
  const nF = opts.factions ?? 5;
  const usedNames = new Set<string>();
  const usedColors = new Set<string>();
  for (let i = 0; i < nF + (opts.monsters !== false && monster ? 1 : 0); i++) {
    const isMonster = i >= nF;
    const t = isMonster ? monster! : rng.pick(normal.length ? normal : templates);
    if (!t) break;
    let name = '';
    for (let tries = 0; tries < 10 && (!name || usedNames.has(name)); tries++) {
      name = rng.pick(t.names).replace('{adj}', rng.pick(t.adjectives ?? [''])).replace('{noun}', rng.pick(t.nouns ?? [''])).trim();
    }
    usedNames.add(name);
    const id = `f${i}`;
    const traits = rng.pick(t.traits);
    factions.push({
      id, name, traits: [...traits], color: pickColor(t.colors, usedColors, i), emblem: rng.pick(t.emblems),
      monstrous: isMonster || undefined,
      behaviour: { aggression: round(rng.range(0.1, 0.7)), trade: round(rng.range(0.2, 0.9)), expansion: round(rng.range(0.1, 0.6)) },
      playerRep: isMonster ? -100 : Math.round(rng.range(-15, 15)),
      wealth: Math.round(rng.range(50, 300)),
    });
    // a home and a couple of outposts near it
    const home = free.shift();
    if (!home) break;
    const near = free.filter((n) => dist(n, home) < size * 0.35).slice(0, rng.int(1, 3));
    for (const [k, n] of [home, ...near].entries()) {
      free.splice(free.indexOf(n), 1);
      const kind = rng.pick(t.settlementKinds);
      const pop = Math.round((k === 0 ? rng.range(40, 120) : rng.range(10, 45)) * (isMonster ? 1.5 : 1));
      settlements.push({ id: `s${settlements.length}`, name: n.name, faction: id, node: n.id, kind, population: pop, stock: starterStock(pack, pop, rng) });
    }
  }
  return {
    format: 'badfactions-scenario', version: 1, id: `${pack.id}-gen-${seed}`, name: `${pack.name}: generated (${seed})`,
    pack: pack.id, seed, nodes, edges, factions, settlements,
  };
}

/** about a week and a half of everything people eat, plus a little of the rest */
export function starterStock(pack: ThemePack, pop: number, rng: Rng) {
  const stock: Record<string, number> = {};
  for (const r of pack.resources) {
    const daily = (r.perCapitaDaily ?? 0) * pop;
    stock[r.id] = Math.round(daily > 0 ? daily * rng.range(6, 14) : pop * rng.range(0.2, 1.2));
  }
  stock[pack.currency] = Math.round(pop * rng.range(2, 6));
  return stock;
}

/** the template's first unused colour; if all are taken, a fresh hue (golden-angle steps) */
function pickColor(colors: string[], used: Set<string>, i: number) {
  let c = colors.find((x) => !used.has(x));
  if (!c) {
    const h = (i * 137.508) % 360, s = 0.45, l = 0.5;
    const f = (n: number) => { const k = (n + h / 30) % 12; const a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    c = '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  used.add(c);
  return c;
}

const dist = (a: NodeDef, b: NodeDef) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (x: number) => Math.round(x * 100) / 100;
