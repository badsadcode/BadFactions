# BadFactions engine

Everything in `src/core` is plain TypeScript with no DOM, timers or renderer. It runs in a browser,
in Node, in a worker, and is written to be ported (to C# for Godot/Unity, for example Dead Recon)
without guesswork. This document is the contract.

## Three layers of data

| Layer | What | Who writes it |
|---|---|---|
| `ThemePack` (`badfactions-pack`) | The vocabulary of a setting: resources, traits, settlement kinds, random events, faction templates, terms ("Clan", "Convoy"), tuning overrides | Designers, as JSON |
| `Scenario` (`badfactions-scenario`) | One starting world: nodes, routes, factions, settlements, starting relations, optional rule overrides | Hand-made (`src/game/warsaw.ts`) or `generateScenario(pack)` |
| `SimState` (`badfactions-state`) | The live world: scenario + everything since, including the RNG state. This is the save game | `Simulation` |

All three are JSON. Types are in `src/core/types.ts`; packs are in `src/packs/*.json`.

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

All tuning numbers are in `rules.ts` (`DEFAULT_RULES`), overridable per pack and again per scenario.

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

## Determinism (and porting)

- One RNG, **sfc32**, seeded by FNV-1a over the seed's decimal/string form (`rng.ts`). Its 4-word
  state is saved. The test suite pins the first outputs for seed `"badfactions"` as a golden
  vector, so a C# port can check its RNG first.
- Iteration order is always array order (factions, settlements, pack resources) or sorted ids.
  Graph neighbours are sorted; Dijkstra breaks ties by id.
- No `Math.random`, no wall-clock time, no `Map` iteration over unsorted keys in the engine.
- Floats: plain IEEE doubles; nothing relies on exact float equality, but a port should use
  `double`, not `float`.

To port: implement `rng.ts`, `graph.ts`, then each file in `systems/` in the order above, load
the same JSON packs, and compare `sim.save()` after N days against the TypeScript output for the
same scenario (`npm run sim` or the Lab's "State ⬇").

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
