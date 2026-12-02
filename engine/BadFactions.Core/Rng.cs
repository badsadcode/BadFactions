namespace BadFactions;

/// <summary>
/// Deterministic RNG (sfc32). The whole simulation draws from one of these, and its 4-word state is
/// part of the saved game, so a save plus the same inputs always replays the same history.
/// Identical sequences to the JavaScript version (only 32-bit integer arithmetic).
/// </summary>
public sealed class Rng
{
    uint a, b, c, d;

    public Rng(uint[] state) { a = state[0]; b = state[1]; c = state[2]; d = state[3]; }

    public Rng(string seed)
    {
        var h = HashSeed(seed);
        a = h ^ 0x9e3779b9; b = h ^ 0x243f6a88; c = h ^ 0xb7e15162; d = 1;
        for (var i = 0; i < 12; i++) U32(); // warm up
    }

    public Rng(double seed) : this(Js.Str(seed)) { }

    /// <summary>raw 32-bit unsigned</summary>
    public uint U32()
    {
        var t = a + b + d;
        d += 1;
        a = b ^ (b >> 9);
        b = c + (c << 3);
        c = (c << 21) | (c >> 11);
        c += t;
        return t;
    }

    /// <summary>[0, 1)</summary>
    public double Next() => U32() / 4294967296.0;
    public double Range(double min, double max) => min + (max - min) * Next();
    /// <summary>integer in [min, max] inclusive</summary>
    public int Int(int min, int max) => min + (int)Math.Floor(Next() * (max - min + 1));
    public bool Chance(double p) => Next() < p;
    public T Pick<T>(IReadOnlyList<T> xs) => xs[(int)Math.Floor(Next() * xs.Count)];

    /// <summary>pick by weight (weights below 0 count as 0); null when nothing has weight</summary>
    public T? Weighted<T>(IReadOnlyList<T> xs, Func<T, double> weight) where T : class
    {
        double total = 0;
        foreach (var x in xs) total += Math.Max(0, weight(x));
        if (total <= 0) return null;
        var r = Next() * total;
        foreach (var x in xs) { r -= Math.Max(0, weight(x)); if (r < 0) return x; }
        return xs[^1];
    }

    public List<T> Shuffle<T>(List<T> xs)
    {
        for (var i = xs.Count - 1; i > 0; i--) { var j = (int)Math.Floor(Next() * (i + 1)); (xs[i], xs[j]) = (xs[j], xs[i]); }
        return xs;
    }

    /// <summary>a child generator for a named purpose</summary>
    public Rng Fork(string label) => new([U32() ^ HashSeed(label), U32(), U32(), U32()]);

    public uint[] State => [a, b, c, d];

    /// <summary>FNV-1a over the seed's text (UTF-16 code units, like JavaScript's charCodeAt)</summary>
    public static uint HashSeed(string s)
    {
        var h = 0x811c9dc5u;
        foreach (var ch in s) { h ^= ch; h *= 0x01000193u; }
        return h;
    }
}
