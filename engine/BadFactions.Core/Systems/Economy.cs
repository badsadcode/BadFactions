namespace BadFactions.Systems;

/// <summary>
/// Daily economy: every settlement works, eats, rots, grows or starves.
///   produce:  workers × kind.produces (workers = population × workShare × morale factor)
///   forage:   if something essential ran out, workers scrounge for it
///   consume:  population × resource.perCapitaDaily
///   spoil, store (capped), then people: starving → morale falls and people die; fed → slow growth.
/// </summary>
public static class Economy
{
    public static void Run(Simulation sim)
    {
        var R = sim.Rules;
        foreach (var s in sim.State.Settlements.ToList())
        {
            sim.Kinds.TryGetValue(s.Kind, out var kind);
            var monstrous = sim.IsMonstrous(s.Faction);
            var workers = s.Population * R.WorkShare * (0.5 + s.Morale / 200);

            foreach (var (res, rate) in kind?.Produces ?? []) sim.AddStock(s, res, workers * rate);
            foreach (var (res, days) in s.Shortage.ToList()) if (days > 0) sim.AddStock(s, res, workers * R.ForageDaily);

            double starving = 0;
            foreach (var def in sim.Pack.Resources)
            {
                var need = sim.DailyNeed(s, def.Id);
                if (need > 0)
                {
                    var have = s.Get(def.Id);
                    if (have >= need)
                    {
                        s.Stock[def.Id] = have - need;
                        if (def.Essential == true) s.Shortage[def.Id] = 0;
                    }
                    else
                    {
                        s.Stock[def.Id] = 0;
                        if (def.Essential == true)
                        {
                            s.Shortage[def.Id] = (s.Shortage.TryGetValue(def.Id, out var d) ? d : 0) + 1;
                            starving = Math.Max(starving, s.Shortage[def.Id]);
                        }
                    }
                }
                if (Js.Truthy(def.SpoilDaily)) s.Stock[def.Id] = s.Get(def.Id) * (1 - def.SpoilDaily!.Value);
                if (Js.Truthy(kind?.StoragePerCapita)) s.Stock[def.Id] = Math.Min(s.Get(def.Id), Math.Max(20, s.Population * kind!.StoragePerCapita!.Value));
            }

            var housing = kind?.Housing ?? double.PositiveInfinity;
            if (starving > 0 && !monstrous)
            {
                s.Morale = Math.Max(0, s.Morale - 6 - 2 * starving);
                s.PopAcc -= s.Population * R.StarvationDaily * Math.Min(starving, 6);
                if (starving == 1 || starving % 5 == 0)
                    sim.Emit("famine", $"{s.Name} is running out of {Missing(sim, s)}.", new SimEvent { Settlement = s.Id, Factions = [s.Faction] });
            }
            else
            {
                // morale recovers toward 70; growth only when there is room and spirits are decent
                s.Morale += (70 - s.Morale) * 0.08;
                if (s.Population < housing && s.Morale > 40) s.PopAcc += s.Population * R.GrowthDaily;
            }

            // whole people only
            if (Math.Abs(s.PopAcc) >= 1)
            {
                var d = Math.Truncate(s.PopAcc);
                s.PopAcc -= d;
                s.Population = Math.Max(0, s.Population + d);
                if (d < 0 && sim.Faction(s.Faction) is { } f) f.Stats!.Deaths -= d;
            }
            var target = s.Population * R.FightShare * (kind?.Defense ?? 1);
            s.Defense += (target - s.Defense) * 0.1;

            if (s.Population <= 0) Abandon(sim, s.Id, "its last survivors are gone");
        }
    }

    static string Missing(Simulation sim, Settlement s)
    {
        var names = s.Shortage.Where(kv => kv.Value > 0).Select(kv => sim.Resources.TryGetValue(kv.Key, out var r) ? r.Name.ToLowerInvariant() : kv.Key).ToList();
        return names.Count > 0 ? string.Join(" and ", names) : "supplies";
    }

    /// <summary>remove a settlement; if that was the faction's last, the faction is gone</summary>
    public static void Abandon(Simulation sim, string id, string why)
    {
        var i = sim.State.Settlements.FindIndex(s => s.Id == id);
        if (i < 0) return;
        var s = sim.State.Settlements[i];
        sim.State.Settlements.RemoveAt(i);
        sim.Emit("settlement.abandoned", $"{s.Name} has been abandoned: {why}.", new SimEvent { Settlement = s.Id, Node = s.Node, Factions = [s.Faction] });
        CheckFaction(sim, s.Faction);
    }

    public static void CheckFaction(Simulation sim, string id)
    {
        var f = sim.Faction(id);
        if (f != null && f.IsAlive && sim.SettlementsOf(id).Count == 0)
        {
            f.Alive = false;
            sim.State.Groups = sim.State.Groups.Where(g => g.Faction != id).ToList();
            sim.Emit("faction.destroyed", $"{f.Name} is no more.", new SimEvent { Factions = [id] });
        }
    }
}
