/**
 * The detailed city map: baked OpenStreetMap tiles (tools/bake_streets.py) drawn in POPIÓŁ's
 * own style. Only tiles on screen are fetched; each becomes a few Path2D objects in tile-local
 * metres, so drawing is just a transform and a fill/stroke per layer.
 *
 *   zoomed out  → z0 (4 km tiles): main roads, rail, water, big green areas
 *   zoomed in   → z1 (1 km tiles): every street, path and building, plus street names
 */

interface Index { z0: { size: number; tiles: string[] }; z1: { size: number; tiles: string[] } }
type Flat = number[];
interface TileData { [layer: string]: Flat[] | Flat[][] | [string, number, number, number][] }
interface Tile { paths: Map<string, Path2D>; labels: [string, number, number, number][] }

// fills, from the ground up (later ones draw over earlier ones)
const AREAS: [string, string][] = [
  ['field', '#29281d'], ['ind', '#2b2824'], ['cem', '#262b20'], ['allot', '#2b3220'],
  ['park', '#27331f'], ['forest', '#1e2c1a'], ['water', '#1c2a2e'],
];
// lines: [layer, colour, width in metres, minimum width in px, dash]
const LINES: [string, string, number, number, number[]?][] = [
  ['stream', '#2d4248', 3, 0.8], ['river', '#2d4248', 8, 1.2],
  ['path', '#5a5040', 1.5, 0.7, [4, 3]],
  ['minor', '#4a4336', 7, 0.9], ['minor_br', '#6a6050', 7, 1],
  ['tram', '#3e3e3a', 1.5, 0.6],
  ['mid', '#5c533f', 10, 1.3], ['mid_br', '#7a6e56', 10, 1.4],
  ['major', '#73674c', 15, 1.8], ['major_br', '#8c7e5e', 15, 2],
  ['rail', '#54524c', 3, 1, [6, 4]],
];

export class CityTiles {
  private index?: Index;
  private cache = new Map<string, Tile | 'loading' | 'missing'>();
  private queue: string[] = [];
  private active = 0;
  private known = { z0: new Set<string>(), z1: new Set<string>() };
  /** called when a new tile arrived, so the map can redraw */
  onLoad?: () => void;

  constructor(private base = 'data/warsaw/') {}

  async load() {
    try {
      const r = await fetch(this.base + 'index.json');
      if (!r.ok) return false;
      this.index = await r.json();
      this.known.z0 = new Set(this.index!.z0.tiles);
      this.known.z1 = new Set(this.index!.z1.tiles);
      return true;
    } catch { return false; }
  }

  get ready() { return !!this.index; }

  private rawCache = new Map<string, Promise<Record<string, unknown> | undefined>>();
  /** the raw data of a detail tile (for building battle maps from the real street) */
  raw(key: string): Promise<Record<string, unknown> | undefined> {
    if (!this.known.z1.has(key)) return Promise.resolve(undefined);
    let p = this.rawCache.get(key);
    if (!p) {
      p = fetch(`${this.base}z1/${key}.json`).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined);
      this.rawCache.set(key, p);
      if (this.rawCache.size > 24) this.rawCache.delete(this.rawCache.keys().next().value!);
    }
    return p;
  }

  /** which level to show at a zoom (px per km) */
  level(scale: number): 'z0' | 'z1' { return scale < 140 ? 'z0' : 'z1'; }

  private get(level: 'z0' | 'z1', key: string): Tile | undefined {
    const id = `${level}/${key}`;
    const t = this.cache.get(id);
    if (t && t !== 'loading' && t !== 'missing') return t;
    if (!t && this.known[level].has(key)) { this.cache.set(id, 'loading'); this.queue.push(id); this.pump(); }
    return undefined;
  }

  private pump() {
    while (this.active < 6 && this.queue.length) {
      const id = this.queue.pop()!; // newest first: what's on screen now
      this.active++;
      fetch(`${this.base}${id}.json`).then((r) => r.json()).then((d: TileData) => {
        this.cache.set(id, build(d));
        this.onLoad?.();
      }).catch(() => this.cache.set(id, 'missing')).finally(() => { this.active--; this.pump(); });
    }
    // keep memory in check: forget far-away tiles (the map refetches if you come back)
    if (this.cache.size > 260) {
      for (const k of [...this.cache.keys()].slice(0, this.cache.size - 220)) if (this.cache.get(k) !== 'loading') this.cache.delete(k);
    }
  }

  /**
   * Draw the base map. `toScreen` maps km to CSS pixels; `scale` is px per km.
   * Returns false while nothing is loaded yet (the caller keeps its simple fallback map).
   */
  draw(g: CanvasRenderingContext2D, dpr: number, scale: number, toScreen: (x: number, y: number) => [number, number], view: { x0: number; y0: number; x1: number; y1: number }, pass: 'areas' | 'lines') {
    if (!this.index) return false;
    const level = this.level(scale);
    const size = this.index[level].size; // metres
    const k = scale / 1000;              // px per metre
    const tiles: [Tile, number, number][] = [];
    for (let tx = Math.floor((view.x0 * 1000) / size); tx <= Math.floor((view.x1 * 1000) / size); tx++) {
      for (let ty = Math.floor((view.y0 * 1000) / size); ty <= Math.floor((view.y1 * 1000) / size); ty++) {
        const t = this.get(level, `${tx}_${ty}`);
        if (t) tiles.push([t, tx, ty]);
      }
    }
    if (!tiles.length) return false;
    const at = (tx: number, ty: number) => {
      const [sx, sy] = toScreen((tx * size) / 1000, (ty * size) / 1000);
      g.setTransform(dpr * k, 0, 0, dpr * k, sx * dpr, sy * dpr);
    };
    g.save();
    if (pass === 'areas') {
      for (const [layer, color] of AREAS) {
        g.fillStyle = color;
        for (const [t, tx, ty] of tiles) { const p = t.paths.get(layer); if (p) { at(tx, ty); g.fill(p, 'evenodd'); } }
      }
      // river banks get a faint lighter edge
      g.strokeStyle = 'rgba(80,110,115,0.35)';
      for (const [t, tx, ty] of tiles) { const p = t.paths.get('water'); if (p) { at(tx, ty); g.lineWidth = 1.2 / k; g.stroke(p); } }
    } else {
      g.lineCap = 'round'; g.lineJoin = 'round';
      const detail = scale >= 140;
      for (const [layer, color, w, minPx, dash] of LINES) {
        if (!detail && (layer.startsWith('minor') || layer === 'path' || layer === 'tram' || layer === 'stream')) continue;
        if (layer === 'path' && scale < 450) continue;
        const width = Math.max(minPx, w * k);
        // dark casing under roads makes them read as streets between buildings
        if (layer.match(/^(minor|mid|major)/) && scale >= 200) {
          g.strokeStyle = layer.endsWith('_br') ? '#9a8a68' : '#141210';
          for (const [t, tx, ty] of tiles) { const p = t.paths.get(layer); if (p) { at(tx, ty); g.lineWidth = (width + (layer.endsWith('_br') ? 3 : 1.5)) / k; g.setLineDash([]); g.stroke(p); } }
        }
        g.strokeStyle = color;
        for (const [t, tx, ty] of tiles) {
          const p = t.paths.get(layer);
          if (!p) continue;
          at(tx, ty);
          g.lineWidth = width / k;
          g.setLineDash(dash ? dash.map((d) => d / k) : []);
          g.stroke(p);
        }
      }
      g.setLineDash([]);
      // buildings: dark blocks with a crisp edge, only when you're close
      if (scale >= 220) {
        for (const [t, tx, ty] of tiles) {
          const p = t.paths.get('bld');
          if (!p) continue;
          at(tx, ty);
          g.fillStyle = '#3b362d'; g.fill(p);
          g.lineWidth = 1 / k; g.strokeStyle = '#17140f'; g.stroke(p);
        }
      }
      // street names along the street
      if (scale >= 600) {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.font = `${Math.min(14, 9 + scale / 400)}px "Barlow Condensed", sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        for (const [t, tx, ty] of tiles) for (const [name, x, y, a] of t.labels) {
          const [sx, sy] = toScreen((tx * size + x) / 1000, (ty * size + y) / 1000);
          g.save(); g.translate(sx, sy); g.rotate(a);
          g.lineWidth = 3; g.strokeStyle = 'rgba(10,9,7,0.85)'; g.strokeText(name, 0, 0);
          g.fillStyle = 'rgba(225,210,175,0.75)'; g.fillText(name, 0, 0);
          g.restore();
        }
      }
    }
    g.restore();
    return true;
  }
}

/** turn a tile's delta-encoded shapes into Path2D objects, one per layer */
function build(d: TileData): Tile {
  const paths = new Map<string, Path2D>();
  const addRing = (p: Path2D, f: Flat, close: boolean) => {
    let x = f[0], y = f[1];
    p.moveTo(x, y);
    for (let i = 2; i < f.length; i += 2) { x += f[i]; y += f[i + 1]; p.lineTo(x, y); }
    if (close) p.closePath();
  };
  for (const [layer, items] of Object.entries(d)) {
    if (layer === 'labels') continue;
    const p = new Path2D();
    if (layer === 'bld') for (const r of items as Flat[]) addRing(p, r, true);
    else if (AREAS.some(([a]) => a === layer)) for (const poly of items as Flat[][]) for (const r of poly) addRing(p, r, true);
    else for (const l of items as Flat[]) addRing(p, l, false);
    paths.set(layer, p);
  }
  return { paths, labels: (d.labels as [string, number, number, number][]) ?? [] };
}
