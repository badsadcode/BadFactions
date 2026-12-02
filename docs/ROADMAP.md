# Roadmap

## Done (first slice)

- BadFactions engine: economy, diplomacy, caravans, raids, events, reputation, trading, saves.
- Three theme packs; Faction Lab.
- POPIÓŁ: real Warsaw, travel, needs, scavenging, crafting, trade, jobs, hiring, 3D tactical fights.

## Done (detailed map)

- Every street, building, park, river bank and railway in Warsaw, baked into tiles (`tools/bake_streets.py`), drawn in our own style with zoom levels; walking follows real streets and bridges.

## Done (BadBuilding)

- Battles get real buildings from BadBuilding, compiled to WebAssembly and run in the browser; OSM facts (type, storeys, year, heritage, material, roof), neighbours and streets go in, so styles and party walls make sense.

- Scale: 2 m battle tiles, human-size fighters (about 1.8 m), 3 m storeys, 4 × 2 m cars.

- One engine: BadFactions is C# (`engine/`), proven identical to the original TypeScript engine by golden runs; the browser runs it (with BadBuilding) as WebAssembly.

## Next

0. **BadBuilding off the main thread.** Generation runs ~0.1 s per building on the main thread, one per frame; a Web Worker would remove the small hitches.

1. **BadBuilding in encounters.** BadBuilding (C#, .NET 8) generates PRL slab blocks, kamienice and
   more from footprints and exports GLB + Noor Interchange manifests. Plan: a small bake tool runs
   its CLI over OSM footprints around each encounter location, ships the GLBs in `public/`, and the
   battle map generator turns their footprints and `entrance` markers into wall and door tiles. The
   rules (`src/tactics`) already only read tiles, so nothing there changes. Needs .NET in the build
   environment.
2. **BadCharacters for fighters and portraits.** Swap the box-people in `battle3d.ts` for
   generated GLB characters (faction recipes map well onto BadFactions factions via `FactionDef.meta`).
3. **Mazowsze.** Same baker, wider bounding box: towns as nodes, roads as routes, villages as
   settlements. Travel by bicycle, cart, car (fuel matters).
4. **Dead Recon.** The engine is now C# (`engine/BadFactions.Core`, .NET 8 like Godot 4): reference it
   from the Godot project, load the same JSON packs, drive it with `WorldClock` (see engine/README.md).
5. **Balance and depth.** Leaders and named characters, faction goals (expand, hoard, convert),
   quests that chain, settlement upgrades, seasons and winter.
