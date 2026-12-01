#!/usr/bin/env python3
"""
Bake the real Warsaw map for POPIÓŁ from OpenStreetMap (via the Nominatim API).

    python3 tools/fetch_osm.py          # writes public/data/warsaw.geo.json

Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
The baked file keeps that attribution; the game shows it on the map.

Nominatim's usage policy: max 1 request per second and a descriptive User-Agent. We cache raw
responses in tools/.cache so re-baking never hits the server twice for the same thing.
"""
import json, math, os, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'tools', '.cache')
OUT = os.path.join(ROOT, 'public', 'data', 'warsaw.geo.json')
UA = 'BadFactions-map-baker/0.1 (game data bake, low volume)'

# The 18 dzielnice of Warsaw. id = the code the game uses.
DISTRICTS = [
    ('bemowo', 'Bemowo'), ('bialoleka', 'Białołęka'), ('bielany', 'Bielany'), ('mokotow', 'Mokotów'),
    ('ochota', 'Ochota'), ('praga_pld', 'Praga-Południe'), ('praga_pln', 'Praga-Północ'),
    ('rembertow', 'Rembertów'), ('srodmiescie', 'Śródmieście'), ('targowek', 'Targówek'),
    ('ursus', 'Ursus'), ('ursynow', 'Ursynów'), ('wawer', 'Wawer'), ('wesola', 'Wesoła'),
    ('wilanow', 'Wilanów'), ('wlochy', 'Włochy'), ('wola', 'Wola'), ('zoliborz', 'Żoliborz'),
]


def nominatim(params, key):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, key + '.json')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    url = 'https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode({**params, 'format': 'jsonv2'})
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.load(r)
            break
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503, 629) or attempt == 5:
                raise
            wait = 10 * (attempt + 1)  # the server asked us to slow down: back off politely
            print(f'  rate limited ({e.code}), waiting {wait}s')
            time.sleep(wait)
    time.sleep(3)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f)
    return data


def rnd(geom, d=5):
    """Round coordinates to ~1 m to keep the file small."""
    def walk(c):
        return [round(c[0], d), round(c[1], d)] if isinstance(c[0], (int, float)) else [walk(x) for x in c]
    return {'type': geom['type'], 'coordinates': walk(geom['coordinates'])}


def clip_bbox(geom, x0, y0, x1, y1):
    """Keep only line vertices inside the box (enough for a river that crosses it once)."""
    inside = lambda c: x0 <= c[0] <= x1 and y0 <= c[1] <= y1
    t, cs = geom['type'], geom['coordinates']
    if t == 'LineString':
        return {'type': t, 'coordinates': [c for c in cs if inside(c)]}
    if t == 'MultiLineString':
        return {'type': t, 'coordinates': [k for k in ([c for c in line if inside(c)] for line in cs) if len(k) > 1]}
    return geom


LEFT_BANK = {'bielany', 'zoliborz', 'srodmiescie', 'mokotow', 'wilanow'}
RIGHT_BANK = {'bialoleka', 'praga_pln', 'praga_pld', 'wawer'}


def outer_ring(geom):
    return geom['coordinates'][0] if geom['type'] == 'Polygon' else max((p[0] for p in geom['coordinates']), key=len)


def densify(ring, step=0.0015):
    out = []
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / step))
        out += [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) for i in range(n)]
    return out


def trace_vistula(features):
    """Midline between the left-bank and right-bank district outlines where they touch."""
    ring = lambda ids: [pt for f in features if f['properties'].get('id') in ids for pt in densify(outer_ring(f['geometry']))]
    left, right = ring(LEFT_BANK), ring(RIGHT_BANK)
    pts = []
    for x, y in left:
        # metres-ish distance (1 deg lat = 111 km, 1 deg lon = 68 km here)
        q = min(right, key=lambda r: ((r[0] - x) * 68) ** 2 + ((r[1] - y) * 111) ** 2)
        if ((q[0] - x) * 68) ** 2 + ((q[1] - y) * 111) ** 2 < 0.35 ** 2:  # within 350 m: a shared border
            pts.append(((x + q[0]) / 2, (y + q[1]) / 2))
    pts.sort(key=lambda p: p[1])  # the Vistula runs south to north through the city
    # thin to ~300 m spacing and smooth a little
    thin = [pts[0]]
    for p in pts[1:]:
        if math.hypot((p[0] - thin[-1][0]) * 68, (p[1] - thin[-1][1]) * 111) > 0.3:
            thin.append(p)
    sm = [thin[0]] + [((a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4) for a, b, c in zip(thin, thin[1:], thin[2:])] + [thin[-1]]
    return [[round(x, 5), round(y, 5)] for x, y in sm]


def main():
    features = []
    for did, name in DISTRICTS:
        res = nominatim({'q': f'{name}, Warszawa', 'polygon_geojson': 1, 'polygon_threshold': 0.0004,
                         'featuretype': 'settlement', 'limit': 5}, 'district_' + did)
        hit = next((r for r in res if r.get('geojson', {}).get('type') in ('Polygon', 'MultiPolygon')), None)
        if not hit:
            raise SystemExit(f'no polygon for {name}: {[r.get("display_name") for r in res]}')
        features.append({'type': 'Feature', 'properties': {'kind': 'district', 'id': did, 'name': name,
                         'osm': f"{hit['osm_type']}/{hit['osm_id']}"}, 'geometry': rnd(hit['geojson'])})
        print('district', name, hit['geojson']['type'])

    # The city outline (for the "edge of the map") and the Vistula.
    city = nominatim({'q': 'Warszawa', 'polygon_geojson': 1, 'polygon_threshold': 0.0004, 'limit': 3}, 'city')
    city = next(r for r in city if r.get('geojson', {}).get('type') in ('Polygon', 'MultiPolygon'))
    features.append({'type': 'Feature', 'properties': {'kind': 'city', 'id': 'warszawa', 'name': 'Warszawa'},
                     'geometry': rnd(city['geojson'])})

    # The Vistula. Nominatim only returns one short way of the river, but inside Warsaw the river *is*
    # the border between the left-bank and right-bank districts, so trace it from their shared edge.
    features.append({'type': 'Feature', 'properties': {'kind': 'river', 'id': 'wisla', 'name': 'Wisła'},
                     'geometry': {'type': 'LineString', 'coordinates': trace_vistula(features)}})
    print('river traced from district borders')

    out = {'type': 'FeatureCollection',
           'attribution': '© OpenStreetMap contributors, ODbL 1.0',
           'features': features}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')


if __name__ == '__main__':
    main()
