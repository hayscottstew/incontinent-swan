"""
Builds the campus data used by the game from OpenStreetMap data.

Input : scripts/data/osm_campus.json      (Overpass API JSON, "out geom" format)
        scripts/data/cabq_buildings.txt   (City of Albuquerque building footprints with LiDAR heights)
        scripts/play_area.json            (outline of the playable campus, lat/lon)
        scripts/building_info.json        (per-building styles, height fixes, stepped massing)
Output: assets/maps/campus.json        (buildings, trees, pond, spawn point)
        assets/maps/landuse.png        (ground splat map: R=road, G=grass, B=walkway, A=water)
        docs/building_heights.md       (every building's height and where it came from)

Building shapes come from OpenStreetMap. Heights come from the City of Albuquerque /
Bernalillo County building footprint layer, whose HEIGHT field was measured from the
2010 MRCOG LiDAR survey (feet). building_info.json fixes the few cases where that
number is misleading and adds towers and other stepped parts.

Coordinate system (shared with the JavaScript code):
  1 world unit = 1 meter, origin at ORIGIN_LAT/ORIGIN_LON,
  +X = east, +Y = up, +Z = south (so -Z is north).

Usage:
  python scripts/generate_campus.py              # use the saved snapshot
  python scripts/generate_campus.py --download   # fetch fresh OSM and City data first
Needs: numpy, Pillow

Map data (c) OpenStreetMap contributors, ODbL 1.0.
Building heights: City of Albuquerque / Bernalillo County GIS (2012 footprints, 2010 MRCOG LiDAR).
"""
import json
import math
import os
import random
import sys
import urllib.parse
import urllib.request

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OSM_FILE = os.path.join(HERE, 'data', 'osm_campus.json')
CABQ_FILE = os.path.join(HERE, 'data', 'cabq_buildings.txt')
REPORT_FILE = os.path.join(HERE, '..', 'docs', 'building_heights.md')
INFO_FILE = os.path.join(HERE, 'building_info.json')
AREA_FILE = os.path.join(HERE, 'play_area.json')
OUT_DIR = os.path.join(HERE, '..', 'assets', 'maps')

# ----------------------------------------------------------------- world setup
ORIGIN_LAT, ORIGIN_LON = 35.0844, -106.6238          # center of the play area
M_PER_DEG_LAT = 110950.0
M_PER_DEG_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))

MAP_EXTENT_M = 840.0       # landuse.png covers -420..420 m in X and Z
MAP_PIXELS = 2048
EDGE_BUFFER_M = 22.0       # ground detail (roads, paths) kept just outside the outline
SUPERSAMPLE = 2            # draw at 2x and shrink, for smooth edges

FLOOR_HEIGHT = 4.0         # meters per building:levels
PARAPET = 1.0

STYLES = ['pueblo', 'modern', 'chapel', 'brick', 'garage', 'house']
# Multipliers on the stucco texture: UNM's Pueblo Revival buildings range from
# light sand to darker adobe brown.
ADOBE_TINTS = [[1.0, 1.0, 1.0], [0.96, 0.92, 0.86], [1.03, 1.0, 0.95], [0.92, 0.86, 0.78], [0.98, 0.95, 0.9]]

ROAD_WIDTHS = {            # meters
    'primary': 18.0, 'secondary': 12.0, 'secondary_link': 7.0, 'tertiary': 9.0,
    'residential': 7.5, 'unclassified': 7.0, 'living_street': 6.0, 'service': 5.0,
}
WALK_WIDTHS = {'pedestrian': 4.0, 'footway': 2.4, 'path': 1.6, 'cycleway': 2.0}

OVERPASS_QUERY = ('[out:json][timeout:90][bbox:35.0800,-106.6285,35.0885,-106.6170];'
                  '(way;relation[type=multipolygon];node[natural=tree];);out geom;')
OVERPASS_SERVERS = ['https://overpass-api.de/api/interpreter',
                    'https://maps.mail.ru/osm/tools/overpass/api/interpreter']

# City of Albuquerque public GIS: layer 76 = "Building Footprints" (3D outlines, HEIGHT in feet).
CABQ_URL = 'https://coageo.cabq.gov/cabqgeo/rest/services/public/fullviewer/MapServer/76/query'
CABQ_BBOX = '-106.6268,35.0807,-106.6213,35.0870'   # lon/lat box around the play area
FEET = 0.3048
PART_INSET = 0.25   # m; parts sit just inside the base walls so the two walls never z-fight


def to_local(lat, lon):
    """Latitude/longitude to local meters (equirectangular; fine at campus scale)."""
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = -(lat - ORIGIN_LAT) * M_PER_DEG_LAT
    return (x, z)


# Only the university: everything is filtered by this outline (see play_area.json).
OUTLINE = [to_local(lat, lon) for lat, lon in json.load(open(AREA_FILE, encoding='utf-8'))['outline']]
PLAY_MIN = (min(p[0] for p in OUTLINE), min(p[1] for p in OUTLINE))
PLAY_MAX = (max(p[0] for p in OUTLINE), max(p[1] for p in OUTLINE))


def in_play_area(p):
    return point_in_polygon(p, OUTLINE)


def download():
    body = urllib.parse.urlencode({'data': OVERPASS_QUERY}).encode()
    for url in OVERPASS_SERVERS:
        try:
            req = urllib.request.Request(url, data=body, headers={'User-Agent': 'IncontinentSwan-CS412/1.0'})
            with urllib.request.urlopen(req, timeout=120) as r:
                text = r.read().decode('utf-8')
            json.loads(text)
            os.makedirs(os.path.dirname(OSM_FILE), exist_ok=True)
            open(OSM_FILE, 'w', encoding='utf-8').write(text)
            print('downloaded', len(text), 'bytes from', url)
            return
        except Exception as e:  # try the next server
            print('download failed from', url, '-', e)
    sys.exit('Could not download OSM data.')


def download_cabq():
    """Saves the City footprints as compact text: one line per footprint,
    'OBJECTID|HEIGHT_FT|ring/ring', each ring 'dlat,dlon dlat,dlon ...' in millionths of a
    degree, deltas from the previous point (the first from 35.08 N, -106.63 W)."""
    params = urllib.parse.urlencode({
        'geometry': CABQ_BBOX, 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
        'spatialRel': 'esriSpatialRelIntersects', 'outFields': 'OBJECTID,HEIGHT',
        'returnGeometry': 'true', 'outSR': 4326, 'f': 'json'})
    req = urllib.request.Request(CABQ_URL + '?' + params, headers={'User-Agent': 'IncontinentSwan-CS412/1.0'})
    with urllib.request.urlopen(req, timeout=120) as r:
        features = json.loads(r.read().decode('utf-8'))['features']
    lines = []
    for f in sorted(features, key=lambda f: f['attributes']['OBJECTID']):
        rings = []
        for ring in f['geometry']['rings']:
            la, lo = 35080000, -106630000
            pts = []
            for p in ring[:-1]:                       # ArcGIS repeats the first point at the end
                y, x = round(p[1] * 1e6), round(p[0] * 1e6)
                pts.append('%d,%d' % (y - la, x - lo))
                la, lo = y, x
            rings.append(' '.join(pts))
        a = f['attributes']
        lines.append('%d|%s|%s' % (a['OBJECTID'], ('%.2f' % a['HEIGHT']).rstrip('0').rstrip('.'), '/'.join(rings)))
    open(CABQ_FILE, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('downloaded', len(lines), 'City building footprints')


def load_cabq():
    """City footprints as {'id', 'height' (m), 'rings' (local meters), 'center', 'area'}."""
    out = []
    for line in open(CABQ_FILE, encoding='utf-8').read().strip().split('\n'):
        oid, height_ft, geom = line.split('|')
        rings = []
        for ring_text in geom.split('/'):
            la, lo = 35080000, -106630000
            ring = []
            for pair in ring_text.split():
                dla, dlo = pair.split(',')
                la += int(dla)
                lo += int(dlo)
                ring.append(to_local(la / 1e6, lo / 1e6))
            rings.append(clean_ring(ring))
        out.append({'id': int(oid), 'height': float(height_ft) * FEET, 'rings': rings,
                    'center': polygon_centroid(rings[0]), 'area': abs(signed_area(rings[0])),
                    'bbox': ring_bbox(rings[0])})
    return out


# ----------------------------------------------------------------- geometry helpers

def signed_area(ring):
    """Shoelace formula in (x, z). Positive = counter-clockwise when viewed with +Z down."""
    a = 0.0
    for i in range(len(ring)):
        x0, z0 = ring[i]
        x1, z1 = ring[(i + 1) % len(ring)]
        a += x0 * z1 - x1 * z0
    return a * 0.5


def polygon_centroid(ring):
    """Area-weighted centroid (the plain vertex average is pulled toward detailed corners)."""
    a = cx = cz = 0.0
    for i in range(len(ring)):
        x0, z0 = ring[i]
        x1, z1 = ring[(i + 1) % len(ring)]
        cross = x0 * z1 - x1 * z0
        a += cross
        cx += (x0 + x1) * cross
        cz += (z0 + z1) * cross
    if abs(a) < 1e-9:
        return (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))
    return (cx / (3 * a), cz / (3 * a))


def clean_ring(points):
    """Drop the repeated closing point and consecutive duplicates."""
    out = []
    for p in points:
        if not out or abs(p[0] - out[-1][0]) > 1e-3 or abs(p[1] - out[-1][1]) > 1e-3:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-3 and abs(out[0][1] - out[-1][1]) < 1e-3:
        out.pop()
    return out


def stitch_ways(ways):
    """Join open ways that share end points into closed rings (OSM multipolygons)."""
    ways = [list(w) for w in ways]
    rings = []
    while ways:
        ring = ways.pop(0)
        changed = True
        while changed and (abs(ring[0][0] - ring[-1][0]) > 1e-3 or abs(ring[0][1] - ring[-1][1]) > 1e-3):
            changed = False
            for i, w in enumerate(ways):
                if np.allclose(w[0], ring[-1], atol=1e-3):
                    ring += w[1:]
                elif np.allclose(w[-1], ring[-1], atol=1e-3):
                    ring += w[::-1][1:]
                else:
                    continue
                ways.pop(i)
                changed = True
                break
        rings.append(ring)
    return rings


def point_in_polygon(p, ring):
    """Crossing-number (even-odd) test. The same idea is used in the GLSL ray tracer."""
    inside = False
    x, z = p
    n = len(ring)
    for i in range(n):
        x0, z0 = ring[i]
        x1, z1 = ring[(i + 1) % n]
        if (z0 > z) != (z1 > z):
            xc = x0 + (z - z0) * (x1 - x0) / (z1 - z0)
            if xc > x:
                inside = not inside
    return inside


def point_in_triangle(p, a, b, c):
    def cross(o, u, v):
        return (u[0] - o[0]) * (v[1] - o[1]) - (u[1] - o[1]) * (v[0] - o[0])
    d1, d2, d3 = cross(a, b, p), cross(b, c, p), cross(c, a, p)
    has_neg = d1 < -1e-9 or d2 < -1e-9 or d3 < -1e-9
    has_pos = d1 > 1e-9 or d2 > 1e-9 or d3 > 1e-9
    return not (has_neg and has_pos)


def segments_cross(a, b, c, d):
    """Proper intersection of segments ab and cd (shared end points do not count)."""
    def orient(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
    return (o1 * o2 < -1e-9) and (o3 * o4 < -1e-9)


def bridge_holes(outer, holes):
    """
    Turn a polygon with holes into one simple ring by cutting a 'bridge' from each
    hole to a visible outer vertex. Works on vertex indices so the triangles can
    point back at the original rings. outer must be CCW, holes CW (same as signed_area sign rule).
    """
    poly = list(outer)                       # list of (index, point)
    holes = sorted(holes, key=lambda h: -max(p[0] for _, p in h))
    for hole in holes:
        hi = max(range(len(hole)), key=lambda k: hole[k][1][0])
        hp = hole[hi][1]
        best, best_d = None, float('inf')
        all_edges = [(poly[k][1], poly[(k + 1) % len(poly)][1]) for k in range(len(poly))]
        for other in holes:
            all_edges += [(other[k][1], other[(k + 1) % len(other)][1]) for k in range(len(other))]
        for k, (_, op) in enumerate(poly):
            d = (op[0] - hp[0]) ** 2 + (op[1] - hp[1]) ** 2
            if d >= best_d:
                continue
            if any(segments_cross(hp, op, e0, e1) for e0, e1 in all_edges):
                continue
            best, best_d = k, d
        if best is None:
            best = min(range(len(poly)), key=lambda k: (poly[k][1][0] - hp[0]) ** 2 + (poly[k][1][1] - hp[1]) ** 2)
        hole_loop = hole[hi:] + hole[:hi + 1]
        poly = poly[:best + 1] + hole_loop + [poly[best]] + poly[best + 1:]
    return poly


def ear_clip(poly):
    """Classic ear clipping on a simple CCW ring of (index, point). Returns index triples."""
    verts = list(poly)
    tris = []
    guard = 0
    while len(verts) > 3 and guard < 10000:
        guard += 1
        n = len(verts)
        found = False
        for i in range(n):
            ia, a = verts[i - 1]
            ib, b = verts[i]
            ic, c = verts[(i + 1) % n]
            convex = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            if convex <= 1e-9:
                continue
            blocked = False
            for j in range(n):
                if j in (i - 1 if i > 0 else n - 1, i, (i + 1) % n):
                    continue
                pj = verts[j][1]
                if pj in (a, b, c):
                    continue
                if point_in_triangle(pj, a, b, c):
                    blocked = True
                    break
            if blocked:
                continue
            tris.append((ia, ib, ic))
            verts.pop(i)
            found = True
            break
        if not found:   # degenerate input: clip the first vertex anyway so we always finish
            ia, ib, ic = verts[-1][0], verts[0][0], verts[1][0]
            tris.append((ia, ib, ic))
            verts.pop(0)
    if len(verts) == 3:
        tris.append((verts[0][0], verts[1][0], verts[2][0]))
    return tris


def triangulate(rings):
    """rings[0] is the outer ring, the rest are holes. Returns flat index list."""
    offset = 0
    indexed = []
    for ring in rings:
        indexed.append([(offset + k, (p[0], p[1])) for k, p in enumerate(ring)])
        offset += len(ring)
    # With +Z pointing south, the shoelace sign flips compared to a math x/y plot.
    outer = indexed[0]
    if signed_area([p for _, p in outer]) < 0:
        outer = outer[::-1]
    holes = []
    for h in indexed[1:]:
        if signed_area([p for _, p in h]) > 0:
            h = h[::-1]
        holes.append(h)
    poly = bridge_holes(outer, holes) if holes else outer
    tris = ear_clip(poly)
    return [i for t in tris for i in t]


# ----------------------------------------------------------------- OSM parsing

def element_rings(e):
    """Return (outer_rings, inner_rings) in local meters for a way or multipolygon relation."""
    if e['type'] == 'way':
        return [clean_ring([to_local(p['lat'], p['lon']) for p in e['geometry']])], []
    outers, inners = [], []
    for m in e.get('members', []):
        if m.get('type') != 'way' or 'geometry' not in m:
            continue
        pts = [to_local(p['lat'], p['lon']) for p in m['geometry']]
        (inners if m.get('role') == 'inner' else outers).append(pts)
    return ([clean_ring(r) for r in stitch_ways(outers)],
            [clean_ring(r) for r in stitch_ways(inners)])


def osm_height(tags, area):
    """Fallback height from OSM tags, for buildings the City data does not cover
    (mostly sheds, kiosks and greenhouses built after 2012)."""
    if 'height' in tags:
        try:
            return float(tags['height'].split()[0]), 'OSM height tag'
        except ValueError:
            pass
    if 'building:levels' in tags:
        try:
            return float(tags['building:levels']) * FLOOR_HEIGHT + PARAPET, 'OSM building:levels'
        except ValueError:
            pass
    kind = tags.get('building', 'yes')
    if kind in ('house', 'residential', 'detached'):
        return 5.0, 'default (house)'
    if kind in ('garage', 'shed', 'shelter'):
        return 3.2, 'default (shed)'
    if area < 300:
        return FLOOR_HEIGHT + 0.5, 'default (small, 1 floor)'
    return 2 * FLOOR_HEIGHT + PARAPET, 'default (2 floors)'


def ring_bbox(ring):
    xs = [p[0] for p in ring]
    zs = [p[1] for p in ring]
    return min(xs), min(zs), max(xs), max(zs)


def lidar_match(b, city, step=1.0):
    """The City footprint that covers most of an OSM building. Overlap is measured by
    testing a 1 m grid of points inside the OSM outline. A match needs at least 30% of
    the smaller of the two outlines in common."""
    x0, z0, x1, z1 = ring_bbox(b['rings'][0])
    samples = [(x0 + (i + 0.5) * step, z0 + (j + 0.5) * step)
               for i in range(int((x1 - x0) / step) + 1) for j in range(int((z1 - z0) / step) + 1)]
    samples = [p for p in samples if point_in_polygon(p, b['rings'][0])]
    best, best_overlap = None, 0.0
    for c in city:
        cx0, cz0, cx1, cz1 = c['bbox']
        if cx0 > x1 or cx1 < x0 or cz0 > z1 or cz1 < z0:
            continue
        overlap = sum(1 for p in samples if point_in_polygon(p, c['rings'][0])) * step * step
        if overlap > best_overlap and overlap >= 0.3 * min(b['area'], c['area']):
            best, best_overlap = c, overlap
    return best


def assign_heights(buildings, city, info_table):
    """building_info.json height > City LiDAR height > OSM tags > defaults."""
    for b in buildings:
        info = info_table.get(b['name'], {})
        match = lidar_match(b, city)
        b['lidar'] = round(match['height'], 1) if match else None
        b['lidar_id'] = match['id'] if match else None
        if b['canopy']:
            b['base'], b['height'], b['source'] = 3.0, 3.6, 'covered walkway'
        elif 'height' in info:
            b['height'], b['source'] = float(info['height']), 'building_info.json'
        elif match:
            b['height'], b['source'] = round(match['height'], 1), 'City LiDAR'
        else:
            b['height'], b['source'] = osm_height(b['tags'], b['area'])
        b['height'] = round(b['height'], 2)


def building_style(tags, info, name):
    if 'style' in info:
        return STYLES.index(info['style'])
    kind = tags.get('building', 'yes')
    if kind in ('house', 'residential', 'detached', 'garage', 'shed'):
        return STYLES.index('house')
    if kind == 'industrial':
        return STYLES.index('brick')
    if tags.get('amenity') == 'parking' or 'Parking' in name or 'Garage' in name:
        return STYLES.index('garage')
    if kind == 'chapel':
        return STYLES.index('chapel')
    return STYLES.index('pueblo')


def collect_buildings(elements, info_table, rng):
    buildings = []
    for e in elements:
        tags = e.get('tags', {})
        if 'building' not in tags or tags['building'] == 'no' or e['type'] == 'node':
            continue
        outers, inners = element_rings(e)
        name = tags.get('name', '')
        info = info_table.get(name, {})
        for outer in outers:
            if len(outer) < 3:
                continue
            area = abs(signed_area(outer))
            if area < 25.0:
                continue
            cx, cz = polygon_centroid(outer)
            if not in_play_area((cx, cz)):
                continue
            holes = [h for h in inners if len(h) >= 3 and point_in_polygon(h[0], outer)]
            canopy = tags['building'] == 'roof' or info.get('canopy', False)
            tint = info.get('tint', rng.choice(ADOBE_TINTS))
            vary = rng.uniform(0.96, 1.04)
            buildings.append({
                'name': name,
                'style': building_style(tags, info, name),
                'tint': [round(t * vary, 3) for t in tint],
                'base': 0.0,
                'height': 0.0,          # filled in by assign_heights
                'canopy': canopy,
                'tags': tags,
                'rings': [outer] + holes,
                'area': area,
                'center': (cx, cz),
                'is_relation': e['type'] == 'relation',
                'tag_count': len(tags),
            })
    return dedupe(buildings)


def building_frame(ring):
    """A building's own axes: u runs along its longest wall (turned to point roughly east),
    v is 90 degrees from it (roughly south). Returns (origin, u, v)."""
    best = (0.0, (1.0, 0.0))
    for i in range(len(ring)):
        (ax, az), (bx, bz) = ring[i], ring[(i + 1) % len(ring)]
        length = math.hypot(bx - ax, bz - az)
        if length > best[0]:
            best = (length, ((bx - ax) / length, (bz - az) / length))
    ux, uz = best[1]
    for _ in range(4):                          # rotate by 90 degrees until u points east-ish
        if ux >= abs(uz):
            break
        ux, uz = -uz, ux
    return polygon_centroid(ring), (ux, uz), (-uz, ux)


def frame_to_world(frame, u, v):
    (ox, oz), (ux, uz), (vx, vz) = frame
    return (ox + u * ux + v * vx, oz + u * uz + v * vz)


def shrink_ring(ring, d):
    """Moves every wall of a ring (positive signed area) d meters inward: each corner
    becomes the crossing of its two neighboring walls after they are moved."""
    n = len(ring)
    lines = []
    for i in range(n):
        (ax, az), (bx, bz) = ring[i], ring[(i + 1) % n]
        length = math.hypot(bx - ax, bz - az)
        nx, nz = -(bz - az) / length, (bx - ax) / length     # left of the wall = inside
        lines.append(((ax + nx * d, az + nz * d), (bx - ax, bz - az)))
    out = []
    for i in range(n):
        (p, r), (q, s) = lines[i - 1], lines[i]
        denom = r[0] * s[1] - r[1] * s[0]
        if abs(denom) < 1e-9:                    # straight corner: just move the point
            out.append(q)
            continue
        t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / denom
        out.append((p[0] + t * r[0], p[1] + t * r[1]))
    return out


def clip_ring(subject, clip):
    """Sutherland-Hodgman: the part of polygon `subject` inside convex polygon `clip`
    (both counter-clockwise in x/z as seen from above with +z south)."""
    def inside(p, a, b):
        return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0.0

    def cross_point(p, q, a, b):
        dx, dz = q[0] - p[0], q[1] - p[1]
        ex, ez = b[0] - a[0], b[1] - a[1]
        t = (ex * (p[1] - a[1]) - ez * (p[0] - a[0])) / (ez * dx - ex * dz)
        return (p[0] + t * dx, p[1] + t * dz)

    out = list(subject)
    for i in range(len(clip)):
        a, b = clip[i], clip[(i + 1) % len(clip)]
        src, out = out, []
        for j in range(len(src)):
            p, q = src[j - 1], src[j]
            if inside(q, a, b):
                if not inside(p, a, b):
                    out.append(cross_point(p, q, a, b))
                out.append(q)
            elif inside(p, a, b):
                out.append(cross_point(p, q, a, b))
        if not out:
            break
    return clean_ring(out) if len(out) >= 3 else []


def add_parts(buildings, info_table):
    """Stepped massing that a flat OSM outline cannot show: Scholes Hall's taller central
    block and towers, the chapel's nave, Ford's boiler hall and stacks. A part is a
    rectangle [u0, v0, u1, v1] in meters in the building's own axes (see building_frame),
    cut to the building outline and pulled in by PART_INSET so its walls never z-fight
    with the base walls; or a round stack at [u, v]. Each part is its own small building
    on top of the base footprint, so it is drawn and ray traced like any other."""
    parts = []
    for b in buildings:
        outer = b['rings'][0]
        frame = building_frame(outer)
        if signed_area(outer) < 0:
            outer = outer[::-1]
        for p in info_table.get(b['name'], {}).get('parts', []):
            if 'stack' in p:
                cx, cz = frame_to_world(frame, *p['stack'])
                r = p['radius']
                ring = [(cx + r * math.cos(a * math.pi / 8), cz + r * math.sin(a * math.pi / 8)) for a in range(16)]
            else:
                u0, v0, u1, v1 = p['rect']
                d = PART_INSET
                rect = [frame_to_world(frame, u, v) for u, v in
                        ((u0 + d, v0 + d), (u1 - d, v0 + d), (u1 - d, v1 - d), (u0 + d, v1 - d))]
                if signed_area(rect) < 0:
                    rect = rect[::-1]
                ring = clip_ring(shrink_ring(outer, d), rect)
            if len(ring) < 3:
                print('warning: part of', b['name'], 'is outside its outline:', p)
                continue
            if signed_area(ring) * signed_area(b['rings'][0]) < 0:
                ring = ring[::-1]                     # same winding as the OSM outlines
            parts.append({
                'name': p.get('name', b['name']), 'style': STYLES.index(p.get('style', STYLES[b['style']])),
                'tint': b['tint'], 'base': 0.0, 'height': float(p['height']), 'rings': [ring],
                'area': abs(signed_area(ring)), 'center': polygon_centroid(ring), 'is_relation': False,
                'tag_count': 0, 'canopy': False, 'tags': {}, 'source': 'part (building_info.json)',
                'lidar': None, 'lidar_id': None, 'part_of': b['name'],
            })
    return buildings + parts


def write_height_report(buildings):
    rows = []
    for b in sorted(buildings, key=lambda b: (b['name'] or '~', -b['area'])):
        if 'part_of' in b:
            continue
        parts = [p for p in buildings if b['name'] and p.get('part_of') == b['name']]
        lidar = '%.1f' % b['lidar'] if b['lidar'] is not None else '-'
        extra = ', '.join('%.1f' % p['height'] for p in parts)
        rows.append('| %s | %.0f | %.1f | %s | %s | %s |' % (
            b['name'] or '(unnamed)', b['area'], b['height'], lidar, b['source'], extra or ''))
    text = ('# Building heights\n\n'
            'Generated by `scripts/generate_campus.py`. Heights are in meters above the (flat) game ground.\n\n'
            '* **City LiDAR**: the `HEIGHT` field of the City of Albuquerque / Bernalillo County building\n'
            '  footprints (2012 outlines, heights from the 2010 MRCOG LiDAR survey), converted from feet.\n'
            '  It is one number per footprint, roughly the average roof height above the ground at the building.\n'
            '* **building_info.json**: a hand-set value, with the reason in that file (`height_note`).\n'
            '* **Parts**: towers or taller blocks added on top of the footprint (heights listed in the last column).\n\n'
            '| Building | Footprint m² | Height m | LiDAR m | Source | Parts m |\n'
            '|---|---:|---:|---:|---|---|\n' + '\n'.join(rows) + '\n')
    os.makedirs(os.path.dirname(REPORT_FILE), exist_ok=True)
    open(REPORT_FILE, 'w', encoding='utf-8').write(text)


def dedupe(buildings):
    """OSM sometimes maps the same building twice (way + relation). Keep the richer one."""
    keep = []
    for b in sorted(buildings, key=lambda b: (not b['is_relation'], -b['tag_count'])):
        dup = False
        for k in keep:
            dx = k['center'][0] - b['center'][0]
            dz = k['center'][1] - b['center'][1]
            if dx * dx + dz * dz < 4.0 and abs(k['area'] - b['area']) < 0.1 * k['area']:
                if not k['name'] and b['name']:
                    k['name'] = b['name']
                dup = True
                break
        if not dup:
            keep.append(b)
    return keep


# ----------------------------------------------------------------- landuse splat map

class MapCanvas:
    """Draws OSM features into a one-hot RGBA image; later shrunk to get soft weights."""
    ROAD, GRASS, WALK, WATER, GROUND = (255, 0, 0, 0), (0, 255, 0, 0), (0, 0, 255, 0), (0, 0, 0, 255), (0, 0, 0, 0)

    def __init__(self):
        self.size = MAP_PIXELS * SUPERSAMPLE
        self.img = Image.new('RGBA', (self.size, self.size), self.GROUND)
        self.draw = ImageDraw.Draw(self.img)
        self.scale = self.size / MAP_EXTENT_M

    def px(self, p):
        return ((p[0] + MAP_EXTENT_M / 2) * self.scale, (p[1] + MAP_EXTENT_M / 2) * self.scale)

    def polygon(self, ring, color):
        if len(ring) >= 3:
            self.draw.polygon([self.px(p) for p in ring], fill=color)

    def line(self, pts, width_m, color):
        if len(pts) < 2:
            return
        w = max(1, int(round(width_m * self.scale)))
        xy = [self.px(p) for p in pts]
        self.draw.line(xy, fill=color, width=w, joint='curve')
        r = w / 2.0
        for (x, y) in (xy[0], xy[-1]):
            self.draw.ellipse([x - r, y - r, x + r, y + r], fill=color)

    def save(self, path):
        # Shrink each channel on its own: resizing RGBA directly would premultiply by alpha.
        bands = [b.resize((MAP_PIXELS, MAP_PIXELS), Image.BOX) for b in self.img.split()]
        # Keep ground detail only inside the outline (plus a narrow band for the bordering
        # streets); outside it is the painting's plain orange ground.
        mask = Image.new('L', (self.size, self.size), 0)
        md = ImageDraw.Draw(mask)
        ring = [self.px(p) for p in OUTLINE]
        md.polygon(ring, fill=255)
        md.line(ring + [ring[0]], fill=255, width=int(2 * EDGE_BUFFER_M * self.scale), joint='curve')
        mask = mask.resize((MAP_PIXELS, MAP_PIXELS), Image.BOX).filter(ImageFilter.GaussianBlur(6))
        m = np.asarray(mask).astype(np.float32) / 255.0
        data = np.dstack([np.asarray(b).astype(np.float32) for b in bands]) * m[..., None]
        small = Image.fromarray((data + 0.5).astype(np.uint8), 'RGBA')
        small.save(path, optimize=True)
        return data / 255.0


def is_area(tags):
    return tags.get('area') == 'yes'


def draw_landuse(elements, canvas):
    layers = {k: [] for k in ('park', 'paved_area', 'grass', 'road_line', 'walk_line', 'water')}
    for e in elements:
        tags = e.get('tags', {})
        if e['type'] == 'node' or 'building' in tags:
            continue
        if tags.get('tunnel') or tags.get('indoor') or tags.get('covered') == 'yes' or tags.get('layer', '0').startswith('-'):
            continue   # underground or indoor paths are not visible from the air
        hw = tags.get('highway')
        if tags.get('leisure') == 'park' or tags.get('landuse') in ('meadow', 'recreation_ground'):
            layers['park'].append(e)
        elif tags.get('amenity') == 'parking' or (hw == 'pedestrian' and (is_area(tags) or e['type'] == 'relation')):
            layers['paved_area'].append(e)
        elif tags.get('landuse') in ('grass', 'greenery', 'flowerbed') or tags.get('leisure') in ('garden', 'pitch'):
            layers['grass'].append(e)
        elif hw in ROAD_WIDTHS:
            layers['road_line'].append(e)
        elif hw in WALK_WIDTHS:
            layers['walk_line'].append(e)
        if tags.get('natural') == 'water' or tags.get('amenity') == 'fountain':
            layers['water'].append(e)

    # Paint order matters: later layers cover earlier ones.
    # Parks are left as the painting's orange ground; only mapped lawns become green.
    for e in layers['paved_area']:
        outers, inners = element_rings(e)
        color = MapCanvas.ROAD if e['tags'].get('amenity') == 'parking' else MapCanvas.WALK
        for ring in outers:
            canvas.polygon(ring, color)
        for ring in inners:
            canvas.polygon(ring, MapCanvas.GROUND)
    for e in layers['grass']:
        for ring in element_rings(e)[0]:
            canvas.polygon(ring, MapCanvas.GRASS)
    for e in sorted(layers['road_line'], key=lambda e: -ROAD_WIDTHS[e['tags']['highway']]):
        width = ROAD_WIDTHS[e['tags']['highway']]
        if e['tags'].get('service') == 'alley':
            width = 4.0
        canvas.line(element_rings(e)[0][0], width, MapCanvas.ROAD)
    for e in layers['walk_line']:
        tags = e['tags']
        width = WALK_WIDTHS[tags['highway']]
        if tags.get('footway') == 'sidewalk':
            width = 2.0
        if tags.get('footway') == 'crossing':
            width = 3.0
        canvas.line(element_rings(e)[0][0], width, MapCanvas.WALK)
    for e in layers['water']:
        for ring in element_rings(e)[0]:
            canvas.polygon(ring, MapCanvas.WATER)


# ----------------------------------------------------------------- trees

def sample_map(weights, p):
    u = int((p[0] + MAP_EXTENT_M / 2) / MAP_EXTENT_M * MAP_PIXELS)
    v = int((p[1] + MAP_EXTENT_M / 2) / MAP_EXTENT_M * MAP_PIXELS)
    if 0 <= u < MAP_PIXELS and 0 <= v < MAP_PIXELS:
        return weights[v, u]
    return np.zeros(4, np.float32)


def inside_any_building(p, buildings, margin):
    for b in buildings:
        minx, minz, maxx, maxz = b['bbox']
        if minx - margin <= p[0] <= maxx + margin and minz - margin <= p[1] <= maxz + margin:
            if point_in_polygon(p, b['rings'][0]):
                return True
            # also reject points within `margin` of the walls
            ring = b['rings'][0]
            for i in range(len(ring)):
                a, c = ring[i], ring[(i + 1) % len(ring)]
                ex, ez = c[0] - a[0], c[1] - a[1]
                L2 = ex * ex + ez * ez or 1.0
                t = max(0.0, min(1.0, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / L2))
                dx, dz = a[0] + t * ex - p[0], a[1] + t * ez - p[1]
                if dx * dx + dz * dz < margin * margin:
                    return True
    return False


def make_tree(p, rng, height=None):
    h = height if height else rng.uniform(6.0, 12.0)
    r = max(2.0, min(5.5, h * rng.uniform(0.32, 0.42)))
    return [round(p[0], 2), round(p[1], 2), round(h, 2), round(r, 2)]


def collect_trees(elements, weights, buildings, rng):
    trees = []
    for e in elements:
        tags = e.get('tags', {})
        if e['type'] == 'node' and tags.get('natural') == 'tree':
            p = to_local(e['lat'], e['lon'])
            if in_play_area(p) and not inside_any_building(p, buildings, 2.0):
                h = float(tags['height']) if 'height' in tags else None
                trees.append(make_tree(p, rng, h))
    # Scatter extra trees on lawns, like the shady quads in the reference screenshot.
    spacing = 9.0
    x = PLAY_MIN[0] - 30
    while x < PLAY_MAX[0] + 30:
        z = PLAY_MIN[1] - 30
        while z < PLAY_MAX[1] + 30:
            p = (x + rng.uniform(-3, 3), z + rng.uniform(-3, 3))
            w = sample_map(weights, p)
            if in_play_area(p) and w[1] > 0.95 and w[0] < 0.05 and w[2] < 0.05 and w[3] < 0.05 and rng.random() < 0.55:
                if all((t[0] - p[0]) ** 2 + (t[1] - p[1]) ** 2 > 36.0 for t in trees[-200:]):
                    if not inside_any_building(p, buildings, 3.0):
                        trees.append(make_tree(p, rng))
            z += spacing
        x += spacing
    return trees


def deepest_point(ring, step=0.5):
    """Point inside the polygon farthest from its shore (the pond is crescent shaped,
    so its centroid lies on the island). Brute-force grid search."""
    xs = [p[0] for p in ring]
    zs = [p[1] for p in ring]
    best, best_d = (sum(xs) / len(xs), sum(zs) / len(zs)), -1.0
    x = min(xs)
    while x < max(xs):
        z = min(zs)
        while z < max(zs):
            if point_in_polygon((x, z), ring):
                d = min(math.hypot(x - c[0], z - c[1]) for c in
                        (closest_on_segment((x, z), ring[i], ring[(i + 1) % len(ring)]) for i in range(len(ring))))
                if d > best_d:
                    best, best_d = (x, z), d
            z += step
        x += step
    return best


def closest_on_segment(p, a, b):
    ex, ez = b[0] - a[0], b[1] - a[1]
    L2 = ex * ex + ez * ez or 1.0
    t = max(0.0, min(1.0, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / L2))
    return (a[0] + t * ex, a[1] + t * ez)


# ----------------------------------------------------------------- main

def round_ring(ring):
    return [round(v, 2) for p in ring for v in p]


def main():
    if '--download' in sys.argv:
        download()
        download_cabq()
    data = json.load(open(OSM_FILE, encoding='utf-8'))
    elements = data['elements']
    info_table = json.load(open(INFO_FILE, encoding='utf-8'))
    rng = random.Random(412)
    os.makedirs(OUT_DIR, exist_ok=True)

    buildings = collect_buildings(elements, info_table, rng)
    assign_heights(buildings, load_cabq(), info_table)
    buildings = add_parts(buildings, info_table)
    write_height_report(buildings)
    for b in buildings:
        xs = [p[0] for p in b['rings'][0]]
        zs = [p[1] for p in b['rings'][0]]
        b['bbox'] = [min(xs), min(zs), max(xs), max(zs)]
        b['roof'] = triangulate(b['rings'])

    canvas = MapCanvas()
    draw_landuse(elements, canvas)
    weights = canvas.save(os.path.join(OUT_DIR, 'landuse.png'))

    trees = collect_trees(elements, weights, buildings, rng)

    water = []
    for e in elements:
        if e.get('tags', {}).get('natural') == 'water':
            ring = element_rings(e)[0][0]
            if in_play_area(polygon_centroid(ring)):
                cx = sum(p[0] for p in ring) / len(ring)
                cz = sum(p[1] for p in ring) / len(ring)
                water.append({'name': e['tags'].get('name', 'water'), 'ring': round_ring(ring),
                              'center': [round(cx, 2), round(cz, 2)]})
    pond = next(w for w in water if w['name'] == 'Duck Pond')
    spawn_x, spawn_z = deepest_point([(pond['ring'][i], pond['ring'][i + 1]) for i in range(0, len(pond['ring']), 2)])

    out = {
        'meta': {
            'source': 'OpenStreetMap (c) OpenStreetMap contributors, ODbL 1.0',
            'snapshot': data.get('osm3s', {}).get('timestamp_osm_base', ''),
            'origin': {'lat': ORIGIN_LAT, 'lon': ORIGIN_LON},
            'metersPerDegree': {'lat': M_PER_DEG_LAT, 'lon': round(M_PER_DEG_LON, 3)},
            'axes': '+X east, +Y up, +Z south; 1 unit = 1 meter',
            'playArea': [round(PLAY_MIN[0], 1), round(PLAY_MIN[1], 1), round(PLAY_MAX[0], 1), round(PLAY_MAX[1], 1)],
            'outline': round_ring(OUTLINE),
            'mapExtent': MAP_EXTENT_M,
            'styles': STYLES,
        },
        'buildings': [{
            'id': i,
            'name': b['name'],
            'style': b['style'],
            'tint': b['tint'],
            'base': b['base'],
            'height': b['height'],
            'center': [round(b['center'][0], 2), round(b['center'][1], 2)],
            'bbox': [round(v, 2) for v in b['bbox']],
            'rings': [round_ring(r) for r in b['rings']],
            'roof': b['roof'],
        } for i, b in enumerate(buildings)],
        'trees': trees,
        'water': water,
        'spawn': {'x': round(spawn_x, 2), 'z': round(spawn_z, 2), 'heading': -math.pi / 2},
    }
    path = os.path.join(OUT_DIR, 'campus.json')
    json.dump(out, open(path, 'w', encoding='utf-8'), separators=(',', ':'))
    print('buildings:', len(buildings), ' trees:', len(trees), ' water:', len(water))
    print('named buildings:', ', '.join(sorted({b['name'] for b in buildings if b['name']})))
    print('play area (m):', out['meta']['playArea'])
    print('wrote', os.path.relpath(path), os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()
