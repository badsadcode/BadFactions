namespace BadFactions.Systems;

/// <summary>
/// Daily diplomacy. Each pair's opinion (-100 … 100) drifts toward
///   baseline(traits) + memory(incidents) + shared enemies − border friction,
/// and the stance follows the opinion with hysteresis. War also needs someone willing to fight.
/// </summary>
public static class Diplomacy
{
    static readonly string[] Order = ["war", "hostile", "neutral", "trade", "alliance"];

    public static void Run(Simulation sim)
    {
        var fs = sim.State.Factions.Where(f => f.IsAlive).ToList();
        for (var i = 0; i < fs.Count; i++) for (var j = i + 1; j < fs.Count; j++)
        {
            var a = fs[i]; var b = fs[j];
            var k = SimState.RelKey(a.Id, b.Id);
            var target = sim.Baseline(a, b) + sim.Memory(a.Id, b.Id);
            foreach (var c in fs)
            {
                if (ReferenceEquals(c, a) || ReferenceEquals(c, b)) continue;
                if (sim.Stance(a.Id, c.Id) == "war" && sim.Stance(b.Id, c.Id) == "war") target += 8;
            }
            target -= Friction(sim, a.Id, b.Id);
            target = Math.Max(-100, Math.Min(100, target));
            var cur = sim.State.Relations.TryGetValue(k, out var v) ? v : 0;
            var noise = (sim.Rng.Next() - 0.5) * 2;
            sim.State.Relations[k] = Math.Max(-100, Math.Min(100, cur + (target - cur) * sim.Rules.RelationDrift + noise));

            var before = sim.State.Stances.TryGetValue(k, out var st) ? st : "neutral";
            var after = StanceFor(sim, k, before);
            if (after != before)
            {
                sim.State.Stances[k] = after;
                sim.Emit("stance", StanceText(a.Name, b.Name, before, after), new SimEvent { Factions = [a.Id, b.Id], Data = new() { ["from"] = before, ["to"] = after } });
            }
        }
    }

    /// <summary>border pressure between two factions, from how close their settlements sit</summary>
    static double Friction(Simulation sim, string a, string b)
    {
        var R = sim.Rules;
        double close = 0;
        foreach (var s in sim.SettlementsOf(a)) foreach (var t in sim.SettlementsOf(b))
        {
            var h = sim.Graph.Hours(s.Node, t.Node);
            if (h <= R.FrictionHours) close += 1 - h / (R.FrictionHours + 1);
        }
        if (!Js.Truthy(close)) return 0;
        var pushy = 0.5 + sim.Behaviour(sim.Faction(a)!).Expansion + sim.Behaviour(sim.Faction(b)!).Expansion;
        return Math.Min(60, close * R.FrictionDaily * pushy * 20);
    }

    /// <summary>the stance a relation value implies, given the current one (hysteresis)</summary>
    public static string StanceFor(Simulation sim, string key, string current, bool initial = false)
    {
        var v = sim.State.Relations.TryGetValue(key, out var x) ? x : 0;
        var R = sim.Rules;
        var parts = key.Split('|');
        var fa = sim.Faction(parts[0]); var fb = sim.Faction(parts[1]);
        if ((fa?.IsMonstrous ?? false) || (fb?.IsMonstrous ?? false)) return "war";
        bool Pick(double enter, double leave, bool above, bool held) => above ? v >= (held && !initial ? leave : enter) : v <= (held && !initial ? leave : enter);
        var warlike = fa != null && fb != null ? Math.Max(sim.Behaviour(fa).Aggression, sim.Behaviour(fb).Aggression) > 0.3 : true;
        if (warlike && Pick(R.WarAt[0], R.WarAt[1], false, current == "war")) return "war";
        if (Pick(R.HostileAt[0], R.HostileAt[1], false, current == "hostile" || current == "war")) return "hostile";
        if (Pick(R.AllianceAt[0], R.AllianceAt[1], true, current == "alliance")) return "alliance";
        if (Pick(R.TradeAt[0], R.TradeAt[1], true, current == "trade" || current == "alliance")) return "trade";
        return "neutral";
    }

    static string StanceText(string a, string b, string from, string to)
    {
        var up = Array.IndexOf(Order, to) > Array.IndexOf(Order, from);
        return to switch
        {
            "war" => $"{a} and {b} are now at war.",
            "hostile" => up ? $"{a} and {b} have stopped shooting, for now." : $"{a} and {b} are at each other's throats.",
            "neutral" => up ? $"{a} and {b} have cooled off." : $"{a} and {b} have stopped trading.",
            "trade" => up ? $"{a} and {b} have opened trade." : $"The alliance between {a} and {b} has cooled to plain trade.",
            _ => $"{a} and {b} are now allies.",
        };
    }
}
