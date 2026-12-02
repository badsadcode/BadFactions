# BadFactions engine

The engine is C# (`engine/BadFactions.Core`, .NET 8, no dependencies). Godot, Unity and servers
use it directly; the browser runs the same code compiled to WebAssembly (`engine/BadFactions.Wasm`,
fronted by `src/engine/index.ts`). File names below refer to the C# sources (the original
TypeScript version they were ported from told exactly the same story; see "Determinism").
This document is the contract.

## Three layers of data

| Layer | What | Who writes it |
|---|---|---|
| `ThemePack` (`badfactions-pack`) | The vocabulary of a setting: resources, traits, settlement kinds, random events, faction templates, terms ("Clan", "Convoy"), tuning overrides | Designers, as JSON |
| `Scenario` (`badfactions-scenario`) | One starting world: nodes, routes, factions, settlements, starting relations, optional rule overrides | Hand-made (`src/game/warsaw.ts`) or `generateScenario(pack)` |
| `SimState` (`badfactions-state`) | The live world: scenario + everything since, including the RNG state. This is the save game | `Simulation` |

All three are JSON. Types are in `engine/BadFactions.Core/Model.cs` (and, as TypeScript typings, `src/engine/types.ts`); packs are in `src/packs/*.json`.

## The clock

`sim.advance(hours)` ticks one hour at a time.

- **Every hour:** groups (caravans, raids) move along their path; dangerous nodes may cost them people or cargo.
- **Every 24th hour (midnight):**
  1. **Economy** (`systems/economy.ts`): production = workers × `kind.produces`; workers = population × `workShare` × (0.5 + morale/200). Then consumption (`perCapitaDaily`), spoilage, storage cap. Missing an essential resource: foraging, morale loss, deaths that worsen each day. Fed and housed: slow growth.
  2. **Diplomacy** (`systems/diplomacy.ts`): each pair's opinion drifts toward `baseline(traits) + memory(incidents) + shared enemies − border friction`. The stance (`war`, `hostile`, `neutral`, `trade`, `alliance`) follows the opinion with hysteresis.
  3. **Caravans** (`systems/groups.ts`): settlements short of something look for a partner that has it and isn't hostile, pack their surplus and walk.
  4. **Raids**: aggressive or hungry settlements send fighters at enemies with something worth taking. Win = loot, casualties, maybe capture; lose = dead raiders.
  5. **Random events** from the pack (`systems/events.ts`).
  6. **Player reputation** drifts back toward each faction's starting attitude.

All tuning numbers are in `Rules.cs`, overridable per pack and again per scenario.

## Prices

```
want  = dailyNeed × reserveDays          (or a nominal want for things nobody eats)
price = basePrice × clamp(((want + 3) / (stock + 3)) ^ priceElasticity, priceMin, priceMax)
```

The player pays a 15 % markup and gets 80 % when selling, adjusted by reputation (−25 % … +40 %).

## Reputation

`playerDeed(sim, faction, amount, reason, tag?)`:

- the faction's opinion of the player changes by `amount × Π trait.deedWeights[tag]`;
- every other faction changes by the same, × `repSpillover` × (its opinion of the victim / 100).
  Hurt someone's friend and they mind; hurt their enemy and they're grateful.

Standing names: hated ≤ −60 < hostile ≤ −25 < wary < −5 < neutral < 15 < friendly < 45 < trusted < 80 ≤ family.

## Hooks for games

| Need | Use |
|---|---|
| Show the world | `sim.state` (factions, settlements, groups, relations, stances, log) |
| React to news | `sim.on('raid.result' \| 'stance' \| … \| '*', fn)` |
| The player did something | `playerDeed`, `playerTrade`, `playerPrice`, `canPlayerTrade`, `hostileToPlayer` |
| The player fought a group | `resolveGroup(sim, groupId, { killed, lootTaken, destroyed })` |
| Where is a group | `groupPosition(group)`: two node ids and progress 0 … 1 |
| Save / load | `sim.save()` / `Simulation.load(pack, save)` |
| Real-time | `new WorldClock(sim, { minutesPerSecond })`, `clock.tick(realSeconds)` |
| Detail near the player | `sim.setFocus(nodes)`, `new LocalArea(sim, node)`, `raid.arrive` → `resolveRaid` |
| What happened here | `historyAt(sim, node)`, `tracesAt(sim, node)`, `settlement.people` |

## The living world (level of detail)

BadFactions is built for big open worlds where life goes on whether the player is watching or
not. The same world state is simulated at two levels of detail:

| | Far away (abstract) | Near the player (local) |
|---|---|---|
| People | a population number, plus a few **named people** per settlement (leader first) | individuals with names, roles and a daily routine (`LocalArea`) |
| Time | hourly ticks, daily economy and politics | the same ticks, plus smooth minutes for movement |
| A raid arrives | dice decide (`raid.result`) | the game is told (`raid.arrive`) and plays it out, then reports with `resolveRaid` |
| Memory | every event is written into the place's **chronicle**; big ones leave **traces** | the game shows them when the player arrives |

### The clock

`WorldClock` runs the simulation in real time (`minutesPerSecond`), independent of the player.
Actions that take time (sleeping, crafting) call `addMinutes`. It only ever calls `sim.advance`, so
the result is identical to stepping the simulation by hand and stays deterministic. Run it on the
main thread, in a Web Worker, or on a Godot thread; the state is plain JSON either way.

### Focus

`sim.setFocus(nodeIds)` tells the simulation where the game is simulating in detail (typically
every place within a radius of the player). Effects:

- a raid that reaches a focused place emits `raid.arrive` and **waits** (`group.waitingSince`);
- the game plays it out (a battle, a cutscene, NPCs fighting in 3D) and calls
  `resolveRaid(sim, groupId, { attackersWon, attackersKilled, defendersKilled, playerSide })`;
- if the game doesn't answer within `rules.focusTimeoutHours`, the dice decide anyway, so a
  game that ignores the event never stalls the world.

### Named people

Every settlement keeps up to `rules.notablesPerSettlement` people with titles from the pack
(`settlementKinds[].notables`, e.g. *Commander, Quartermaster, Sergeant, Field medic*). They:

- can die in raids (guards and captains are most exposed) and are mourned, then replaced (`person.died`, `person.new`);
- are deposed when their settlement is captured;
- remember what they lived through (`memory`) and what the player did to their faction (`likesPlayer`).

### Chronicle and traces

`historyAt(sim, node, sinceHours)` returns what happened at a place, newest last.
`tracesAt(sim, node)` returns lingering visible consequences: `smoke`, `bodies`, `graves`,
`barricades`, `abandoned`, `banners`, `festive`, `wreckage`, each with a short description and an
expiry. Games use them to dress the scene: a raided camp still smokes when you arrive two days
later; the graves stay for a month.

### Materializing a place

```ts
const area = new LocalArea(sim, nodeId, { maxPeople: 30, radius: 70 });
area.update(gameMinutes, minuteOfHour);       // every frame
for (const n of area.npcs) moveAgentTowards(n.id, n.tx, n.ty, n.activity);
```

- Named people appear as themselves; everyone else gets a stable id (`settlement:index`), name and
  seed, so the same faces are there next visit (minus the dead).
- Routines follow the clock: sleep at night, meals at 7, 12 and 18, work by day (the pack's
  `settlementKinds[].work`), evenings by the fire, guards on shifts. During a raid, guards man the
  posts and everyone else hides.
- Visitors appear: a caravan's traders at the stalls, raiders at the walls.
- `area.spots` exposes the little town plan (homes, hearth, work places, posts, stalls, gate) so a
  renderer or level generator can place buildings where people expect them.
- Drop the area when the player leaves: the simulation is the source of truth, the local scene is a view of it.

## Determinism

- One RNG, **sfc32**, seeded by FNV-1a over the seed's decimal/string form (`Rng.cs`). Its 4-word
  state is saved. The test suite pins the first outputs for seed `"badfactions"` as a golden
  vector, so a C# port can check its RNG first.
- Iteration order is always array order (factions, settlements, pack resources) or sorted ids.
  Graph neighbours are sorted; Dijkstra breaks ties by id.
- No `Math.random`, no wall-clock time, no `Map` iteration over unsorted keys in the engine.
- Floats: plain IEEE doubles; nothing relies on exact float equality, but a port should use
  `double`, not `float`.

The C# engine was ported from the original TypeScript one and proven identical: `engine/golden/`
holds runs recorded from the TypeScript engine (RNG state every day, every event, the final world)
and `engine/BadFactions.Tests` replays them. Where JavaScript and C# disagree (rounding halves,
`Math.hypot`, number formatting, string order, signed RNG words in old saves) the C# side does it
the JavaScript way (`Js.cs`), so old saves keep working.

## Writing a theme pack

Copy `src/packs/postapoc.json` and change it. Checklist:

- one resource is the `currency`;
- at least one `essential` resource with `perCapitaDaily` (or nobody ever needs anything);
- settlement kinds whose production roughly breaks even: one person eats 1/day, one worker makes
  ~2.2 of something to feed themselves (workers are ~45 % of the population);
- traits with `opinions` toward each other make the politics; `aggression`/`trade`/`expansion` make
  the behaviour; `deedWeights` decide how they judge the player;
- a template whose traits include `monstrous` gives the generator a "everyone's enemy" faction;
- register it in `src/packs/index.ts`, then run `npm run sim -- <id> 365 1` and read the news.
  If everybody starves, see devlog entry #1.
