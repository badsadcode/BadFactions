namespace BadFactions.Systems;

/// <summary>
/// The player as seen by the factions: reputation, deeds and trading. A deed against one faction
/// ripples outward: its friends think less of you, its enemies more. Reputation drifts back to the
/// starting attitude over time.
/// </summary>
public static class Player
{
    public static string Standing(double rep) =>
        rep <= -60 ? "hated" : rep <= -25 ? "hostile" : rep < -5 ? "wary" : rep < 15 ? "neutral" : rep < 45 ? "friendly" : rep < 80 ? "trusted" : "family";

    /// <summary>will they shoot the player on sight?</summary>
    public static bool HostileToPlayer(Simulation sim, string faction)
    {
        var f = sim.Faction(faction);
        return f != null && (f.IsMonstrous || f.Rep <= -25);
    }

    /// <summary>
    /// The player did something. `amount` is the direct change for `faction`; `tag` (theft, murder,
    /// charity, trade…) lets traits weigh it.
    /// </summary>
    public static void Deed(Simulation sim, string faction, double amount, string reason, string? tag = null)
    {
        var f = sim.Faction(faction);
        if (f == null || f.IsMonstrous) return;
        double Weigh(string fid, double a)
        {
            var ff = sim.Faction(fid)!;
            double m = 1;
            if (!string.IsNullOrEmpty(tag))
                foreach (var t in ff.Traits)
                    m *= sim.Traits.TryGetValue(t, out var td) && td.DeedWeights != null && td.DeedWeights.TryGetValue(tag, out var w) ? w : 1;
            return a * m;
        }
        var direct = Weigh(faction, amount);
        Change(sim, faction, direct, reason);
        // the people of that faction take it personally (and remember)
        foreach (var s in sim.SettlementsOf(faction))
            foreach (var p in s.People)
            {
                if (!p.Alive) continue;
                p.LikesPlayer = Math.Max(-100, Math.Min(100, p.LikesPlayer + direct * 0.6));
                if (Math.Abs(direct) >= 5) { p.Memory.Add($"the stranger {reason}"); if (p.Memory.Count > 6) p.Memory.RemoveAt(0); }
            }
        foreach (var o in sim.State.Factions)
        {
            if (o.Id == faction || o.IsMonstrous || !o.IsAlive) continue;
            var opinion = sim.Relation(o.Id, faction);
            var ripple = Weigh(o.Id, amount) * sim.Rules.RepSpillover * (opinion / 100);
            if (Math.Abs(ripple) >= 0.5) Change(sim, o.Id, ripple, $"{reason} ({f.Name})");
        }
    }

    static void Change(Simulation sim, string faction, double amount, string reason)
    {
        var f = sim.Faction(faction)!;
        var before = f.Rep;
        f.Rep = Math.Max(-100, Math.Min(100, f.Rep + amount));
        sim.State.Incidents.Add(new Incident { Hour = sim.State.Hour, Actor = "player", Target = faction, Amount = amount, Reason = reason });
        if (Standing(before) != Standing(f.Rep))
            sim.Emit("player.rep", $"{f.Name} now consider you {Standing(f.Rep)}.", new SimEvent { Factions = [faction], Data = new() { ["from"] = before, ["to"] = f.Rep } });
    }

    public static void DriftRep(Simulation sim)
    {
        foreach (var f in sim.State.Factions)
        {
            if (f.IsMonstrous) continue;
            var d = (f.StartRep ?? 0) - f.Rep;
            if (Math.Abs(d) > 0.01) f.Rep += Math.Sign(d) * Math.Min(Math.Abs(d), sim.Rules.RepForgiveDaily);
        }
    }

    /// <summary>
    /// The player (and company) attacked a settlement and killed `killed` of its fighters: it loses
    /// people, defences and heart. If nobody is left, the place is cleared, its enemies are grateful,
    /// and the world remembers.
    /// </summary>
    public static void Assault(Simulation sim, string settlementId, double killed)
    {
        var s = sim.Settlement(settlementId);
        if (s == null) return;
        s.Population = Math.Max(0, s.Population - killed * 2);
        s.Defense = Math.Max(0, s.Defense - killed * 2);
        s.Morale = Math.Max(0, s.Morale - 20);
        s.LastRaided = sim.State.Hour;
        if (s.Population > 0) return;
        var owner = s.Faction;
        sim.State.Settlements = sim.State.Settlements.Where(x => !ReferenceEquals(x, s)).ToList();
        sim.Emit("settlement.abandoned", $"{s.Name} has been cleared out.", new SimEvent { Settlement = s.Id, Node = s.Node, Factions = [owner], Data = new() { ["byPlayer"] = true } });
        foreach (var f in sim.State.Factions.ToList())
            if (!f.IsMonstrous && sim.AtWar(f.Id, owner)) Deed(sim, f.Id, 10, $"cleared {s.Name}");
        Economy.CheckFaction(sim, owner);
    }

    /// <summary>price per unit the player pays (buy) or gets (sell); friends get better deals</summary>
    public static double Price(Simulation sim, Settlement s, string res, string side)
    {
        var rep = sim.Faction(s.Faction)?.Rep ?? 0;
        var b = sim.Price(s, res);
        var repF = 1 - Math.Max(-0.4, Math.Min(0.25, rep / 300));
        return side == "buy" ? b * 1.15 * repF : b * 0.8 / repF;
    }

    public static bool CanTrade(Simulation sim, Settlement s)
    {
        var f = sim.Faction(s.Faction);
        return f != null && !f.IsMonstrous && f.Rep > -25;
    }

    public sealed record TradeResult(double Cost, string? Error = null);

    /// <summary>barter: buy and sell several goods at once, currency balances it</summary>
    public static TradeResult Trade(Simulation sim, string settlementId, Dictionary<string, double> buy, Dictionary<string, double> sell, double playerCurrency, bool commit = true)
    {
        var s = sim.Settlement(settlementId);
        if (s == null) return new(0, "no such place");
        if (!CanTrade(sim, s)) return new(0, "they will not trade with you");
        double cost = 0;
        foreach (var (r, n) in buy)
        {
            if (n <= 0) continue;
            var available = r == sim.Pack.Currency ? 0 : Math.Floor(s.Get(r));
            if (n > available) return new(0, $"they only have {Js.Str(available)} {(sim.Resources.TryGetValue(r, out var rd) ? rd.Name : r)}");
            cost += n * Price(sim, s, r, "buy");
        }
        foreach (var (r, n) in sell) if (n > 0) cost -= n * Price(sim, s, r, "sell");
        cost = Js.Round(cost);
        if (cost > playerCurrency) return new(cost, "you cannot afford that");
        if (cost < 0 && -cost > s.Get(sim.Pack.Currency)) return new(cost, "they cannot pay that much");
        if (commit)
        {
            foreach (var (r, n) in buy) sim.AddStock(s, r, -n);
            foreach (var (r, n) in sell) sim.AddStock(s, r, n);
            sim.AddStock(s, sim.Pack.Currency, cost);
            var volume = Math.Abs(cost) + sell.Values.Sum();
            if (volume > 0) Deed(sim, s.Faction, Math.Min(3, volume / 40), "traded", "trade");
            sim.Emit("player.trade", $"You traded at {s.Name}.", new SimEvent { Settlement = s.Id, Factions = [s.Faction], Data = new() { ["buy"] = buy, ["sell"] = sell, ["cost"] = cost } });
        }
        return new(cost);
    }
}
