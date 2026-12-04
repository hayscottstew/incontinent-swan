// The ray tracer, built from HW7's fragment-shader ray tracer.
//
// HW7 had a handful of hard-coded shapes. Here the scene is data:
//   * buildings are vertical prisms (footprint polygon extruded from base to top),
//   * trees are a sphere (HW7 addSphere) on a vertical cylinder trunk,
//   * moving things (swan parts, ducks, teammates' objects) are ellipsoids (HW7 addEllipsoid)
//     that can point in any direction,
//   * the ground is the plane y = 0 (HW7's floor), textured by the land-use map.
// Static shapes live in float textures and are found through a 2D uniform grid.

import { CONFIG } from '../config.js';

export const RT_LIMITS = { maxEdgesPerBuilding: 160, maxItemsPerCell: 48, maxGridSteps: 160 };

export const RT_GEOMETRY = /* glsl */ `
#define RT_TEX_WIDTH 1024
#define MAX_DYN ${CONFIG.rt.maxDynamicShapes}
#define EPS 0.002
#define WALL_TILE_M 8.0
#define FLOOR_M 4.2
// Fixed loop limits (GLSL ES needs them; js/rtscene.js checks the data fits).
#define MAX_EDGES ${RT_LIMITS.maxEdgesPerBuilding}
#define MAX_CELL_ITEMS ${RT_LIMITS.maxItemsPerCell}
#define MAX_STEPS ${RT_LIMITS.maxGridSteps}

uniform sampler2D u_rtObjects;   // 4 texels per object (see js/rtscene.js)
uniform sampler2D u_rtEdges;     // 2 texels per footprint edge
uniform sampler2D u_rtGrid;      // 1 texel per grid cell: (first item, item count)
uniform sampler2D u_rtItems;     // 1 texel per item: object index
uniform vec2 u_gridMin;
uniform float u_gridCell;
uniform ivec2 u_gridDims;
uniform float u_sceneTop;        // nothing static is higher than this

// Moving ellipsoids (swan parts, ducks, ...), packed by js/rtscene.js. An ellipsoid is a
// center plus three semi-axis vectors e1, e2, e3 at right angles (direction and radius of
// each axis). With X = e1 / |e1|^2, Y = e2 / |e2|^2, Z = e3 / |e3|^2, dotting
// (point - center) with X, Y, Z gives the point's coordinates in the space where the
// ellipsoid is the unit sphere. Z is rebuilt from X and Y (it is at right angles to both).
uniform vec4 u_dynA[MAX_DYN];    // center.xyz, bounding radius (the longest semi-axis)
uniform vec4 u_dynX[MAX_DYN];    // X.xyz, 1 / |e3|
uniform vec4 u_dynY[MAX_DYN];    // Y.xyz, gloss
uniform vec4 u_dynC[MAX_DYN];    // color.rgb
uniform int u_dynCount;

struct Ray { vec3 origin; vec3 dir; };
struct Hit { float t; vec3 normal; int kind; int id; vec2 uv; };

const int HIT_NONE = 0;
const int HIT_WALL = 1;
const int HIT_ROOF = 2;
const int HIT_TREE = 3;
const int HIT_DYNAMIC = 4;
const int HIT_GROUND = 5;
const int HIT_TRUNK = 6;

vec4 rtFetch(sampler2D tex, int i) {
  return texelFetch(tex, ivec2(i % RT_TEX_WIDTH, i / RT_TEX_WIDTH), 0);
}

Hit noHit(float maxT) {
  Hit h;
  h.t = maxT; h.normal = vec3(0.0, 1.0, 0.0); h.kind = HIT_NONE; h.id = -1; h.uv = vec2(0.0);
  return h;
}

vec3 safeDir(vec3 d) {
  return vec3(abs(d.x) < 1e-6 ? 1e-6 : d.x, abs(d.y) < 1e-6 ? 1e-6 : d.y, abs(d.z) < 1e-6 ? 1e-6 : d.z);
}

// Slab test from HW7's addCube. Returns (tNear, tFar); a miss has tNear > tFar.
vec2 intersectBox(Ray ray, vec3 bmin, vec3 bmax) {
  vec3 inv = 1.0 / safeDir(ray.dir);
  vec3 t1 = (bmin - ray.origin) * inv;
  vec3 t2 = (bmax - ray.origin) * inv;
  vec3 tmin = min(t1, t2);
  vec3 tmax = max(t1, t2);
  return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}

// A building is a prism. The ray hits a wall when its top-down (xz) path crosses a
// footprint edge at a height between base and top, and hits the roof when the point
// where it reaches the roof height is inside the footprint (crossing-number test).
void intersectBuilding(Ray ray, int obj, inout Hit hit) {
  vec4 a = rtFetch(u_rtObjects, obj * 4);       // (type, base, top, wall layer)
  vec4 b = rtFetch(u_rtObjects, obj * 4 + 1);   // bounding box (minX, minZ, maxX, maxZ)
  vec4 c = rtFetch(u_rtObjects, obj * 4 + 2);   // (first edge, edge count)
  float base = a.y, top = a.z;

  vec2 slab = intersectBox(ray, vec3(b.x, base, b.y), vec3(b.z, top, b.w));
  if (slab.x > slab.y || slab.y < EPS || slab.x > hit.t) return;

  vec3 d = safeDir(ray.dir);
  float tRoof = (top - ray.origin.y) / d.y;
  float tBase = (base - ray.origin.y) / d.y;
  vec2 roofP = ray.origin.xz + tRoof * ray.dir.xz;
  vec2 baseP = ray.origin.xz + tBase * ray.dir.xz;
  bool insideRoof = false, insideBase = false;

  int first = int(c.x), count = int(c.y);
  for (int i = 0; i < MAX_EDGES; i++) {
    if (i >= count) break;
    vec4 e = rtFetch(u_rtEdges, (first + i) * 2);
    vec2 p0 = e.xy, p1 = e.zw;

    if ((p0.y > roofP.y) != (p1.y > roofP.y)) {
      if (p0.x + (roofP.y - p0.y) * (p1.x - p0.x) / (p1.y - p0.y) > roofP.x) insideRoof = !insideRoof;
    }
    if ((p0.y > baseP.y) != (p1.y > baseP.y)) {
      if (p0.x + (baseP.y - p0.y) * (p1.x - p0.x) / (p1.y - p0.y) > baseP.x) insideBase = !insideBase;
    }

    // Wall: solve origin + t*dir = p0 + s*(p1 - p0) in 2D with cross products.
    vec2 edge = p1 - p0;
    vec2 rd = ray.dir.xz;
    float denom = rd.x * edge.y - rd.y * edge.x;
    if (abs(denom) < 1e-9) continue;
    vec2 w = p0 - ray.origin.xz;
    float t = (w.x * edge.y - w.y * edge.x) / denom;
    float s = (w.x * rd.y - w.y * rd.x) / denom;
    if (t <= EPS || t >= hit.t || s < 0.0 || s > 1.0) continue;
    float y = ray.origin.y + t * ray.dir.y;
    if (y < base || y > top) continue;
    vec3 n = normalize(vec3(edge.y, 0.0, -edge.x));
    if (dot(n, ray.dir) > 0.0) n = -n;
    vec4 e2 = rtFetch(u_rtEdges, (first + i) * 2 + 1);   // (u at p0, ...)
    hit.t = t; hit.normal = n; hit.kind = HIT_WALL; hit.id = obj;
    hit.uv = vec2((e2.x + s * length(edge)) / WALL_TILE_M, y / FLOOR_M);
  }

  if (insideRoof && tRoof > EPS && tRoof < hit.t) {
    hit.t = tRoof; hit.normal = vec3(0.0, sign(ray.origin.y - top), 0.0);
    hit.kind = HIT_ROOF; hit.id = obj; hit.uv = roofP;
  }
  if (base > 0.1 && insideBase && tBase > EPS && tBase < hit.t) {   // underside of canopies
    hit.t = tBase; hit.normal = vec3(0.0, -1.0, 0.0);
    hit.kind = HIT_ROOF; hit.id = obj; hit.uv = baseP;
  }
}

// HW7 addSphere (tree canopies).
void intersectTree(Ray ray, int obj, inout Hit hit) {
  vec4 a = rtFetch(u_rtObjects, obj * 4);       // (type, center.xyz)
  float radius = rtFetch(u_rtObjects, obj * 4 + 1).x;
  vec3 oc = ray.origin - a.yzw;
  float b = dot(oc, ray.dir);
  float c = dot(oc, oc) - radius * radius;
  float d = b * b - c;
  if (d < 0.0) return;
  float t = -b - sqrt(d);
  if (t < EPS) t = -b + sqrt(d);
  if (t < EPS || t >= hit.t) return;
  hit.t = t;
  hit.normal = normalize(ray.origin + t * ray.dir - a.yzw);
  hit.kind = HIT_TREE; hit.id = obj;
}

// Tree trunk: a vertical cylinder from the ground up into the canopy. Seen from above it
// is a circle, so this is the sphere test done in 2D (xz), followed by a height check.
void intersectTrunk(Ray ray, int obj, inout Hit hit) {
  vec4 a = rtFetch(u_rtObjects, obj * 4);       // (type, center.xyz)
  vec4 b = rtFetch(u_rtObjects, obj * 4 + 1);   // (canopy radius, trunk radius, trunk top)
  vec2 oc = ray.origin.xz - a.yw;
  vec2 d = ray.dir.xz;
  float A = dot(d, d);
  if (A < 1e-8) return;                          // a straight-down ray cannot hit the trunk's side
  float B = dot(oc, d), C = dot(oc, oc) - b.y * b.y;
  float disc = B * B - A * C;
  if (disc < 0.0) return;
  float t = (-B - sqrt(disc)) / A;               // near side (rays never start inside a trunk)
  float y = ray.origin.y + t * ray.dir.y;
  if (t < EPS || t >= hit.t || y < 0.0 || y > b.z) return;
  vec2 side = oc + t * d;                        // from the trunk's axis to the hit point
  hit.t = t;
  hit.normal = vec3(side.x, 0.0, side.y) / b.y;
  hit.kind = HIT_TRUNK; hit.id = obj;
}

void intersectObject(Ray ray, int obj, inout Hit hit) {
  if (rtFetch(u_rtObjects, obj * 4).x < 0.5) {
    intersectBuilding(ray, obj, hit);
  } else {
    intersectTree(ray, obj, hit);
    intersectTrunk(ray, obj, hit);
  }
}

// Walks the ray through the 2D uniform grid (Amanatides & Woo), testing only the
// objects listed in the cells it passes over. anyHit = true stops at the first hit,
// which is all a shadow ray needs.
Hit traceStatic(Ray ray, float maxT, bool anyHit, int ignoreObj) {
  Hit hit = noHit(maxT);
  vec2 gridMax = u_gridMin + vec2(u_gridDims) * u_gridCell;
  vec3 d = safeDir(ray.dir);
  vec2 inv = 1.0 / d.xz;

  // Clip the ray to the grid rectangle and to the height band 0..sceneTop.
  vec2 t1 = (u_gridMin - ray.origin.xz) * inv;
  vec2 t2 = (gridMax - ray.origin.xz) * inv;
  float tEnter = max(max(min(t1.x, t2.x), min(t1.y, t2.y)), 0.0);
  float tExit = min(min(max(t1.x, t2.x), max(t1.y, t2.y)), maxT);
  float ty0 = (0.0 - ray.origin.y) / d.y;
  float ty1 = (u_sceneTop - ray.origin.y) / d.y;
  tEnter = max(tEnter, min(ty0, ty1));
  tExit = min(tExit, max(ty0, ty1));
  if (tEnter >= tExit) return hit;

  vec2 start = ray.origin.xz + ray.dir.xz * (tEnter + 1e-4);
  ivec2 cell = clamp(ivec2(floor((start - u_gridMin) / u_gridCell)), ivec2(0), u_gridDims - 1);
  ivec2 stepDir = ivec2(d.x >= 0.0 ? 1 : -1, d.z >= 0.0 ? 1 : -1);
  vec2 tDelta = abs(vec2(u_gridCell) * inv);
  vec2 nextEdge = u_gridMin + (vec2(cell) + vec2(stepDir.x > 0 ? 1.0 : 0.0, stepDir.y > 0 ? 1.0 : 0.0)) * u_gridCell;
  vec2 tMax = (nextEdge - ray.origin.xz) * inv;

  for (int step = 0; step < MAX_STEPS; step++) {
    vec4 cellInfo = rtFetch(u_rtGrid, cell.y * u_gridDims.x + cell.x);
    int first = int(cellInfo.x), count = int(cellInfo.y);
    for (int k = 0; k < MAX_CELL_ITEMS; k++) {
      if (k >= count) break;
      int obj = int(rtFetch(u_rtItems, first + k).x);
      if (obj == ignoreObj) continue;
      intersectObject(ray, obj, hit);
      if (anyHit && hit.kind != HIT_NONE) return hit;
    }
    float tNext = min(tMax.x, tMax.y);
    if (hit.kind != HIT_NONE && hit.t <= tNext) return hit;   // nothing closer can be further along
    if (tNext >= tExit) break;
    if (tMax.x < tMax.y) { tMax.x += tDelta.x; cell.x += stepDir.x; }
    else { tMax.y += tDelta.y; cell.y += stepDir.y; }
    if (cell.x < 0 || cell.y < 0 || cell.x >= u_gridDims.x || cell.y >= u_gridDims.y) break;
  }
  return hit;
}

// HW7 addEllipsoid for an ellipsoid that can point any way (wings, neck pieces): move the
// ray into the space where the ellipsoid is the unit sphere, then do the sphere test.
// ignore = (first, end) range of shapes that belong to the object being shaded.
void intersectDynamic(Ray ray, ivec2 ignore, inout Hit hit) {
  for (int i = 0; i < MAX_DYN; i++) {
    if (i >= u_dynCount) break;
    if (i >= ignore.x && i < ignore.y) continue;
    // Quick reject with the bounding sphere (ray.dir is unit length).
    vec3 oc = u_dynA[i].xyz - ray.origin;
    float rMax = u_dynA[i].w;
    float tc = dot(oc, ray.dir);
    if (tc < -rMax || dot(oc, oc) - tc * tc > rMax * rMax) continue;
    vec3 X = u_dynX[i].xyz, Y = u_dynY[i].xyz;
    vec3 Z = normalize(cross(X, Y)) * u_dynX[i].w;
    vec3 o = -vec3(dot(oc, X), dot(oc, Y), dot(oc, Z));        // ray start, unit-sphere space
    vec3 d = vec3(dot(ray.dir, X), dot(ray.dir, Y), dot(ray.dir, Z));
    float A = dot(d, d), B = dot(o, d), C = dot(o, o) - 1.0;
    float disc = B * B - A * C;
    if (disc < 0.0) continue;
    float t = (-B - sqrt(disc)) / A;
    if (t < EPS) t = (-B + sqrt(disc)) / A;
    if (t < EPS || t >= hit.t) continue;
    vec3 local = o + t * d;
    hit.t = t;
    hit.normal = normalize(X * local.x + Y * local.y + Z * local.z);   // back to world space
    hit.kind = HIT_DYNAMIC; hit.id = i;
  }
}

// HW7's shadowAmount for a directional sun: one shadow ray toward the light.
float sunShadow(vec3 p, vec3 n, int ignoreObj, ivec2 ignoreDyn) {
  if (u_shadowsOn == 0) return 1.0;
  if (dot(n, u_sunDir) <= 0.0) return 0.0;
  Ray r = Ray(p + n * 0.06, u_sunDir);
  Hit h = traceStatic(r, 3000.0, true, ignoreObj);
  if (h.kind != HIT_NONE) return 0.0;
  intersectDynamic(r, ignoreDyn, h);
  return h.kind != HIT_NONE ? 0.0 : 1.0;
}

// Shadow ray against the moving shapes only. The ground uses this every frame; its
// shadows from buildings and trees come from the baked map (SHADOW_BAKE).
float dynamicShadow(vec3 p, vec3 n) {
  Hit h = noHit(3000.0);
  intersectDynamic(Ray(p + n * 0.06, u_sunDir), ivec2(-1), h);
  return h.kind != HIT_NONE ? 0.0 : 1.0;
}

// Closest hit among buildings, trees, moving shapes and the ground plane.
Hit traceClosest(Ray ray, float maxT, ivec2 ignoreDyn) {
  float tGround = ray.dir.y < -1e-5 ? -ray.origin.y / ray.dir.y : maxT;
  Hit h = traceStatic(ray, min(maxT, tGround), false, -1);
  intersectDynamic(ray, ignoreDyn, h);
  if (h.kind == HIT_NONE && tGround < maxT) {
    h.t = tGround; h.kind = HIT_GROUND; h.normal = vec3(0.0, 1.0, 0.0); h.id = -1;
  }
  return h;
}
`;

// Materials and shading for whatever a ray hits. Needs the ground library first.
export const RT_SHADING = /* glsl */ `
uniform sampler2DArray u_wallArray;
uniform sampler2D u_roofTex;
uniform sampler2D u_foliageTex;
uniform float u_pixelAngle;    // radians covered by one screen pixel (for manual mip levels)

vec3 objectTint(int obj) { return rtFetch(u_rtObjects, obj * 4 + 3).rgb; }

// Returns albedo (linear rgb) and gloss in alpha.
vec4 hitMaterial(Hit h, vec3 p, float dist) {
  float mpp = dist * u_pixelAngle;
  if (h.kind == HIT_WALL) {
    float layer = rtFetch(u_rtObjects, h.id * 4).w;
    vec4 tex = textureLod(u_wallArray, vec3(h.uv, layer), lodFor(mpp, 512.0 / WALL_TILE_M));
    return vec4(srgbToLinear(tex.rgb) * objectTint(h.id), tex.a);
  }
  if (h.kind == HIT_ROOF) {
    vec3 roof = textureLod(u_roofTex, p.xz / 6.0, lodFor(mpp, 512.0 / 6.0)).rgb;
    return vec4(srgbToLinear(roof) * objectTint(h.id), 0.05);
  }
  if (h.kind == HIT_TREE) {
    vec3 leaf = textureLod(u_foliageTex, h.normal.xz * 0.5 + p.y * 0.07, 2.0).rgb;
    return vec4(srgbToLinear(leaf) * objectTint(h.id), 0.02);
  }
  if (h.kind == HIT_TRUNK) return vec4(srgbToLinear(vec3(0.32, 0.27, 0.23)), 0.02);   // bark, as in the TREE shader
  if (h.kind == HIT_DYNAMIC) return vec4(u_dynC[h.id].rgb, u_dynY[h.id].w);
  return vec4(groundAlbedo(p.xz, mpp), 0.04);
}

vec3 shadeHit(Ray ray, Hit h) {
  vec3 p = ray.origin + h.t * ray.dir;
  vec4 m = hitMaterial(h, p, h.t);
  int ignoreObj = h.kind == HIT_TREE ? h.id : -1;
  ivec2 ignoreDyn = h.kind == HIT_DYNAMIC ? ivec2(h.id, h.id + 1) : ivec2(-1);
  float shadow = sunShadow(p, h.normal, ignoreObj, ignoreDyn);
  return shadeSurface(m.rgb, h.normal, -ray.dir, m.a, shadow);
}

// Animated pond surface: a few sine waves plus rings around anything floating.
vec3 waterNormal(vec2 xz) {
  float t = u_time;
  vec2 g = vec2(0.0);
  g += vec2(0.8, 0.6) * cos(dot(xz, vec2(0.8, 0.6)) * 1.7 + t * 1.3) * 0.035;
  g += vec2(-0.5, 0.9) * cos(dot(xz, vec2(-0.5, 0.9)) * 2.9 + t * 1.9) * 0.025;
  g += vec2(0.2, -1.0) * cos(dot(xz, vec2(0.2, -1.0)) * 5.3 + t * 2.7) * 0.012;
  for (int i = 0; i < MAX_DYN; i++) {
    if (i >= u_dynCount) break;
    vec4 a = u_dynA[i];
    if (a.y > 1.0) continue;
    vec2 dv = xz - a.xz;
    float dist = length(dv);
    if (dist > 7.0 || dist < 1e-3) continue;
    g += (dv / dist) * cos(dist * 7.0 - t * 6.0) * exp(-dist * 0.6) * 0.16;
  }
  return normalize(vec3(-g.x, 1.0, -g.y));
}

// What you see looking into the pond: HW7's refract(), then light absorbed along the path.
vec3 pondBody(vec3 dir, vec3 n) {
  vec3 r = refract(dir, n, 1.0 / 1.33);
  float pathLength = 1.4 / max(-r.y, 0.15);
  vec3 bottom = srgbToLinear(vec3(0.33, 0.30, 0.22)) * 0.55;
  vec3 deep = srgbToLinear(vec3(0.33, 0.39, 0.47));
  vec3 body = mix(bottom, deep, 1.0 - exp(-pathLength * 0.8));
  return body * (ambientLight(vec3(0.0, 1.0, 0.0)) + u_sunColor * 0.25);
}

// Pond surface seen from the camera: Fresnel mix of a ray-traced reflection and the refracted body.
vec3 shadeWater(vec3 p, vec3 v, float shadow) {
  vec3 n = waterNormal(p.xz);
  float F = schlick(max(dot(v, n), 0.0), 1.33);
  vec3 rdir = reflect(-v, n);
  if (rdir.y < 0.02) rdir = normalize(vec3(rdir.x, 0.02, rdir.z));
  vec3 reflected = skyColor(rdir);
  if (u_waterRT == 1) {
    Ray r = Ray(p + vec3(0.0, 0.03, 0.0), rdir);
    Hit h = traceClosest(r, 800.0, ivec2(-1));
    if (h.kind != HIT_NONE && h.kind != HIT_GROUND) reflected = applyFog(shadeHit(r, h), h.t, rdir);
  }
  vec3 col = mix(pondBody(-v, n), reflected, F);
  col += u_sunColor * pow(max(dot(reflect(-u_sunDir, n), v), 0.0), 400.0) * 3.0 * shadow;
  return col;
}
`;
