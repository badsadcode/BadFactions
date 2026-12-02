using BadFactions.Systems;

namespace BadFactions;

/// <summary>
/// Level of detail, the local layer. Far from the player a settlement is numbers; near the player the
/// game asks for a LocalArea and gets individuals with names, jobs and a daily routine. Positions are
/// metres from the node centre (+x east, +y south). Drop the area when the player leaves: the
/// simulation is the source of truth, and the same people (ids, names, seeds) come back next visit.
/// </summary>
public sealed class LocalArea
{
    public sealed class Npc
    {
        public string Id = "";
        public string Name = "";
        public string Faction = "";
        /// <summary>leader | notable | worker | guard | trader | child | elder | visitor | raider | monster</summary>
        public string Role = "";
        public string? Person;
        public string? Title;
        public string? Group;
        public double X, Y, Tx, Ty;
        public string Activity = "";
        public double Seed;
        public double Slot = -1;
    }

    public sealed class Spots
    {
        public List<(double X, double Y)> Homes = [], Work = [], Posts = [], Stalls = [];
        public (double X, double Y) Hearth = (0, 0), Gate;
    }

    public readonly string Node;
    public readonly double Radius;
    public readonly Spots Plan;
    public List<Npc> Npcs = [];
    readonly Simulation sim;
    readonly int maxPeople;
    double lastHour = -1;
    double minuteOfHour;

    public LocalArea(Simulation sim, string node, int maxPeople = 28, double radius = 80)
    {
        this.sim = sim; Node = node; Radius = radius; this.maxPeople = maxPeople;
        Plan = Layout(node, radius, Settlement()?.Kind);
        Sync();
        foreach (var n in Npcs) { Decide(n, true); n.X = n.Tx; n.Y = n.Ty; }
    }

    public Settlement? Settlement() => sim.SettlementsAt(Node).FirstOrDefault();

    /// <summary>reconcile the cast with the simulation: births, deaths, new leaders, arriving groups</summary>
    public void Sync()
    {
        var s = Settlement();
        var want = new Dictionary<string, Npc>();
        if (s != null)
        {
            var monstrous = sim.IsMonstrous(s.Faction);
            var people = monstrous ? [] : s.People.Where(p => p.Alive).ToList();
            var n = Math.Min(maxPeople, Math.Max(people.Count, s.Population));
            foreach (var p in people)
                want[p.Id] = Keep(p.Id) ?? Spawn(new Npc { Id = p.Id, Name = p.Name, Faction = s.Faction, Role = p.Role == 0 ? "leader" : "notable", Person = p.Id, Title = p.Title, Seed = p.Seed });
            var guards = Js.Round(n * sim.Rules.FightShare);
            var trader = sim.Kinds.TryGetValue(s.Kind, out var k) && k.Id == "market" ? 3 : 0;
            for (var i = 0; want.Count < n; i++)
            {
                var id = $"{s.Id}:{i}";
                var rng = new Rng(id);
                var role = monstrous ? "monster" : i < guards ? "guard" : i < guards + trader ? "trader" : i % 7 == 3 ? "child" : i % 9 == 5 ? "elder" : "worker";
                if (Keep(id) is { } kept) { want[id] = kept; continue; }
                var name = monstrous ? "Infected" : People.PersonName(sim, rng);
                want[id] = Spawn(new Npc { Id = id, Name = name, Faction = s.Faction, Role = role, Seed = rng.Int(1, 1_000_000_000) });
            }
        }
        foreach (var g in sim.State.Groups)
        {
            if (!GroupHere(g)) continue;
            var k = Math.Min(8, Math.Max(1, Js.Round(g.Strength)));
            for (var i = 0; i < k; i++)
            {
                var id = $"{g.Id}:{i}";
                if (Keep(id) is { } kept) { want[id] = kept; continue; }
                var rng = new Rng(id);
                var name = sim.IsMonstrous(g.Faction) ? "Infected" : People.PersonName(sim, rng);
                want[id] = Spawn(new Npc { Id = id, Name = name, Faction = g.Faction, Role = g.Kind == "raid" ? "raider" : "visitor", Group = g.Id, Seed = rng.Int(1, 1_000_000_000) }, true);
            }
        }
        Npcs = want.Values.ToList();
    }

    bool GroupHere(Group g)
    {
        var at = g.Path[g.L] == Node && g.Progress == 0;
        var coming = g.L + 1 < g.Path.Count && g.Path[g.L + 1] == Node && g.Progress > 0.75;
        return at || coming || (g.WaitingSince != null && sim.Settlement(g.To)?.Node == Node);
    }

    Npc? Keep(string id) => Npcs.Find(n => n.Id == id);

    Npc Spawn(Npc n, bool atGate = false)
    {
        n.X = atGate ? Plan.Gate.X : 0; n.Y = atGate ? Plan.Gate.Y : 0;
        if (atGate) { var r = new Rng(n.Id); n.X += r.Range(-15, 15); n.Y += r.Range(0, 20); }
        return n;
    }

    /// <summary>advance the local scene by game minutes; the cast re-syncs whenever the hour changes</summary>
    public void Update(double minutes, double minuteOfHour = 0)
    {
        this.minuteOfHour = minuteOfHour;
        if (sim.Hour != lastHour) { lastHour = sim.Hour; Sync(); }
        foreach (var n in Npcs)
        {
            Decide(n);
            double dx = n.Tx - n.X, dy = n.Ty - n.Y, d = Js.Hypot(dx, dy);
            var speed = (n.Role == "raider" ? 3 : n.Role == "monster" ? 0.8 : 1.3) * 60 * minutes; // m per game minute
            if (d <= speed) { n.X = n.Tx; n.Y = n.Ty; } else { n.X += dx / d * speed; n.Y += dy / d * speed; }
        }
    }

    /// <summary>choose what someone is doing for the current half hour</summary>
    void Decide(Npc n, bool force = false)
    {
        var hour = sim.Hour % 24;
        var raid = sim.State.Groups.Find(g => g.WaitingSince != null && sim.Settlement(g.To)?.Node == Node);
        var slot = (sim.Hour * 2 + (minuteOfHour >= 30 ? 1 : 0)) * 2 + (raid != null ? 1 : 0);
        if (!force && slot == n.Slot) return;
        n.Slot = slot;
        var r = new Rng($"{n.Id}:{Js.Str(slot)}");
        var S = Plan;
        (double, double) Near((double X, double Y) p, double j = 6) { var x = p.X + r.Range(-j, j); var y = p.Y + r.Range(-j, j); return (x, y); }
        var home = S.Homes[HashIndex(n.Id, S.Homes.Count)];
        void Go((double X, double Y) p, string activity) { n.Tx = p.X; n.Ty = p.Y; n.Activity = activity; }
        var work = sim.Kinds.TryGetValue(Settlement()?.Kind ?? "", out var kd) && kd.Work != null ? kd.Work : "working";

        if (n.Role == "monster") { Go(Near((0, 0), Radius * 0.8), r.Pick(new[] { "shambling", "standing still", "gnawing on something", "swaying" })); return; }
        if (n.Role == "raider") { Go(raid != null ? Near(S.Posts[HashIndex(n.Id, S.Posts.Count)], 12) : Near(S.Gate, 10), raid != null ? "attacking" : "looking around"); return; }
        if (n.Role == "visitor") { Go(Near(S.Stalls.Count > 0 ? r.Pick(S.Stalls) : S.Hearth, 8), r.Pick(new[] { "haggling", "unloading crates", "resting the mules", "trading gossip" })); return; }
        if (raid != null)
        {
            if (n.Role is "guard" or "leader") Go(Near(S.Posts[HashIndex(n.Id, S.Posts.Count)], 3), "defending the wall");
            else Go(Near(home, 2), "hiding");
            return;
        }
        var night = hour >= 22 || hour < 6;
        var meal = hour == 7 || hour == 12 || hour == 18;
        if (n.Role == "guard")
        {
            var onShift = (HashIndex(n.Id, 2) == 0) == (hour >= 6 && hour < 18);
            if (onShift) { Go(Near(S.Posts[HashIndex(n.Id + Js.Str(slot), S.Posts.Count)], 3), r.Chance(0.3) ? "patrolling" : "on watch"); return; }
            if (night) Go(Near(home, 1), "sleeping"); else Go(Near(S.Hearth, 10), meal ? "eating" : "cleaning a rifle");
            return;
        }
        if (night) { Go(Near(home, 1), "sleeping"); return; }
        if (meal) { Go(Near(S.Hearth, 10), "eating"); return; }
        if (hour >= 19) { Go(Near(S.Hearth, 12), r.Pick(new[] { "chatting by the fire", "telling stories", "arguing about politics", "sharing a bottle" })); return; }
        switch (n.Role)
        {
            case "leader": Go(Near(r.Chance(0.5) ? S.Hearth : r.Pick(S.Posts), 6), r.Pick(new[] { "giving orders", "inspecting the defences", "counting supplies", "listening to complaints" })); break;
            case "notable": Go(Near(S.Stalls.Count > 0 ? r.Pick(S.Stalls) : S.Hearth, 8), r.Pick(new[] { "keeping the books", "treating someone", "repairing gear", "talking to visitors" })); break;
            case "trader": Go(Near(r.Pick(S.Stalls.Count > 0 ? S.Stalls : [S.Hearth]), 2), "minding the stall"); break;
            case "child": Go(Near(S.Hearth, 20), r.Pick(new[] { "playing", "chasing a dog", "carrying water" })); break;
            case "elder": Go(Near(S.Hearth, 6), r.Pick(new[] { "sitting in the sun", "mending clothes", "complaining" })); break;
            default: Go(Near(r.Pick(S.Work), 8), work); break;
        }
    }

    /// <summary>a deterministic little town plan: homes, fire, work places, watch posts, stalls, gate</summary>
    static Spots Layout(string node, double R, string? kind)
    {
        var rng = new Rng($"layout:{node}");
        var rot = rng.Range(0, Math.PI * 2);
        (double, double) At(double a, double d) => (Math.Cos(a + rot) * d, Math.Sin(a + rot) * d);
        var s = new Spots();
        for (var i = 0; i < 10; i++) { var a = (double)i / 10 * Math.PI * 2 + rng.Range(-0.15, 0.15); s.Homes.Add(At(a, R * rng.Range(0.45, 0.65))); }
        for (var i = 0; i < 4; i++) { var a = rng.Range(-0.6, 0.6); s.Work.Add(At(a, R * rng.Range(0.6, 0.95))); }
        for (var i = 0; i < 6; i++) s.Posts.Add(At((double)i / 6 * Math.PI * 2, R));
        if (kind == "market") for (var i = 0; i < 5; i++) s.Stalls.Add(At((double)i / 5 * Math.PI * 2, R * 0.25));
        else s.Stalls.Add(At(Math.PI * 0.5, R * 0.3));
        s.Gate = At(Math.PI, R * 1.1);
        return s;
    }

    static int HashIndex(string s, int n)
    {
        var h = 2166136261u;
        foreach (var ch in s) { h ^= ch; h *= 16777619u; }
        return (int)(h % (uint)Math.Max(1, n));
    }
}
