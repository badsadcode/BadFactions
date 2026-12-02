namespace BadFactions.Systems;

/// <summary>Random events from the pack. Each settlement rolls once a day; effects are plain data.</summary>
public static class Events
{
    public static void Run(Simulation sim)
    {
        foreach (var s in sim.State.Settlements.ToList())
        {
            if (!sim.Rng.Chance(sim.Rules.EventChanceDaily)) continue;
            var f = sim.Faction(s.Faction);
            var tags = new HashSet<string> { s.Kind };
            foreach (var t in f?.Traits ?? []) tags.Add(t);
            if (f?.IsMonstrous ?? false) tags.Add("monstrous");
            var pool = sim.Pack.Events.Where(e => e.Requires == null || e.Requires.Any(tags.Contains)).ToList();
            var ev = sim.Rng.Weighted(pool, e => e.Weight);
            if (ev != null) Apply(sim, s, ev);
        }
    }

    public static void Apply(Simulation sim, Settlement s, EventDef ev)
    {
        foreach (var fx in ev.Effects)
        {
            switch (fx.Type)
            {
                case "stock": sim.AddStock(s, fx.Resource!, fx.Amount); break;
                case "stockPct": sim.AddStock(s, fx.Resource!, s.Get(fx.Resource!) * fx.Pct); break;
                case "population": s.PopAcc += s.Population * fx.Pct; break;
                case "morale": s.Morale = Math.Max(0, Math.Min(100, s.Morale + fx.Amount)); break;
                case "defense": s.Defense = Math.Max(0, s.Defense + fx.Amount); break;
            }
        }
        var text = ev.Text.Replace("{settlement}", s.Name).Replace("{faction}", sim.Faction(s.Faction)?.Name ?? "");
        sim.Emit("event", text, new SimEvent { Settlement = s.Id, Node = s.Node, Factions = [s.Faction], Data = new() { ["event"] = ev.Id } });
    }
}
