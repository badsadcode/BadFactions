using BadFactions;
using BadFactions.Systems;
using Xunit;

/// <summary>The living-world pieces the day-by-day golden runs don't reach: local scenes, the clock, timeouts.</summary>
public class LivingWorld
{
    /// <summary>raiders next door to a weak farm, so a raid comes quickly</summary>
    static Scenario Frontier() => BfJson.Read<Scenario>("""
    {
      "format": "badfactions-scenario", "version": 1, "id": "f", "name": "frontier", "pack": "postapoc", "seed": 3,
      "nodes": [{ "id": "farm", "name": "Farm", "x": 0, "y": 0 }, { "id": "den", "name": "Den", "x": 5, "y": 0 }],
      "edges": [{ "a": "farm", "b": "den", "hours": 2 }],
      "factions": [
        { "id": "vil", "name": "Villagers", "color": "#0f0", "traits": ["communal"], "behaviour": { "aggression": 0, "trade": 0.5, "expansion": 0 } },
        { "id": "dog", "name": "Dogs", "color": "#f00", "traits": ["raiders"], "behaviour": { "aggression": 1, "trade": 0, "expansion": 0 } }
      ],
      "settlements": [
        { "id": "sf", "name": "Farm", "faction": "vil", "node": "farm", "kind": "allotments", "population": 40, "defense": 2, "stock": { "food": 400, "water": 400, "talony": 200 } },
        { "id": "sd", "name": "Den", "faction": "dog", "node": "den", "kind": "den", "population": 60, "stock": { "food": 20, "water": 100 } }
      ],
      "relations": [{ "a": "vil", "b": "dog", "value": -90 }]
    }
    """);

    static readonly ThemePack Pack = Parity.Pack("postapoc");

    [Fact]
    public void Named_people_persist_through_save_and_load()
    {
        var sim = Simulation.Create(Pack, Frontier());
        var farm = sim.Settlement("sf")!;
        Assert.NotEmpty(farm.People);
        Assert.Equal("Chairwoman of the plots", farm.People[0].Title);
        var again = Simulation.Load(Pack, sim.SaveJson());
        Assert.Equal(farm.People[0].Name, again.Settlement("sf")!.People[0].Name);
    }

    [Fact]
    public void Nobody_answers_a_focused_raid_so_the_dice_decide()
    {
        var sim = Simulation.Create(Pack, Frontier());
        sim.SetFocus(["farm"]);
        string? id = null;
        sim.On("raid.arrive", e => id = e.Group);
        for (var h = 0; h < 24 * 60 && id == null; h++) sim.Advance(1);
        Assert.NotNull(id);
        sim.Advance(sim.Rules.FocusTimeoutHours + 1);
        Assert.Null(sim.State.Groups.Find(g => g.Id == id)?.WaitingSince);
        Assert.Contains(Chronicle.HistoryAt(sim, "farm"), e => e.Type == "raid.result");
        Assert.NotEmpty(Chronicle.TracesAt(sim, "farm"));
    }

    [Fact]
    public void A_materialized_place_has_people_with_routines_stable_across_visits()
    {
        var sim = Simulation.Create(Pack, Frontier());
        sim.Advance(10); // work time
        var a = new LocalArea(sim, "farm");
        Assert.Equal(Math.Min(28, sim.Settlement("sf")!.Population), a.Npcs.Count);
        Assert.Contains(a.Npcs, n => n.Activity == "tending the plots");
        Assert.Equal(sim.Settlement("sf")!.People[0].Id, a.Npcs.First(n => n.Role == "leader").Person);
        sim.Advance(13); // 23:00
        a.Update(30);
        Assert.True(a.Npcs.Count(n => n.Activity == "sleeping") > a.Npcs.Count / 3);
        var b = new LocalArea(sim, "farm");
        Assert.Equal(a.Npcs.Select(n => n.Name), b.Npcs.Select(n => n.Name));
    }

    [Fact]
    public void People_remember_what_the_player_did()
    {
        var sim = Simulation.Create(Pack, Frontier());
        var p = sim.Settlement("sf")!.People[0];
        var before = p.LikesPlayer;
        Player.Deed(sim, "vil", 20, "saved their harvest", "charity");
        Assert.True(p.LikesPlayer > before);
        Assert.Contains("harvest", p.Memory[^1]);
    }

    [Fact]
    public void The_world_clock_runs_on_its_own_and_matches_advance()
    {
        var a = Simulation.Create(Pack, Generate.Scenario(Pack, new Generate.Options { Seed = "9" }));
        var b = Simulation.Create(Pack, Generate.Scenario(Pack, new Generate.Options { Seed = "9" }));
        var clock = new WorldClock(a, minutesPerSecond: 120);
        for (var i = 0; i < 600; i++) clock.Tick(1.0 / 60); // 10 real seconds = 20 game hours
        b.Advance(20);
        Assert.Equal(b.Hour, a.Hour);
        Assert.Equal(b.SaveJson(), a.SaveJson());
    }

    [Fact]
    public void Saves_from_the_web_version_load_and_continue()
    {
        // the golden final states were written by the web version (signed RNG words and all)
        var root = Path.GetDirectoryName(typeof(LivingWorld).Assembly.Location)!;
        while (!File.Exists(Path.Combine(root, "package.json"))) root = Path.GetDirectoryName(root)!;
        using var g = System.Text.Json.JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "engine", "golden", "warsaw.json")));
        var sim = Simulation.Load(Pack, g.RootElement.GetProperty("final").GetRawText());
        var day = sim.Day;
        sim.Advance(24 * 30);
        Assert.Equal(day + 30, sim.Day);
        Assert.NotEmpty(sim.State.Settlements);
    }
}
