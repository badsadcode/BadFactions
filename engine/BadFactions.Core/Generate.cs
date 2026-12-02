namespace BadFactions;

/// <summary>
/// A procedural starting world for any pack: scatter places, connect them with routes, found factions
/// from the pack's templates and give each a few settlements. Same seed, same world as the web version.
/// </summary>
public static class Generate
{
    public sealed class Options
    {
        /// <summary>a number or text; numbers are written the JavaScript way ("3", not "3.0")</summary>
        public string Seed = "1";
        public bool SeedIsNumber = true;
        public int Places = 30;
        public int Factions = 5;
        public bool Monsters = true;
        /// <summary>world is Size × Size km; routes take ~15 min per km</summary>
        public double Size = 100;
    }

    public static Scenario Scenario(ThemePack pack, Options? opts = null)
    {
        opts ??= new Options();
        var seed = opts.Seed;
        var rng = new Rng($"{pack.Id}:{seed}");
        var size = opts.Size;
        var names = rng.Shuffle((pack.PlaceNames ?? []).ToList());

        // places: best-candidate sampling gives an even but organic spread
        var nodes = new List<NodeDef>();
        for (var i = 0; i < opts.Places; i++)
        {
            double bx = 0, by = 0, bd = -1;
            for (var k = 0; k < 12; k++)
            {
                var x = rng.Range(5, size - 5); var y = rng.Range(5, size - 5);
                var d = double.PositiveInfinity;
                foreach (var n in nodes) d = Math.Min(d, Js.Hypot(n.X - x, n.Y - y));
                if (d > bd) { bx = x; by = y; bd = d; }
            }
            nodes.Add(new NodeDef { Id = $"n{i}", Name = i < names.Count ? names[i] : $"Place {i + 1}", X = R2(bx), Y = R2(by), Danger = R2(rng.Next() * 0.6) });
        }

        // routes: each place to its 3 nearest, then join any separate islands
        var edges = new List<EdgeDef>();
        var has = new HashSet<string>();
        void Add(NodeDef a, NodeDef b)
        {
            var k = Js.Less(a.Id, b.Id) ? $"{a.Id}|{b.Id}" : $"{b.Id}|{a.Id}";
            if (has.Contains(k) || ReferenceEquals(a, b)) return;
            has.Add(k);
            edges.Add(new EdgeDef { A = a.Id, B = b.Id, Hours = Math.Max(1, Js.Round(Js.Hypot(a.X - b.X, a.Y - b.Y) / 4 * rng.Range(1, 1.5))) });
        }
        foreach (var a in nodes)
            foreach (var b in nodes.OrderBy(p => Dist(a, p)).Skip(1).Take(3).ToList()) Add(a, b);
        var comp = new Dictionary<string, int>();
        for (var i = 0; i < nodes.Count; i++) comp[nodes[i].Id] = i;
        void Merge(string a, string b)
        {
            int x = comp[a], y = comp[b];
            if (x != y) foreach (var k in comp.Keys.ToList()) if (comp[k] == y) comp[k] = x;
        }
        foreach (var e in edges) Merge(e.A, e.B);
        while (comp.Values.Distinct().Count() > 1)
        {
            NodeDef? ba = null, bb = null; var bd = double.PositiveInfinity;
            foreach (var a in nodes) foreach (var b in nodes)
                if (comp[a.Id] != comp[b.Id] && Dist(a, b) < bd) { bd = Dist(a, b); ba = a; bb = b; }
            Add(ba!, bb!); Merge(ba!.Id, bb!.Id);
        }

        // factions
        var templates = pack.FactionTemplates ?? [];
        var normal = templates.Where(t => !t.Traits.Any(ts => ts.Contains("monstrous"))).ToList();
        var monster = templates.FirstOrDefault(t => t.Traits.Any(ts => ts.Contains("monstrous")));
        var factions = new List<Faction>();
        var settlements = new List<Settlement>();
        var free = rng.Shuffle(nodes.ToList());
        var nF = opts.Factions;
        var usedNames = new HashSet<string>();
        var usedColors = new HashSet<string>();
        for (var i = 0; i < nF + (opts.Monsters && monster != null ? 1 : 0); i++)
        {
            var isMonster = i >= nF;
            var pool = normal.Count > 0 ? normal : templates;
            FactionTemplate? t;
            if (isMonster) t = monster!;
            else if (pool.Count > 0) t = rng.Pick(pool);
            else { rng.Next(); t = null; } // the web version still draws a number here
            if (t == null) break;
            var name = "";
            for (var tries = 0; tries < 10 && (name == "" || usedNames.Contains(name)); tries++)
            {
                var pattern = rng.Pick(t.Names);
                var adj = rng.Pick(t.Adjectives ?? [""]);
                var noun = rng.Pick(t.Nouns ?? [""]);
                name = ReplaceFirst(ReplaceFirst(pattern, "{adj}", adj), "{noun}", noun).Trim();
            }
            usedNames.Add(name);
            var id = $"f{i}";
            var traits = rng.Pick(t.Traits);
            var color = PickColor(t.Colors, usedColors, i);
            var emblem = rng.Pick(t.Emblems);
            var aggression = R2(rng.Range(0.1, 0.7)); var trade = R2(rng.Range(0.2, 0.9)); var expansion = R2(rng.Range(0.1, 0.6));
            var playerRep = isMonster ? -100 : Js.Round(rng.Range(-15, 15));
            var wealth = Js.Round(rng.Range(50, 300));
            factions.Add(new Faction
            {
                Id = id, Name = name, Traits = traits.ToList(), Color = color, Emblem = emblem, Monstrous = isMonster ? true : null,
                Behaviour = new Behaviour { Aggression = aggression, Trade = trade, Expansion = expansion }, PlayerRep = playerRep, Wealth = wealth,
            });
            // a home and a couple of outposts near it
            if (free.Count == 0) break;
            var home = free[0]; free.RemoveAt(0);
            var take = rng.Int(1, 3);
            var near = free.Where(n => Dist(n, home) < size * 0.35).Take(take).ToList();
            var all = new List<NodeDef> { home };
            all.AddRange(near);
            for (var k = 0; k < all.Count; k++)
            {
                var n = all[k];
                var fi = free.IndexOf(n);
                if (fi >= 0) free.RemoveAt(fi); else if (free.Count > 0) free.RemoveAt(free.Count - 1); // JS splice(-1, 1) on a missing node
                var kind = rng.Pick(t.SettlementKinds);
                var pop = Js.Round((k == 0 ? rng.Range(40, 120) : rng.Range(10, 45)) * (isMonster ? 1.5 : 1));
                settlements.Add(new Settlement { Id = $"s{settlements.Count}", Name = n.Name, Faction = id, Node = n.Id, Kind = kind, Population = pop, Stock = StarterStock(pack, pop, rng) });
            }
        }
        return new Scenario
        {
            Id = $"{pack.Id}-gen-{seed}", Name = $"{pack.Name}: generated ({seed})", Pack = pack.Id,
            Seed = opts.SeedIsNumber && double.TryParse(seed, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var sn) ? BadFactions.Scenario.SeedOf(sn) : BadFactions.Scenario.SeedOf(seed),
            Nodes = nodes, Edges = edges, Factions = factions, Settlements = settlements,
        };
    }

    /// <summary>about a week and a half of everything people eat, plus a little of the rest</summary>
    public static Dictionary<string, double> StarterStock(ThemePack pack, double pop, Rng rng)
    {
        var stock = new Dictionary<string, double>();
        foreach (var r in pack.Resources)
        {
            var daily = (r.PerCapitaDaily ?? 0) * pop;
            stock[r.Id] = Js.Round(daily > 0 ? daily * rng.Range(6, 14) : pop * rng.Range(0.2, 1.2));
        }
        stock[pack.Currency] = Js.Round(pop * rng.Range(2, 6));
        return stock;
    }

    static string PickColor(List<string> colors, HashSet<string> used, int i)
    {
        var c = colors.FirstOrDefault(x => !used.Contains(x));
        if (c == null)
        {
            double h = i * 137.508 % 360, s = 0.45, l = 0.5;
            int F(double n) { var k = (n + h / 30) % 12; var a = s * Math.Min(l, 1 - l); return (int)Js.Round(255 * (l - a * Math.Max(-1, Math.Min(Math.Min(k - 3, 9 - k), 1)))); }
            c = "#" + string.Concat(new[] { F(0), F(8), F(4) }.Select(v => v.ToString("x2")));
        }
        used.Add(c);
        return c;
    }

    static string ReplaceFirst(string s, string find, string with)
    {
        var i = s.IndexOf(find, StringComparison.Ordinal);
        return i < 0 ? s : s[..i] + with + s[(i + find.Length)..];
    }

    static double Dist(NodeDef a, NodeDef b) => Js.Hypot(a.X - b.X, a.Y - b.Y);
    static double R2(double x) => Js.Round(x * 100) / 100;
}
