# Roadmap

## Done (first slice)

- BadFactions engine: economy, diplomacy, caravans, raids, events, reputation, trading, saves.
- Three theme packs; Faction Lab.
- POPIÓŁ: real Warsaw, travel, needs, scavenging, crafting, trade, jobs, hiring, 3D tactical fights.

## Done (detailed map)

- Every street, building, park, river bank and railway in Warsaw, baked into tiles (`tools/bake_streets.py`), drawn in our own style with zoom levels; walking follows real streets and bridges.

## Next

0. **Battles on the real street.** Cut the battle grid from the z1 tile where the encounter happens: buildings become walls, streets stay open, parks get trees. (Then BadBuilding for proper 3D buildings.)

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
4. **Dead Recon.** Port `src/core` to C# (see docs/SIM.md, "Determinism (and porting)") or run the
   TS engine headless and exchange state as JSON.
5. **Balance and depth.** Leaders and named characters, faction goals (expand, hoard, convert),
   quests that chain, settlement upgrades, seasons and winter.
