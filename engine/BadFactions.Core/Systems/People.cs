namespace BadFactions.Systems;

/// <summary>
/// Named people. Each settlement keeps a handful (leader first) who persist while the place is only
/// numbers: they live through raids and famines, remember them, can die, get replaced, and have their
/// own opinion of the player. Everyone else is anonymous until a game materializes the place.
/// </summary>
public static class People
{
    static readonly List<string> DefaultTitles = ["Leader", "Trader", "Guard captain", "Healer", "Scout"];
    static readonly NamePools DefaultNames = new()
    {
        First = ["Alex", "Sam", "Jo", "Robin", "Kim", "Lee", "Max", "Nico", "Ari", "Dana", "Mika", "Rene"],
        Last = ["Stone", "Reed", "Ash", "Marsh", "Vale", "Cross", "Hart", "Wells"],
    };

    public static List<string> TitlesFor(Simulation sim, Settlement s) => sim.Kinds.TryGetValue(s.Kind, out var k) && k.Notables != null ? k.Notables : DefaultTitles;

    public static string PersonName(Simulation sim, Rng rng)
    {
        var n = sim.Pack.Names ?? DefaultNames;
        var nick = n.Nick != null && rng.Chance(0.25) ? $" \"{rng.Pick(n.Nick)}\"" : "";
        return $"{rng.Pick(n.First)}{nick} {rng.Pick(n.Last)}";
    }

    public static Person NewPerson(Simulation sim, Settlement s, int role)
    {
        var rng = new Rng($"{s.Id}:person:{Js.Str(sim.State.NextId)}");
        var titles = TitlesFor(sim, s);
        var id = sim.NewId("p");
        var name = PersonName(sim, rng);
        return new Person
        {
            Id = id, Name = name, Role = role, Title = role < titles.Count ? titles[role] : titles[^1], Faction = s.Faction,
            Alive = true, Born = sim.State.Hour, LikesPlayer = rng.Int(-10, 10), Memory = [], Seed = rng.Int(1, 1_000_000_000),
        };
    }

    static int Wanted(Simulation sim, Settlement s) =>
        (int)Math.Min(TitlesFor(sim, s).Count, Math.Min(sim.Rules.NotablesPerSettlement, Math.Max(1, Math.Floor(s.Population / 10))));

    /// <summary>give every settlement its named people (at world creation, or for old saves)</summary>
    public static void SeedPeople(Simulation sim)
    {
        foreach (var s in sim.State.Settlements)
        {
            if (s.People.Count > 0) continue;
            s.People = [];
            if (sim.IsMonstrous(s.Faction)) continue;
            var n = Wanted(sim, s);
            for (var r = 0; r < n; r++) s.People.Add(NewPerson(sim, s, r));
        }
    }

    /// <summary>some of the dead were people with names</summary>
    public static void KillNotables(Simulation sim, Settlement s, double dead, string how)
    {
        if (!Js.Truthy(dead) || s.People.Count == 0) return;
        foreach (var p in s.People)
        {
            if (!p.Alive) continue;
            // guards and captains are in front
            var exposure = p.Role == 2 ? 2 : p.Role == 0 ? 0.7 : 1;
            if (sim.Rng.Chance(Math.Min(0.6, dead / Math.Max(1, s.Population + dead) * exposure * 1.5)))
            {
                p.Alive = false; p.Died = sim.State.Hour; p.Fate = $"killed {how}";
                sim.Emit("person.died", $"{p.Title} {p.Name} of {s.Name} was killed {how}.", new SimEvent { Settlement = s.Id, Node = s.Node, Factions = [s.Faction], Data = new() { ["person"] = p.Id } });
            }
        }
    }

    /// <summary>add a line to the memory of everyone alive in a settlement</summary>
    public static void Remember(Settlement s, string line)
    {
        foreach (var p in s.People)
            if (p.Alive) { p.Memory.Add(line); if (p.Memory.Count > 6) p.Memory.RemoveAt(0); }
    }

    /// <summary>daily: empty posts get filled by someone new; the dead are eventually forgotten</summary>
    public static void Run(Simulation sim)
    {
        foreach (var s in sim.State.Settlements)
        {
            if (sim.IsMonstrous(s.Faction)) continue;
            var want = Wanted(sim, s);
            for (var r = 0; r < want; r++)
            {
                if (s.People.Any(p => p.Alive && p.Role == r)) continue;
                // mourning takes a few days
                var last = s.People.Where(p => p.Role == r && !p.Alive).OrderByDescending(p => p.Died ?? 0).FirstOrDefault();
                if (last != null && sim.State.Hour - (last.Died ?? 0) < 24 * 3) continue;
                var np = NewPerson(sim, s, r);
                if (last != null) np.Memory.Add($"took over after {last.Name} was {last.Fate ?? "lost"}");
                s.People.Add(np);
                sim.Emit("person.new", $"{np.Name} is the new {np.Title.ToLowerInvariant()} of {s.Name}.", new SimEvent { Settlement = s.Id, Node = s.Node, Factions = [s.Faction], Data = new() { ["person"] = np.Id } });
            }
            s.People = s.People.Where(p => p.Alive || sim.State.Hour - (p.Died ?? 0) < 24 * 60).ToList();
        }
    }
}
