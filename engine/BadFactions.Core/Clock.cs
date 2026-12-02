namespace BadFactions;

/// <summary>
/// Real-time driver: the world keeps moving at a fixed pace whatever the player does. It only ever
/// calls <see cref="Simulation.Advance"/> with whole hours, so it stays deterministic.
/// </summary>
public sealed class WorldClock(Simulation sim, double minutesPerSecond, double maxHoursPerTick = 24)
{
    public bool Paused;
    public double MinutesPerSecond = minutesPerSecond;
    double carry; // minutes not yet turned into hours

    /// <summary>minutes into the current simulation hour (for smooth local scenes)</summary>
    public double MinuteOfHour => carry;

    /// <summary>feed real seconds; returns the game minutes that passed</summary>
    public double Tick(double realSeconds) => Paused ? 0 : AddMinutes(realSeconds * MinutesPerSecond);

    /// <summary>move game time forward (actions that take time: sleeping, crafting, walking)</summary>
    public double AddMinutes(double min)
    {
        carry += min;
        var hours = Math.Floor(carry / 60);
        if (hours > maxHoursPerTick) { hours = maxHoursPerTick; carry = 0; }
        carry -= hours * 60;
        if (hours > 0) sim.Advance(hours);
        return min;
    }
}
