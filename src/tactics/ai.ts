/**
 * Enemy turns. Simple, readable, and good enough to punish standing in the open:
 *
 *   1. Badly hurt and medkit in pocket → patch up.
 *   2. Out of ammo → reload.
 *   3. A good shot (≥ 45 %) available → take the best one (chance × expected damage, kills first).
 *   4. Otherwise move to the reachable tile with the best score: cover against the nearest enemies,
 *      a shot from there, not too far from the fight; then shoot if anything is now in sight.
 *   5. Nothing to do → overwatch.
 *
 * `aggression` (0 … 1) from the faction makes raiders charge and soldiers hold cover.
 */
import type { Battle, Unit } from './rules';

export function runEnemyTurn(b: Battle, aggression = 0.5) {
  for (const u of b.alive('enemy')) {
    let guard = 4;
    while (u.hp > 0 && u.ap > 0 && guard-- > 0 && !b.winner()) act(b, u, aggression);
  }
}

function act(b: Battle, u: Unit, aggression: number) {
  if (u.hp <= u.maxHp * 0.35 && u.medkits > 0 && b.heal(u)) return;
  if (u.weapon.melee) return actMelee(b, u);
  if (u.ammo <= 0) { if (!b.reload(u)) b.wait(u); return; }

  const shot = bestShot(b, u, u.x, u.y);
  if (shot && shot.score > 0 && shot.chance >= 45) { b.shoot(u, shot.target); return; }

  if (u.ap >= 1) {
    const opts = b.reachable(u);
    let best: { x: number; y: number; score: number } | undefined;
    const foes = b.enemiesOf(u);
    if (!foes.length) { b.wait(u); return; }
    const here = scoreTile(b, u, u.x, u.y, foes, aggression);
    for (const k of opts.keys()) {
      const [x, y] = k.split(',').map(Number);
      const s = scoreTile(b, u, x, y, foes, aggression);
      if (!best || s > best.score) best = { x, y, score: s };
    }
    if (best && best.score > here + 2) { b.move(u, best.x, best.y); return; }
  }
  const late = bestShot(b, u, u.x, u.y);
  if (late && late.chance >= 20) { b.shoot(u, late.target); return; }
  if (!b.overwatch(u)) b.wait(u);
}

/** claws and pipes: hit whoever is adjacent (weakest first), otherwise close in on the nearest foe */
function actMelee(b: Battle, u: Unit) {
  const adjacent = b.enemiesOf(u).filter((t) => b.canShoot(u, t)).sort((p, q) => p.hp - q.hp);
  if (adjacent.length) { b.shoot(u, adjacent[0]); return; }
  const foes = b.enemiesOf(u);
  let best: { x: number; y: number; d: number } | undefined;
  for (const k of b.reachable(u).keys()) {
    const [x, y] = k.split(',').map(Number);
    const d = Math.min(...foes.map((f) => Math.max(Math.abs(f.x - x), Math.abs(f.y - y))));
    if (!best || d < best.d) best = { x, y, d };
  }
  const now = Math.min(...foes.map((f) => Math.max(Math.abs(f.x - u.x), Math.abs(f.y - u.y))));
  if (best && best.d < now) b.move(u, best.x, best.y); else b.wait(u);
}

function bestShot(b: Battle, u: Unit, x: number, y: number) {
  let best: { target: Unit; score: number; chance: number } | undefined;
  for (const t of b.enemiesOf(u)) {
    if (!b.los(x, y, t.x, t.y)) continue;
    const p = b.preview(u, t, x, y);
    const avg = (u.weapon.damage[0] + u.weapon.damage[1]) / 2;
    const kill = avg >= t.hp ? 2 : 1;
    const score = p.chance / 100 * avg * kill;
    if (!best || score > best.score) best = { target: t, score, chance: p.chance };
  }
  return best;
}

function scoreTile(b: Battle, u: Unit, x: number, y: number, foes: Unit[], aggression: number) {
  let s = 0;
  // cover against each foe that can see this tile
  for (const f of foes) {
    const seen = b.los(f.x, f.y, x, y);
    if (!seen) { s += 6; continue; }
    const c = b.coverAgainst({ x, y }, f.x, f.y);
    s += c === 40 ? 10 : c === 20 ? 5 : -8 * (1 - aggression);
  }
  // a shot from here
  const shot = bestShot(b, u, x, y);
  if (shot) s += shot.chance / 8;
  // stay in the fight
  const d = Math.min(...foes.map((f) => Math.hypot(f.x - x, f.y - y)));
  s -= Math.max(0, d - u.weapon.range) * (0.6 + aggression);
  if (d < 2) s -= 4 * (1 - aggression);
  return s;
}
