import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { streetBattleMap, tilesAround, type TileJson } from '../src/game/streetbattle';
import { LANDMARKS, toKm } from '../src/game/warsaw';
import { Battle } from '../src/tactics/rules';
import { deployment } from '../src/tactics/mapgen';
import { Rng } from '../src/engine';

const dir = 'public/data/warsaw/z1';
const has = fs.existsSync(dir);

function mapAt(id: string, seed = 1) {
  const l = LANDMARKS.find((x) => x.id === id)!;
  const [kx, ky] = toKm(l.lon, l.lat);
  const tiles = new Map<string, TileJson>();
  for (const k of tilesAround(kx * 1000, ky * 1000)) {
    const f = `${dir}/${k}.json`;
    if (fs.existsSync(f)) tiles.set(k, JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  return streetBattleMap(tiles, kx * 1000, ky * 1000, seed)!;
}

describe.skipIf(!has)('battles on real streets', () => {
  const spots = ['stare_miasto', 'rondo_dasz', 'saska_kepa', 'brodno', 'lazienki', 'ursynow_ken', 'okecie'];

  it('the same spot always gives the same battlefield, named after a real street', () => {
    const a = mapAt('stare_miasto'), b = mapAt('stare_miasto');
    expect(a.tiles).toEqual(b.tiles);
    expect(a.place).toBeTruthy();
    expect(a.shapes!.length).toBeGreaterThan(0);
  });

  it('every building comes with a BadBuilding request: its outline, OSM facts, neighbours and streets', () => {
    const m = mapAt('stare_miasto');
    const reqs = m.shapes!.map((s) => s.request as { outer: number[][]; type?: string; neighbours: unknown[]; streets: unknown[]; levels?: number });
    expect(reqs.every((r) => r.outer.length >= 3)).toBe(true);
    expect(reqs.some((r) => r.type)).toBe(true);            // OSM says what the building is
    expect(reqs.some((r) => r.neighbours.length > 0)).toBe(true); // Old Town: tenements touch each other
    expect(reqs.every((r) => r.streets.length > 0)).toBe(true);
    expect(reqs.every((r) => !r.levels || r.levels <= 5)).toBe(true);
  });

  for (const id of spots) it(`${id}: both sides can deploy and reach each other`, () => {
    const m = mapAt(id);
    const rng = new Rng(id);
    const left = deployment(m, 'left', 3, rng), right = deployment(m, 'right', 3, rng);
    expect(left.length).toBe(3);
    expect(right.length).toBe(3);
    // flood fill from the left squad over walkable tiles: someone on the right must be reachable
    const b = new Battle(m, [], 1);
    const seen = new Set<string>([`${left[0][0]},${left[0][1]}`]);
    const queue = [left[0]];
    while (queue.length) {
      const [x, y] = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = `${x + dx},${y + dy}`;
        if (!seen.has(k) && b.passable(x + dx, y + dy)) { seen.add(k); queue.push([x + dx, y + dy]); }
      }
    }
    expect(right.some(([x, y]) => seen.has(`${x},${y}`))).toBe(true);
  });
});
