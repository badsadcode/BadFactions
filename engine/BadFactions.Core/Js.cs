namespace BadFactions;

/// <summary>
/// The few places where JavaScript and C# disagree about arithmetic or text, done the JavaScript
/// way so worlds made by the web version and this one tell exactly the same story.
/// </summary>
public static class Js
{
    /// <summary>JavaScript Math.round: halves go up (C#'s Math.Round goes to even).</summary>
    public static double Round(double x) => Math.Floor(x + 0.5);

    /// <summary>JavaScript Math.hypot (V8's compensated version), not sqrt(x² + y²).</summary>
    public static double Hypot(double x, double y)
    {
        x = Math.Abs(x); y = Math.Abs(y);
        if (double.IsInfinity(x) || double.IsInfinity(y)) return double.PositiveInfinity;
        if (double.IsNaN(x) || double.IsNaN(y)) return double.NaN;
        var max = Math.Max(x, y);
        if (max == 0) return 0;
        double sum = 0, compensation = 0;
        foreach (var v in new[] { x, y })
        {
            var n = v / max;
            var summand = n * n - compensation;
            var preliminary = sum + summand;
            compensation = preliminary - sum - summand;
            sum = preliminary;
        }
        return Math.Sqrt(sum) * max;
    }

    /// <summary>JavaScript's `${number}`: whole numbers without a decimal point.</summary>
    public static string Str(double x)
    {
        if (double.IsNaN(x)) return "NaN";
        if (double.IsPositiveInfinity(x)) return "Infinity";
        if (double.IsNegativeInfinity(x)) return "-Infinity";
        if (x == Math.Floor(x) && Math.Abs(x) < 1e21) return ((long)x).ToString(System.Globalization.CultureInfo.InvariantCulture);
        return x.ToString("R", System.Globalization.CultureInfo.InvariantCulture);
    }

    /// <summary>JavaScript string comparison (by UTF-16 code units).</summary>
    public static bool Less(string a, string b) => string.CompareOrdinal(a, b) < 0;

    /// <summary>JavaScript truthiness of a number: 0 and NaN are false.</summary>
    public static bool Truthy(double? x) => x is double v && v != 0 && !double.IsNaN(v);
}
