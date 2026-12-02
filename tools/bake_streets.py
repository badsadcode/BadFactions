#!/usr/bin/env python3
"""
Bake the detailed Warsaw map for POPIÓŁ: streets, buildings, parks, water and railways from
OpenStreetMap, cut into small tiles the game loads as you move around.

    pip install osmium shapely
    curl -o tools/.cache/osm/Warsaw.osm.pbf https://download.bbbike.org/osm/bbbike/Warsaw/Warsaw.osm.pbf
    python3 tools/bake_streets.py

Writes public/data/warsaw/
    index.json              which tiles exist, tile sizes, coordinate frame
    z0/<tx>_<ty>.json       4 km tiles: main roads, rail, water, big green areas (zoomed out)
    z1/<tx>_<ty>.json       1 km tiles: everything, including every building (zoomed in)
    walk.json               the street network for walking (see bake_walk)

Coordinates: metres in the game's flat frame (same as src/game/warsaw.ts: x east, y south,
origin near the Palace of Culture), stored relative to each tile's corner, rounded to whole
metres, delta-encoded ([x0, y0, dx1, dy1, ...]) to keep files small.

Map data © OpenStreetMap contributors, ODbL 1.0.
"""
import json, math, os, sys, time
from collections import defaultdict

import osmium
from shapely import wkb as shapely_wkb
from shapely.geometry import box, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection
from shapely.ops import transform

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PBF = os.path.join(ROOT, 'tools', '.cache', 'osm', 'Warsaw.osm.pbf')
OUT = os.path.join(ROOT, 'public', 'data', 'warsaw')
CITY = os.path.join(ROOT, 'public', 'data', 'warsaw.geo.json')

# must match src/game/warsaw.ts
LON0, LAT0, KX, KY = 21.0, 52.23, 68.2, 111.2
Z0, Z1 = 4000, 1000  # tile sizes in metres
MARGIN = 1500        # bake a little beyond the city limits

def to_m(lon, lat):
    return (lon - LON0) * KX * 1000.0, -(lat - LAT0) * KY * 1000.0

# ───────────────────────────────────────────────────────── what we keep

ROADS = {
    'motorway': 'major', 'trunk': 'major', 'primary': 'major', 'motorway_link': 'major', 'trunk_link': 'major', 'primary_link': 'major',
    'secondary': 'mid', 'tertiary': 'mid', 'secondary_link': 'mid', 'tertiary_link': 'mid',
    'residential': 'minor', 'unclassified': 'minor', 'living_street': 'minor', 'pedestrian': 'minor', 'road': 'minor',
    'track': 'path', 'path': 'path', 'bridleway': 'path',
}
# overview level only gets the important lines
Z0_LINES = {'major', 'mid', 'rail', 'river'}


def area_class(tags):
    if 'building' in tags and tags.get('building') != 'no':
        return 'bld'
    w, l, n, le = tags.get('water'), tags.get('landuse'), tags.get('natural'), tags.get('leisure')
    if n == 'water' or w or tags.get('waterway') == 'riverbank' or l in ('reservoir', 'basin'):
        return 'water'
    if l == 'forest' or n == 'wood':
        return 'forest'
    if l == 'allotments':
        return 'allot'
    if l == 'cemetery' or tags.get('amenity') == 'grave_yard':
        return 'cem'
    if le in ('park', 'garden', 'golf_course', 'nature_reserve') or l in ('grass', 'recreation_ground', 'village_green', 'meadow'):
        return 'park'
    if l in ('farmland', 'farmyard', 'orchard'):
        return 'field'
    if l in ('industrial', 'railway', 'brownfield', 'construction', 'landfill', 'quarry'):
        return 'ind'
    return None


def line_class(tags):
    hw = tags.get('highway')
    if hw in ROADS and tags.get('area') != 'yes':
        if tags.get('tunnel') in ('yes', 'building_passage') and ROADS[hw] != 'major':
            return None
        return ROADS[hw]
    if hw in ('service', 'steps') and tags.get('service') not in ('parking_aisle', 'drive-through') and tags.get('area') != 'yes':
        return 'walk'  # not drawn: only joins up the walking network
    rw = tags.get('railway')
    if rw in ('rail', 'light_rail', 'narrow_gauge') and tags.get('tunnel') != 'yes' and tags.get('service') is None:
        return 'rail'
    if rw == 'tram':
        return 'tram'
    if tags.get('waterway') in ('river', 'canal'):
        return 'river'
    if tags.get('waterway') in ('stream', 'ditch', 'drain'):
        return 'stream'
    return None


def _num(v):
    try:
        return float(str(v).split(';')[0].replace(',', '.').replace('m', '').strip())
    except (TypeError, ValueError):
        return None


def building_facts(tags):
    """What BadBuilding wants to know to pick a believable style (all optional)."""
    year = None
    sd = tags.get('start_date') or tags.get('building:start_date')
    if sd:
        digits = ''.join(ch for ch in sd[:4] if ch.isdigit())
        year = int(digits) if len(digits) == 4 else None
    levels = _num(tags.get('building:levels'))
    height = _num(tags.get('height'))
    return {
        'type': tags.get('building'),
        'levels': int(levels) if levels and 0 < levels < 80 else None,
        'height': round(height, 1) if height and 0 < height < 300 else None,
        'year': year,
        'heritage': 1 if tags.get('heritage') or tags.get('historic') in ('building', 'monument', 'castle', 'church') else 0,
        'material': tags.get('building:material'),
        'roof': tags.get('roof:shape'),
        'number': tags.get('addr:housenumber'),
        'name': tags.get('name'),
    }


# facts are stored per tile as a compact table: strings go into a small dictionary
FACT_KEYS = ['type', 'levels', 'height', 'year', 'heritage', 'material', 'roof', 'number', 'name']


class Collect(osmium.SimpleHandler):
    """Collect shapes as shapely geometries in metres."""

    def __init__(self, bounds):
        super().__init__()
        self.wkb = osmium.geom.WKBFactory()
        self.bounds = bounds
        self.lines = []   # (class, LineString, name, bridge)
        self.areas = []   # (class, Polygon|MultiPolygon)
        self.n = 0

    def _proj(self, g):
        return transform(lambda x, y, z=None: to_m(x, y), g)

    def way(self, w):
        tags = w.tags
        c = line_class(tags)
        if not c:
            return
        try:
            g = self._proj(shapely_wkb.loads(self.wkb.create_linestring(w), hex=True))
        except Exception:
            return
        if not g.intersects(self.bounds):
            return
        name = tags.get('name') if c in ('major', 'mid', 'minor') else None
        self.lines.append((c, g, name, tags.get('bridge') == 'yes'))

    def area(self, a):
        c = area_class(a.tags)
        if not c:
            return
        try:
            g = self._proj(shapely_wkb.loads(self.wkb.create_multipolygon(a), hex=True))
        except Exception:
            return
        if not g.is_valid:
            g = g.buffer(0)
        if g.is_empty or not g.intersects(self.bounds):
            return
        self.areas.append((c, g, building_facts(a.tags) if c == 'bld' else None))
        self.n += 1
        if self.n % 50000 == 0:
            print(f'  {self.n} areas…', flush=True)

# ───────────────────────────────────────────────────────── encoding

def enc(coords, ox, oy):
    """[x0, y0, dx, dy, ...] in whole metres relative to the tile corner; drops repeated points."""
    out, px, py = [], None, None
    for x, y in coords:
        ix, iy = int(round(x - ox)), int(round(y - oy))
        if px is None:
            out += [ix, iy]
        elif (ix, iy) != (px, py):
            out += [ix - px, iy - py]
        else:
            continue
        px, py = ix, iy
    return out


def parts(g):
    if g.is_empty:
        return []
    if isinstance(g, (Polygon, LineString)):
        return [g]
    if isinstance(g, (MultiPolygon, MultiLineString, GeometryCollection)):
        return [p for q in g.geoms for p in parts(q)]
    return []


def poly_rings(p, ox, oy):
    rings = [enc(p.exterior.coords, ox, oy)] + [enc(r.coords, ox, oy) for r in p.interiors if r.length > 30]
    return [r for r in rings if len(r) >= 6]


def tiles_for(bounds, size):
    x0, y0, x1, y1 = bounds
    for tx in range(math.floor(x0 / size), math.floor(x1 / size) + 1):
        for ty in range(math.floor(y0 / size), math.floor(y1 / size) + 1):
            yield tx, ty

# ───────────────────────────────────────────────────────── main

def main():
    t0 = time.time()
    with open(CITY, encoding='utf-8') as f:
        city = next(ft for ft in json.load(f)['features'] if ft['properties']['kind'] == 'city')
    ring = city['geometry']['coordinates'][0] if city['geometry']['type'] == 'Polygon' else max((p[0] for p in city['geometry']['coordinates']), key=len)
    pts = [to_m(lon, lat) for lon, lat in ring]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    bx = (min(xs) - MARGIN, min(ys) - MARGIN, max(xs) + MARGIN, max(ys) + MARGIN)
    bounds = box(*bx)

    print('reading', PBF, flush=True)
    h = Collect(bounds)
    h.apply_file(PBF, locations=True, idx='flex_mem')
    print(f'  {len(h.lines)} lines, {len(h.areas)} areas in {time.time() - t0:.0f}s', flush=True)

    z0 = defaultdict(lambda: defaultdict(list))
    z1 = defaultdict(lambda: defaultdict(list))
    labels = defaultdict(dict)  # z1 tile -> name -> (length, x, y, angle)

    def put_line(store, size, cls, g, tol):
        for tx, ty in tiles_for(g.bounds, size):
            cell = box(tx * size, ty * size, (tx + 1) * size, (ty + 1) * size)
            if not g.intersects(cell):
                continue
            for piece in parts(g.intersection(cell)):
                if not isinstance(piece, LineString):
                    continue
                piece = piece.simplify(tol)
                e = enc(piece.coords, tx * size, ty * size)
                if len(e) >= 4:
                    store[(tx, ty)][cls].append(e)
                yield tx, ty, piece

    print('cutting lines…', flush=True)
    for cls, g, name, bridge in h.lines:
        if cls == 'walk':
            continue
        layer = cls + ('_br' if bridge and cls in ('major', 'mid', 'minor') else '')
        for tx, ty, piece in put_line(z1, Z1, layer, g, 0.8):
            if name and piece.length > 60:
                best = labels[(tx, ty)].get(name)
                if not best or piece.length > best[0]:
                    m = piece.interpolate(0.5, normalized=True)
                    a = piece.interpolate(0.45, normalized=True); b = piece.interpolate(0.55, normalized=True)
                    ang = math.atan2(b.y - a.y, b.x - a.x)
                    if ang > math.pi / 2: ang -= math.pi
                    if ang < -math.pi / 2: ang += math.pi
                    labels[(tx, ty)][name] = (piece.length, m.x - tx * Z1, m.y - ty * Z1, ang)
        if cls in Z0_LINES:
            for _ in put_line(z0, Z0, layer.replace('_br', ''), g, 6):
                pass

    print('cutting areas…', flush=True)
    facts = defaultdict(list)  # z1 tile -> one facts row per building, same order as 'bld'
    for cls, g, fa in h.areas:
        if cls == 'bld':
            # buildings are small: keep them whole, in the tile of their centre
            c = g.centroid
            tx, ty = math.floor(c.x / Z1), math.floor(c.y / Z1)
            for p in parts(g.simplify(0.6)):
                if isinstance(p, Polygon) and p.area >= 12:
                    r = enc(p.exterior.coords, tx * Z1, ty * Z1)
                    if len(r) >= 6:
                        z1[(tx, ty)]['bld'].append(r)
                        facts[(tx, ty)].append(fa)
            continue
        for store, size, tol, min_area in ((z1, Z1, 1.0, 40), (z0, Z0, 8.0, 4000)):
            if store is z0 and cls in ('ind', 'field', 'cem', 'allot') and g.area < 40000:
                continue
            for tx, ty in tiles_for(g.bounds, size):
                cell = box(tx * size, ty * size, (tx + 1) * size, (ty + 1) * size)
                if not g.intersects(cell):
                    continue
                for p in parts(g.intersection(cell)):
                    if not isinstance(p, Polygon) or p.area < min_area:
                        continue
                    rings = poly_rings(p.simplify(tol), tx * size, ty * size)
                    if rings:
                        store[(tx, ty)][cls].append(rings)

    # building facts: rows of [type, levels, height, year, heritage, material, roof, number, name]
    # with strings replaced by indexes into the tile's 'bs' (string) table; null where unknown
    for key, rows in facts.items():
        strings, index, table = [], {}, []
        for fa in rows:
            row = []
            for k in FACT_KEYS:
                v = fa.get(k)
                if isinstance(v, str):
                    if v not in index:
                        index[v] = len(strings); strings.append(v)
                    v = index[v]
                row.append(v)
            while row and row[-1] is None:
                row.pop()
            table.append(row)
        z1[key]['bf'] = table
        z1[key]['bs'] = strings

    for (tx, ty), names in labels.items():
        z1[(tx, ty)]['labels'] = [[n, round(x), round(y), round(a, 2)] for n, (_, x, y, a) in sorted(names.items(), key=lambda kv: -kv[1][0])[:12]]

    # write
    for d in ('z0', 'z1'):
        os.makedirs(os.path.join(OUT, d), exist_ok=True)
        for f in os.listdir(os.path.join(OUT, d)):
            os.remove(os.path.join(OUT, d, f))
    total = 0
    for name, store in (('z0', z0), ('z1', z1)):
        for (tx, ty), layers in store.items():
            p = os.path.join(OUT, name, f'{tx}_{ty}.json')
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(layers, f, ensure_ascii=False, separators=(',', ':'))
            total += os.path.getsize(p)
    index = {
        'format': 'popiol-tiles', 'version': 1,
        'attribution': '© OpenStreetMap contributors, ODbL 1.0',
        'source': 'BBBike Warsaw extract',
        'frame': {'lon0': LON0, 'lat0': LAT0, 'kx': KX, 'ky': KY, 'units': 'm'},
        'z0': {'size': Z0, 'tiles': sorted(f'{tx}_{ty}' for tx, ty in z0)},
        'z1': {'size': Z1, 'tiles': sorted(f'{tx}_{ty}' for tx, ty in z1)},
    }
    with open(os.path.join(OUT, 'index.json'), 'w') as f:
        json.dump(index, f, separators=(',', ':'))
    print(f'wrote {len(z0)} z0 + {len(z1)} z1 tiles, {total / 1e6:.1f} MB, in {time.time() - t0:.0f}s', flush=True)

    bake_walk(h, bounds)


# ───────────────────────────────────────────────────────── walking network

WALKABLE = {'major', 'mid', 'minor', 'path', 'walk'}

def bake_walk(h, bounds):
    """
    A street graph for walking: every road and path, snapped to a 3 m grid so crossings join,
    then collapsed so only junctions and dead ends remain as nodes. Edges keep their shape
    (for drawing the route) and their length.
      walk.json = { "nodes": [x, y, x, y, ...], "edges": [[a, b, len, [dx, dy, ...]], ...] }
    """
    t0 = time.time()
    snap = lambda x, y: (int(round(x / 3)), int(round(y / 3)))
    adj = defaultdict(set)
    seg_pts = {}
    for cls, g, _, _ in h.lines:
        if cls not in WALKABLE:
            continue
        for piece in parts(g.intersection(bounds)):
            if not isinstance(piece, LineString):
                continue
            # no simplifying here: it can delete the very vertex where two streets meet
            coords = [snap(x, y) for x, y in piece.coords]
            for a, b in zip(coords, coords[1:]):
                if a != b:
                    adj[a].add(b); adj[b].add(a)
    # keep only the biggest connected piece of the network: a route that starts on an
    # isolated scrap of footpath would never get anywhere
    comp, best = {}, set()
    for p0 in adj:
        if p0 in comp:
            continue
        stack, members = [p0], []
        comp[p0] = True
        while stack:
            q = stack.pop(); members.append(q)
            for r in adj[q]:
                if r not in comp:
                    comp[r] = True; stack.append(r)
        if len(members) > len(best):
            best = set(members)
    adj = {p: n for p, n in adj.items() if p in best}
    # junctions: points that aren't simply on the way through
    keep = {p for p, n in adj.items() if len(n) != 2}
    index, nodes, edges, seen = {}, [], [], set()
    def nid(p):
        if p not in index:
            index[p] = len(nodes) // 2
            nodes.extend([p[0] * 3, p[1] * 3])
        return index[p]
    for start in keep:
        for nxt in adj[start]:
            if (start, nxt) in seen:
                continue
            path = [start, nxt]
            prev, cur = start, nxt
            while cur not in keep:
                a, b = tuple(adj[cur])
                prev, cur = cur, (b if a == prev else a)
                path.append(cur)
                if cur == start:
                    break
            seen.add((start, path[1])); seen.add((path[-1], path[-2]))
            length = sum(math.hypot((q[0] - p[0]) * 3, (q[1] - p[1]) * 3) for p, q in zip(path, path[1:]))
            if length < 1:
                continue
            inner = []
            px, py = path[0]
            for q in path[1:-1]:
                inner += [(q[0] - px) * 3, (q[1] - py) * 3]
                px, py = q
            edges.append([nid(path[0]), nid(path[-1]), round(length), inner])
    with open(os.path.join(OUT, 'walk.json'), 'w') as f:
        json.dump({'format': 'popiol-walk', 'version': 1, 'nodes': nodes, 'edges': edges}, f, separators=(',', ':'))
    print(f'walk graph: {len(nodes) // 2} junctions, {len(edges)} streets, {os.path.getsize(os.path.join(OUT, "walk.json")) / 1e6:.1f} MB, {time.time() - t0:.0f}s', flush=True)


if __name__ == '__main__':
    if not os.path.exists(PBF):
        sys.exit(f'missing {PBF}; see the header of this file for the download command')
    main()
