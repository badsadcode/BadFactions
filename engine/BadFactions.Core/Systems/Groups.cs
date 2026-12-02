namespace BadFactions.Systems;

/// <summary>
/// Things that travel: caravans (trade), raids (war) and their trips home. Planning runs daily,
/// movement hourly. A group walks its path node to node; dangerous nodes may cost it people or cargo.
/// Games find groups in State.Groups and report fights through <see cref="ResolveGroup"/> and
/// <see cref="ResolveRaid"/>.
/// </summary>
public static class Groups
{
    // ───────────────────────────────────────────────────────── caravans

    public static void PlanCaravans(Simulation sim)
    {
        var R = sim.Rules;
        foreach (var s in sim.State.Settlements)
        {
            var f = sim.Faction(s.Faction);
            if (f == null || f.IsMonstrous) continue;
            if (sim.State.Groups.Any(g => g.Kind == "caravan" && g.From == s.Id)) continue; // one at a time
            var b = sim.Behaviour(f);
            // the hungrier the settlement, the more likely it sends traders
            var want = MostWanted(sim, s);
            var urgency = want != null ? 0.5 : 0;
            if (!sim.Rng.Chance(0.08 + b.Trade * 0.25 + urgency)) continue;

            Settlement? bestT = null; double bestScore = 0; string? bestRes = null;
            foreach (var t in sim.State.Settlements)
            {
                if (ReferenceEquals(t, s) || !sim.CanTrade(s.Faction, t.Faction)) continue;
                var h = sim.Graph.Hours(s.Node, t.Node);
                if (!double.IsFinite(h) || h > R.CaravanRangeHours) continue;
                double score = 0; string? res = null;
                if (want != null) { var sp = sim.Surplus(t, want); if (sp > 0) { score = sp * sim.Price(s, want); res = want; } }
                // otherwise: sell what we have the most of where it is worth more
                if (res == null)
                    foreach (var r in sim.Pack.Resources)
                    {
                        if (r.Id == sim.Pack.Currency) continue;
                        var gain = (sim.Price(t, r.Id) - sim.Price(s, r.Id)) * Math.Min(sim.Surplus(s, r.Id), 20);
                        if (gain > score) { score = gain; res = null; }
                    }
                score /= 1 + h / 12;
                if (score > 0 && (bestT == null || score > bestScore)) { bestT = t; bestScore = score; bestRes = res; }
            }
            if (bestT == null) continue;

            // pack goods to pay with: our surpluses, most valuable at the destination first
            var cargo = new Dictionary<string, double>();
            double value = 0;
            var budget = want != null && bestRes != null ? Math.Min(sim.Surplus(bestT, bestRes), 40) * sim.Price(bestT, bestRes) : 60;
            var offers = sim.Pack.Resources
                .Select(r => (Id: r.Id, Sp: sim.Surplus(s, r.Id), P: sim.Price(bestT, r.Id)))
                .Where(o => o.Sp > 0 && o.Id != bestRes)
                .ToList();
            // JavaScript's stable sort with (y.p - x.p) || (x.id < y.id ? -1 : 1)
            offers = StableByComparison(offers, (x, y) => { var d = y.P - x.P; if (d != 0 && !double.IsNaN(d)) return d > 0 ? 1 : -1; return Js.Less(x.Id, y.Id) ? -1 : 1; });
            foreach (var o in offers)
            {
                if (value >= budget) break;
                var n = Math.Min(o.Sp, Math.Ceiling((budget - value) / Math.Max(0.01, o.P)));
                if (n <= 0) continue;
                cargo[o.Id] = n; value += n * o.P; sim.AddStock(s, o.Id, -n);
            }
            if (value <= 0) continue;
            var order = bestRes != null ? new Dictionary<string, double> { [bestRes] = Math.Max(1, Math.Floor(value / sim.Price(bestT, bestRes))) } : new Dictionary<string, double>();
            var guards = Math.Max(1, Js.Round(Math.Min(s.Population * 0.06, 6)));
            var g2 = Depart(sim, "caravan", s, bestT, guards, cargo, order);
            if (g2 == null) { foreach (var (r, n) in cargo) sim.AddStock(s, r, n); continue; }
            f.Stats!.CaravansSent++;
            sim.Emit("caravan.depart", $"A {sim.Pack.Term("caravan").ToLowerInvariant()} leaves {s.Name} for {bestT.Name}.", new SimEvent { Settlement = s.Id, Group = g2.Id, Factions = [s.Faction, bestT.Faction] });
        }
    }

    /// <summary>a stable insertion sort with a comparer (List.Sort is not stable)</summary>
    static List<T> StableByComparison<T>(List<T> xs, Comparison<T> cmp)
    {
        var a = xs.ToList();
        for (var i = 1; i < a.Count; i++)
        {
            var x = a[i]; var j = i - 1;
            while (j >= 0 && cmp(a[j], x) > 0) { a[j + 1] = a[j]; j--; }
            a[j + 1] = x;
        }
        return a;
    }

    /// <summary>the essential resource this settlement is shortest of (in days), if under its reserve</summary>
    static string? MostWanted(Simulation sim, Settlement s)
    {
        string? best = null; var days = sim.Rules.ReserveDays;
        foreach (var r in sim.Pack.Resources)
        {
            var need = sim.DailyNeed(s, r.Id);
            if (!Js.Truthy(need)) continue;
            var d = s.Get(r.Id) / need;
            if (d < days) { days = d; best = r.Id; }
        }
        return best;
    }

    // ───────────────────────────────────────────────────────── raids

    public static void PlanRaids(Simulation sim)
    {
        var R = sim.Rules;
        foreach (var s in sim.State.Settlements)
        {
            var f = sim.Faction(s.Faction);
            if (f == null) continue;
            if (sim.State.Groups.Any(g => g.Kind == "raid" && g.From == s.Id)) continue;
            var b = sim.Behaviour(f);
            var hungry = s.Shortage.Values.Any(d => d > 0) ? 0.25 : 0;
            if (!sim.Rng.Chance(b.Aggression * 0.12 + hungry * b.Aggression)) continue;
            var fighters = Math.Floor(s.Population * R.FightShare * 0.6);
            if (fighters < 2) continue;

            Settlement? bestT = null; double bestScore = 0;
            foreach (var t in sim.State.Settlements)
            {
                if (t.Faction == s.Faction) continue;
                var enemy = sim.AtWar(s.Faction, t.Faction) || (hungry > 0 && b.Aggression > 0.6 && sim.Stance(s.Faction, t.Faction) == "hostile");
                if (!enemy) continue;
                if (sim.State.Hour - t.LastRaided < R.RaidCooldownHours) continue;
                var h = sim.Graph.Hours(s.Node, t.Node);
                if (!double.IsFinite(h) || h > R.RaidRangeHours) continue;
                double loot = 0;
                foreach (var (r, n) in t.Stock) loot += n * (sim.Resources.TryGetValue(r, out var rd) ? rd.BasePrice : 0);
                var odds = fighters / (fighters + t.Defense + 1);
                var score = (loot + 50) * odds * odds / (1 + h / 10);
                if (odds > 0.35 && (bestT == null || score > bestScore)) { bestT = t; bestScore = score; }
            }
            if (bestT == null) continue;
            var g = Depart(sim, "raid", s, bestT, fighters, []);
            if (g == null) continue;
            s.Defense = Math.Max(0, s.Defense - fighters * 0.5); // the war band leaves the walls thinner
            f.Stats!.RaidsLaunched++;
            sim.Emit("raid.depart", $"{f.Name} sends a {sim.Pack.Term("raid").ToLowerInvariant()} from {s.Name} toward {bestT.Name}.", new SimEvent { Settlement = s.Id, Group = g.Id, Factions = [s.Faction, bestT.Faction] });
        }
    }

    // ───────────────────────────────────────────────────────── movement

    static Group? Depart(Simulation sim, string kind, Settlement from, Settlement to, double strength, Dictionary<string, double> cargo, Dictionary<string, double>? order = null)
    {
        var path = sim.Graph.Path(from.Node, to.Node);
        if (path.Count < 1) return null;
        var g = new Group
        {
            Id = sim.NewId(kind[..1]), Kind = kind, Faction = from.Faction, From = from.Id, To = to.Id,
            Path = path, Leg = 0, Progress = 0, Strength = strength, Cargo = cargo, Order = order, Departed = sim.State.Hour,
        };
        sim.State.Groups.Add(g);
        return g;
    }

    /// <summary>where a group is right now: two node ids and how far along (0 … 1)</summary>
    public static (string A, string B, double T) Position(Group g) =>
        (g.Path[g.L], g.Path[Math.Min(g.L + 1, g.Path.Count - 1)], g.Progress);

    public static void MoveGroups(Simulation sim)
    {
        foreach (var g in sim.State.Groups.ToList())
        {
            if (g.WaitingSince is double since)
            {
                // a raid the game is playing out in detail; if nobody resolves it in time, the dice do
                if (sim.State.Hour - since >= sim.Rules.FocusTimeoutHours) ResolveRaid(sim, g.Id);
                continue;
            }
            if (g.L >= g.Path.Count - 1) { Arrive(sim, g); continue; }
            var hours = sim.Graph.EdgeHours(g.Path[g.L], g.Path[g.L + 1]);
            g.Progress += 1 / Math.Max(1, hours);
            if (g.Progress >= 1)
            {
                g.Leg++; g.Progress = 0;
                sim.Graph.Nodes.TryGetValue(g.Path[g.L], out var node);
                var danger = node?.Danger ?? 0;
                if (danger > 0 && sim.Rng.Chance(danger * sim.Rules.WildernessLoss * (g.Kind == "raid" ? 0.5 : 1) * 4))
                {
                    // the road takes its toll: a fight, a collapse, a wrong turn
                    var lost = Math.Max(1, Js.Round(g.Strength * sim.Rng.Range(0.2, 0.6)));
                    g.Strength -= lost;
                    foreach (var r in g.Cargo.Keys.ToList()) g.Cargo[r] = Math.Floor(g.Cargo[r] * sim.Rng.Range(0.4, 0.9));
                    if (g.Strength <= 0) { Lose(sim, g, $"on the road near {node?.Name ?? "nowhere"}"); continue; }
                }
                if (g.L >= g.Path.Count - 1) Arrive(sim, g);
            }
        }
    }

    static Settlement? Home(Simulation sim, Group g) => sim.Settlement(g.Returning == true ? g.To : g.From);

    static void Arrive(Simulation sim, Group g)
    {
        var dest = sim.Settlement(g.To);
        if (g.Returning == true || dest == null)
        {
            var h = sim.Settlement(g.From);
            if (g.Returning != true && h != null) { TurnAround(sim, g, h); return; }
            Finish(sim, g, h);
            return;
        }
        if (g.Kind == "caravan") { Trade(sim, g, dest); return; }
        if (g.Kind == "raid")
        {
            if (sim.IsFocused(dest.Node))
            {
                // the player is here: hand the fight to the game instead of rolling dice
                g.WaitingSince = sim.State.Hour;
                var att = sim.Faction(g.Faction);
                sim.Emit("raid.arrive", $"{att?.Name ?? "Raiders"} are attacking {dest.Name}!", new SimEvent { Settlement = dest.Id, Node = dest.Node, Group = g.Id, Factions = [g.Faction, dest.Faction], Data = new() { ["strength"] = g.Strength } });
                return;
            }
            Raid(sim, g, dest);
            return;
        }
        Finish(sim, g, dest);
    }

    /// <summary>what actually happened when a game played a raid out in detail</summary>
    public sealed record RaidOutcome(bool AttackersWon, double AttackersKilled, double DefendersKilled, string? PlayerSide = null);

    /// <summary>
    /// Resolve a raid waiting at a focused settlement: with an outcome, the game's version of events
    /// is applied; without one, the dice decide (as if nobody was watching).
    /// </summary>
    public static void ResolveRaid(Simulation sim, string groupId, RaidOutcome? outcome = null)
    {
        var g = sim.State.Groups.Find(x => x.Id == groupId);
        if (g == null) return;
        g.WaitingSince = null;
        var dest = sim.Settlement(g.To);
        if (dest == null) { TurnAround(sim, g, sim.Settlement(g.From)); return; }
        Raid(sim, g, dest, outcome);
    }

    static void TurnAround(Simulation sim, Group g, Settlement? toward)
    {
        if (toward == null) { Finish(sim, g, null); return; }
        var here = g.Path[g.L];
        g.Path = sim.Graph.Path(here, toward.Node);
        g.Leg = 0; g.Progress = 0; g.Returning = true;
        if (g.Path.Count <= 1) Finish(sim, g, toward);
    }

    static void Finish(Simulation sim, Group g, Settlement? at)
    {
        if (at != null && at.Faction == g.Faction)
        {
            foreach (var (r, n) in g.Cargo) sim.AddStock(at, r, n);
            if (g.Kind == "raid") at.Defense += g.Strength * 0.5;
        }
        sim.State.Groups = sim.State.Groups.Where(x => !ReferenceEquals(x, g)).ToList();
    }

    static void Lose(Simulation sim, Group g, string where)
    {
        var f = sim.Faction(g.Faction);
        if (f != null && g.Kind == "caravan") f.Stats!.CaravansLost++;
        var word = g.Kind == "caravan" ? sim.Pack.Term("caravan") : sim.Pack.Term("raid");
        sim.Emit("caravan.lost", $"A {word.ToLowerInvariant()} of {f?.Name ?? "?"} was lost {where}.", new SimEvent { Group = g.Id, Node = g.Path[g.L], Factions = [g.Faction], Data = new() { ["kind"] = g.Kind } });
        var h = Home(sim, g);
        if (h != null && g.Kind == "caravan") h.PopAcc -= 1; // the guards don't come home
        sim.State.Groups = sim.State.Groups.Where(x => !ReferenceEquals(x, g)).ToList();
    }

    // ───────────────────────────────────────────────────────── arrivals

    static void Trade(Simulation sim, Group g, Settlement dest)
    {
        if (!sim.CanTrade(g.Faction, dest.Faction))
        {
            // things changed while we walked: the gates stay shut (or worse)
            if (sim.AtWar(g.Faction, dest.Faction))
            {
                foreach (var (r, n) in g.Cargo) sim.AddStock(dest, r, n);
                sim.Incident(dest.Faction, g.Faction, -15, "seized a caravan");
                Lose(sim, g, $"at the gates of {dest.Name}, goods seized");
                return;
            }
            TurnAround(sim, g, sim.Settlement(g.From));
            return;
        }
        // sell everything we carry at the destination's prices, then buy the order with the proceeds
        double credit = 0;
        foreach (var (r, n) in g.Cargo.ToList()) { credit += n * sim.Price(dest, r); sim.AddStock(dest, r, n); }
        var back = new Dictionary<string, double>();
        foreach (var (r, n) in g.Order ?? [])
        {
            var p = sim.Price(dest, r);
            var k = Math.Min(n, Math.Min(sim.Surplus(dest, r), Math.Floor(credit / Math.Max(0.01, p))));
            if (k > 0) { back[r] = k; credit -= k * p; sim.AddStock(dest, r, -k); }
        }
        // spend what's left on the cheapest useful things the destination can spare
        foreach (var r in sim.Pack.Resources)
        {
            if (credit < 1) break;
            var p = sim.Price(dest, r.Id);
            var k = Math.Min(sim.Surplus(dest, r.Id), Math.Min(Math.Floor(credit / Math.Max(0.01, p)), 15));
            if (k > 0 && r.Id != sim.Pack.Currency) { back[r.Id] = (back.TryGetValue(r.Id, out var bv) ? bv : 0) + k; credit -= k * p; sim.AddStock(dest, r.Id, -k); }
        }
        if (credit >= 1 && !string.IsNullOrEmpty(sim.Pack.Currency)) back[sim.Pack.Currency] = (back.TryGetValue(sim.Pack.Currency, out var cv) ? cv : 0) + Math.Floor(credit);
        g.Cargo = back; g.Order = null;
        if (dest.Faction != g.Faction) sim.Incident(g.Faction, dest.Faction, 1, "trade");
        sim.Emit("caravan.arrive", $"A {sim.Pack.Term("caravan").ToLowerInvariant()} from {sim.Settlement(g.From)?.Name ?? "?"} traded at {dest.Name}.", new SimEvent { Settlement = dest.Id, Group = g.Id, Factions = [g.Faction, dest.Faction] });
        TurnAround(sim, g, sim.Settlement(g.From));
    }

    static void Raid(Simulation sim, Group g, Settlement dest, RaidOutcome? forced = null)
    {
        var R = sim.Rules;
        var att = sim.Faction(g.Faction); var def = sim.Faction(dest.Faction);
        var attack = g.Strength * sim.Rng.Range(0.7, 1.3);
        var defend = (dest.Defense + 1) * sim.Rng.Range(0.8, 1.25) * (0.7 + dest.Morale / 200);
        if (forced != null) { attack = forced.AttackersWon ? 2 : 1; defend = forced.AttackersWon ? 1 : 2; }
        dest.LastRaided = sim.State.Hour;
        if (def != null) def.Stats!.RaidsSuffered++;
        sim.Incident(dest.Faction, g.Faction, -20, "raided");

        if (attack > defend)
        {
            // raiders win: kill some defenders, carry off loot, maybe take the place
            var killed = forced != null ? forced.DefendersKilled : Math.Max(1, Js.Round(dest.Population * sim.Rng.Range(0.03, 0.12)));
            dest.Population = Math.Max(0, dest.Population - killed);
            if (def != null) def.Stats!.Deaths += killed;
            dest.Defense *= 0.5;
            dest.Morale = Math.Max(0, dest.Morale - 20);
            var loot = new Dictionary<string, double>();
            foreach (var (r, n) in dest.Stock.ToList())
            {
                var k = Math.Floor(n * R.LootShare);
                if (k > 0) { loot[r] = k; dest.Stock[r] = n - k; }
            }
            g.Cargo = loot;
            g.Strength = forced != null ? Math.Max(1, g.Strength - forced.AttackersKilled) : Math.Max(1, Js.Round(g.Strength * sim.Rng.Range(0.7, 0.95)));
            People.KillNotables(sim, dest, killed, $"when {att?.Name ?? "raiders"} broke into {dest.Name}");
            var expansion = att != null ? sim.Behaviour(att).Expansion : 0;
            var crushing = attack > defend * 2.5 && dest.Population < g.Strength * 3;
            if (crushing && att != null && sim.Rng.Chance(expansion))
            {
                var oldFaction = dest.Faction;
                dest.Faction = g.Faction;
                // the old leadership is dead or gone; the conquerors bring their own
                foreach (var p in dest.People) if (p.Alive && p.Role == 0) { p.Alive = false; p.Died = sim.State.Hour; p.Fate = $"deposed when {att.Name} took {dest.Name}"; }
                dest.People.Add(People.NewPerson(sim, dest, 0));
                dest.Defense = g.Strength;
                dest.Morale = 30;
                foreach (var (r, n) in g.Cargo) sim.AddStock(dest, r, n);
                sim.State.Groups = sim.State.Groups.Where(x => !ReferenceEquals(x, g)).ToList();
                sim.Emit("settlement.captured", $"{att.Name} has taken {dest.Name} from {def?.Name ?? "its owners"}!", new SimEvent { Settlement = dest.Id, Node = dest.Node, Factions = [g.Faction, oldFaction] });
                Economy.CheckFaction(sim, oldFaction);
                return;
            }
            sim.Emit("raid.result", $"{att?.Name ?? "Raiders"} raided {dest.Name}: {Js.Str(killed)} dead, supplies stolen.", new SimEvent { Settlement = dest.Id, Node = dest.Node, Group = g.Id, Factions = [g.Faction, dest.Faction], Data = new() { ["won"] = true, ["killed"] = killed } });
            if (dest.Population <= 0)
            {
                sim.State.Settlements = sim.State.Settlements.Where(x => !ReferenceEquals(x, dest)).ToList();
                sim.Emit("settlement.abandoned", $"{dest.Name} is a ruin now.", new SimEvent { Settlement = dest.Id, Node = dest.Node, Factions = [dest.Faction] });
                Economy.CheckFaction(sim, dest.Faction);
            }
        }
        else
        {
            var lost = forced != null ? forced.AttackersKilled : Math.Max(1, Js.Round(g.Strength * sim.Rng.Range(0.3, 0.7)));
            g.Strength -= lost;
            if (forced != null && Js.Truthy(forced.DefendersKilled))
            {
                dest.Population = Math.Max(0, dest.Population - forced.DefendersKilled);
                if (def != null) def.Stats!.Deaths += forced.DefendersKilled;
                People.KillNotables(sim, dest, forced.DefendersKilled, $"defending {dest.Name}");
            }
            dest.Defense = Math.Max(1, dest.Defense * 0.85);
            dest.Morale = Math.Min(100, dest.Morale + 5);
            if (att != null) att.Stats!.Deaths += lost;
            var helped = forced?.PlayerSide == "defenders" ? ", with a stranger fighting at the gate" : "";
            sim.Emit("raid.result", $"{dest.Name} drove off {att?.Name ?? "raiders"} ({Js.Str(lost)} attackers fell){helped}.", new SimEvent { Settlement = dest.Id, Node = dest.Node, Group = g.Id, Factions = [g.Faction, dest.Faction], Data = new() { ["won"] = false, ["killed"] = lost, ["player"] = forced?.PlayerSide } });
            if (g.Strength <= 0) { sim.State.Groups = sim.State.Groups.Where(x => !ReferenceEquals(x, g)).ToList(); return; }
        }
        TurnAround(sim, g, sim.Settlement(g.From));
    }

    /// <summary>the game resolved an encounter with a group itself (ambush, escort…): the world remembers</summary>
    public static void ResolveGroup(Simulation sim, string groupId, double killed, Dictionary<string, double>? lootTaken = null, bool destroyed = false, bool byPlayer = false)
    {
        var g = sim.State.Groups.Find(x => x.Id == groupId);
        if (g == null) return;
        g.Strength = Math.Max(0, g.Strength - killed);
        foreach (var (r, n) in lootTaken ?? []) g.Cargo[r] = Math.Max(0, (g.Cargo.TryGetValue(r, out var c) ? c : 0) - n);
        if (sim.Faction(g.Faction) is { } f) f.Stats!.Deaths += killed;
        if (destroyed || g.Strength <= 0) Lose(sim, g, byPlayer ? "to an ambush" : "in a fight");
    }
}
