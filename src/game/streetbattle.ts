/**
 * Battles on real streets: cut a battle map out of the baked OpenStreetMap tiles around the
 * spot where the fight happens.
 *
 *   1. Find the nearest street and which way it runs; turn the window so the street goes left to
 *      right (the player comes from the left, the enemy from the right).
 *   2. Sample a grid (CELL metres per tile): buildings become walls (and their real outlines are
 *      kept so the 3D view can raise them), water can't be crossed, roads/sidewalks/parks become
 *      ground of different kinds.
 *   3. Dress it for the end of the world: wrecked cars on the roadway, barricades on the
 *      sidewalks, rubble against the walls, trees in parks.
 *   4. Make sure both sides can actually reach each other.
 *
 * Pure function of (tile data, position, seed): the same spot always gives the same street.
 */
import { Rng } from '../engine/rng';
import type { BattleMap, Tile } from '../tactics/rules';
import type { BuildingRequest } from './badbuilding';

export const CELL = 2;            // metres per battle tile (XCOM-ish: a person, a car is 2 × 1)
export const W = 28, H = 20;      // battle tiles (56 m × 40 m)

type Flat = number[];
export interface TileJson { [layer: string]: unknown }
/** what OpenStreetMap knows about a building (baked by tools/bake_streets.py) */
export interface Facts { type?: string; levels?: number; height?: number; year?: number; heritage?: boolean; material?: string; roof?: string; number?: string; name?: string }
const FACT_KEYS = ['type', 'levels', 'height', 'year', 'heritage', 'material', 'roof', 'number', 'name'] as const;
const STRING_FACTS = new Set(['type', 'material', 'roof', 'number', 'name']);
/** absolute-metre geometry gathered from the tiles around the fight */
interface Geo {
  buildings: { pts: [number, number][]; facts?: Facts }[];
  areas: { kind: string; rings: [number, number][][] }[];
  roads: { kind: string; pts: [number, number][] }[];
  labels: { name: string; x: number; y: number }[];
}

const ROAD_HALF: Record<string, number> = { major: 9, major_br: 9, mid: 6.5, mid_br: 6.5, minor: 4, minor_br: 4, path: 1.2 };
const AREA_KINDS = ['water', 'forest', 'park', 'allot', 'cem', 'field', 'ind'];

/** decode a delta-encoded ring/line into absolute metres */
function decode(f: Flat, ox: number, oy: number): [number, number][] {
  const out: [number, number][] = [];
  let x = f[0], y = f[1];
  out.push([ox + x, oy + y]);
  for (let i = 2; i < f.length; i += 2) { x += f[i]; y += f[i + 1]; out.push([ox + x, oy + y]); }
  return out;
}

/** gather geometry from tiles (key "tx_ty" → JSON) into one absolute frame */
export function gather(tiles: Map<string, TileJson>, size = 1000): Geo {
  const g: Geo = { buildings: [], areas: [], roads: [], labels: [] };
  for (const [key, t] of tiles) {
    const [tx, ty] = key.split('_').map(Number);
    const ox = tx * size, oy = ty * size;
    const rows = (t.bf as (number | null)[][] | undefined) ?? [];
    const strings = (t.bs as string[] | undefined) ?? [];
    ((t.bld as Flat[] | undefined) ?? []).forEach((r, n) => {
      const row = rows[n];
      let facts: Facts | undefined;
      if (row) {
        facts = {};
        FACT_KEYS.forEach((k, i) => {
          const v = row[i];
          if (v === null || v === undefined) return;
          (facts as Record<string, unknown>)[k] = STRING_FACTS.has(k) ? strings[v] : k === 'heritage' ? v === 1 : v;
        });
      }
      g.buildings.push({ pts: decode(r, ox, oy), facts });
    });
    for (const k of AREA_KINDS) for (const poly of (t[k] as Flat[][] | undefined) ?? []) g.areas.push({ kind: k, rings: poly.map((r) => decode(r, ox, oy)) });
    for (const k of Object.keys(ROAD_HALF)) for (const l of (t[k] as Flat[] | undefined) ?? []) g.roads.push({ kind: k, pts: decode(l, ox, oy) });
    for (const [name, x, y] of (t.labels as [string, number, number, number][] | undefined) ?? []) g.labels.push({ name, x: ox + x, y: oy + y });
  }
  return g;
}

/** which z1 tiles a fight at (x, y) metres needs */
export function tilesAround(x: number, y: number, size = 1000): string[] {
  const r = Math.hypot(W, H) * CELL * 0.6 + 60;
  const keys = new Set<string>();
  for (const dx of [-r, r]) for (const dy of [-r, r]) keys.add(`${Math.floor((x + dx) / size)}_${Math.floor((y + dy) / size)}`);
  keys.add(`${Math.floor(x / size)}_${Math.floor(y / size)}`);
  return [...keys];
}

function inRing(x: number, y: number, r: [number, number][]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  }
  return c;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

const bbox = (pts: [number, number][]) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};

/**
 * Build a battle map around (x, y) in metres (game frame). Returns undefined if there is nothing
 * there to build from (outside the baked area).
 */
export function streetBattleMap(tiles: Map<string, TileJson>, x: number, y: number, seed: number | string): BattleMap | undefined {
  const geo = gather(tiles);
  if (!geo.buildings.length && !geo.roads.length) return undefined;
  const rng = new Rng(`street:${seed}`);

  // 1. the nearest street and its direction
  let cx = x, cy = y, best = 90;
  for (const r of geo.roads) {
    if (r.kind === 'path') continue;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, ay] = r.pts[i - 1], [bx, by] = r.pts[i];
      const d = segDist(x, y, ax, ay, bx, by);
      if (d < best) {
        best = d;
        const dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        cx = ax + dx * t; cy = ay + dy * t;
      }
    }
  }
  // dominant direction of streets near the centre (angles doubled so opposite directions agree)
  let sx = 0, sy = 0;
  for (const r of geo.roads) {
    if (r.kind === 'path') continue;
    const w = r.kind.startsWith('major') ? 3 : r.kind.startsWith('mid') ? 2 : 1;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, ay] = r.pts[i - 1], [bx, by] = r.pts[i];
      const d = segDist(cx, cy, ax, ay, bx, by);
      if (d > 30) continue;
      const a = Math.atan2(by - ay, bx - ax), len = Math.hypot(bx - ax, by - ay) * w / (1 + d / 10);
      sx += Math.cos(2 * a) * len; sy += Math.sin(2 * a) * len;
    }
  }
  const angle = sx || sy ? Math.atan2(sy, sx) / 2 : 0;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  // battle cell (i, j) centre → world metres
  const toWorld = (i: number, j: number): [number, number] => {
    const u = (i + 0.5 - W / 2) * CELL, v = (j + 0.5 - H / 2) * CELL;
    return [cx + u * cos - v * sin, cy + u * sin + v * cos];
  };
  // world metres → battle units (for outlines)
  const toCell = (wx: number, wy: number): [number, number] => {
    const dx = wx - cx, dy = wy - cy;
    return [(dx * cos + dy * sin) / CELL + W / 2, (-dx * sin + dy * cos) / CELL + H / 2];
  };

  // only shapes near the window matter
  const reach = Math.hypot(W, H) * CELL * 0.6;
  const near = (pts: [number, number][]) => { const [a, b, c, d] = bbox(pts); return c > cx - reach && a < cx + reach && d > cy - reach && b < cy + reach; };
  const blds = geo.buildings.filter((b) => near(b.pts)).map((b) => ({ ...b, bb: bbox(b.pts) }));
  const areas = geo.areas.filter((a) => near(a.rings[0])).map((a) => ({ ...a, bb: bbox(a.rings[0]) }));
  const roads = geo.roads.filter((r) => near(r.pts));

  // 2. sample the grid
  const tiles2: Tile[] = new Array(W * H).fill('floor');
  const ground: string[] = new Array(W * H).fill('yard');
  const bldIndex: number[] = new Array(W * H).fill(-1);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    const [wx, wy] = toWorld(i, j);
    // area underneath (later kinds in AREA_KINDS order win less; water wins most)
    for (const a of areas) {
      if (wx < a.bb[0] || wx > a.bb[2] || wy < a.bb[1] || wy > a.bb[3]) continue;
      let inside = false;
      for (const ring of a.rings) if (inRing(wx, wy, ring)) inside = !inside;
      if (inside && (ground[k] === 'yard' || a.kind === 'water')) ground[k] = a.kind;
    }
    // roads: the roadway and a sidewalk strip beside it
    let road = '', roadD = Infinity;
    for (const r of roads) {
      const half = ROAD_HALF[r.kind] ?? 3;
      for (let n = 1; n < r.pts.length; n++) {
        const d = segDist(wx, wy, r.pts[n - 1][0], r.pts[n - 1][1], r.pts[n][0], r.pts[n][1]);
        if (d < half + 3 && d - half < roadD) { roadD = d - half; road = d <= half ? (r.kind === 'path' ? 'path' : 'road') : 'sidewalk'; }
      }
    }
    if (road && ground[k] !== 'water') ground[k] = road === 'sidewalk' && ground[k] !== 'yard' ? ground[k] : road;
    // buildings win over everything
    for (let b = 0; b < blds.length; b++) {
      const bb = blds[b].bb;
      if (wx < bb[0] || wx > bb[2] || wy < bb[1] || wy > bb[3]) continue;
      if (inRing(wx, wy, blds[b].pts)) { tiles2[k] = 'wall'; ground[k] = 'bld'; bldIndex[k] = b; break; }
    }
    if (ground[k] === 'water') tiles2[k] = 'water';
  }

  // 3. dress the set
  const props: BattleMap['props'] = [];
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= W || j >= H ? 'wall' : tiles2[j * W + i]);
  const set = (i: number, j: number, t: Tile) => { if (i >= 0 && j >= 0 && i < W && j < H) tiles2[j * W + i] = t; };
  const g = (i: number, j: number) => ground[j * W + i];
  const nextToWall = (i: number, j: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => at(i + a, j + b) === 'wall');
  const deploy = (i: number) => i <= 3 || i >= W - 4;
  // wrecked cars on the roadway (2 long, along the street = horizontal)
  for (let n = 0, tries = 0; n < 4 && tries < 200; tries++) {
    const i = rng.int(4, W - 6), j = rng.int(1, H - 2);
    const horiz = rng.chance(0.75);
    const cells: [number, number][] = horiz ? [[i, j], [i + 1, j]] : [[i, j], [i, j + 1]];
    if (!cells.every(([a, b]) => at(a, b) === 'floor' && g(a, b) === 'road')) continue;
    for (const [a, b] of cells) set(a, b, 'high');
    props.push({ kind: 'car', x: i, y: j, w: horiz ? 2 : 1, h: horiz ? 1 : 2 });
    n++;
  }
  // barricades and sandbags on sidewalks and yards
  for (let n = 0, tries = 0; n < 7 && tries < 300; tries++) {
    const i = rng.int(2, W - 3), j = rng.int(0, H - 1);
    if (at(i, j) !== 'floor' || deploy(i) || g(i, j) === 'road') continue;
    const len = rng.int(1, 3), horiz = rng.chance(0.5);
    for (let q = 0; q < len; q++) { const a = horiz ? i + q : i, b = horiz ? j : j + q; if (at(a, b) === 'floor' && !deploy(a)) set(a, b, 'low'); }
    props.push({ kind: 'barricade', x: i, y: j, w: horiz ? len : 1, h: horiz ? 1 : len });
    n++;
  }
  // trees in green places
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const gr = g(i, j);
    const p = gr === 'forest' ? 0.35 : gr === 'park' || gr === 'cem' ? 0.12 : gr === 'allot' ? 0.06 : 0;
    if (p && at(i, j) === 'floor' && !deploy(i) && rng.chance(p)) { set(i, j, 'high'); props.push({ kind: 'tree', x: i, y: j, w: 1, h: 1 }); }
  }
  // rubble where buildings have been crumbling into the street
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (at(i, j) === 'floor' && nextToWall(i, j) && rng.chance(0.25)) set(i, j, rng.chance(0.2) ? 'low' : 'rubble');
    else if (at(i, j) === 'floor' && rng.chance(0.04)) set(i, j, 'rubble');
  }

  // 4. both sides must be able to reach each other: if not, blast a gap through the cheapest walls
  const before = bldIndex.slice();
  connect(tiles2, ground, bldIndex);
  // a building we had to blast through loses its clean outline: its remaining walls are drawn as ruins
  const breached = new Set(before.filter((b, k) => b >= 0 && bldIndex[k] < 0));
  for (let k = 0; k < W * H; k++) if (breached.has(bldIndex[k])) { ground[k] = 'ruin'; bldIndex[k] = -1; }

  // the real outlines of the buildings in view, raised in 3D by the renderer
  const used = [...new Set(bldIndex.filter((b) => b >= 0))];
  const shapes: NonNullable<BattleMap['shapes']> = used.map((b) => {
    const r = new Rng(`bld:${Math.round(blds[b].bb[0])}:${Math.round(blds[b].bb[1])}`);
    const area = (blds[b].bb[2] - blds[b].bb[0]) * (blds[b].bb[3] - blds[b].bb[1]);
    // storeys from footprint size (blocks are big, villas and garages small); kept low enough to see the fight
    const storeys = area > 2500 ? r.int(3, 4) : area > 400 ? 2 : 1;
    const points = blds[b].pts.map(([px, py]) => toCell(px, py));
    return { kind: 'building', points, height: 0.3 + storeys * (3 / CELL), request: buildingRequest(b) };
  });

  /**
   * What BadBuilding needs to make this building believable: its outline, what OSM knows about it,
   * the buildings touching it (party walls get no windows) and the streets in front (the facade).
   * Everything in the battle's own frame, in metres (cells × CELL), so the result drops straight in.
   */
  function buildingRequest(b: number): BuildingRequest {
    const m = (pts: [number, number][]) => pts.map(([px, py]) => { const [i, j] = toCell(px, py); return [Math.round(i * CELL * 100) / 100, Math.round(j * CELL * 100) / 100] as [number, number]; });
    const f = blds[b].facts ?? {};
    const bb = blds[b].bb;
    const neighbours = blds.filter((o, n) => n !== b && o.bb[0] < bb[2] + 25 && o.bb[2] > bb[0] - 25 && o.bb[1] < bb[3] + 25 && o.bb[3] > bb[1] - 25).map((o) => m(o.pts));
    const streets = roads.filter((r) => r.kind !== 'path').map((r) => ({ points: m(r.pts), halfWidth: ROAD_HALF[r.kind] ?? 4 }));
    // tall towers are trimmed to keep the fight readable (the camera can't see over a 20-storey block)
    const levels = f.levels ? Math.min(f.levels, 5) : undefined;
    return {
      id: `bld:${Math.round(bb[0])}:${Math.round(bb[1])}`,
      seed: (Math.abs(Math.round(bb[0]) * 73856093) ^ Math.abs(Math.round(bb[1]) * 19349663)) >>> 0,
      outer: m(blds[b].pts),
      type: f.type, levels, height: f.levels && f.levels > 5 ? undefined : f.height, roof: f.roof, startYear: f.year,
      heritage: f.heritage, material: f.material, houseNumber: f.number,
      neighbours, streets, lod: 1,
    };
  }


  const place = geo.labels
    .map((l) => ({ l, d: Math.hypot(l.x - cx, l.y - cy) }))
    .filter((o) => o.d < 250)
    .sort((a, b) => a.d - b.d)[0]?.l.name;
  return { w: W, h: H, tiles: tiles2, props, ground, shapes, place };
}

/** make sure the left and right deployment strips are connected; open the shortest way if not */
function connect(tiles: Tile[], ground: string[], bldIndex: number[]) {
  const open = (t: Tile) => t === 'floor' || t === 'rubble';
  // make sure each side has somewhere to stand
  for (const cols of [[0, 1, 2, 3], [W - 1, W - 2, W - 3, W - 4]]) {
    let free = 0;
    for (const i of cols) for (let j = 0; j < H; j++) if (open(tiles[j * W + i])) free++;
    if (free < 6) for (const i of cols) for (let j = Math.floor(H / 2) - 3; j < Math.floor(H / 2) + 3; j++) { tiles[j * W + i] = 'rubble'; if (ground[j * W + i] === 'bld') { ground[j * W + i] = 'yard'; bldIndex[j * W + i] = -1; } }
  }
  // 0-1 BFS from the left strip: walls cost 1 (we'd blast them), open ground costs 0
  const cost = new Array(W * H).fill(Infinity);
  const prev = new Array(W * H).fill(-1);
  const dq: number[] = [];
  for (let j = 0; j < H; j++) for (const i of [0, 1]) if (open(tiles[j * W + i])) { cost[j * W + i] = 0; dq.push(j * W + i); }
  while (dq.length) {
    const k = dq.shift()!;
    const i = k % W, j = (k - i) / W;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + a, nj = j + b;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const n = nj * W + ni;
      const c = cost[k] + (open(tiles[n]) ? 0 : 1);
      if (c < cost[n]) { cost[n] = c; prev[n] = k; if (open(tiles[n])) dq.unshift(n); else dq.push(n); }
    }
  }
  let end = -1, bc = Infinity;
  for (let j = 0; j < H; j++) for (const i of [W - 1, W - 2]) if (cost[j * W + i] < bc) { bc = cost[j * W + i]; end = j * W + i; }
  for (let k = end; k >= 0 && bc > 0; k = prev[k]) {
    if (!open(tiles[k])) { tiles[k] = 'rubble'; if (ground[k] === 'bld') { ground[k] = 'breach'; bldIndex[k] = -1; } }
  }
}
