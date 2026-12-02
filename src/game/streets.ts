/**
 * Walking along real streets. Loads the baked street graph (walk.json from
 * tools/bake_streets.py: junctions + street shapes in metres) and finds the shortest walk with A*.
 * Bridges are just streets, so crossing the Vistula takes care of itself.
 */

interface WalkFile { nodes: number[]; edges: [number, number, number, number[]][] }

export class StreetRouter {
  private xs!: Float64Array; private ys!: Float64Array;
  private adj!: { to: number; len: number; edge: number; reverse: boolean }[][];
  private edges!: WalkFile['edges'];
  private grid = new Map<string, number[]>(); // 200 m buckets of junctions for nearest lookups

  static async load(url = 'data/warsaw/walk.json'): Promise<StreetRouter | undefined> {
    try {
      const r = await fetch(url);
      if (!r.ok) return undefined;
      const s = new StreetRouter();
      s.init(await r.json());
      return s;
    } catch { return undefined; }
  }

  init(f: WalkFile) {
    const n = f.nodes.length / 2;
    this.xs = new Float64Array(n); this.ys = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.xs[i] = f.nodes[i * 2]; this.ys[i] = f.nodes[i * 2 + 1]; }
    this.adj = Array.from({ length: n }, () => []);
    this.edges = f.edges;
    f.edges.forEach(([a, b, len], e) => {
      this.adj[a].push({ to: b, len, edge: e, reverse: false });
      this.adj[b].push({ to: a, len, edge: e, reverse: true });
    });
    for (let i = 0; i < n; i++) {
      const k = `${Math.floor(this.xs[i] / 200)},${Math.floor(this.ys[i] / 200)}`;
      let b = this.grid.get(k); if (!b) this.grid.set(k, (b = []));
      b.push(i);
    }
  }

  get size() { return this.xs.length; }

  /** nearest junction to a point in metres (searching outward ring by ring) */
  nearest(x: number, y: number): number {
    const cx = Math.floor(x / 200), cy = Math.floor(y / 200);
    let best = -1, bd = Infinity;
    for (let r = 0; r < 12; r++) {
      for (let gx = cx - r; gx <= cx + r; gx++) for (let gy = cy - r; gy <= cy + r; gy++) {
        if (Math.max(Math.abs(gx - cx), Math.abs(gy - cy)) !== r) continue;
        for (const i of this.grid.get(`${gx},${gy}`) ?? []) {
          const d = Math.hypot(this.xs[i] - x, this.ys[i] - y);
          if (d < bd) { bd = d; best = i; }
        }
      }
      if (best >= 0 && bd < r * 200) break;
    }
    return best;
  }

  /**
   * Walking route between two points in km (game coordinates). Returns waypoints in km, or
   * undefined if there's no street connection (then the caller walks cross-country).
   */
  route(ax: number, ay: number, bx: number, by: number): [number, number][] | undefined {
    const s = this.nearest(ax * 1000, ay * 1000), t = this.nearest(bx * 1000, by * 1000);
    if (s < 0 || t < 0) return undefined;
    if (s === t) return [[bx, by]];
    const n = this.xs.length;
    const g = new Float64Array(n).fill(Infinity);
    const via = new Int32Array(n).fill(-1);   // index into adj of the step that reached it
    const from = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    const h = (i: number) => Math.hypot(this.xs[i] - this.xs[t], this.ys[i] - this.ys[t]);
    const heap = new MinHeap();
    g[s] = 0; heap.push(s, h(s));
    let settled = 0;
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      if (u === t || ++settled > 400000) break;
      const list = this.adj[u];
      for (let k = 0; k < list.length; k++) {
        const e = list[k];
        const ng = g[u] + e.len;
        if (ng < g[e.to]) { g[e.to] = ng; from[e.to] = u; via[e.to] = k; heap.push(e.to, ng + h(e.to)); }
      }
    }
    if (!done[t]) return undefined;
    // walk back, unpacking each street's shape
    const pts: [number, number][] = [];
    for (let v = t; v !== s; v = from[v]) {
      const u = from[v];
      const step = this.adj[u][via[v]];
      const [a, , , inner] = this.edges[step.edge];
      const shape: [number, number][] = [];
      let x = this.xs[a], y = this.ys[a];
      for (let i = 0; i < inner.length; i += 2) { x += inner[i]; y += inner[i + 1]; shape.push([x, y]); }
      if (step.reverse) shape.reverse();
      // segment u → v: inner points, then v itself
      const seg = [...shape, [this.xs[v], this.ys[v]] as [number, number]];
      pts.unshift(...seg);
    }
    pts.unshift([this.xs[s], this.ys[s]]);
    const out = pts.map(([x, y]) => [x / 1000, y / 1000] as [number, number]);
    out.push([bx, by]);
    return out;
  }
}

class MinHeap {
  private k: number[] = []; private p: number[] = [];
  get size() { return this.k.length; }
  push(key: number, pri: number) {
    const k = this.k, p = this.p;
    let i = k.length; k.push(key); p.push(pri);
    while (i > 0) { const j = (i - 1) >> 1; if (p[j] <= pri) break; k[i] = k[j]; p[i] = p[j]; i = j; }
    k[i] = key; p[i] = pri;
  }
  pop(): number {
    const k = this.k, p = this.p;
    const top = k[0];
    const lk = k.pop()!, lp = p.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= k.length) break;
        if (c + 1 < k.length && p[c + 1] < p[c]) c++;
        if (p[c] >= lp) break;
        k[i] = k[c]; p[i] = p[c]; i = c;
      }
      k[i] = lk; p[i] = lp;
    }
    return top;
  }
}
