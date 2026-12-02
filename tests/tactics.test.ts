import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { Field, type BattleMap, type Unit, type Weapon } from '../src/tactics/rules';
import { Skirmish } from '../src/tactics/realtime';
import { deployment, generateBattleMap } from '../src/tactics/mapgen';

const rifle: Weapon = { name: 'Rifle', damage: [3, 5], range: 10, clip: 4 };
const claws: Weapon = { name: 'Claws', damage: [2, 4], range: 1, clip: 1, melee: true };
const unit = (id: string, team: Unit['team'], x: number, y: number, w = rifle): Unit => ({ id, name: id, team, x: x + 0.5, y: y + 0.5, hp: 8, maxHp: 8, aim: 70, mobility: 6, weapon: w, ammo: w.clip, medkits: 1 });
const open = (w: number, h: number): BattleMap => ({ w, h, tiles: new Array(w * h).fill('floor'), props: [] });
const run = (s: Skirmish, seconds: number) => { for (let t = 0; t < seconds && !s.winner(); t += 0.1) s.step(0.1); };

describe('the battlefield', () => {
  it('cover lowers the chance to be hit, flanking raises it', () => {
    const m = open(10, 5);
    m.tiles[2 * 10 + 6] = 'high'; // high cover just west of a target on (7, 2)
    const f = new Field(m);
    const covered = f.preview(70, rifle, 1, 2, 7, 2);
    expect(covered.cover).toBe(40);
    const flank = f.preview(70, rifle, 7, 0, 7, 2);
    expect(flank.flanked).toBe(true);
    expect(flank.chance).toBeGreaterThan(covered.chance);
  });
  it('walls block sight and paths go around them', () => {
    const m = open(7, 5);
    for (let y = 0; y < 4; y++) m.tiles[y * 7 + 3] = 'wall';
    const f = new Field(m);
    expect(f.los(1, 1, 5, 1)).toBe(false);
    const p = f.path(1, 1, 5, 1)!;
    expect(p.at(-1)).toEqual([5.5, 1.5]);
    expect(p.some(([, y]) => y === 4.5)).toBe(true); // through the gap at the bottom
  });
});

describe('real-time fights', () => {
  it('people walk where they are told, at their own pace', () => {
    // a harmless enemy far away keeps the fight going
    const s = new Skirmish(open(40, 6), [unit('a', 'player', 0, 2), { ...unit('far', 'enemy', 39, 5, claws), mobility: 0 }], 1);
    s.move(['a'], 8, 2);
    s.step(1);
    const a = s.unit('a')!;
    expect(a.x).toBeGreaterThan(0.5);
    expect(a.x).toBeLessThan(8.5);
    run(s, 10);
    expect(a.x).toBeCloseTo(8.5);
  });
  it('guns fire at their own rate, run dry and need reloading', () => {
    const s = new Skirmish(open(12, 6), [unit('a', 'player', 1, 2), { ...unit('t', 'enemy', 6, 2), hp: 999, maxHp: 999, weapon: claws, mobility: 0 }], 2);
    run(s, 4);
    const a = s.unit('a')!;
    expect(a.shots).toBeGreaterThanOrEqual(3);
    expect(a.shots).toBeLessThanOrEqual(5); // ~1.2 s between rifle shots
    run(s, 4);
    expect(a.shots).toBeGreaterThan(4); // it reloaded and kept going
  });
  it('the infected close in and bite; noise brings more of them', () => {
    const zombie = (n: number): Unit => ({ ...unit(`z${n}`, 'enemy', 0, 0, claws), name: 'Infected', aim: 60, mobility: 3 });
    const s = new Skirmish(open(20, 10), [unit('a', 'player', 1, 5), unit('b', 'player', 1, 6), { ...zombie(0), x: 15.5, y: 5.5 }], 3, { reinforcement: (n) => zombie(n + 1), noisePerSpawn: 3, maxSpawns: 3 });
    run(s, 60);
    expect(s.spawned).toBeGreaterThan(0);
    expect(s.winner()).toBeDefined();
  });
  it('squads fight it out on generated streets, the same way every time', () => {
    for (const seed of [1, 2, 3, 4]) {
      const play = () => {
        const map = generateBattleMap(seed, (['city', 'suburb', 'park', 'industrial'] as const)[seed % 4]);
        const rng = new Rng(seed);
        const us = deployment(map, 'left', 3, rng).map(([x, y], i) => unit(`p${i}`, 'player', x, y));
        const them = deployment(map, 'right', 3, rng).map(([x, y], i) => unit(`e${i}`, 'enemy', x, y));
        const s = new Skirmish(map, [...us, ...them], seed);
        // the player's side just advances; fire at will does the rest
        s.move(us.map((u) => u.id), map.w - 4, Math.floor(map.h / 2));
        run(s, 240);
        return { winner: s.winner(), time: Math.round(s.time * 10), shots: s.units.reduce((a, u) => a + u.shots, 0) };
      };
      const r = play();
      expect(r.winner).toBeDefined();
      expect(play()).toEqual(r);
    }
  });
  it('falling back to the edge ends the fight', () => {
    const s = new Skirmish(open(12, 6), [unit('a', 'player', 3, 2), { ...unit('t', 'enemy', 11, 2), hp: 999, maxHp: 999, weapon: claws, mobility: 1 }], 5);
    s.fallBack();
    run(s, 10);
    expect(s.winner()).toBe('fled');
  });
});
