import type { EdgeDef, Id, NodeDef } from './types';

/** The travel network: nodes + routes, with cached shortest paths (Dijkstra). */
export class Graph {
  readonly nodes = new Map<Id, NodeDef>();
  readonly adj = new Map<Id, { to: Id; hours: number }[]>();
  private cache = new Map<Id, { dist: Map<Id, number>; prev: Map<Id, Id> }>();

  constructor(nodes: NodeDef[], edges: EdgeDef[]) {
    for (const n of nodes) { this.nodes.set(n.id, n); this.adj.set(n.id, []); }
    for (const e of edges) {
      if (!this.nodes.has(e.a) || !this.nodes.has(e.b)) throw new Error(`edge ${e.a}-${e.b}: unknown node`);
      this.adj.get(e.a)!.push({ to: e.b, hours: e.hours });
      this.adj.get(e.b)!.push({ to: e.a, hours: e.hours });
    }
    // sorted neighbours keep every traversal deterministic
    for (const list of this.adj.values()) list.sort((p, q) => (p.to < q.to ? -1 : p.to > q.to ? 1 : 0));
  }

  edgeHours(a: Id, b: Id): number {
    return this.adj.get(a)?.find((e) => e.to === b)?.hours ?? Infinity;
  }

  private tree(from: Id) {
    let t = this.cache.get(from);
    if (t) return t;
    const dist = new Map<Id, number>([[from, 0]]);
    const prev = new Map<Id, Id>();
    const done = new Set<Id>();
    // small graphs (dozens to a few hundred nodes): a linear-scan Dijkstra is plenty and easy to port
    for (;;) {
      let u: Id | undefined; let best = Infinity;
      for (const [k, d] of dist) if (!done.has(k) && (d < best || (d === best && u !== undefined && k < u))) { u = k; best = d; }
      if (u === undefined) break;
      done.add(u);
      for (const e of this.adj.get(u) ?? []) {
        const nd = best + e.hours;
        if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, u); }
      }
    }
    t = { dist, prev };
    this.cache.set(from, t);
    return t;
  }

  hours(a: Id, b: Id): number { return this.tree(a).dist.get(b) ?? Infinity; }

  path(a: Id, b: Id): Id[] {
    const { dist, prev } = this.tree(a);
    if (!dist.has(b)) return [];
    const out = [b];
    while (out[0] !== a) out.unshift(prev.get(out[0])!);
    return out;
  }
}
