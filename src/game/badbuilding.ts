/**
 * BadBuilding in the browser: the C# building generator (vendor/BadBuilding), compiled to
 * WebAssembly together with the BadFactions engine by tools/build_engine.sh (public/engine/).
 *
 *   const bb = await badBuilding();          // shares the engine's runtime (already running)
 *   const glb = bb?.generate(request);       // a building as a GLB (Uint8Array), ~0.1 s each
 *
 * If anything goes wrong (old browser, blocked download) it resolves to undefined and the game
 * keeps its plain extruded buildings.
 */

import { buildingsApi } from '../engine';

export interface BuildingRequest {
  id: string;
  seed: number;
  /** footprint, metres, +x east, +y south (here: the battle's own rotated frame) */
  outer: [number, number][];
  type?: string;
  levels?: number;
  height?: number;
  roof?: string;
  startYear?: number;
  heritage?: boolean;
  material?: string;
  houseNumber?: string;
  neighbours?: [number, number][][];
  streets?: { points: [number, number][]; halfWidth: number }[];
  /** 0 = full detail, 1 = lighter (what battles use) */
  lod?: number;
}

export interface BadBuildingApi {
  generate(r: BuildingRequest): Uint8Array;
  /** facts about the last building: { status, pivot: [x, y, z], bytes } */
  info(): { status: string; pivot: [number, number, number]; bytes: number };
}

let loading: Promise<BadBuildingApi | undefined> | undefined;

export function badBuilding(): Promise<BadBuildingApi | undefined> {
  loading ??= (async () => {
    try {
      // BadBuilding is compiled into the same WebAssembly runtime as the BadFactions engine
      const b = await buildingsApi();
      const api: BadBuildingApi = {
        generate: (r) => b.Generate(JSON.stringify(r)),
        info: () => JSON.parse(b.LastInfo()),
      };
      // the first building is slow (the runtime warms up): get that out of the way now
      try { api.generate({ id: 'warmup', seed: 1, outer: [[0, 0], [12, 0], [12, 10], [0, 10]], lod: 1 }); } catch { /* fine */ }
      return api;
    } catch (e) {
      console.warn('BadBuilding unavailable, using plain buildings:', e);
      return undefined;
    }
  })();
  return loading;
}
