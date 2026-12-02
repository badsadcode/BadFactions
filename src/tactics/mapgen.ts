/**
 * Battle maps: a patch of ruined city, seeded. Building shells with doorways and blown-out walls,
 * wrecked cars (high cover), barricades and kerbs (low cover), rubble. The `setting` changes the
 * mix: dense city blocks, open suburbs/allotments, or a riverside.
 *
 * Renderers read `props` to decorate (a block of flats, a car); the rules only read `tiles`.
 */
import { Rng } from '../engine/rng';
import type { BattleMap, Tile } from './rules';

export type Setting = 'city' | 'suburb' | 'park' | 'industrial';

export function generateBattleMap(seed: number | string, setting: Setting = 'city', w = 22, h = 18): BattleMap {
  const rng = new Rng(`battle:${seed}`);
  const tiles: Tile[] = new Array(w * h).fill('floor');
  const props: BattleMap['props'] = [];
  const set = (x: number, y: number, t: Tile) => { if (x >= 0 && y >= 0 && x < w && y < h) tiles[y * w + x] = t; };
  const get = (x: number, y: number) => tiles[y * w + x];
  const free = (x: number, y: number, bw: number, bh: number, pad = 1) => {
    for (let yy = y - pad; yy < y + bh + pad; yy++) for (let xx = x - pad; xx < x + bw + pad; xx++) {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      if (get(xx, yy) !== 'floor') return false;
    }
    return true;
  };

  const mix = {
    city: { buildings: 3, cars: 5, barricades: 7, rubble: 18, trees: 0 },
    suburb: { buildings: 3, cars: 3, barricades: 4, rubble: 10, trees: 6 },
    park: { buildings: 1, cars: 1, barricades: 4, rubble: 6, trees: 14 },
    industrial: { buildings: 3, cars: 2, barricades: 5, rubble: 14, trees: 0 },
  }[setting];

  // keep the two deployment strips (left and right edges) mostly clear
  const zone = (x: number) => x >= 3 && x <= w - 4;

  // building shells: walls with a doorway and a few blown-out gaps
  for (let i = 0, tries = 0; i < mix.buildings && tries < 80; tries++) {
    const bw = rng.int(4, 7), bh = rng.int(3, 6);
    const x = rng.int(3, w - bw - 4), y = rng.int(1, h - bh - 1);
    if (!free(x, y, bw, bh)) continue;
    for (let yy = y; yy < y + bh; yy++) for (let xx = x; xx < x + bw; xx++) {
      const edge = xx === x || yy === y || xx === x + bw - 1 || yy === y + bh - 1;
      if (edge) set(xx, yy, 'wall');
    }
    // a door on each long side and some holes
    set(x + rng.int(1, bw - 2), y, 'floor');
    set(x + rng.int(1, bw - 2), y + bh - 1, 'floor');
    for (let k = rng.int(1, 3); k > 0; k--) {
      const side = rng.int(0, 3);
      const [hx, hy] = side === 0 ? [x, y + rng.int(1, bh - 2)] : side === 1 ? [x + bw - 1, y + rng.int(1, bh - 2)] : side === 2 ? [x + rng.int(1, bw - 2), y] : [x + rng.int(1, bw - 2), y + bh - 1];
      set(hx, hy, rng.chance(0.5) ? 'rubble' : 'low');
    }
    // furniture inside: a table to hide behind
    if (bw > 4 && bh > 3) set(x + rng.int(1, bw - 2), y + rng.int(1, bh - 2), 'low');
    props.push({ kind: setting === 'industrial' ? 'hall' : rng.chance(0.5) ? 'block' : 'tenement', x, y, w: bw, h: bh, height: rng.int(2, 4) });
    i++;
  }

  // wrecked cars: 2×1 high cover
  for (let i = 0, tries = 0; i < mix.cars && tries < 80; tries++) {
    const horiz = rng.chance(0.5);
    const cw = horiz ? 2 : 1, ch = horiz ? 1 : 2;
    const x = rng.int(2, w - 3), y = rng.int(1, h - 2);
    if (!zone(x) || !free(x, y, cw, ch)) continue;
    for (let yy = y; yy < y + ch; yy++) for (let xx = x; xx < x + cw; xx++) set(xx, yy, 'high');
    props.push({ kind: 'car', x, y, w: cw, h: ch });
    i++;
  }

  // barricades / sandbags / kerbs: short runs of low cover
  for (let i = 0, tries = 0; i < mix.barricades && tries < 80; tries++) {
    const len = rng.int(1, 3);
    const horiz = rng.chance(0.5);
    const x = rng.int(2, w - 3), y = rng.int(1, h - 2);
    const bw = horiz ? len : 1, bh = horiz ? 1 : len;
    if (!free(x, y, bw, bh, 0)) continue;
    for (let k = 0; k < len; k++) set(horiz ? x + k : x, horiz ? y : y + k, 'low');
    props.push({ kind: 'barricade', x, y, w: bw, h: bh });
    i++;
  }

  // trees: high cover, single tile
  for (let i = 0, tries = 0; i < mix.trees && tries < 80; tries++) {
    const x = rng.int(1, w - 2), y = rng.int(0, h - 1);
    if (!free(x, y, 1, 1, 0)) continue;
    set(x, y, 'high');
    props.push({ kind: 'tree', x, y, w: 1, h: 1 });
    i++;
  }

  // rubble everywhere
  for (let i = 0; i < mix.rubble; i++) {
    const x = rng.int(0, w - 1), y = rng.int(0, h - 1);
    if (get(x, y) === 'floor') set(x, y, 'rubble');
  }

  return { w, h, tiles, props };
}

/** free tiles near a map edge for deploying a side: 'left' for the player, 'right' for enemies */
export function deployment(map: BattleMap, side: 'left' | 'right', n: number, rng: Rng): [number, number][] {
  const out: [number, number][] = [];
  const cols = side === 'left' ? [0, 1, 2, 3] : [map.w - 1, map.w - 2, map.w - 3, map.w - 4];
  const cells: [number, number][] = [];
  for (const x of cols) for (let y = 0; y < map.h; y++) if (map.tiles[y * map.w + x] === 'floor') cells.push([x, y]);
  rng.shuffle(cells);
  // prefer the middle rows so squads start together
  cells.sort((a, b) => Math.abs(a[1] - map.h / 2) - Math.abs(b[1] - map.h / 2) + (cols.indexOf(a[0]) - cols.indexOf(b[0])) * 0.5);
  for (const c of cells) { if (out.length >= n) break; out.push(c); }
  return out;
}
