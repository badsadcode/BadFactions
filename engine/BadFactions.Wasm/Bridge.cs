// The browser's door into the BadFactions engine. JavaScript holds a world by a number and sends it
// commands as JSON; each answer says what came back, which events happened, and (when the world
// changed) the world as it is now:
//
//   const h = Engine.Create(packJson, scenarioJson);
//   const answer = JSON.parse(Engine.Call(h, '{"op":"advance","hours":1}'));
//   // answer = { r: <result>, e: [events…], s: <state, if it changed> }
//
// The state sent back leaves out the long logs (log, incidents, chronicle); ask for those with
// "history" / "log" when a screen needs them. Everything here is plumbing: the rules live in
// BadFactions.Core.
using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using System.Text.Json.Nodes;
using BadFactions;
using BadFactions.Systems;

public static partial class Engine
{
    sealed class World(Simulation sim)
    {
        public readonly Simulation Sim = sim;
        public readonly List<SimEvent> Pending = [];
        public readonly Dictionary<int, LocalArea> Locals = [];
    }

    static readonly Dictionary<int, World> worlds = [];
    static int next = 1;

    static int Keep(Simulation sim)
    {
        var w = new World(sim);
        sim.On("*", e => w.Pending.Add(e));
        worlds[next] = w;
        return next++;
    }

    [JSExport] internal static int Create(string pack, string scenario) => Keep(Simulation.Create(BfJson.Read<ThemePack>(pack), BfJson.Read<Scenario>(scenario)));
    [JSExport] internal static int Load(string pack, string save) => Keep(Simulation.Load(BfJson.Read<ThemePack>(pack), save));
    [JSExport] internal static void Dispose(int h) => worlds.Remove(h);

    /// <summary>a generated scenario for a pack (no world needed)</summary>
    [JSExport]
    internal static string Generate(string pack, string options)
    {
        var o = JsonNode.Parse(options)?.AsObject() ?? [];
        var seed = o["seed"];
        var opts = new BadFactions.Generate.Options
        {
            Seed = seed is JsonValue sv && sv.TryGetValue<double>(out var sn) ? Js.Str(sn) : seed?.GetValue<string>() ?? "1",
            SeedIsNumber = seed is null || (seed is JsonValue v && v.TryGetValue<double>(out _)),
            Places = o["places"]?.GetValue<int>() ?? 30,
            Factions = o["factions"]?.GetValue<int>() ?? 5,
            Monsters = o["monsters"]?.GetValue<bool>() ?? true,
            Size = o["size"]?.GetValue<double>() ?? 100,
        };
        return BfJson.Write(BadFactions.Generate.Scenario(BfJson.Read<ThemePack>(pack), opts));
    }

    /// <summary>check a scenario against a pack: { errors: [], warnings: [] }</summary>
    [JSExport]
    internal static string Check(string pack, string scenario)
    {
        var r = Validate.Scenario(BfJson.Read<ThemePack>(pack), BfJson.Read<Scenario>(scenario));
        return BfJson.Write(new { errors = r.Errors, warnings = r.Warnings });
    }

    [JSExport]
    internal static string Call(int h, string json)
    {
        var w = worlds[h];
        var sim = w.Sim;
        var q = JsonNode.Parse(json)!.AsObject();
        string S(string k) => q[k]!.GetValue<string>();
        double N(string k, double dflt = 0) => q[k] is JsonNode n ? n.GetValue<double>() : dflt;
        Settlement St(string k = "settlement") => sim.Settlement(S(k)) ?? throw new ArgumentException($"no settlement {S(k)}");
        Dictionary<string, double> Stock(string k) => q[k] is JsonObject o ? o.ToDictionary(kv => kv.Key, kv => kv.Value!.GetValue<double>()) : [];

        object? r = null;
        var changed = false;
        switch (S("op"))
        {
            // ── time and saving
            case "advance": sim.Advance(N("hours", 1)); changed = true; break;
            case "state": changed = true; break;
            case "save": r = JsonNode.Parse(sim.SaveJson()); break;
            case "log": r = sim.State.Log; break;
            case "history": r = Chronicle.HistoryAt(sim, S("node"), N("since", double.PositiveInfinity)); break;
            case "traces": r = Chronicle.TracesAt(sim, S("node")); break;

            // ── the player
            case "deed": Player.Deed(sim, S("faction"), N("amount"), S("reason"), q["tag"]?.GetValue<string>()); changed = true; break;
            case "trade":
                r = Player.Trade(sim, S("settlement"), Stock("buy"), Stock("sell"), N("currency"), q["commit"]?.GetValue<bool>() ?? true);
                changed = true; break;
            case "addStock": sim.AddStock(St(), S("res"), N("amount")); changed = true; break;
            case "assault": Player.Assault(sim, S("settlement"), N("killed")); changed = true; break;
            case "resolveRaid":
                var o = q["outcome"] as JsonObject;
                Groups.ResolveRaid(sim, S("group"), o == null ? null : new Groups.RaidOutcome(
                    o["attackersWon"]!.GetValue<bool>(), o["attackersKilled"]!.GetValue<double>(), o["defendersKilled"]!.GetValue<double>(), o["playerSide"]?.GetValue<string>()));
                changed = true; break;
            case "resolveGroup":
                Groups.ResolveGroup(sim, S("group"), N("killed"), Stock("lootTaken"), q["destroyed"]?.GetValue<bool>() ?? false, q["byPlayer"]?.GetValue<bool>() ?? false);
                changed = true; break;
            case "setFocus": sim.SetFocus(q["nodes"]!.AsArray().Select(x => x!.GetValue<string>())); changed = true; break;

            // ── questions (nothing changes)
            case "price": r = sim.Price(St(), S("res")); break;
            case "playerPrice": r = Player.Price(sim, St(), S("res"), S("side")); break;
            case "surplus": r = sim.Surplus(St(), S("res")); break;
            case "dailyNeed": r = sim.DailyNeed(St(), S("res")); break;
            case "behaviour": var b = sim.Behaviour(sim.Faction(S("faction"))!); r = new { aggression = b.Aggression, trade = b.Trade, expansion = b.Expansion }; break;
            case "hours": r = sim.Graph.Hours(S("a"), S("b")) is var hrs && double.IsFinite(hrs) ? hrs : -1; break;
            case "path": r = sim.Graph.Path(S("a"), S("b")); break;
            case "canPlayerTrade": r = Player.CanTrade(sim, St()); break;
            case "hostileToPlayer": r = Player.HostileToPlayer(sim, S("faction")); break;

            // ── places in detail (level of detail)
            case "local.create":
                var area = new LocalArea(sim, S("node"), (int)N("maxPeople", 28), N("radius", 80));
                var id = next++;
                w.Locals[id] = area;
                r = new { id, spots = Spots(area.Plan), npcs = Npcs(area) };
                break;
            case "local.update":
                var la = w.Locals[(int)N("id")];
                la.Update(N("minutes"), N("minuteOfHour"));
                r = Npcs(la);
                break;
            case "local.dispose": w.Locals.Remove((int)N("id")); break;

            default: throw new ArgumentException($"unknown op {S("op")}");
        }

        var answer = new JsonObject { ["r"] = r == null ? null : JsonSerializer.SerializeToNode(r, BfJson.Options) };
        if (w.Pending.Count > 0) { answer["e"] = JsonSerializer.SerializeToNode(w.Pending, BfJson.Options); w.Pending.Clear(); }
        if (changed) answer["s"] = Lite(sim);
        return answer.ToJsonString();
    }

    /// <summary>the world without its long logs (those are fetched on demand)</summary>
    static JsonNode Lite(Simulation sim)
    {
        var st = sim.State;
        return new JsonObject
        {
            ["hour"] = st.Hour,
            ["nextId"] = st.NextId,
            ["factions"] = JsonSerializer.SerializeToNode(st.Factions, BfJson.Options),
            ["settlements"] = JsonSerializer.SerializeToNode(st.Settlements, BfJson.Options),
            ["relations"] = JsonSerializer.SerializeToNode(st.Relations, BfJson.Options),
            ["stances"] = JsonSerializer.SerializeToNode(st.Stances, BfJson.Options),
            ["groups"] = JsonSerializer.SerializeToNode(st.Groups, BfJson.Options),
            ["traces"] = JsonSerializer.SerializeToNode(st.Traces, BfJson.Options),
            ["focus"] = JsonSerializer.SerializeToNode(st.Focus, BfJson.Options),
        };
    }

    static object Spots(LocalArea.Spots p) => new
    {
        homes = p.Homes.Select(x => new[] { x.X, x.Y }), work = p.Work.Select(x => new[] { x.X, x.Y }),
        posts = p.Posts.Select(x => new[] { x.X, x.Y }), stalls = p.Stalls.Select(x => new[] { x.X, x.Y }),
        hearth = new[] { p.Hearth.X, p.Hearth.Y }, gate = new[] { p.Gate.X, p.Gate.Y },
    };

    static object Npcs(LocalArea a) => a.Npcs.Select(n => new
    {
        id = n.Id, name = n.Name, faction = n.Faction, role = n.Role, person = n.Person, title = n.Title, group = n.Group,
        x = n.X, y = n.Y, tx = n.Tx, ty = n.Ty, activity = n.Activity, seed = n.Seed,
    });

    public static void Main() { }
}
