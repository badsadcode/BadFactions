using System.Text.Json;
using System.Text.Json.Nodes;
using BadFactions;
using BadFactions.Systems;
using Xunit;

/// <summary>
/// The C# engine must tell exactly the same story as the web version did: same random numbers, same
/// events in the same order, same final world. The golden runs in engine/golden were recorded from it.
/// </summary>
public class Parity
{
    static readonly string Root = FindRoot();
    static string FindRoot()
    {
        var d = new DirectoryInfo(AppContext.BaseDirectory);
        while (d != null && !File.Exists(Path.Combine(d.FullName, "package.json"))) d = d.Parent;
        return d?.FullName ?? throw new Exception("repository root not found");
    }
    public static ThemePack Pack(string id) => BfJson.Read<ThemePack>(File.ReadAllText(Path.Combine(Root, "src", "packs", id + ".json")));
    static JsonDocument Golden(string name) => JsonDocument.Parse(File.ReadAllText(Path.Combine(Root, "engine", "golden", name + ".json")));

    [Fact]
    public void Rng_matches_the_web_version()
    {
        var r = new Rng("badfactions");
        Assert.Equal(new uint[] { 2579256879, 686671232, 749817310 }, new[] { r.U32(), r.U32(), r.U32() });
    }

    [Theory]
    [InlineData("postapoc")]
    [InlineData("fantasy")]
    [InlineData("modern")]
    public void Generator_builds_the_same_worlds(string packId)
    {
        using var g = Golden("gen-" + packId);
        var pack = Pack(packId);
        foreach (var c in g.RootElement.GetProperty("cases").EnumerateArray())
        {
            var o = c.GetProperty("opts");
            var seed = o.GetProperty("seed");
            var opts = new Generate.Options
            {
                Seed = seed.ValueKind == JsonValueKind.Number ? Js.Str(seed.GetDouble()) : seed.GetString()!,
                SeedIsNumber = seed.ValueKind == JsonValueKind.Number,
                Places = o.TryGetProperty("places", out var p) ? p.GetInt32() : 30,
                Factions = o.TryGetProperty("factions", out var f) ? f.GetInt32() : 5,
                Monsters = !o.TryGetProperty("monsters", out var m) || m.GetBoolean(),
                Size = o.TryGetProperty("size", out var s) ? s.GetDouble() : 100,
            };
            var mine = JsonNode.Parse(BfJson.Write(Generate.Scenario(pack, opts)))!;
            var theirs = JsonNode.Parse(c.GetProperty("scenario").GetRawText())!;
            Same(theirs, mine, "scenario");
        }
    }

    [Theory]
    [InlineData("postapoc-1")]
    [InlineData("postapoc-7")]
    [InlineData("fantasy-1")]
    [InlineData("fantasy-7")]
    [InlineData("modern-1")]
    [InlineData("modern-7")]
    [InlineData("warsaw")]
    public void Same_story_day_by_day(string name)
    {
        using var g = Golden(name);
        var root = g.RootElement;
        var pack = Pack(root.GetProperty("pack").GetString()!);
        var scenario = BfJson.Read<Scenario>(root.GetProperty("scenario").GetRawText());
        var sim = Simulation.Create(pack, scenario);
        var focus = root.GetProperty("focus").EnumerateArray().Select(x => x.GetString()!).ToList();
        if (focus.Count > 0) sim.SetFocus(focus);
        var events = new List<(double, string, string)>();
        sim.On("*", e => events.Add((e.Hour, e.Type, e.Text)));
        sim.On("raid.arrive", e => { if (e.Group != null) Groups.ResolveRaid(sim, e.Group, new Groups.RaidOutcome(false, 2, 1, "defenders")); });
        var scripted = name.EndsWith("-7") || name == "warsaw";

        var expected = root.GetProperty("events").EnumerateArray().Select(e => (e[0].GetDouble(), e[1].GetString()!, e[2].GetString()!)).ToList();
        var daily = root.GetProperty("daily").EnumerateArray().ToList();
        for (var d = 0; d < daily.Count; d++)
        {
            if (scripted) Script(sim, d);
            sim.Advance(24);
            var want = daily[d];
            var rngWant = want.GetProperty("rng").EnumerateArray().Select(x => unchecked((uint)x.GetInt64())).ToArray();
            if (!rngWant.SequenceEqual(sim.Rng.State))
            {
                var firstBad = events.Select((e, i) => (e, i)).FirstOrDefault(x => x.i >= expected.Count || !x.e.Equals(expected[x.i]));
                Assert.Fail($"{name}: the stories part ways on day {d + 1}. First different event #{firstBad.i}:\n  web: {(firstBad.i < expected.Count ? expected[firstBad.i] : "(none)")}\n  C#:  {firstBad.e}");
            }
            Assert.Equal(want.GetProperty("settlements").GetInt32(), sim.State.Settlements.Count);
            Assert.Equal(want.GetProperty("groups").GetInt32(), sim.State.Groups.Count);
        }
        Assert.Equal(expected.Count, events.Count);
        for (var i = 0; i < expected.Count; i++) Assert.Equal(expected[i], events[i]);
        Same(JsonNode.Parse(root.GetProperty("final").GetRawText())!, JsonNode.Parse(sim.SaveJson())!, "state");
    }

    static void Script(Simulation sim, int day)
    {
        if (day == 3) Player.Deed(sim, sim.State.Factions[0].Id, -30, "robbed their convoy", "theft");
        if (day == 6) Player.Deed(sim, sim.State.Factions[1].Id, 25, "saved a child", "charity");
        if (day == 9)
        {
            var s = sim.State.Settlements.FirstOrDefault(x => !sim.IsMonstrous(x.Faction));
            if (s != null) Player.Trade(sim, s.Id, new() { [sim.Pack.Resources[0].Id] = 3 }, [], 500, true);
        }
    }

    /// <summary>structural JSON comparison: same keys (ignoring nulls the web version leaves out), numbers within a hair</summary>
    static void Same(JsonNode? a, JsonNode? b, string path)
    {
        if (a is null || b is null) { Assert.True(a is null && b is null || IsEmptyish(a) && IsEmptyish(b), $"{path}: {a?.ToJsonString()} vs {b?.ToJsonString()}"); return; }
        switch (a)
        {
            case JsonObject oa:
                var ob = Assert.IsType<JsonObject>(b);
                foreach (var key in oa.Select(kv => kv.Key).Union(ob.Select(kv => kv.Key)))
                {
                    oa.TryGetPropertyValue(key, out var va); ob.TryGetPropertyValue(key, out var vb);
                    if (va is null && vb is null) continue;
                    if (va is null || vb is null)
                    {
                        // optional fields: a missing value equals its default
                        var present = va ?? vb;
                        // a settlement written by C# always carries its defaults (morale 60, never raided)
                        var csDefault = va is null && ((key == "morale" && vb!.GetValue<double>() == 60) || (key == "lastRaided" && vb!.GetValue<double>() == -1e9));
                        Assert.True(csDefault || IsDefault(present), $"{path}.{key}: only one side has {present!.ToJsonString()}");
                        continue;
                    }
                    Same(va, vb, $"{path}.{key}");
                }
                break;
            case JsonArray aa:
                var ab = Assert.IsType<JsonArray>(b);
                Assert.True(aa.Count == ab.Count, $"{path}: {aa.Count} items vs {ab.Count}");
                for (var i = 0; i < aa.Count; i++) Same(aa[i], ab[i], $"{path}[{i}]");
                break;
            default:
                var x = a.AsValue(); var y = b.AsValue();
                // the generator's words: signed on the web, unsigned here, the same bits
                if (path.Contains(".rng[") && x.TryGetValue<long>(out var lx) && y.TryGetValue<long>(out var ly)) { Assert.Equal(unchecked((uint)lx), unchecked((uint)ly)); break; }
                if (x.TryGetValue<double>(out var dx) && y.TryGetValue<double>(out var dy))
                    Assert.True(dx == dy || Math.Abs(dx - dy) <= 1e-9 * Math.Max(1, Math.Abs(dx)), $"{path}: {dx} vs {dy}");
                else Assert.Equal(a.ToJsonString(), b.ToJsonString());
                break;
        }
    }

    static bool IsEmptyish(JsonNode? n) => n is null;
    static bool IsDefault(JsonNode? n) => n switch
    {
        null => true,
        JsonValue v when v.TryGetValue<bool>(out var bo) => !bo,
        JsonValue v when v.TryGetValue<double>(out var d) => d == 0,
        JsonObject o => o.Count == 0,
        JsonArray a => a.Count == 0,
        _ => false,
    };
}
