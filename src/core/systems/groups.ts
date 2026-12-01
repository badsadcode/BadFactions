/**
 * Things that travel: caravans (trade), raids (war) and their trips home.
 *
 * Planning runs daily, movement hourly. A group walks its path node to node; each leg takes the
 * route's hours. Dangerous nodes may cost it people or cargo. Games can find groups on the map
 * (sim.state.groups / sim.groupsAt) and resolve encounters with them through resolveGroup().
 */
import type { Simulation } from '../sim';
import type { Group, Id, SettlementState, Stock } from '../types';
import { checkFaction } from './economy';
import { killNotables, newPerson } from './people';

// ───────────────────────────────────────────────────────── caravans

export function planCaravans(sim: Simulation) {
  const R = sim.rules;
  for (const s of sim.state.settlements) {
    const f = sim.faction(s.faction);
    if (!f || f.monstrous) continue;
    if (sim.state.groups.some((g) => g.kind === 'caravan' && g.from === s.id)) continue; // one at a time
    const b = sim.behaviour(f);
    // the hungrier the settlement, the more likely it sends traders
    const want = mostWanted(sim, s);
    const urgency = want ? 0.5 : 0;
    if (!sim.rng.chance(0.08 + b.trade * 0.25 + urgency)) continue;

    // best partner: can trade with us, in range, has what we want (or anything we can sell to)
    let best: { t: SettlementState; score: number; res?: Id } | undefined;
    for (const t of sim.state.settlements) {
      if (t === s || !sim.canTrade(s.faction, t.faction)) continue;
      const h = sim.graph.hours(s.node, t.node);
      if (!isFinite(h) || h > R.caravanRangeHours) continue;
      let score = 0; let res: Id | undefined;
      if (want) { const sp = sim.surplus(t, want); if (sp > 0) { score = sp * sim.price(s, want); res = want; } }
      // otherwise: sell what we have the most of where it is worth more
      if (!res) {
        for (const r of sim.pack.resources) {
          if (r.id === sim.pack.currency) continue;
          const gain = (sim.price(t, r.id) - sim.price(s, r.id)) * Math.min(sim.surplus(s, r.id), 20);
          if (gain > score) { score = gain; res = undefined; }
        }
      }
      score /= 1 + h / 12;
      if (score > 0 && (!best || score > best.score)) best = { t, score, res };
    }
    if (!best) continue;

    // pack goods to pay with: our surpluses, most valuable at the destination first
    const cargo: Stock = {};
    let value = 0;
    const budget = want && best.res ? Math.min(sim.surplus(best.t, best.res), 40) * sim.price(best.t, best.res) : 60;
    const offers = sim.pack.resources
      .map((r) => ({ id: r.id, sp: sim.surplus(s, r.id), p: sim.price(best!.t, r.id) }))
      .filter((o) => o.sp > 0 && o.id !== best!.res)
      .sort((x, y) => y.p - x.p || (x.id < y.id ? -1 : 1));
    for (const o of offers) {
      if (value >= budget) break;
      const n = Math.min(o.sp, Math.ceil((budget - value) / Math.max(0.01, o.p)));
      if (n <= 0) continue;
      cargo[o.id] = n; value += n * o.p; sim.addStock(s, o.id, -n);
    }
    if (value <= 0) continue;
    const order: Stock = best.res ? { [best.res]: Math.max(1, Math.floor(value / sim.price(best.t, best.res!))) } : {};
    const guards = Math.max(1, Math.round(Math.min(s.population * 0.06, 6)));
    const g = depart(sim, 'caravan', s, best.t, guards, cargo, order);
    if (!g) { for (const [r, n] of Object.entries(cargo)) sim.addStock(s, r, n); continue; }
    f.stats.caravansSent++;
    sim.emit('caravan.depart', `A ${sim.pack.terms.caravan.toLowerCase()} leaves ${s.name} for ${best.t.name}.`, { settlement: s.id, group: g.id, factions: [s.faction, best.t.faction] });
  }
}

/** the essential resource this settlement is shortest of (in days of stock), if under its reserve */
function mostWanted(sim: Simulation, s: SettlementState): Id | undefined {
  let best: Id | undefined; let days = sim.rules.reserveDays;
  for (const r of sim.pack.resources) {
    const need = sim.dailyNeed(s, r.id);
    if (!need) continue;
    const d = (s.stock[r.id] ?? 0) / need;
    if (d < days) { days = d; best = r.id; }
  }
  return best;
}

// ───────────────────────────────────────────────────────── raids

export function planRaids(sim: Simulation) {
  const R = sim.rules;
  for (const s of sim.state.settlements) {
    const f = sim.faction(s.faction);
    if (!f) continue;
    if (sim.state.groups.some((g) => g.kind === 'raid' && g.from === s.id)) continue;
    const b = sim.behaviour(f);
    const hungry = Object.values(s.shortage).some((d) => d > 0) ? 0.25 : 0;
    if (!sim.rng.chance(b.aggression * 0.12 + hungry * b.aggression)) continue;
    const fighters = Math.floor(s.population * R.fightShare * 0.6);
    if (fighters < 2) continue;

    let best: { t: SettlementState; score: number } | undefined;
    for (const t of sim.state.settlements) {
      if (t.faction === s.faction) continue;
      const enemy = sim.atWar(s.faction, t.faction) || (hungry > 0 && b.aggression > 0.6 && sim.stance(s.faction, t.faction) === 'hostile');
      if (!enemy) continue;
      if (sim.state.hour - t.lastRaided < R.raidCooldownHours) continue;
      const h = sim.graph.hours(s.node, t.node);
      if (!isFinite(h) || h > R.raidRangeHours) continue;
      const loot = Object.entries(t.stock).reduce((v, [r, n]) => v + n * (sim.resources.get(r)?.basePrice ?? 0), 0);
      const odds = fighters / (fighters + t.defense + 1);
      const score = (loot + 50) * odds * odds / (1 + h / 10);
      if (odds > 0.35 && (!best || score > best.score)) best = { t, score };
    }
    if (!best) continue;
    const g = depart(sim, 'raid', s, best.t, fighters, {});
    if (!g) continue;
    s.defense = Math.max(0, s.defense - fighters * 0.5); // the war band leaves the walls thinner
    f.stats.raidsLaunched++;
    sim.emit('raid.depart', `${f.name} sends a ${sim.pack.terms.raid.toLowerCase()} from ${s.name} toward ${best.t.name}.`, { settlement: s.id, group: g.id, factions: [s.faction, best.t.faction] });
  }
}

// ───────────────────────────────────────────────────────── movement

function depart(sim: Simulation, kind: Group['kind'], from: SettlementState, to: SettlementState, strength: number, cargo: Stock, order?: Stock): Group | undefined {
  const path = sim.graph.path(from.node, to.node);
  if (path.length < 1) return undefined;
  const g: Group = {
    id: sim.newId(kind[0]), kind, faction: from.faction, from: from.id, to: to.id,
    path, leg: 0, progress: 0, strength, cargo, order, departed: sim.state.hour,
  };
  sim.state.groups.push(g);
  return g;
}

/** where a group is right now: node ids and how far along */
export function groupPosition(g: Group) {
  const a = g.path[g.leg], b = g.path[Math.min(g.leg + 1, g.path.length - 1)];
  return { a, b, t: g.progress };
}

export function moveGroups(sim: Simulation) {
  for (const g of [...sim.state.groups]) {
    if (g.waitingSince !== undefined) {
      // a raid the game is playing out in detail; if nobody resolves it in time, the dice do
      if (sim.state.hour - g.waitingSince >= sim.rules.focusTimeoutHours) resolveRaid(sim, g.id);
      continue;
    }
    if (g.leg >= g.path.length - 1) { arrive(sim, g); continue; }
    const hours = sim.graph.edgeHours(g.path[g.leg], g.path[g.leg + 1]);
    g.progress += 1 / Math.max(1, hours);
    if (g.progress >= 1) {
      g.leg++; g.progress = 0;
      const node = sim.graph.nodes.get(g.path[g.leg]);
      const danger = node?.danger ?? 0;
      if (danger > 0 && sim.rng.chance(danger * sim.rules.wildernessLoss * (g.kind === 'raid' ? 0.5 : 1) * 4)) {
        // the road takes its toll: a fight, a collapse, a wrong turn
        const lost = Math.max(1, Math.round(g.strength * sim.rng.range(0.2, 0.6)));
        g.strength -= lost;
        for (const r of Object.keys(g.cargo)) g.cargo[r] = Math.floor(g.cargo[r] * sim.rng.range(0.4, 0.9));
        if (g.strength <= 0) { lose(sim, g, `on the road near ${node?.name ?? 'nowhere'}`); continue; }
      }
      if (g.leg >= g.path.length - 1) arrive(sim, g);
    }
  }
}

function home(sim: Simulation, g: Group) { return sim.settlement(g.returning ? g.to : g.from); }

function arrive(sim: Simulation, g: Group) {
  const dest = sim.settlement(g.to);
  if (g.returning || !dest) {
    // back home (or the destination vanished: just go home)
    const h = sim.settlement(g.from);
    if (!g.returning && h) return turnAround(sim, g, h);
    finish(sim, g, h);
    return;
  }
  if (g.kind === 'caravan') return trade(sim, g, dest);
  if (g.kind === 'raid') {
    if (sim.isFocused(dest.node)) {
      // the player is here: hand the fight to the game instead of rolling dice
      g.waitingSince = sim.state.hour;
      const att = sim.faction(g.faction);
      sim.emit('raid.arrive', `${att?.name ?? 'Raiders'} are attacking ${dest.name}!`, { settlement: dest.id, node: dest.node, group: g.id, factions: [g.faction, dest.faction], data: { strength: g.strength } });
      return;
    }
    return raid(sim, g, dest);
  }
  finish(sim, g, dest);
}

/** what actually happened when a game played a raid out in detail */
export interface RaidOutcome {
  /** did the attackers break in? */
  attackersWon: boolean;
  attackersKilled: number;
  defendersKilled: number;
  /** the player fought for the defenders (or the attackers) */
  playerSide?: 'defenders' | 'attackers';
}

/**
 * Resolve a raid that is waiting at a focused settlement. With an outcome, the game's version of
 * events is applied; without one, the abstract dice roll decides (as if nobody was watching).
 */
export function resolveRaid(sim: Simulation, groupId: Id, outcome?: RaidOutcome) {
  const g = sim.state.groups.find((x) => x.id === groupId);
  if (!g) return;
  g.waitingSince = undefined;
  const dest = sim.settlement(g.to);
  if (!dest) return turnAround(sim, g, sim.settlement(g.from));
  raid(sim, g, dest, outcome);
}

function turnAround(sim: Simulation, g: Group, toward: SettlementState | undefined) {
  if (!toward) return finish(sim, g, undefined);
  const here = g.path[g.leg];
  g.path = sim.graph.path(here, toward.node);
  g.leg = 0; g.progress = 0; g.returning = true;
  if (g.path.length <= 1) finish(sim, g, toward);
}

function finish(sim: Simulation, g: Group, at: SettlementState | undefined) {
  if (at && at.faction === g.faction) {
    for (const [r, n] of Object.entries(g.cargo)) sim.addStock(at, r, n);
    if (g.kind === 'raid') at.defense += g.strength * 0.5;
  }
  sim.state.groups = sim.state.groups.filter((x) => x !== g);
}

function lose(sim: Simulation, g: Group, where: string) {
  const f = sim.faction(g.faction);
  if (f && g.kind === 'caravan') f.stats.caravansLost++;
  const word = g.kind === 'caravan' ? sim.pack.terms.caravan : sim.pack.terms.raid;
  sim.emit('caravan.lost', `A ${word.toLowerCase()} of ${f?.name ?? '?'} was lost ${where}.`, { group: g.id, node: g.path[g.leg], factions: [g.faction], data: { kind: g.kind } });
  const h = home(sim, g);
  if (h && g.kind === 'caravan') h.popAcc -= 1; // the guards don't come home
  sim.state.groups = sim.state.groups.filter((x) => x !== g);
}

// ───────────────────────────────────────────────────────── arrivals

function trade(sim: Simulation, g: Group, dest: SettlementState) {
  if (!sim.canTrade(g.faction, dest.faction)) {
    // things changed while we walked: the gates stay shut (or worse)
    if (sim.atWar(g.faction, dest.faction)) {
      for (const [r, n] of Object.entries(g.cargo)) sim.addStock(dest, r, n);
      sim.incident(dest.faction, g.faction, -15, 'seized a caravan');
      lose(sim, g, `at the gates of ${dest.name}, goods seized`);
      return;
    }
    return turnAround(sim, g, sim.settlement(g.from));
  }
  // sell everything we carry at the destination's prices, then buy the order with the proceeds
  let credit = 0;
  for (const [r, n] of Object.entries(g.cargo)) { credit += n * sim.price(dest, r); sim.addStock(dest, r, n); }
  const back: Stock = {};
  for (const [r, n] of Object.entries(g.order ?? {})) {
    const p = sim.price(dest, r);
    const k = Math.min(n, sim.surplus(dest, r), Math.floor(credit / Math.max(0.01, p)));
    if (k > 0) { back[r] = k; credit -= k * p; sim.addStock(dest, r, -k); }
  }
  // spend what's left on the cheapest useful things the destination can spare
  for (const r of sim.pack.resources) {
    if (credit < 1) break;
    const p = sim.price(dest, r.id);
    const k = Math.min(sim.surplus(dest, r.id), Math.floor(credit / Math.max(0.01, p)), 15);
    if (k > 0 && r.id !== sim.pack.currency) { back[r.id] = (back[r.id] ?? 0) + k; credit -= k * p; sim.addStock(dest, r.id, -k); }
  }
  if (credit >= 1 && sim.pack.currency) back[sim.pack.currency] = (back[sim.pack.currency] ?? 0) + Math.floor(credit);
  g.cargo = back; g.order = undefined;
  if (dest.faction !== g.faction) {
    sim.incident(g.faction, dest.faction, 1, 'trade');
  }
  sim.emit('caravan.arrive', `A ${sim.pack.terms.caravan.toLowerCase()} from ${sim.settlement(g.from)?.name ?? '?'} traded at ${dest.name}.`, { settlement: dest.id, group: g.id, factions: [g.faction, dest.faction] });
  turnAround(sim, g, sim.settlement(g.from));
}

function raid(sim: Simulation, g: Group, dest: SettlementState, forced?: RaidOutcome) {
  const R = sim.rules;
  const att = sim.faction(g.faction), def = sim.faction(dest.faction);
  let attack = g.strength * sim.rng.range(0.7, 1.3);
  let defend = (dest.defense + 1) * sim.rng.range(0.8, 1.25) * (0.7 + dest.morale / 200);
  if (forced) { attack = forced.attackersWon ? 2 : 1; defend = forced.attackersWon ? 1 : 2; }
  dest.lastRaided = sim.state.hour;
  if (def) def.stats.raidsSuffered++;
  sim.incident(dest.faction, g.faction, -20, 'raided');

  if (attack > defend) {
    // raiders win: kill some defenders, carry off loot, maybe take the place
    const killed = forced ? forced.defendersKilled : Math.max(1, Math.round(dest.population * sim.rng.range(0.03, 0.12)));
    dest.population = Math.max(0, dest.population - killed);
    if (def) def.stats.deaths += killed;
    dest.defense *= 0.5;
    dest.morale = Math.max(0, dest.morale - 20);
    const loot: Stock = {};
    for (const [r, n] of Object.entries(dest.stock)) {
      const k = Math.floor(n * R.lootShare);
      if (k > 0) { loot[r] = k; dest.stock[r] = n - k; }
    }
    g.cargo = loot;
    g.strength = forced ? Math.max(1, g.strength - forced.attackersKilled) : Math.max(1, Math.round(g.strength * sim.rng.range(0.7, 0.95)));
    killNotables(sim, dest, killed, `when ${att?.name ?? 'raiders'} broke into ${dest.name}`);
    const ab = att ? sim.behaviour(att) : { expansion: 0 };
    const crushing = attack > defend * 2.5 && dest.population < g.strength * 3;
    if (crushing && att && sim.rng.chance(ab.expansion)) {
      const oldFaction = dest.faction;
      dest.faction = g.faction;
      // the old leadership is dead or gone; the conquerors bring their own
      for (const p of dest.people) if (p.alive && p.role === 0) { p.alive = false; p.died = sim.state.hour; p.fate = `deposed when ${att.name} took ${dest.name}`; }
      dest.people.push(newPerson(sim, dest, 0));
      dest.defense = g.strength;
      dest.morale = 30;
      for (const [r, n] of Object.entries(g.cargo)) sim.addStock(dest, r, n);
      sim.state.groups = sim.state.groups.filter((x) => x !== g);
      sim.emit('settlement.captured', `${att.name} has taken ${dest.name} from ${def?.name ?? 'its owners'}!`, { settlement: dest.id, node: dest.node, factions: [g.faction, oldFaction] });
      checkFaction(sim, oldFaction);
      return;
    }
    sim.emit('raid.result', `${att?.name ?? 'Raiders'} raided ${dest.name}: ${killed} dead, supplies stolen.`, { settlement: dest.id, node: dest.node, group: g.id, factions: [g.faction, dest.faction], data: { won: true, killed } });
    if (dest.population <= 0) {
      sim.state.settlements = sim.state.settlements.filter((s) => s !== dest);
      sim.emit('settlement.abandoned', `${dest.name} is a ruin now.`, { settlement: dest.id, node: dest.node, factions: [dest.faction] });
      checkFaction(sim, dest.faction);
    }
  } else {
    const lost = forced ? forced.attackersKilled : Math.max(1, Math.round(g.strength * sim.rng.range(0.3, 0.7)));
    g.strength -= lost;
    if (forced?.defendersKilled) {
      dest.population = Math.max(0, dest.population - forced.defendersKilled);
      if (def) def.stats.deaths += forced.defendersKilled;
      killNotables(sim, dest, forced.defendersKilled, `defending ${dest.name}`);
    }
    dest.defense = Math.max(1, dest.defense * 0.85);
    dest.morale = Math.min(100, dest.morale + 5);
    if (att) att.stats.deaths += lost;
    sim.emit('raid.result', `${dest.name} drove off ${att?.name ?? 'raiders'} (${lost} attackers fell)${forced?.playerSide === 'defenders' ? ', with a stranger fighting at the gate' : ''}.`, { settlement: dest.id, node: dest.node, group: g.id, factions: [g.faction, dest.faction], data: { won: false, killed: lost, player: forced?.playerSide } });
    if (g.strength <= 0) { sim.state.groups = sim.state.groups.filter((x) => x !== g); return; }
  }
  turnAround(sim, g, sim.settlement(g.from));
}

/**
 * The game resolved an encounter with a group itself (the player ambushed a caravan, helped
 * defend it, wiped out a raid…). Apply the outcome so the world remembers.
 */
export function resolveGroup(sim: Simulation, groupId: Id, outcome: { killed: number; lootTaken?: Stock; destroyed?: boolean; byPlayer?: boolean }) {
  const g = sim.state.groups.find((x) => x.id === groupId);
  if (!g) return;
  g.strength = Math.max(0, g.strength - outcome.killed);
  for (const [r, n] of Object.entries(outcome.lootTaken ?? {})) g.cargo[r] = Math.max(0, (g.cargo[r] ?? 0) - n);
  const f = sim.faction(g.faction);
  if (f) f.stats.deaths += outcome.killed;
  if (outcome.destroyed || g.strength <= 0) lose(sim, g, outcome.byPlayer ? 'to an ambush' : 'in a fight');
}
