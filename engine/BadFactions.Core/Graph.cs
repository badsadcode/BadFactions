namespace BadFactions;

/// <summary>The travel network: nodes and routes, with cached shortest paths (Dijkstra).</summary>
public sealed class Graph
{
    public readonly Dictionary<string, NodeDef> Nodes = [];
    readonly Dictionary<string, List<(string To, double Hours)>> adj = [];
    readonly Dictionary<string, (Dictionary<string, double> Dist, Dictionary<string, string> Prev)> cache = [];

    public Graph(IEnumerable<NodeDef> nodes, IEnumerable<EdgeDef> edges)
    {
        foreach (var n in nodes) { Nodes[n.Id] = n; adj[n.Id] = []; }
        foreach (var e in edges)
        {
            if (!Nodes.ContainsKey(e.A) || !Nodes.ContainsKey(e.B)) throw new ArgumentException($"edge {e.A}-{e.B}: unknown node");
            adj[e.A].Add((e.B, e.Hours));
            adj[e.B].Add((e.A, e.Hours));
        }
        // sorted neighbours keep every traversal deterministic (stable sort, like JavaScript's)
        foreach (var k in adj.Keys.ToList()) adj[k] = adj[k].OrderBy(x => x.To, StringComparer.Ordinal).ToList();
    }

    public double EdgeHours(string a, string b)
    {
        if (!adj.TryGetValue(a, out var list)) return double.PositiveInfinity;
        foreach (var e in list) if (e.To == b) return e.Hours;
        return double.PositiveInfinity;
    }

    (Dictionary<string, double> Dist, Dictionary<string, string> Prev) Tree(string from)
    {
        if (cache.TryGetValue(from, out var t)) return t;
        var dist = new Dictionary<string, double> { [from] = 0 };
        var prev = new Dictionary<string, string>();
        var done = new HashSet<string>();
        // small graphs: a linear-scan Dijkstra, ties broken by id, in insertion order (as the JS version)
        while (true)
        {
            string? u = null; var best = double.PositiveInfinity;
            foreach (var (k, d) in dist)
                if (!done.Contains(k) && (d < best || (d == best && u != null && Js.Less(k, u)))) { u = k; best = d; }
            if (u == null) break;
            done.Add(u);
            foreach (var e in adj.TryGetValue(u, out var l) ? l : [])
            {
                var nd = best + e.Hours;
                if (nd < (dist.TryGetValue(e.To, out var od) ? od : double.PositiveInfinity)) { dist[e.To] = nd; prev[e.To] = u; }
            }
        }
        t = (dist, prev);
        cache[from] = t;
        return t;
    }

    public double Hours(string a, string b) => Tree(a).Dist.TryGetValue(b, out var d) ? d : double.PositiveInfinity;

    public List<string> Path(string a, string b)
    {
        var (dist, prev) = Tree(a);
        if (!dist.ContainsKey(b)) return [];
        var output = new List<string> { b };
        while (output[0] != a) output.Insert(0, prev[output[0]]);
        return output;
    }
}
