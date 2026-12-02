/**
 * The world of POPIÓŁ: real Warsaw (OSM district outlines, the Vistula, real landmarks) turned
 * into a BadFactions scenario plus scavenging places.
 *
 * Coordinates: kilometres on a flat plane centred near the Palace of Culture; +x east, +y south
 * (screen order). Good enough at city scale (error well under 1 %).
 */
import { Rng } from '../engine/rng';
import type { EdgeDef, FactionDef, NodeDef, Scenario, SettlementDef } from '../engine/types';

export const LON0 = 21.0, LAT0 = 52.23;
export const KX = 68.2, KY = 111.2;
export const toKm = (lon: number, lat: number): [number, number] => [(lon - LON0) * KX, -(lat - LAT0) * KY];

export interface District { id: string; name: string; ring: [number, number][]; cx: number; cy: number; bank: 'left' | 'right' }
export interface Geo { districts: District[]; city: [number, number][]; river: [number, number][]; attribution: string }

const RIGHT_BANK = new Set(['bialoleka', 'targowek', 'praga_pln', 'praga_pld', 'rembertow', 'wawer', 'wesola']);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseGeo(fc: any): Geo {
  const ring = (g: any): [number, number][] => {
    const r = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.reduce((a: any, p: any) => (p[0].length > a.length ? p[0] : a), []);
    return r.map(([lon, lat]: [number, number]) => toKm(lon, lat));
  };
  const districts: District[] = [];
  let city: [number, number][] = [], river: [number, number][] = [];
  for (const f of fc.features) {
    const p = f.properties;
    if (p.kind === 'district') {
      const r = ring(f.geometry);
      const [cx, cy] = centroid(r);
      districts.push({ id: p.id, name: p.name, ring: r, cx, cy, bank: RIGHT_BANK.has(p.id) ? 'right' : 'left' });
    } else if (p.kind === 'city') city = ring(f.geometry);
    else if (p.kind === 'river') river = f.geometry.coordinates.map(([lon, lat]: [number, number]) => toKm(lon, lat));
  }
  return { districts, city, river, attribution: fc.attribution };
}

export function centroid(r: [number, number][]): [number, number] {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const c = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
    a += c; x += (r[i][0] + r[i + 1][0]) * c; y += (r[i][1] + r[i + 1][1]) * c;
  }
  return a ? [x / (3 * a), y / (3 * a)] : r[0];
}

export function inside(px: number, py: number, r: [number, number][]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > py) !== (r[j][1] > py) && px < ((r[j][0] - r[i][0]) * (py - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  }
  return c;
}

export function districtAt(geo: Geo, x: number, y: number) { return geo.districts.find((d) => inside(x, y, d.ring)); }

/** does the segment a→b cross the river line? */
export function crossesRiver(geo: Geo, ax: number, ay: number, bx: number, by: number) {
  const r = geo.river;
  for (let i = 0; i < r.length - 1; i++) if (segX(ax, ay, bx, by, r[i][0], r[i][1], r[i + 1][0], r[i + 1][1])) return true;
  return false;
}
function segX(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (!d) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t > 0 && t < 1 && u > 0 && u < 1;
}

// ─────────────────────────────────────────────────────────── landmarks and bridges

export interface Landmark { id: string; name: string; lon: number; lat: number; type: string; blurb: string }

/** real places (approximate coordinates) */
export const LANDMARKS: Landmark[] = [
  { id: 'pkin', name: 'Palace of Culture', lon: 21.0067, lat: 52.2318, type: 'nest', blurb: "Stalin's gift to Warsaw. Now something lives in the basement, and it is hungry." },
  { id: 'centralny', name: 'Central Station', lon: 21.0031, lat: 52.2287, type: 'station', blurb: 'The platforms flooded. The tunnels did not. Listen before you go down.' },
  { id: 'stare_miasto', name: 'Old Town Square', lon: 21.0122, lat: 52.2497, type: 'church', blurb: 'The Mermaid statue still stands, sword raised. Some people pray to her now.' },
  { id: 'cytadela', name: 'Citadel', lon: 21.0049, lat: 52.2627, type: 'military', blurb: 'Tsarist brick fortress, built to keep Warsaw down. Now it keeps Warsaw out.' },
  { id: 'narodowy', name: 'National Stadium', lon: 21.0453, lat: 52.2395, type: 'station', blurb: 'The basket-shaped stadium. Once a field hospital, then a refugee camp, then... quiet.' },
  { id: 'rozyckiego', name: 'Różycki Bazaar', lon: 21.0365, lat: 52.2534, type: 'shop', blurb: 'The bazaar never closed. Not for the communists, not for the end of the world.' },
  { id: 'filtry', name: 'Lindley Filters', lon: 20.9906, lat: 52.2167, type: 'factory', blurb: 'The 1886 waterworks. Still pumps clean water, if you know which valves to turn.' },
  { id: 'okecie', name: 'Chopin Airport', lon: 20.9671, lat: 52.1657, type: 'military', blurb: 'The last planes left in a hurry. The fuel stayed.' },
  { id: 'pole_mok', name: 'Mokotów Field', lon: 20.9985, lat: 52.2128, type: 'park', blurb: 'A huge meadow in the middle of the city. Now: potatoes, as far as you can see.' },
  { id: 'lazienki', name: 'Łazienki Park', lon: 21.0333, lat: 52.2150, type: 'park', blurb: 'The peacocks did not survive. The palace on the water did.' },
  { id: 'wilanow', name: 'Wilanów Palace', lon: 21.0904, lat: 52.1650, type: 'church', blurb: "The king's summer residence. The new owners are less polite." },
  { id: 'siekierki', name: 'Siekierki Power Plant', lon: 21.1110, lat: 52.1840, type: 'factory', blurb: 'The chimneys are cold. Someone is trying very hard to change that.' },
  { id: 'galeria_mok', name: 'Galeria Mokotów', lon: 21.0035, lat: 52.1800, type: 'shop', blurb: 'A shopping mall. Escalators to nowhere, and very many shoes.' },
  { id: 'kabaty', name: 'Kabaty Metro', lon: 21.0656, lat: 52.1310, type: 'station', blurb: 'End of the line. The forest starts right behind the depot.' },
  { id: 'ursynow_ken', name: 'Ursynów Blocks', lon: 21.0457, lat: 52.1490, type: 'flats', blurb: 'Endless 70s apartment blocks. Every balcony is a vegetable garden now.' },
  { id: 'brodnowski', name: 'Bródno Hospital', lon: 21.0347, lat: 52.2930, type: 'hospital', blurb: 'The hospital doors are chained from the outside. Nobody remembers who did it.' },
  { id: 'brodno', name: 'Bródno Estate', lon: 21.0200, lat: 52.2840, type: 'flats', blurb: 'Concrete canyons. Dogs bark at night, and some of them are not dogs.' },
  { id: 'tarchomin', name: 'Tarchomin', lon: 20.9580, lat: 52.3150, type: 'flats', blurb: 'New-build flats on the edge of the fields.' },
  { id: 'babice', name: 'Babice Airfield', lon: 20.9100, lat: 52.2650, type: 'military', blurb: 'Small airfield, big hangars, and a radio mast that still hums.' },
  { id: 'ursus_zpc', name: 'Ursus Tractor Works', lon: 20.8850, lat: 52.1950, type: 'factory', blurb: 'They built tractors here for a century. Now they build barricades.' },
  { id: 'rondo_dasz', name: 'Daszyński Roundabout', lon: 20.9830, lat: 52.2300, type: 'flats', blurb: 'The glass towers of the business district. Mostly glass on the ground now.' },
  { id: 'muzeum_pow', name: 'Uprising Museum', lon: 20.9809, lat: 52.2322, type: 'church', blurb: 'This city has been destroyed before. It came back. Remember that.' },
  { id: 'plac_wilsona', name: 'Wilson Square', lon: 20.9830, lat: 52.2690, type: 'shop', blurb: 'Leafy, pre-war Żoliborz. The villas have very good basements.' },
  { id: 'las_bielanski', name: 'Bielany Forest', lon: 20.9560, lat: 52.2950, type: 'park', blurb: 'Old oaks over the river cliff. Good mushrooms, bad neighbours.' },
  { id: 'saska_kepa', name: 'Saska Kępa', lon: 21.0560, lat: 52.2310, type: 'flats', blurb: 'Pre-war villas with gardens. Someone keeps bees here.' },
  { id: 'goclaw', name: 'Gocław', lon: 21.0900, lat: 52.2290, type: 'flats', blurb: 'Big estate by the lake. The lake is still there, at least.' },
  { id: 'anin', name: 'Anin Woods', lon: 21.1650, lat: 52.2180, type: 'park', blurb: 'Pine forest and wooden villas. Quiet. Too quiet.' },
  { id: 'rembertow_pol', name: 'Rembertów Range', lon: 21.1630, lat: 52.2550, type: 'military', blurb: 'Army training ground. Unexploded things everywhere. Watch your step.' },
  { id: 'wesola', name: 'Wesoła', lon: 21.2250, lat: 52.2500, type: 'flats', blurb: '"Cheerful", says the name. It used to be.' },
  { id: 'zachodni', name: 'West Station', lon: 20.9660, lat: 52.2190, type: 'station', blurb: 'Long-distance coaches rust in rows, still waiting to leave.' },
  { id: 'wlochy', name: 'Włochy Allotments', lon: 20.9400, lat: 52.1900, type: 'park', blurb: 'Hundreds of little garden plots, each with a shed and a grudge.' },
  { id: 'targowek_fab', name: 'Targówek Factories', lon: 21.0600, lat: 52.2700, type: 'factory', blurb: 'Warehouses, workshops and the smell of burnt tyres.' },
];

export const BRIDGES: Landmark[] = [
  { id: 'most_polnocny', name: 'North Bridge', lon: 20.9590, lat: 52.3020, type: 'bridge', blurb: 'The newest bridge. Barricaded at both ends.' },
  { id: 'most_grota', name: 'Grot-Rowecki Bridge', lon: 20.9930, lat: 52.2880, type: 'bridge', blurb: 'Eight lanes of rusting cars.' },
  { id: 'most_gdanski', name: 'Gdański Bridge', lon: 21.0090, lat: 52.2625, type: 'bridge', blurb: 'Double-decker: trams below, cars above, toll collectors in between.' },
  { id: 'most_slasko', name: 'Śląsko-Dąbrowski Bridge', lon: 21.0225, lat: 52.2485, type: 'bridge', blurb: 'Under the Old Town. Bring talony for the toll.' },
  { id: 'most_poniat', name: 'Poniatowski Bridge', lon: 21.0400, lat: 52.2335, type: 'bridge', blurb: 'It burned once before, in 2020. It burned again.' },
  { id: 'most_lazienk', name: 'Łazienkowski Bridge', lon: 21.0500, lat: 52.2170, type: 'bridge', blurb: 'Fire-blackened and half closed. Mind the hole.' },
  { id: 'most_siekierk', name: 'Siekierkowski Bridge', lon: 21.0780, lat: 52.2000, type: 'bridge', blurb: 'Long, exposed, windy. Snipers love it.' },
];

// ─────────────────────────────────────────────────────────── factions

export const WARSAW_FACTIONS: FactionDef[] = [
  { id: 'straz', name: 'Citadel Guard', color: '#7a8b4a', emblem: 'emb_tower', traits: ['militarist'], behaviour: { aggression: 0.35, trade: 0.4, expansion: 0.35 }, playerRep: 0, wealth: 400,
    description: 'Former soldiers and police dug into the Citadel. Order, curfews and a lot of shouting. They protect people, for a price.' },
  { id: 'bazar', name: 'Bazaar Brotherhood', color: '#c9a227', emblem: 'emb_wheel', traits: ['mercantile'], behaviour: { aggression: 0.1, trade: 0.9, expansion: 0.2 }, playerRep: 10, wealth: 900,
    description: 'Traders of the Praga bazaar. They will sell you anything, buy anything, and remember everything.' },
  { id: 'filtry', name: 'Brotherhood of the Filters', color: '#3e7a9a', emblem: 'emb_gear', traits: ['technophile', 'communal'], behaviour: { aggression: 0.1, trade: 0.6, expansion: 0.1 }, playerRep: 5, wealth: 300,
    description: 'Engineers who kept the Lindley waterworks running. Clean water is power, and they know it.' },
  { id: 'dzialkowcy', name: 'Allotment Union', color: '#5f8a3a', emblem: 'emb_leaf', traits: ['communal'], behaviour: { aggression: 0.05, trade: 0.6, expansion: 0.2 }, playerRep: 10, wealth: 150,
    description: 'Pensioners with garden plots who turned out to be the only people who knew how to grow food.' },
  { id: 'syrena', name: 'Order of the Mermaid', color: '#a8a0c8', emblem: 'emb_sword', traits: ['zealot'], behaviour: { aggression: 0.3, trade: 0.25, expansion: 0.3 }, playerRep: -5, wealth: 200,
    description: "They believe the Mermaid of Warsaw will rise from the Vistula and defend her city. They are preparing her welcome. It involves swords." },
  { id: 'psy', name: 'Wild Dogs', color: '#8a2a2a', emblem: 'emb_wolf', traits: ['raiders', 'scavengers'], behaviour: { aggression: 0.6, trade: 0.2, expansion: 0.35 }, playerRep: -20, wealth: 120,
    description: 'Gangs from the Bródno and Targówek estates. They take what they want and they want everything.' },
  { id: 'okecie', name: 'Okęcie Crew', color: '#5a6b7a', emblem: 'emb_eagle', traits: ['technophile', 'scavengers'], behaviour: { aggression: 0.25, trade: 0.6, expansion: 0.25 }, playerRep: 0, wealth: 350,
    description: 'Airport staff and mechanics sitting on the last fuel reserves in the city. Planning to fly. Somewhere.' },
  { id: 'republika', name: 'Ursynów Republic', color: '#b07a3a', emblem: 'emb_star', traits: ['communal', 'anarchist'], behaviour: { aggression: 0.15, trade: 0.5, expansion: 0.25 }, playerRep: 5, wealth: 180,
    description: 'Block committees of Ursynów, federated by loudhailer. Every decision takes a week of meetings.' },
  { id: 'zarazeni', name: 'The Infected', color: '#4a7a3a', emblem: 'emb_radiation', traits: ['monstrous'], monstrous: true, playerRep: -100,
    description: 'Whatever the sickness was, it left people walking, hungry and no longer people.' },
];

/** where each faction lives: [landmark id, settlement kind, population] */
const HOLDINGS: [string, string, string, number][] = [
  ['straz', 'cytadela', 'fort', 90], ['straz', 'plac_wilsona', 'camp', 30], ['straz', 'muzeum_pow', 'fort', 25],
  ['bazar', 'rozyckiego', 'market', 110], ['bazar', 'saska_kepa', 'camp', 35],
  ['filtry', 'filtry', 'waterworks', 60], ['filtry', 'zachodni', 'workshop', 25],
  ['dzialkowcy', 'pole_mok', 'allotments', 70], ['dzialkowcy', 'wlochy', 'allotments', 45], ['dzialkowcy', 'lazienki', 'allotments', 30],
  ['syrena', 'stare_miasto', 'fort', 60], ['syrena', 'wilanow', 'camp', 35],
  ['psy', 'brodno', 'den', 70], ['psy', 'targowek_fab', 'den', 40], ['psy', 'tarchomin', 'den', 25],
  ['okecie', 'okecie', 'workshop', 65], ['okecie', 'ursus_zpc', 'workshop', 30], ['okecie', 'babice', 'fort', 20],
  ['republika', 'ursynow_ken', 'camp', 80], ['republika', 'kabaty', 'camp', 30], ['republika', 'galeria_mok', 'market', 25],
  ['zarazeni', 'pkin', 'nest', 120], ['zarazeni', 'brodnowski', 'nest', 60], ['zarazeni', 'narodowy', 'nest', 70], ['zarazeni', 'rembertow_pol', 'nest', 40],
];

// ─────────────────────────────────────────────────────────── scavenging places

export interface Place {
  id: string;
  name: string;
  type: string;     // loot table id
  x: number; y: number;
  district: string;
  danger: number;   // 0 … 1
  loot: number;     // remaining richness 0 … 1 (depletes; slowly recovers)
  landmark?: boolean;
  blurb?: string;
}

const PLACE_TYPES: [string, number, string[]][] = [
  ['flats', 8, ['Block of flats', 'Tenement', 'Apartment block', 'Kamienica']],
  ['shop', 4, ['Corner shop', 'Supermarket', 'Kiosk', 'Off-licence']],
  ['pharmacy', 2, ['Pharmacy', 'Clinic']],
  ['garage', 3, ['Garages', 'Car workshop', 'Petrol station']],
  ['police', 1, ['Police station', 'Fire station']],
  ['factory', 2, ['Warehouse', 'Workshop', 'Depot']],
  ['school', 2, ['Primary school', 'Kindergarten', 'Library']],
  ['church', 1, ['Parish church', 'Chapel']],
  ['park', 2, ['Park', 'Allotments', 'Riverbank']],
];

/** district danger: the centre is crawling with the infected, the outskirts are calmer */
const DANGER: Record<string, number> = {
  srodmiescie: 0.75, wola: 0.5, praga_pln: 0.55, targowek: 0.6, praga_pld: 0.45, ochota: 0.35, mokotow: 0.3,
  zoliborz: 0.3, bielany: 0.35, bialoleka: 0.45, bemowo: 0.3, wlochy: 0.25, ursus: 0.3, ursynow: 0.2,
  wilanow: 0.35, wawer: 0.4, rembertow: 0.55, wesola: 0.3,
};

export interface WarsawWorld { scenario: Scenario; places: Place[]; landmarks: Landmark[]; bridges: Landmark[] }

export function buildWarsaw(geo: Geo, seed: number | string = 'warszawa'): WarsawWorld {
  const rng = new Rng(`warsaw:${seed}`);
  const nodes: NodeDef[] = [];
  const places: Place[] = [];

  for (const l of [...LANDMARKS, ...BRIDGES]) {
    const [x, y] = toKm(l.lon, l.lat);
    const d = districtAt(geo, x, y);
    nodes.push({ id: l.id, name: l.name, x, y, region: d?.id, tags: [l.type], danger: l.type === 'bridge' ? 0.3 : DANGER[d?.id ?? ''] ?? 0.3 });
    if (l.type !== 'bridge') places.push({ id: l.id, name: l.name, type: l.type === 'nest' ? 'hospital' : l.type, x, y, district: d?.id ?? '', danger: Math.min(0.95, (DANGER[d?.id ?? ''] ?? 0.3) + (l.type === 'nest' ? 0.3 : 0.1)), loot: 1, landmark: true, blurb: l.blurb });
  }

  // procedural places inside every district (rejection-sample points in the outline)
  for (const d of geo.districts) {
    const [minX, maxX] = [Math.min(...d.ring.map((p) => p[0])), Math.max(...d.ring.map((p) => p[0]))];
    const [minY, maxY] = [Math.min(...d.ring.map((p) => p[1])), Math.max(...d.ring.map((p) => p[1]))];
    const area = Math.abs(d.ring.reduce((a, p, i) => { const q = d.ring[(i + 1) % d.ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
    const n = Math.max(4, Math.round(area / 3.2));
    for (let i = 0, tries = 0; i < n && tries < 400; tries++) {
      const x = rng.range(minX, maxX), y = rng.range(minY, maxY);
      if (!inside(x, y, d.ring)) continue;
      if (places.some((p) => Math.hypot(p.x - x, p.y - y) < 0.7)) continue;
      const [type, , names] = rng.weighted(PLACE_TYPES, (t) => t[1])!;
      places.push({ id: `${d.id}_${i}`, name: rng.pick(names), type, x, y, district: d.id, danger: Math.max(0.05, Math.min(0.9, (DANGER[d.id] ?? 0.3) + rng.range(-0.15, 0.15))), loot: rng.range(0.6, 1) });
      i++;
    }
  }

  // routes for the simulation: each node to its nearest neighbours on the same bank; bridges join banks
  const edges: EdgeDef[] = [];
  const seen = new Set<string>();
  const link = (a: NodeDef, b: NodeDef) => {
    const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (seen.has(k) || a === b) return;
    seen.add(k);
    edges.push({ a: a.id, b: b.id, hours: Math.max(1, Math.round((Math.hypot(a.x - b.x, a.y - b.y) / 4) * 1.3 * 10) / 10) });
  };
  const isBridge = (n: NodeDef) => n.tags?.includes('bridge');
  for (const a of nodes) {
    const near = nodes.filter((b) => b !== a && (isBridge(a) || isBridge(b) || !crossesRiver(geo, a.x, a.y, b.x, b.y)))
      .sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    for (const b of near.slice(0, isBridge(a) ? 0 : 3)) link(a, b);
  }
  // each bridge: nearest node on each bank
  for (const b of nodes.filter(isBridge)) {
    for (const bank of ['left', 'right'] as const) {
      const cands = nodes.filter((n) => !isBridge(n) && geo.districts.find((d) => d.id === n.region)?.bank === bank)
        .sort((p, q) => Math.hypot(p.x - b.x, p.y - b.y) - Math.hypot(q.x - b.x, q.y - b.y));
      for (const c of cands.slice(0, 2)) link(b, c);
    }
  }

  const settlements: SettlementDef[] = HOLDINGS.map(([faction, node, kind, pop]) => ({
    id: `s_${node}`, name: nodes.find((n) => n.id === node)!.name, faction, node, kind, population: pop,
    stock: starter(pop, kind, rng),
  }));

  const scenario: Scenario = {
    format: 'badfactions-scenario', version: 1, id: 'warszawa', name: 'POPIÓŁ: Warsaw, year 3 after', pack: 'postapoc', seed,
    nodes, edges, factions: WARSAW_FACTIONS, settlements,
    relations: [
      { a: 'straz', b: 'syrena', value: -10 }, { a: 'straz', b: 'psy', value: -60 }, { a: 'bazar', b: 'psy', value: -15 },
      { a: 'filtry', b: 'dzialkowcy', value: 40 }, { a: 'bazar', b: 'filtry', value: 25 }, { a: 'okecie', b: 'straz', value: 10 },
      { a: 'republika', b: 'dzialkowcy', value: 30 }, { a: 'syrena', b: 'okecie', value: -30 }, { a: 'psy', b: 'republika', value: -30 },
    ],
    startHour: 8,
    // a city is small: everyone is a neighbour, so tone down friction and shorten ranges
    rules: { frictionHours: 2.5, frictionDaily: 0.15, relationDrift: 0.04, raidRangeHours: 10, caravanRangeHours: 12, wildernessLoss: 0.012, eventChanceDaily: 0.02, raidCooldownHours: 24 * 8 },
  };
  return { scenario, places, landmarks: LANDMARKS, bridges: BRIDGES };
}

function starter(pop: number, kind: string, rng: Rng): Record<string, number> {
  if (kind === 'nest') return {};
  return {
    food: Math.round(pop * rng.range(8, 14)), water: Math.round(pop * rng.range(8, 14)), meds: Math.round(pop * 0.15), ammo: Math.round(pop * rng.range(0.5, 2)),
    scrap: Math.round(pop * 0.6), fuel: Math.round(pop * (kind === 'workshop' ? 2 : 0.3)), cloth: Math.round(pop * 0.4), vodka: Math.round(pop * 0.3),
    talony: Math.round(pop * (kind === 'market' ? 12 : 4)),
  };
}
