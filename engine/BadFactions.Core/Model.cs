using System.Text.Json;
using System.Text.Json.Serialization;

namespace BadFactions;

// BadFactions data model, three layers, all plain JSON (camelCase), the same files the web version reads:
//
//   ThemePack  the vocabulary of a setting: resources, traits, settlement kinds, random events.
//   Scenario   one starting world built from a pack: places, routes, factions, settlements.
//   SimState   the living world: the scenario plus everything that happened since (the save game).
//
// Numbers are doubles everywhere, like JavaScript, so saves round-trip between the two.

// ───────────────────────────────────────────────────────────── theme pack

public sealed class ResourceDef
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>trade value of one unit when supply exactly meets demand</summary>
    public double BasePrice { get; set; }
    /// <summary>units one person consumes per day (0 = not consumed)</summary>
    public double? PerCapitaDaily { get; set; }
    /// <summary>fraction of the stockpile lost per day</summary>
    public double? SpoilDaily { get; set; }
    /// <summary>running out hurts morale and kills people</summary>
    public bool? Essential { get; set; }
    public List<string>? Tags { get; set; }
    public string? Icon { get; set; }
}

public sealed class TraitDef
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    /// <summary>opinion modifiers toward factions holding other traits</summary>
    public Dictionary<string, double>? Opinions { get; set; }
    /// <summary>opinion toward any faction that shares this trait</summary>
    public double? Kinship { get; set; }
    public double? Aggression { get; set; }
    public double? Trade { get; set; }
    public double? Expansion { get; set; }
    /// <summary>how this faction weighs the player's deeds by tag: { "theft": 1.6 }</summary>
    public Dictionary<string, double>? DeedWeights { get; set; }
}

public sealed class SettlementKindDef
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>production per worker per day</summary>
    public Dictionary<string, double>? Produces { get; set; }
    public double? StoragePerCapita { get; set; }
    public double? Defense { get; set; }
    public double? Housing { get; set; }
    /// <summary>titles of the named people who run the place; the first is the leader</summary>
    public List<string>? Notables { get; set; }
    /// <summary>what ordinary people here do all day (for local simulation)</summary>
    public string? Work { get; set; }
}

public sealed class EventEffect
{
    /// <summary>stock | stockPct | population | morale | defense</summary>
    public string Type { get; set; } = "";
    public string? Resource { get; set; }
    public double Amount { get; set; }
    public double Pct { get; set; }
}

public sealed class EventDef
{
    public string Id { get; set; } = "";
    public string Text { get; set; } = "";
    public double Weight { get; set; }
    /// <summary>only for settlements whose kind or faction traits include one of these</summary>
    public List<string>? Requires { get; set; }
    public List<EventEffect> Effects { get; set; } = [];
}

public sealed class FactionTemplate
{
    public List<string> Names { get; set; } = [];
    public List<string>? Adjectives { get; set; }
    public List<string>? Nouns { get; set; }
    public List<List<string>> Traits { get; set; } = [];
    public List<string> Emblems { get; set; } = [];
    public List<string> Colors { get; set; } = [];
    public List<string> SettlementKinds { get; set; } = [];
}

public sealed class NamePools
{
    public List<string> First { get; set; } = [];
    public List<string> Last { get; set; } = [];
    public List<string>? Nick { get; set; }
}

public sealed class ThemePack
{
    public string Format { get; set; } = "badfactions-pack";
    public int Version { get; set; } = 1;
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    /// <summary>what the game calls things: faction, settlement, caravan, raid, currency…</summary>
    public Dictionary<string, string> Terms { get; set; } = [];
    /// <summary>id of the resource used as money</summary>
    public string Currency { get; set; } = "";
    public List<ResourceDef> Resources { get; set; } = [];
    public List<TraitDef> Traits { get; set; } = [];
    public List<SettlementKindDef> SettlementKinds { get; set; } = [];
    public List<EventDef> Events { get; set; } = [];
    public List<FactionTemplate>? FactionTemplates { get; set; }
    public List<string>? PlaceNames { get; set; }
    public NamePools? Names { get; set; }
    /// <summary>overrides of the engine's tuning numbers</summary>
    public JsonElement? Rules { get; set; }

    public string Term(string k) => Terms.TryGetValue(k, out var v) ? v : k;
}

// ───────────────────────────────────────────────────────────── scenario

public sealed class NodeDef
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>any 2D coordinates the game likes; only used for distances</summary>
    public double X { get; set; }
    public double Y { get; set; }
    public string? Region { get; set; }
    public List<string>? Tags { get; set; }
    /// <summary>0 … 1, how dangerous it is to pass through</summary>
    public double? Danger { get; set; }
}

public sealed class EdgeDef
{
    public string A { get; set; } = "";
    public string B { get; set; } = "";
    /// <summary>travel time for a normal group</summary>
    public double Hours { get; set; }
}

public sealed class Behaviour
{
    public double? Aggression { get; set; }
    public double? Trade { get; set; }
    public double? Expansion { get; set; }
}

public sealed class FactionStats
{
    public double RaidsLaunched { get; set; }
    public double RaidsSuffered { get; set; }
    public double CaravansSent { get; set; }
    public double CaravansLost { get; set; }
    public double Deaths { get; set; }
}

/// <summary>A faction as written in a scenario, and (with its live fields filled in) in the state.</summary>
public sealed class Faction
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Color { get; set; } = "#888888";
    public string? Emblem { get; set; }
    public List<string> Traits { get; set; } = [];
    public Behaviour? Behaviour { get; set; }
    /// <summary>attitude toward the player (-100 … 100)</summary>
    public double? PlayerRep { get; set; }
    /// <summary>a faction that is everyone's problem: never trades, always hostile</summary>
    public bool? Monstrous { get; set; }
    public double? Wealth { get; set; }
    public string? Description { get; set; }
    /// <summary>free-form data for the game</summary>
    public Dictionary<string, JsonElement>? Meta { get; set; }

    // live state
    /// <summary>where PlayerRep drifts back to over time</summary>
    public double? StartRep { get; set; }
    public FactionStats? Stats { get; set; }
    public bool? Alive { get; set; }

    [JsonIgnore] public bool IsMonstrous => Monstrous == true;
    [JsonIgnore] public bool IsAlive => Alive != false;
    [JsonIgnore] public double Rep { get => PlayerRep ?? 0; set => PlayerRep = value; }
}

/// <summary>A settlement as written in a scenario, and (with its live fields filled in) in the state.</summary>
public sealed class Settlement
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Faction { get; set; } = "";
    public string Node { get; set; } = "";
    public string Kind { get; set; } = "";
    public double Population { get; set; }
    public Dictionary<string, double> Stock { get; set; } = [];
    public double Defense { get; set; }
    /// <summary>0 … 100</summary>
    public double Morale { get; set; } = 60;

    // live state
    /// <summary>fractional people (growth and decline accumulate smoothly)</summary>
    public double PopAcc { get; set; }
    /// <summary>days each essential resource has been missing</summary>
    public Dictionary<string, double> Shortage { get; set; } = [];
    public double LastRaided { get; set; } = -1e9;
    /// <summary>the named people of this place (leader first)</summary>
    public List<Person> People { get; set; } = [];

    public double Get(string res) => Stock.TryGetValue(res, out var v) ? v : 0;
}

public sealed class RelationDef
{
    public string A { get; set; } = "";
    public string B { get; set; } = "";
    public double Value { get; set; }
}

public sealed class Scenario
{
    public string Format { get; set; } = "badfactions-scenario";
    public int Version { get; set; } = 1;
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string Pack { get; set; } = "";
    /// <summary>a number or a string, exactly as in the JSON</summary>
    public JsonElement Seed { get; set; }
    public List<NodeDef> Nodes { get; set; } = [];
    public List<EdgeDef> Edges { get; set; } = [];
    public List<Faction>? Factions { get; set; }
    public List<Settlement>? Settlements { get; set; }
    public List<RelationDef>? Relations { get; set; }
    public double? StartHour { get; set; }
    /// <summary>tuning for this world on top of the pack's</summary>
    public JsonElement? Rules { get; set; }

    /// <summary>the seed as text, the way JavaScript's String(seed) writes it</summary>
    [JsonIgnore]
    public string SeedText => Seed.ValueKind switch
    {
        JsonValueKind.Number => Js.Str(Seed.GetDouble()),
        JsonValueKind.String => Seed.GetString()!,
        _ => "1",
    };

    public static JsonElement SeedOf(string s) => JsonSerializer.SerializeToElement(s);
    public static JsonElement SeedOf(double d) => JsonSerializer.SerializeToElement(d);
}

// ───────────────────────────────────────────────────────────── live state

public sealed class Person
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>index into the settlement kind's titles (0 = leader)</summary>
    public double Role { get; set; }
    public string Title { get; set; } = "";
    public string Faction { get; set; } = "";
    public bool Alive { get; set; } = true;
    public double Born { get; set; }
    public double? Died { get; set; }
    public string? Fate { get; set; }
    /// <summary>-100 … 100, their personal opinion of the player</summary>
    public double LikesPlayer { get; set; }
    /// <summary>recent things they lived through, newest last</summary>
    public List<string> Memory { get; set; } = [];
    public double Seed { get; set; }
}

public sealed class ChronicleEntry
{
    public double Hour { get; set; }
    public string Type { get; set; } = "";
    public string Text { get; set; } = "";
    public List<string>? Factions { get; set; }
}

/// <summary>A visible consequence left in the world (smoke, graves, barricades…), fading at Until.</summary>
public sealed class Trace
{
    public string Node { get; set; } = "";
    public string Kind { get; set; } = "";
    public string Text { get; set; } = "";
    public double Hour { get; set; }
    public double Until { get; set; }
}

/// <summary>Anything travelling across the map: traders, war bands.</summary>
public sealed class Group
{
    public string Id { get; set; } = "";
    /// <summary>caravan | raid | patrol | migrants</summary>
    public string Kind { get; set; } = "";
    public string Faction { get; set; } = "";
    /// <summary>settlement ids</summary>
    public string From { get; set; } = "";
    public string To { get; set; } = "";
    /// <summary>node ids; Leg indexes the node we are travelling from</summary>
    public List<string> Path { get; set; } = [];
    public double Leg { get; set; }
    /// <summary>0 … 1 along the current leg</summary>
    public double Progress { get; set; }
    public double Strength { get; set; }
    public Dictionary<string, double> Cargo { get; set; } = [];
    /// <summary>what a caravan should bring back</summary>
    public Dictionary<string, double>? Order { get; set; }
    public bool? Returning { get; set; }
    /// <summary>a raid waiting at a focused settlement for the game to play it out (hour it arrived)</summary>
    public double? WaitingSince { get; set; }
    public double Departed { get; set; }

    [JsonIgnore] public int L => (int)Leg;
}

public sealed class Incident
{
    public double Hour { get; set; }
    /// <summary>faction id or "player"</summary>
    public string Actor { get; set; } = "";
    public string Target { get; set; } = "";
    public double Amount { get; set; }
    public string Reason { get; set; } = "";
}

public sealed class SimEvent
{
    public double Hour { get; set; }
    public string Type { get; set; } = "";
    public string Text { get; set; } = "";
    public List<string>? Factions { get; set; }
    public string? Settlement { get; set; }
    public string? Node { get; set; }
    public string? Group { get; set; }
    public Dictionary<string, object?>? Data { get; set; }
}

public sealed class SimState
{
    public string Format { get; set; } = "badfactions-state";
    public int Version { get; set; } = 1;
    /// <summary>the scenario without its factions, settlements and relations (those live on below)</summary>
    public Scenario Scenario { get; set; } = new();
    public double Hour { get; set; }
    /// <summary>the generator's 4-word state; the web version writes these as signed 32-bit numbers, both load</summary>
    public double[] Rng { get; set; } = [];
    public double NextId { get; set; } = 1;
    public List<Faction> Factions { get; set; } = [];
    public List<Settlement> Settlements { get; set; } = [];
    /// <summary>opinion between factions, key = RelKey(a, b), symmetric, -100 … 100</summary>
    public Dictionary<string, double> Relations { get; set; } = [];
    /// <summary>war | hostile | neutral | trade | alliance</summary>
    public Dictionary<string, string> Stances { get; set; } = [];
    public List<Group> Groups { get; set; } = [];
    public List<Incident> Incidents { get; set; } = [];
    /// <summary>most recent last</summary>
    public List<SimEvent> Log { get; set; } = [];
    /// <summary>per node: what happened there, newest last</summary>
    public Dictionary<string, List<ChronicleEntry>> Chronicle { get; set; } = [];
    public List<Trace> Traces { get; set; } = [];
    /// <summary>nodes the game is simulating in detail right now</summary>
    public List<string> Focus { get; set; } = [];

    public static string RelKey(string a, string b) => Js.Less(a, b) ? $"{a}|{b}" : $"{b}|{a}";
}

/// <summary>JSON settings shared by everything that reads or writes BadFactions files.</summary>
public static class BfJson
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    public static T Read<T>(string json) => JsonSerializer.Deserialize<T>(json, Options)!;
    public static string Write<T>(T value) => JsonSerializer.Serialize(value, Options);
    public static T Clone<T>(T value) => Read<T>(Write(value));
}
