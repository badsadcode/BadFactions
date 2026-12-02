using System.Text.Json;

namespace BadFactions;

/// <summary>
/// Every tuning number of the simulation, in one place. A pack can override any of them
/// (<c>ThemePack.rules</c>) and a scenario again on top (<c>Scenario.rules</c>), so a slow
/// medieval world and a frantic zombie outbreak share the engine. Names match the JSON keys.
/// </summary>
public sealed class Rules
{
    /// <summary>share of the population that works (the rest are children, the old, guards)</summary>
    public double WorkShare = 0.55;
    /// <summary>share of the population that can fight</summary>
    public double FightShare = 0.25;
    /// <summary>how hard prices react to scarcity</summary>
    public double PriceElasticity = 0.75;
    public double PriceMin = 0.3;
    public double PriceMax = 5;
    /// <summary>days of stock a settlement wants to keep of anything it eats</summary>
    public double ReserveDays = 6;
    /// <summary>daily population growth when fed and housed</summary>
    public double GrowthDaily = 0.003;
    /// <summary>daily share of the population lost per day of missing an essential (grows with each day)</summary>
    public double StarvationDaily = 0.006;
    /// <summary>when an essential runs out, idle hands go foraging: units per worker per day</summary>
    public double ForageDaily = 0.8;
    /// <summary>opinion lost per day between factions whose settlements sit within FrictionHours of each other</summary>
    public double FrictionDaily = 0.6;
    public double FrictionHours = 12;
    /// <summary>daily chance per settlement of a random pack event</summary>
    public double EventChanceDaily = 0.03;
    /// <summary>half-life of remembered incidents, in days</summary>
    public double IncidentHalfLifeDays = 30;
    /// <summary>how fast opinion moves toward its target each day (0 … 1)</summary>
    public double RelationDrift = 0.08;
    /// <summary>stance thresholds: [enter, leave]</summary>
    public double[] AllianceAt = [60, 45];
    public double[] TradeAt = [15, 5];
    public double[] HostileAt = [-25, -15];
    public double[] WarAt = [-55, -40];
    /// <summary>max travel hours for caravans and raids</summary>
    public double CaravanRangeHours = 40;
    public double RaidRangeHours = 30;
    /// <summary>hours between raids on the same settlement</summary>
    public double RaidCooldownHours = 24 * 5;
    /// <summary>share of a defeated settlement's goods the raiders carry off</summary>
    public double LootShare = 0.3;
    /// <summary>chance per dangerous node passed that a group meets trouble, scaled by node danger</summary>
    public double WildernessLoss = 0.03;
    /// <summary>how much of a deed against one faction rubs off on its friends (and, inverted, its enemies)</summary>
    public double RepSpillover = 0.4;
    /// <summary>player reputation drifts back toward the faction's starting attitude, per day</summary>
    public double RepForgiveDaily = 0.15;
    public double LogLimit = 400;
    /// <summary>entries kept per place in its chronicle</summary>
    public double ChronicleLimit = 30;
    /// <summary>a raid handed to the game at a focused place is auto-resolved after this many hours</summary>
    public double FocusTimeoutHours = 3;
    /// <summary>how many named people a settlement keeps (capped by its kind's titles)</summary>
    public double NotablesPerSettlement = 4;

    /// <summary>apply overrides from JSON (a pack's or a scenario's "rules" object); unknown keys are ignored</summary>
    public Rules Apply(JsonElement? overrides)
    {
        if (overrides is not { ValueKind: JsonValueKind.Object } o) return this;
        foreach (var p in o.EnumerateObject())
        {
            double N() => p.Value.GetDouble();
            double[] P() => [p.Value[0].GetDouble(), p.Value[1].GetDouble()];
            switch (p.Name)
            {
                case "workShare": WorkShare = N(); break;
                case "fightShare": FightShare = N(); break;
                case "priceElasticity": PriceElasticity = N(); break;
                case "priceMin": PriceMin = N(); break;
                case "priceMax": PriceMax = N(); break;
                case "reserveDays": ReserveDays = N(); break;
                case "growthDaily": GrowthDaily = N(); break;
                case "starvationDaily": StarvationDaily = N(); break;
                case "forageDaily": ForageDaily = N(); break;
                case "frictionDaily": FrictionDaily = N(); break;
                case "frictionHours": FrictionHours = N(); break;
                case "eventChanceDaily": EventChanceDaily = N(); break;
                case "incidentHalfLifeDays": IncidentHalfLifeDays = N(); break;
                case "relationDrift": RelationDrift = N(); break;
                case "allianceAt": AllianceAt = P(); break;
                case "tradeAt": TradeAt = P(); break;
                case "hostileAt": HostileAt = P(); break;
                case "warAt": WarAt = P(); break;
                case "caravanRangeHours": CaravanRangeHours = N(); break;
                case "raidRangeHours": RaidRangeHours = N(); break;
                case "raidCooldownHours": RaidCooldownHours = N(); break;
                case "lootShare": LootShare = N(); break;
                case "wildernessLoss": WildernessLoss = N(); break;
                case "repSpillover": RepSpillover = N(); break;
                case "repForgiveDaily": RepForgiveDaily = N(); break;
                case "logLimit": LogLimit = N(); break;
                case "chronicleLimit": ChronicleLimit = N(); break;
                case "focusTimeoutHours": FocusTimeoutHours = N(); break;
                case "notablesPerSettlement": NotablesPerSettlement = N(); break;
            }
        }
        return this;
    }
}
