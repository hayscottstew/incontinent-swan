// Loads assets/maps/campus.json (made by scripts/generate_campus.py) and builds the
// meshes for buildings, trees and the ground. Also exports small 2D geometry helpers.

import { CONFIG } from './config.js';
import { createMesh, addInstanceData, canopyGeometry, cylinderGeometry } from './meshes.js';

export const WALL_TILE_M = 8.0;   // one wall texture tile is 8 m wide ...
export const FLOOR_M = 4.2;       // ... and one floor tall (must match generate_textures.py)

// ----------------------------------------------------------------- 2D helpers (x, z)

// Even-odd crossing test over every ring, so courtyards (holes) count as outside.
export function pointInRings(x, z, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < xj + ((z - zj) * (xi - xj)) / (zi - zj)) inside = !inside;
    }
  }
  return inside;
}

export function closestPointOnSegment(px, pz, a, b) {
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const len2 = ex * ex + ez * ez || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * ex + (pz - a[1]) * ez) / len2));
  return [a[0] + t * ex, a[1] + t * ez];
}

// Nearest point on a closed ring and the distance to it.
export function closestPointOnRing(x, z, ring) {
  let best = null, bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const c = closestPointOnSegment(x, z, ring[i], ring[(i + 1) % ring.length]);
    const d = Math.hypot(x - c[0], z - c[1]);
    if (d < bestD) { bestD = d; best = c; }
  }
  return { point: best, distance: bestD };
}

function toPairs(flat) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  return pts;
}

// ----------------------------------------------------------------- loading

export async function loadCampus(gl) {
  const response = await fetch('assets/maps/campus.json');
  if (!response.ok) throw new Error('Could not load campus.json (' + response.status + ')');
  const data = await response.json();
  const heightScale = CONFIG.world.buildingHeightScale;

  const buildings = data.buildings.map((b) => ({
    id: b.id,
    name: b.name,
    style: b.style,
    tint: b.tint,
    base: b.base * heightScale,
    top: b.height * heightScale,
    center: b.center,
    bbox: b.bbox,                       // [minX, minZ, maxX, maxZ]
    rings: b.rings.map(toPairs),        // rings[0] = outline, others = courtyards
    roof: b.roof,                       // triangle indices into the concatenated rings
  }));

  const trees = data.trees.map(([x, z, height, radius], i) => ({
    x, z, height, radius,
    variation: (Math.sin(i * 12.9898) * 43758.5453) % 1 * 0.5 + 0.5,
  }));

  const water = data.water.map((w) => ({ name: w.name, ring: toPairs(w.ring), center: w.center }));
  const pond = water.find((w) => w.name === 'Duck Pond') || water[0];

  const outline = toPairs(data.meta.outline);   // the playable campus (scripts/play_area.json)

  return {
    meta: data.meta,
    outline,
    spawn: data.spawn,
    buildings,
    trees,
    water,
    pond,
    meshes: {
      buildings: createMesh(gl, buildBuildingGeometry(buildings)),
      ...createTreeMeshes(gl, trees, buildings.length),
      forest: createForestRing(gl, outline),
      ground: createGroundMesh(gl),
    },
  };
}

// ----------------------------------------------------------------- meshes

function outwardNormal(building, a, b) {
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const len = Math.hypot(ex, ez) || 1;
  let nx = ez / len, nz = -ex / len;
  const mx = (a[0] + b[0]) / 2 + nx * 0.05;
  const mz = (a[1] + b[1]) / 2 + nz * 0.05;
  if (pointInRings(mx, mz, building.rings)) { nx = -nx; nz = -nz; }
  return [nx, nz];
}

// Walls are one quad per footprint edge. Wall UVs run along the perimeter in meters
// divided by the tile width, and up the wall in floors, so windows line up per floor.
function buildBuildingGeometry(buildings) {
  const positions = [], normals = [], uvs = [], extras = [], colors = [], indices = [];

  function vertex(x, y, z, n, u, v, kind, b) {
    positions.push(x, y, z);
    normals.push(n[0], n[1], n[2]);
    uvs.push(u, v);
    extras.push(b.style, kind, b.top, b.base);
    colors.push(b.tint[0], b.tint[1], b.tint[2]);
    return positions.length / 3 - 1;
  }

  for (const b of buildings) {
    for (const ring of b.rings) {
      let u = 0;
      for (let i = 0; i < ring.length; i++) {
        const p0 = ring[i], p1 = ring[(i + 1) % ring.length];
        const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const [nx, nz] = outwardNormal(b, p0, p1);
        const n = [nx, 0, nz];
        const u0 = u / WALL_TILE_M, u1 = (u + len) / WALL_TILE_M;
        const v0 = b.base / FLOOR_M, v1 = b.top / FLOOR_M;
        const a = vertex(p0[0], b.base, p0[1], n, u0, v0, 0, b);
        const c = vertex(p1[0], b.base, p1[1], n, u1, v0, 0, b);
        const d = vertex(p1[0], b.top, p1[1], n, u1, v1, 0, b);
        const e = vertex(p0[0], b.top, p0[1], n, u0, v1, 0, b);
        indices.push(a, c, d, a, d, e);
        u += len;
      }
    }

    // Flat roof (and the underside of raised canopies), triangulated by the Python script.
    const levels = b.base > 0.1 ? [[b.top, 1], [b.base, -1]] : [[b.top, 1]];
    for (const [y, ny] of levels) {
      const first = positions.length / 3;
      for (const ring of b.rings) {
        for (const [x, z] of ring) vertex(x, y, z, [0, ny, 0], x / 6, z / 6, 1, b);
      }
      for (const idx of b.roof) indices.push(first + idx);
    }
  }
  return { positions, normals, uvs, extras, colors, indices };
}

// Trees are drawn with instancing: one trunk mesh and one canopy mesh, repeated per tree.
function createTreeMeshes(gl, trees, firstTreeObjectId) {
  const a = [], b = [];
  trees.forEach((t, i) => {
    a.push(t.x, t.z, t.height, t.radius);
    b.push(firstTreeObjectId + i, t.variation, 0, 0);   // object id in the ray tracer
  });
  const trunks = createMesh(gl, cylinderGeometry(7));
  const canopies = createMesh(gl, canopyGeometry());
  addInstanceData(gl, trunks, a, b);
  addInstanceData(gl, canopies, a, b);
  return { trunks, canopies };
}

// A ring of big dark trees following the campus outline, like the tree line in the
// painting. It frames the university and hides the empty plain beyond it. These trees
// are only rasterized (not part of the ray tracer), so they do not cast shadows.
function createForestRing(gl, outline) {
  const a = [], b = [], placed = [];
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const offset of [95, 122]) {
    for (let i = 0; i < outline.length; i++) {
      const p0 = outline[i], p1 = outline[(i + 1) % outline.length];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (len < 1e-3) continue;
      let nx = (p1[1] - p0[1]) / len, nz = -(p1[0] - p0[0]) / len;
      const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
      if (pointInRings(mx + nx, mz + nz, [outline])) { nx = -nx; nz = -nz; }
      for (let d = 0; d < len; d += 15) {
        const x = p0[0] + (p1[0] - p0[0]) * (d / len) + nx * offset + (random() - 0.5) * 10;
        const z = p0[1] + (p1[1] - p0[1]) * (d / len) + nz * offset + (random() - 0.5) * 10;
        if (pointInRings(x, z, [outline]) || closestPointOnRing(x, z, outline).distance < offset * 0.8) continue;
        if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 11)) continue;
        placed.push([x, z]);
        const r = 7 + random() * 5;
        a.push(x, z, r * 2.1 + 3, r);
        b.push(-1, random() * 0.35, 0, 0);   // -1: not in the ray tracer
      }
    }
  }
  const canopies = createMesh(gl, canopyGeometry(6, 9));
  addInstanceData(gl, canopies, a, b);
  return canopies;
}

function createGroundMesh(gl) {
  const g = CONFIG.world.groundSize / 2;
  return createMesh(gl, {
    positions: [-g, 0, -g, g, 0, -g, g, 0, g, -g, 0, -g, g, 0, g, -g, 0, g],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  });
}
