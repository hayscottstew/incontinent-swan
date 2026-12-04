// Packs the static campus into float textures for the GLSL ray tracer (glsl/raytrace.js),
// and uploads the moving ellipsoids (swan, ducks, ...) as uniform arrays each frame.
//
// Object record = 4 texels (16 floats) in u_rtObjects:
//   building: [0, base, top, wallLayer] [minX, minZ, maxX, maxZ] [firstEdge, edgeCount, 0, 0] [tint r, g, b, 0]
//   tree:     [1, cx, cy, cz]           [radius, trunk radius, trunk top, 0] [0, 0, 0, 0]     [tint r, g, b, 0]
//             (canopy = sphere at (cx, cy, cz); trunk = vertical cylinder from the ground at (cx, cz))
// Edge record = 2 texels in u_rtEdges: [x0, z0, x1, z1] [u at x0 (meters along the wall), 0, 0, 0]
// Grid: the campus is cut into square cells; u_rtGrid holds (first, count) per cell and
// u_rtItems the object indices listed in each cell.

import { CONFIG } from './config.js';
import { createDataTexture } from './textures.js';
import { RT_LIMITS } from './glsl/raytrace.js';

export function treeSphere(tree) {
  return { center: [tree.x, tree.height - tree.radius, tree.z], radius: tree.radius * 0.95 };
}

// Same trunk size as the TREE vertex shader (glsl/programs.js), so the ray-traced trunk
// matches the drawn one. Its top ends inside the canopy.
export function treeTrunk(tree) {
  return { radius: 0.05 + 0.035 * tree.radius, top: tree.height - tree.radius * 1.1 };
}

export function buildRTScene(gl, campus) {
  const objects = [];
  const edges = [];
  const bounds = [];        // per object [minX, minZ, maxX, maxZ] for grid binning
  let sceneTop = 0;

  for (const b of campus.buildings) {
    const firstEdge = edges.length / 8;
    for (const ring of b.rings) {
      let u = 0;
      for (let i = 0; i < ring.length; i++) {
        const p0 = ring[i], p1 = ring[(i + 1) % ring.length];
        edges.push(p0[0], p0[1], p1[0], p1[1], u, 0, 0, 0);
        u += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      }
    }
    const edgeCount = edges.length / 8 - firstEdge;
    if (edgeCount > RT_LIMITS.maxEdgesPerBuilding) console.warn(`${b.name || 'building ' + b.id} has ${edgeCount} edges; raise RT_LIMITS.maxEdgesPerBuilding`);
    objects.push(0, b.base, b.top, b.style, ...b.bbox, firstEdge, edgeCount, 0, 0, b.tint[0], b.tint[1], b.tint[2], 0);
    bounds.push(b.bbox);
    sceneTop = Math.max(sceneTop, b.top);
  }

  for (const t of campus.trees) {
    const { center, radius } = treeSphere(t);
    const trunk = treeTrunk(t);
    const shade = 0.85 + 0.3 * t.variation;
    objects.push(1, center[0], center[1], center[2], radius, trunk.radius, trunk.top, 0, 0, 0, 0, 0, 0.9 * shade, 1.0, 0.85 * shade, 0);
    bounds.push([center[0] - radius, center[2] - radius, center[0] + radius, center[2] + radius]);
    sceneTop = Math.max(sceneTop, center[1] + radius);
  }

  // Uniform grid over everything.
  const cell = CONFIG.rt.gridCellSize;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x0, z0, x1, z1] of bounds) {
    minX = Math.min(minX, x0); minZ = Math.min(minZ, z0);
    maxX = Math.max(maxX, x1); maxZ = Math.max(maxZ, z1);
  }
  minX -= 1; minZ -= 1;
  const nx = Math.ceil((maxX + 1 - minX) / cell);
  const nz = Math.ceil((maxZ + 1 - minZ) / cell);
  const cells = Array.from({ length: nx * nz }, () => []);
  bounds.forEach(([x0, z0, x1, z1], index) => {
    const cx0 = Math.floor((x0 - minX) / cell), cx1 = Math.floor((x1 - minX) / cell);
    const cz0 = Math.floor((z0 - minZ) / cell), cz1 = Math.floor((z1 - minZ) / cell);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) cells[cz * nx + cx].push(index);
    }
  });
  const gridData = [];
  const items = [];
  let maxPerCell = 0;
  for (const list of cells) {
    gridData.push(items.length / 4, list.length, 0, 0);
    for (const index of list) items.push(index, 0, 0, 0);
    maxPerCell = Math.max(maxPerCell, list.length);
  }

  if (maxPerCell > RT_LIMITS.maxItemsPerCell) console.warn(`a grid cell holds ${maxPerCell} objects; raise RT_LIMITS.maxItemsPerCell or shrink CONFIG.rt.gridCellSize`);

  return {
    textures: {
      objects: createDataTexture(gl, new Float32Array(objects)),
      edges: createDataTexture(gl, new Float32Array(edges)),
      grid: createDataTexture(gl, new Float32Array(gridData)),
      items: createDataTexture(gl, new Float32Array(items)),
    },
    gridMin: [minX, minZ],
    gridCell: cell,
    gridDims: [nx, nz],
    sceneTop: sceneTop + 0.5,
    stats: { objects: objects.length / 16, edges: edges.length / 8, cells: nx * nz, maxPerCell },
  };
}

// An ellipsoid's three semi-axis vectors (each points along an axis and is as long as the
// radius on it; they must be at right angles). Shapes can give them directly (the swan's
// parts) or as radii turned by a yaw angle (ducks, food, ...).
function shapeAxes(s) {
  if (s.axes) return s.axes;
  const c = Math.cos(s.yaw || 0), sn = Math.sin(s.yaw || 0);
  const [rx, ry, rz] = s.radii;
  return [[c * rx, 0, sn * rx], [0, ry, 0], [-sn * rz, 0, c * rz]];
}

const lengthOf = (e) => Math.hypot(e[0], e[1], e[2]);

// e / |e|^2, what the shader dots with (point - center) to get unit-sphere coordinates.
function inverseAxis(e) {
  const k = 1 / (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  return [e[0] * k, e[1] * k, e[2] * k];
}

// Collects the ray-tracing shapes of every world object into uniform arrays (layout in
// glsl/raytrace.js). Each object gets object._rtRange = [first, end) so its own shader
// can skip itself.
export function packDynamicShapes(objects) {
  const max = CONFIG.rt.maxDynamicShapes;
  const a = new Float32Array(max * 4), x = new Float32Array(max * 4);
  const y = new Float32Array(max * 4), c = new Float32Array(max * 4);
  let count = 0;
  for (const obj of objects) {
    const first = count;
    for (const s of obj.rtShapes || []) {
      if (count >= max) break;
      const [e1, e2, e3] = shapeAxes(s);
      const col = s.color || [1, 1, 1];
      a.set([...s.center, Math.max(lengthOf(e1), lengthOf(e2), lengthOf(e3))], count * 4);
      x.set([...inverseAxis(e1), 1 / lengthOf(e3)], count * 4);
      y.set([...inverseAxis(e2), s.gloss || 0.1], count * 4);
      c.set([col[0] ** 2.2, col[1] ** 2.2, col[2] ** 2.2, 0], count * 4);   // sRGB -> linear
      count++;
    }
    obj._rtRange = [first, count];
  }
  return { a, x, y, c, count };
}
