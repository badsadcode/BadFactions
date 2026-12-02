// The browser's door into BadBuilding. One call: a building described as JSON in, a GLB out.
//
//   { "id": "osm:w123", "seed": 42, "outer": [[x, y], ...], "holes": [[[x, y], ...]],
//     "type": "apartments", "levels": 5, "height": 16, "roof": "flat", "startYear": 1965,
//     "heritage": false, "material": "brick", "houseNumber": "12", "preset": null,
//     "neighbours": [[[x, y], ...], ...], "streets": [{ "points": [[x, y], ...], "halfWidth": 6 }],
//     "lod": 1 }
//
// Plan coordinates are metres, +x east, +y south (BadBuilding's +Z south). The GLB comes back with
// its origin at the bottom centre of the footprint's bounding box (BadBuilding's pivot).
using System.Numerics;
using System.Runtime.InteropServices.JavaScript;
using System.Text.Json;
using BadBuilding.Export;
using BadBuilding.Generation;
using BadBuilding.Model;

public static partial class Api
{
    static string lastInfo = "{}";

    [JSExport]
    internal static byte[] Generate(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var j = doc.RootElement;
        var req = new BuildingRequest
        {
            Id = Str(j, "id") ?? "building",
            Seed = j.TryGetProperty("seed", out var s) ? s.GetUInt64() : 1UL,
            Outer = new Ring(Points(j.GetProperty("outer"))),
            Holes = j.TryGetProperty("holes", out var h) ? h.EnumerateArray().Select(r => new Ring(Points(r))).ToList() : [],
            Type = Str(j, "type"),
            Levels = Int(j, "levels"),
            Height = Num(j, "height"),
            Roof = Str(j, "roof"),
            StartYear = Int(j, "startYear"),
            Heritage = j.TryGetProperty("heritage", out var her) && her.ValueKind == JsonValueKind.True,
            Material = Str(j, "material"),
            HouseNumber = Str(j, "houseNumber"),
            Preset = Str(j, "preset"),
            Neighbours = j.TryGetProperty("neighbours", out var n) ? n.EnumerateArray().Select(r => new Ring(Points(r))).ToList() : [],
            Streets = j.TryGetProperty("streets", out var st) ? st.EnumerateArray().Select(x => new StreetLine(Points(x.GetProperty("points")), Num(x, "halfWidth") ?? 4f)).ToList() : [],
            FromOsm = true,
        };
        var lod = Int(j, "lod") ?? 0;
        var b = BuildingGenerator.Generate(req);
        var glb = GlbWriter.Write(b, markers: false, lod: lod);
        var pivot = Noor.Pivot(b);
        lastInfo = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["status"] = b.Report.Status.ToString(),
            ["pivot"] = new[] { pivot.X, pivot.Y, pivot.Z },
            ["bytes"] = glb.Length,
        }, InfoJson.Default.DictionaryStringObject);
        return glb;
    }

    /// <summary>facts about the last generated building (status, pivot, size) as JSON</summary>
    [JSExport]
    internal static string LastInfo() => lastInfo;

    static List<Vector2> Points(JsonElement a) => a.EnumerateArray().Select(p => new Vector2(p[0].GetSingle(), p[1].GetSingle())).ToList();
    static string? Str(JsonElement j, string k) => j.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    static int? Int(JsonElement j, string k) => j.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : null;
    static float? Num(JsonElement j, string k) => j.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetSingle() : null;

    public static void Main() { }
}

[System.Text.Json.Serialization.JsonSerializable(typeof(Dictionary<string, object?>))]
[System.Text.Json.Serialization.JsonSerializable(typeof(float[]))]
[System.Text.Json.Serialization.JsonSerializable(typeof(string))]
[System.Text.Json.Serialization.JsonSerializable(typeof(int))]
internal partial class InfoJson : System.Text.Json.Serialization.JsonSerializerContext { }
