import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine';
import { Battle, type BattleMap, type Unit, type Weapon } from '../src/tactics/rules';
import { deployment, generateBattleMap } from '../src/tactics/mapgen';
import { runEnemyTurn } from '../src/tactics/ai';

const rifle: Weapon = { name: 'Rifle', damage: [3, 5], range: 10, clip: 4 };
const unit = (id: string, team: Unit['team'], x: number, y: number): Unit => ({ id, name: id, team, x, y, hp: 8, maxHp: 8, ap: 2, aim: 70, mobility: 6, weapon: rifle, ammo: 4, overwatch: false, medkits: 1 });
const open = (w: number, h: number): BattleMap => ({ w, h, tiles: new Array(w * h).fill('floor'), props: [] });

describe('tactics rules', () => {
  it('cover lowers the chance to be hit, flanking raises it', () => {
    const m = open(10, 5);
    m.tiles[2 * 10 + 6] = 'high'; // high cover just west of the target at (7,2)
    const b = new Battle(m, [unit('a', 'player', 1, 2), unit('t', 'enemy', 7, 2)], 1);
    const [a, t] = b.units;
    const covered = b.preview(a, t);
    expect(covered.cover).toBe(40);
    const flank = b.preview(a, t, 7, 0);
    expect(flank.flanked).toBe(true);
    expect(flank.chance).toBeGreaterThan(covered.chance);
  });
  it('walls block sight and movement', () => {
    const m = open(7, 3);
    for (let y = 0; y < 3; y++) m.tiles[y * 7 + 3] = 'wall';
    const b = new Battle(m, [unit('a', 'player', 1, 1), unit('t', 'enemy', 5, 1)], 1);
    expect(b.los(1, 1, 5, 1)).toBe(false);
    expect(b.reachable(b.units[0]).has('5,1')).toBe(false);
  });
  it('overwatch fires at a unit crossing its sight', () => {
    const b = new Battle(open(12, 5), [unit('a', 'player', 0, 2), unit('t', 'enemy', 10, 2)], 3);
    b.endTurn(); // enemy turn
    b.overwatch(b.units[1]);
    b.endTurn(); // player turn
    b.move(b.units[0], 4, 2);
    expect(b.log.some((e) => e.text.includes('reaction shot'))).toBe(true);
  });
  it('AI-vs-AI skirmishes on generated maps always end, deterministically', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const play = () => {
        const map = generateBattleMap(seed, (['city', 'suburb', 'park', 'industrial'] as const)[seed % 4]);
        const rng = new Rng(seed);
        const us = deployment(map, 'left', 3, rng).map(([x, y], i) => unit(`p${i}`, 'player', x, y));
        const them = deployment(map, 'right', 4, rng).map(([x, y], i) => unit(`e${i}`, 'enemy', x, y));
        const b = new Battle(map, [...us, ...them], seed);
        let rounds = 0;
        while (!b.winner() && rounds++ < 60) {
          // the "player" is played by the same AI with teams swapped
          for (const u of b.units) u.team = u.team === 'player' ? 'enemy' : u.team === 'enemy' ? 'player' : u.team;
          b.turn = 'enemy'; for (const u of b.alive('enemy')) u.ap = 2;
          runEnemyTurn(b, 0.6);
          for (const u of b.units) u.team = u.team === 'player' ? 'enemy' : u.team === 'enemy' ? 'player' : u.team;
          b.turn = 'player'; b.endTurn();
          runEnemyTurn(b, 0.6);
          b.endTurn();
        }
        return { winner: b.winner(), log: b.log.length };
      };
      const r = play();
      expect(r.winner).toBeDefined();
      expect(play()).toEqual(r);
    }
  });
});
