using BadFactions.Systems;

namespace BadFactions;

/// <summary>
/// Owns a <see cref="SimState"/> and advances it hour by hour.
/// <code>
///   var sim = Simulation.Create(pack, scenario);
///   sim.On("raid.result", e => Console.WriteLine(e.Text));
///   sim.Advance(24);                    // one day passes
///   var save = sim.Save();              // plain JSON-ready state
///   var again = Simulation.Load(pack, save);
/// </code>
/// Each hour: groups move. Each day (at midnight): economy, diplomacy, trade, raids, random events,
/// people, player-reputation drift. Systems are plain static functions over the simulation.
/// </summary>
public sealed class Simulation
{
    public readonly ThemePack Pack;
    public readonly Rules Rules;
    public readonly SimState State;
    public readonly Graph Graph;
    public Rng Rng;

    public readonly Dictionary<string, ResourceDef> Resources = [];
    public readonly Dictionary<string, TraitDef> Traits = [];
    public readonly Dictionary<string, SettlementKindDef> Kinds = [];
    readonly Dictionary<string, List<Action<SimEvent>>> listeners = [];

    Simulation(ThemePack pack, SimState state)
    {
        Pack = pack;
        Rules = new Rules().Apply(pack.Rules).Apply(state.Scenario.Rules);
        State = state;
        Graph = new Graph(state.Scenario.Nodes, state.Scenario.Edges);
        Rng = new Rng(state.Rng.Select(x => unchecked((uint)(long)x)).ToArray());
        foreach (var r in pack.Resources) Resources[r.Id] = r;
        foreach (var t in pack.Traits) Traits[t.Id] = t;
        foreach (var k in pack.SettlementKinds) Kinds[k.Id] = k;
    }

    /// <summary>a fresh world from a scenario; throws if the scenario doesn't fit the pack</summary>
    public static Simulation Create(ThemePack pack, Scenario scenario)
    {
        var problems = Validate.Scenario(pack, scenario);
        if (problems.Errors.Count > 0) throw new ArgumentException("invalid scenario:\n" + string.Join("\n", problems.Errors));
        var sc = BfJson.Clone(scenario);
        var rest = BfJson.Clone(scenario);
        rest.Factions = null; rest.Settlements = null; rest.Relations = null;
        var state = new SimState
        {
            Scenario = rest,
            Hour = sc.StartHour ?? 0,
            Rng = new Rng(sc.SeedText).State.Select(x => (double)x).ToArray(),
            NextId = 1,
            Factions = (sc.Factions ?? []).Select(f =>
            {
                f.Behaviour = new Behaviour { Aggression = f.Behaviour?.Aggression ?? 0.3, Trade = f.Behaviour?.Trade ?? 0.5, Expansion = f.Behaviour?.Expansion ?? 0.3 };
                f.StartRep = f.PlayerRep ?? 0;
                f.PlayerRep ??= 0;
                f.Wealth ??= 0;
                f.Stats = new FactionStats();
                f.Alive = true;
                return f;
            }).ToList(),
            Settlements = (sc.Settlements ?? []).Select(s => { s.PopAcc = 0; s.Shortage = []; s.LastRaided = -1e9; s.People = []; return s; }).ToList(),
        };
        var sim = new Simulation(pack, state);
        People.SeedPeople(sim);
        var fs = state.Factions;
        for (var i = 0; i < fs.Count; i++) for (var j = i + 1; j < fs.Count; j++)
            state.Relations[SimState.RelKey(fs[i].Id, fs[j].Id)] = sim.Baseline(fs[i], fs[j]);
        foreach (var r in sc.Relations ?? []) state.Relations[SimState.RelKey(r.A, r.B)] = r.Value;
        foreach (var k in state.Relations.Keys.ToList()) state.Stances[k] = Diplomacy.StanceFor(sim, k, "neutral", true);
        foreach (var s in state.Settlements)
            if (!Js.Truthy(s.Defense)) s.Defense = Js.Round(s.Population * (sim.Kinds.TryGetValue(s.Kind, out var kd) ? kd.Defense ?? 1 : 1) * sim.Rules.FightShare);
        return sim;
    }

    public static Simulation Load(ThemePack pack, string saveJson) => Load(pack, BfJson.Read<SimState>(saveJson));

    public static Simulation Load(ThemePack pack, SimState save)
    {
        var state = BfJson.Clone(save);
        if (state.Format != "badfactions-state") throw new ArgumentException("not a BadFactions save");
        var sim = new Simulation(pack, state);
        People.SeedPeople(sim);
        return sim;
    }

    /// <summary>a deep copy of the state, ready to serialise</summary>
    public SimState Save() { State.Rng = RngWords(); return BfJson.Clone(State); }
    public string SaveJson() { State.Rng = RngWords(); return BfJson.Write(State); }
    double[] RngWords() => Rng.State.Select(x => (double)x).ToArray();

    // ───────────────────────────────────────────────────────── time

    public double Hour => State.Hour;
    public double Day => Math.Floor(State.Hour / 24);

    /// <summary>advance by whole hours</summary>
    public void Advance(double hours)
    {
        for (var i = 0; i < Math.Floor(hours); i++) Tick();
    }

    void Tick()
    {
        State.Hour += 1;
        Groups.MoveGroups(this);
        if (State.Hour % 24 == 0)
        {
            Economy.Run(this);
            Diplomacy.Run(this);
            Groups.PlanCaravans(this);
            Groups.PlanRaids(this);
            Events.Run(this);
            People.Run(this);
            Player.DriftRep(this);
            Chronicle.PruneTraces(this);
            PruneIncidents();
        }
    }

    // ───────────────────────────────────────────────────────── lookups

    public Faction? Faction(string id) => State.Factions.Find(f => f.Id == id);
    public Settlement? Settlement(string id) => State.Settlements.Find(s => s.Id == id);
    public List<Settlement> SettlementsOf(string faction) => State.Settlements.Where(s => s.Faction == faction).ToList();
    public List<Settlement> SettlementsAt(string node) => State.Settlements.Where(s => s.Node == node).ToList();

    public double Relation(string a, string b) => a == b ? 100 : State.Relations.TryGetValue(SimState.RelKey(a, b), out var v) ? v : 0;
    public string Stance(string a, string b) => a == b ? "alliance" : State.Stances.TryGetValue(SimState.RelKey(a, b), out var s) ? s : "neutral";

    /// <summary>factions that will shoot each other's people on sight</summary>
    public bool AtWar(string a, string b) { var s = Stance(a, b); return s == "war" || (s == "hostile" && (IsMonstrous(a) || IsMonstrous(b))); }

    public bool CanTrade(string a, string b)
    {
        if (a == b) return true;
        if (IsMonstrous(a) || IsMonstrous(b)) return false;
        var s = Stance(a, b);
        return s != "war" && s != "hostile";
    }

    public bool IsMonstrous(string id) => Faction(id)?.IsMonstrous ?? false;

    // ───────────────────────────────────────────────────────── level of detail

    /// <summary>
    /// Which places the game is simulating in detail (where the player is). Raids reaching a focused
    /// place wait for the game ("raid.arrive" → <see cref="Groups.ResolveRaid"/>) instead of dice.
    /// </summary>
    public void SetFocus(IEnumerable<string> nodes) => State.Focus = nodes.Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
    public bool IsFocused(string node) => State.Focus.Contains(node);

    /// <summary>opinion two factions "naturally" have of each other, from their traits alone</summary>
    public double Baseline(Faction a, Faction b)
    {
        if (a.IsMonstrous || b.IsMonstrous) return -100;
        double v = 0;
        foreach (var (x, y) in new[] { (a, b), (b, a) })
            foreach (var t in x.Traits)
            {
                if (!Traits.TryGetValue(t, out var def)) continue;
                foreach (var u in y.Traits) v += (def.Opinions != null && def.Opinions.TryGetValue(u, out var o) ? o : 0) / 2;
                if (Js.Truthy(def.Kinship) && y.Traits.Contains(t)) v += def.Kinship!.Value / 2;
            }
        return Math.Max(-100, Math.Min(100, v));
    }

    /// <summary>behaviour after traits are applied, clamped 0 … 1</summary>
    public (double Aggression, double Trade, double Expansion) Behaviour(Faction f)
    {
        double ag = f.Behaviour?.Aggression ?? 0, tr = f.Behaviour?.Trade ?? 0, ex = f.Behaviour?.Expansion ?? 0;
        foreach (var t in f.Traits)
        {
            if (!Traits.TryGetValue(t, out var d)) continue;
            ag += d.Aggression ?? 0; tr += d.Trade ?? 0; ex += d.Expansion ?? 0;
        }
        static double C(double x) => Math.Max(0, Math.Min(1, x));
        return (C(ag), C(tr), C(ex));
    }

    // ───────────────────────────────────────────────────────── economy queries

    /// <summary>units per day the settlement eats or uses of a resource</summary>
    public double DailyNeed(Settlement s, string res)
    {
        if (IsMonstrous(s.Faction)) return 0;
        return s.Population * (Resources.TryGetValue(res, out var d) ? d.PerCapitaDaily ?? 0 : 0);
    }

    /// <summary>what the settlement thinks one unit is worth right now, in currency</summary>
    public double Price(Settlement s, string res)
    {
        if (!Resources.TryGetValue(res, out var def)) return 0;
        if (res == Pack.Currency) return 1;
        var need = DailyNeed(s, res);
        var want = need > 0 ? need * Rules.ReserveDays : Math.Max(2, s.Population * 0.1);
        var have = s.Get(res);
        var ratio = (want + 3) / (have + 3);
        var f = Math.Pow(ratio, Rules.PriceElasticity);
        return def.BasePrice * Math.Max(Rules.PriceMin, Math.Min(Rules.PriceMax, f));
    }

    /// <summary>spare units beyond the settlement's reserve</summary>
    public double Surplus(Settlement s, string res)
    {
        var keep = DailyNeed(s, res) * Rules.ReserveDays;
        var nominal = DailyNeed(s, res) > 0 ? 0 : Math.Max(2, s.Population * 0.1);
        return Math.Max(0, Math.Floor(s.Get(res) - keep - nominal));
    }

    // ───────────────────────────────────────────────────────── mutation helpers

    public string NewId(string prefix) => $"{prefix}{Js.Str(State.NextId++)}";

    public void AddStock(Settlement s, string res, double amount) => s.Stock[res] = Math.Max(0, s.Get(res) + amount);

    /// <summary>remember a deed; it moves opinion now and fades over time</summary>
    public void Incident(string actor, string target, double amount, string reason)
    {
        if (actor == target) return;
        State.Incidents.Add(new Incident { Hour = State.Hour, Actor = actor, Target = target, Amount = amount, Reason = reason });
        if (actor != "player")
        {
            var k = SimState.RelKey(actor, target);
            State.Relations[k] = Math.Max(-100, Math.Min(100, (State.Relations.TryGetValue(k, out var v) ? v : 0) + amount));
        }
    }

    /// <summary>sum of remembered deeds between two factions, faded by age</summary>
    public double Memory(string a, string b)
    {
        var half = Rules.IncidentHalfLifeDays * 24;
        double v = 0;
        foreach (var i in State.Incidents)
            if ((i.Actor == a && i.Target == b) || (i.Actor == b && i.Target == a))
                v += i.Amount * Math.Pow(0.5, (State.Hour - i.Hour) / half);
        return Math.Max(-60, Math.Min(40, v));
    }

    void PruneIncidents()
    {
        var half = Rules.IncidentHalfLifeDays * 24;
        State.Incidents = State.Incidents.Where(i => Math.Abs(i.Amount) * Math.Pow(0.5, (State.Hour - i.Hour) / half) > 0.5).ToList();
    }

    // ───────────────────────────────────────────────────────── events

    /// <summary>listen to one event type, or "*" for all; returns a function that stops listening</summary>
    public Action On(string type, Action<SimEvent> fn)
    {
        if (!listeners.TryGetValue(type, out var list)) listeners[type] = list = [];
        list.Add(fn);
        return () => list.Remove(fn);
    }

    public void Emit(string type, string text, SimEvent? extra = null)
    {
        var e = extra ?? new SimEvent();
        e.Hour = State.Hour; e.Type = type; e.Text = text;
        State.Log.Add(e);
        BadFactions.Chronicle.Record(this, e);
        if (State.Log.Count > Rules.LogLimit) State.Log.RemoveRange(0, State.Log.Count - (int)Rules.LogLimit);
        foreach (var fn in listeners.TryGetValue(type, out var l) ? l.ToList() : []) fn(e);
        foreach (var fn in listeners.TryGetValue("*", out var all) ? all.ToList() : []) fn(e);
    }
}
