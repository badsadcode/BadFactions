import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { StreetRouter } from '../src/game/streets';
import { BRIDGES, LANDMARKS, toKm } from '../src/game/warsaw';

const file = 'public/data/warsaw/walk.json';
const has = fs.existsSync(file);

describe.skipIf(!has)('walking along real streets', () => {
  const r = new StreetRouter();
  if (has) r.init(JSON.parse(fs.readFileSync(file, 'utf8')));
  const at = (id: string) => { const l = [...LANDMARKS, ...BRIDGES].find((x) => x.id === id)!; return toKm(l.lon, l.lat); };
  const len = (pts: [number, number][]) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

  it('finds a street route that is a sensible length', () => {
    const [ax, ay] = at('muzeum_pow'), [bx, by] = at('cytadela');
    const route = r.route(ax, ay, bx, by)!;
    expect(route).toBeDefined();
    const straight = Math.hypot(bx - ax, by - ay);
    expect(len(route)).toBeGreaterThan(straight * 0.95);
    expect(len(route)).toBeLessThan(straight * 1.8);
  });

  it('crosses the Vistula over a bridge', () => {
    const [ax, ay] = at('muzeum_pow'), [bx, by] = at('rozyckiego');
    const route = r.route(ax, ay, bx, by)!;
    const bridges = BRIDGES.map((b) => toKm(b.lon, b.lat));
    const nearBridge = route.some(([x, y]) => bridges.some(([qx, qy]) => Math.hypot(x - qx, y - qy) < 0.6));
    expect(nearBridge).toBe(true);
  });
});
