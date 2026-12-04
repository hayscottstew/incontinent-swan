// The shared "world" object: the one place teammates go to read or add things.
// See docs/integration_guide.md for examples.
//
// Coordinates: meters, +X east, +Y up, +Z south (so -Z is north). Ground is y = 0.

import { pointInRings, closestPointOnSegment } from './campus.js';

export const world = {
  campus: null,     // everything loaded from campus.json
  buildings: [],    // { id, name, base, top, center:[x,z], bbox:[minX,minZ,maxX,maxZ], rings }
  trees: [],        // { x, z, height, radius }
  pond: null,       // { name, ring:[[x,z]...], center }
  player: null,     // see player.js (position, heading, pitch); temporary until the swan is added
  camera: null,     // see camera.js (eye, fov, viewProj, ...)
  objects: [],      // things drawn every frame (see addObject)
  time: 0,

  _updaters: [],

  init(campus) {
    this.campus = campus;
    this.buildings = campus.buildings;
    this.trees = campus.trees;
    this.pond = campus.pond;
  },

  // An object is a plain JS object, all fields optional:
  // {
  //   parts:    [{ mesh, matrix, color: [r,g,b] (sRGB 0..1), gloss }],  drawn with the object shader
  //   glb:      model from parseGLB(), drawn at glbMatrix
  //   rtShapes: [{ center:[x,y,z], radii:[rx,ry,rz], yaw, color, gloss }]  ellipsoids the ray tracer sees
  //             (they cast ray-traced shadows and show up in the pond reflection).
  //             Instead of radii + yaw, a shape can give axes: [e1, e2, e3], three semi-axis
  //             vectors, to point any way (the swan's wings and neck do this).
  //   update(dt) { ... }   called every frame before drawing
  // }
  addObject(obj) {
    this.objects.push(obj);
    return obj;
  },

  removeObject(obj) {
    const i = this.objects.indexOf(obj);
    if (i >= 0) this.objects.splice(i, 1);
  },

  // Register a function called every frame with dt in seconds.
  onUpdate(fn) {
    this._updaters.push(fn);
  },

  update(dt) {
    this.time += dt;
    for (const fn of this._updaters) fn(dt);
    for (const obj of this.objects) if (obj.update) obj.update(dt);
  },

  // ---------------------------------------------------------------- queries

  buildingAt(x, z) {
    for (const b of this.buildings) {
      const [x0, z0, x1, z1] = b.bbox;
      if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      if (pointInRings(x, z, b.rings)) return b;
    }
    return null;
  },

  findBuilding(name) {
    const lower = name.toLowerCase();
    return this.buildings.find((b) => b.name.toLowerCase().includes(lower)) || null;
  },

  // Height of whatever you would stand on at (x, z): a roof or the ground.
  surfaceHeightAt(x, z) {
    const b = this.buildingAt(x, z);
    return b ? b.top : 0;
  },

  isOverWater(x, z) {
    return this.pond ? pointInRings(x, z, [this.pond.ring]) : false;
  },

  // Ray against buildings and the ground, same math as the GLSL ray tracer.
  // Returns { t, point, normal, building } or null. dir must be normalized.
  raycast(origin, dir, maxDist = 1000) {
    let best = null;
    const consider = (t, normal, building) => {
      if (t > 1e-4 && t < maxDist && (!best || t < best.t)) best = { t, normal, building };
    };
    if (dir[1] < -1e-6) consider(-origin[1] / dir[1], [0, 1, 0], null);

    for (const b of this.buildings) {
      if (!rayHitsBox(origin, dir, [b.bbox[0], b.base, b.bbox[1]], [b.bbox[2], b.top, b.bbox[3]], best ? best.t : maxDist)) continue;
      for (const ring of b.rings) {
        for (let i = 0; i < ring.length; i++) {
          const p0 = ring[i], p1 = ring[(i + 1) % ring.length];
          const ex = p1[0] - p0[0], ez = p1[1] - p0[1];
          const denom = dir[0] * ez - dir[2] * ex;
          if (Math.abs(denom) < 1e-9) continue;
          const wx = p0[0] - origin[0], wz = p0[1] - origin[2];
          const t = (wx * ez - wz * ex) / denom;
          const s = (wx * dir[2] - wz * dir[0]) / denom;
          const y = origin[1] + t * dir[1];
          if (s < 0 || s > 1 || y < b.base || y > b.top) continue;
          const len = Math.hypot(ex, ez);
          let n = [ez / len, 0, -ex / len];
          if (n[0] * dir[0] + n[2] * dir[2] > 0) n = [-n[0], 0, -n[2]];
          consider(t, n, b);
        }
      }
      for (const [h, ny] of [[b.top, 1], [b.base, -1]]) {
        if (Math.abs(dir[1]) < 1e-6) continue;
        const t = (h - origin[1]) / dir[1];
        if (pointInRings(origin[0] + t * dir[0], origin[2] + t * dir[2], b.rings)) consider(t, [0, ny, 0], b);
      }
    }
    if (!best) return null;
    best.point = [origin[0] + dir[0] * best.t, origin[1] + dir[1] * best.t, origin[2] + dir[2] * best.t];
    return best;
  },

  // Keeps a sphere of `radius` at pos out of building walls. Returns null if nothing
  // was touched, otherwise { building, normal:[nx,0,nz] } or { building, roof:true }
  // when the sphere came down onto a roof. pos is modified in place.
  pushOutOfBuildings(pos, radius) {
    for (const b of this.buildings) {
      const [x0, z0, x1, z1] = b.bbox;
      if (pos[0] < x0 - radius || pos[0] > x1 + radius || pos[2] < z0 - radius || pos[2] > z1 + radius) continue;
      if (pos[1] > b.top + 0.05 || pos[1] < b.base - radius) continue;

      // Nearest point on any wall.
      let best = null, bestD = Infinity;
      for (const ring of b.rings) {
        for (let i = 0; i < ring.length; i++) {
          const c = closestPointOnSegment(pos[0], pos[2], ring[i], ring[(i + 1) % ring.length]);
          const d = Math.hypot(pos[0] - c[0], pos[2] - c[1]);
          if (d < bestD) { bestD = d; best = c; }
        }
      }
      const inside = pointInRings(pos[0], pos[2], b.rings);
      if (inside && pos[1] > b.top - 1.5) return { building: b, roof: true };
      if (!inside && bestD >= radius) continue;

      let nx = pos[0] - best[0], nz = pos[2] - best[1];
      const len = Math.hypot(nx, nz) || 1;
      nx /= len; nz /= len;
      if (inside) { nx = -nx; nz = -nz; }
      pos[0] = best[0] + nx * radius;
      pos[2] = best[1] + nz * radius;
      return { building: b, normal: [nx, 0, nz] };
    }
    return null;
  },
};

function rayHitsBox(o, d, bmin, bmax, maxT) {
  let t0 = 0, t1 = maxT;
  for (let k = 0; k < 3; k++) {
    const inv = 1 / (Math.abs(d[k]) < 1e-9 ? 1e-9 : d[k]);
    let ta = (bmin[k] - o[k]) * inv, tb = (bmax[k] - o[k]) * inv;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}
