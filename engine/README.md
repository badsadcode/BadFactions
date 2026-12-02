# BadFactions engine (C#)

The one BadFactions engine: factions, settlements, economy, diplomacy, caravans and raids, named
people, places that remember, and the level-of-detail layer that turns a place into individuals
when the player is near. Plain .NET 8, no dependencies.

- **Godot / Unity / servers:** reference `BadFactions.Core` (or copy the folder in).
- **The browser:** the same code compiled to WebAssembly (`engine/BadFactions.Wasm`), which is what
  POPIÓŁ runs.

## Use

```csharp
using BadFactions;
using BadFactions.Systems;

var pack = BfJson.Read<ThemePack>(File.ReadAllText("postapoc.json"));    // src/packs/*.json
var scenario = Generate.Scenario(pack, new Generate.Options { Seed = "42" });
var sim = Simulation.Create(pack, scenario);

sim.On("raid.result", e => GD.Print(e.Text));          // or "*" for everything
var clock = new WorldClock(sim, minutesPerSecond: 2);   // the world runs on its own
clock.Tick(delta);                                      // every frame

Player.Deed(sim, "f2", -20, "burned their barn", "theft");
File.WriteAllText("save.json", sim.SaveJson());         // same format as the web version
var again = Simulation.Load(pack, File.ReadAllText("save.json"));
```

Near the player:

```csharp
sim.SetFocus(nodesNearPlayer);                          // raids there wait for the game ("raid.arrive")
var area = new LocalArea(sim, nodeId);                  // individuals with routines
area.Update(gameMinutes, clock.MinuteOfHour);
foreach (var n in area.Npcs) MoveAgent(n.Id, n.Tx, n.Ty, n.Activity);
Groups.ResolveRaid(sim, groupId, new Groups.RaidOutcome(AttackersWon: false, AttackersKilled: 3, DefendersKilled: 1, PlayerSide: "defenders"));
```

The data formats and the rules of the simulation are described in [docs/SIM.md](../docs/SIM.md).

## Tests

```bash
dotnet test engine/BadFactions.Tests
```

`Parity` replays the golden runs in `engine/golden/` (recorded from the original TypeScript engine
by `tools/golden.ts`): same random numbers, the same events word for word, the same final world,
for three theme packs, generated worlds and real Warsaw with a scripted player. `LivingWorld`
covers local scenes, the clock, focus timeouts and loading saves written by the web version.
