using System.Text.RegularExpressions;
using BadFactions.Systems;

namespace BadFactions;

/// <summary>
/// Places remember. Every event that happens somewhere is written into that node's chronicle, and
/// the bigger ones leave traces you can see when you arrive: smoke over a raided camp, fresh graves
/// after a famine, an empty gate where a settlement used to be.
/// </summary>
public static class Chronicle
{
    const double Day = 24;

    /// <summary>called for every event the simulation emits</summary>
    public static void Record(Simulation sim, SimEvent e)
    {
        var s = e.Settlement != null ? sim.Settlement(e.Settlement) : null;
        var node = e.Node ?? s?.Node;
        if (string.IsNullOrEmpty(node)) return;
        if (e.Type is "caravan.depart" or "caravan.arrive") return; // routine, not history
        if (!sim.State.Chronicle.TryGetValue(node, out var list)) sim.State.Chronicle[node] = list = [];
        // a famine repeats daily: keep one line per week of it
        if (e.Type == "famine" && list.Any(x => x.Type == "famine" && e.Hour - x.Hour < Day * 7)) return;
        list.Add(new ChronicleEntry { Hour = e.Hour, Type = e.Type, Text = e.Text, Factions = e.Factions });
        if (list.Count > sim.Rules.ChronicleLimit) list.RemoveRange(0, list.Count - (int)sim.Rules.ChronicleLimit);

        void Trace(string kind, string text, double days)
        {
            // one trace of a kind per place; a new one refreshes it
            sim.State.Traces = sim.State.Traces.Where(t => !(t.Node == node && t.Kind == kind)).ToList();
            sim.State.Traces.Add(new Trace { Node = node, Kind = kind, Text = text, Hour = e.Hour, Until = e.Hour + days * Day });
        }
        var won = e.Data != null && e.Data.TryGetValue("won", out var w) && w is true;
        switch (e.Type)
        {
            case "raid.result":
                if (won) { Trace("smoke", "Smoke still rises from burnt huts. People are clearing debris.", 4); Trace("bodies", "Bodies under sheets wait by the wall to be buried.", 2); Trace("graves", "A row of fresh graves, names scratched on boards.", 30); }
                else { Trace("barricades", "Fresh barricades and shell casings everywhere. The guards look pleased with themselves.", 6); Trace("bodies", "Dead raiders lie where they fell outside the gate.", 3); }
                if (s != null) People.Remember(s, won ? "the raid when they broke in" : "the night we drove the raiders off");
                break;
            case "raid.arrive": Trace("smoke", "Gunfire. Shouting. Something is burning.", 1); break;
            case "settlement.captured": Trace("banners", "New banners hang over the gate. The old ones are in the mud.", 20); Trace("graves", "Fresh graves outside the wall.", 30); break;
            case "settlement.abandoned": Trace("abandoned", "Empty. Doors hang open, the fire pit is cold. Whoever lived here is gone.", 120); break;
            case "famine": Trace("graves", "Small graves. Too many of them. The people here are thin and quiet.", 20); if (s != null) People.Remember(s, "the hungry days"); break;
            case "caravan.lost": Trace("wreckage", "An overturned cart and scattered crates. Someone did not make it home.", 10); break;
            case "person.died": Trace("graves", "A grave with flowers and a name you might have heard.", 30); if (s != null) People.Remember(s, e.Text); break;
            case "event":
                if (Regex.IsMatch(e.Text, "wedding|festival", RegexOptions.IgnoreCase)) Trace("festive", "Ribbons, bottles and a lot of hungover people.", 2);
                if (s != null) People.Remember(s, e.Text);
                break;
        }
    }

    public static List<ChronicleEntry> HistoryAt(Simulation sim, string node, double sinceHours = double.PositiveInfinity) =>
        sim.State.Chronicle.TryGetValue(node, out var l) ? l.Where(x => sim.State.Hour - x.Hour <= sinceHours).ToList() : [];

    public static List<Trace> TracesAt(Simulation sim, string node) => sim.State.Traces.Where(t => t.Node == node && t.Until > sim.State.Hour).ToList();

    public static void PruneTraces(Simulation sim) => sim.State.Traces = sim.State.Traces.Where(t => t.Until > sim.State.Hour).ToList();

    /// <summary>"3 days ago", "this morning", for UIs</summary>
    public static string Ago(double nowHour, double hour)
    {
        var h = nowHour - hour;
        if (h < 1) return "just now";
        if (h < 6) { var r = Js.Round(h); return $"{Js.Str(r)} hour{(r == 1 ? "" : "s")} ago"; }
        if (h < 24) return "earlier today";
        var d = Js.Round(h / 24);
        if (d == 1) return "yesterday";
        if (d < 14) return $"{Js.Str(d)} days ago";
        return $"{Js.Str(Js.Round(d / 7))} weeks ago";
    }
}
