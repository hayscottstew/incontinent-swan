// Vertex + fragment shaders for every draw in the campus renderer.
// Fragment shaders are assembled from the shared libraries so the rasterizer and
// the ray tracer use exactly the same lighting, sky, materials and intersection code.

import { HEADER, COMMON } from './common.js';
import { GROUND_LIB } from './ground.js';
import { RT_GEOMETRY, RT_SHADING } from './raytrace.js';

const LIT = HEADER + COMMON + GROUND_LIB + RT_GEOMETRY + RT_SHADING;

// ------------------------------------------------------------------ fullscreen passes
const FULLSCREEN_VS = HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
out vec2 v_ndc;
void main() {
  v_ndc = a_position.xy;
  gl_Position = vec4(a_position.xy, 1.0, 1.0);   // depth = 1: behind everything
}`;

const CAMERA_RAY = /* glsl */ `
in vec2 v_ndc;
uniform mat4 u_invViewProj;
vec3 cameraRayDir() {
  vec4 nearP = u_invViewProj * vec4(v_ndc, -1.0, 1.0);
  vec4 farP = u_invViewProj * vec4(v_ndc, 1.0, 1.0);
  return normalize(farP.xyz / farP.w - nearP.xyz / nearP.w);
}`;

export const SKY = {
  vs: FULLSCREEN_VS,
  fs: HEADER + COMMON + CAMERA_RAY + /* glsl */ `
out vec4 fragColor;
void main() {
  fragColor = vec4(toneMap(skyColor(cameraRayDir())), 1.0);
}`,
};

// The whole frame ray traced, HW7 style: one ray per pixel, bounce loop, shadow rays.
export const RT_VIEW = {
  vs: FULLSCREEN_VS,
  fs: LIT + CAMERA_RAY + /* glsl */ `
uniform int u_maxBounces;
out vec4 fragColor;

void main() {
  Ray ray = Ray(u_cameraPos, cameraRayDir());
  vec3 firstDir = ray.dir;
  vec3 color = vec3(0.0);
  vec3 weight = vec3(1.0);
  float firstDist = -1.0;

  for (int bounce = 0; bounce < 4; bounce++) {
    Hit h = traceClosest(ray, 2500.0, ivec2(-1));
    if (h.kind == HIT_NONE) {
      color += weight * skyColor(ray.dir);
      if (firstDist < 0.0) firstDist = 0.0;
      break;
    }
    vec3 p = ray.origin + h.t * ray.dir;
    if (firstDist < 0.0) firstDist = h.t;
    bool lastBounce = bounce + 1 >= u_maxBounces;

    // Pond: Fresnel split between the refracted body and a reflected ray (HW7 glass).
    if (h.kind == HIT_GROUND && !lastBounce) {
      vec4 w = landuseWeights(p.xz, h.t * u_pixelAngle);
      if (w.a > 0.5) {
        vec3 n = waterNormal(p.xz);
        float F = schlick(max(dot(-ray.dir, n), 0.0), 1.33);
        color += weight * (1.0 - F) * pondBody(ray.dir, n);
        weight *= F;
        ray = Ray(p + n * 0.03, reflect(ray.dir, n));
        continue;
      }
    }

    vec3 local = shadeHit(ray, h);
    // Window glass acts like HW7's mirror cube, at lower reflectivity.
    float reflectivity = 0.0;
    if (h.kind == HIT_WALL && !lastBounce && hitMaterial(h, p, h.t).a > 0.5) reflectivity = 0.35;
    color += weight * local * (1.0 - reflectivity);
    if (reflectivity < 0.01) break;
    weight *= reflectivity;
    ray = Ray(p + h.normal * 0.03, reflect(ray.dir, h.normal));
  }

  if (firstDist > 0.0) color = applyFog(color, firstDist, firstDir);
  fragColor = vec4(toneMap(color), 1.0);
}`,
};

// The ground's shadow map, made by the ray tracer: one shadow ray per texel, from the
// ground toward the sun, tested against the static scene (buildings and trees). The
// texture covers the land-use map (840 m x 840 m) and is redrawn only when the sun moves.
export const SHADOW_BAKE = {
  vs: FULLSCREEN_VS,
  fs: LIT + /* glsl */ `
uniform float u_bakeSize;
out vec4 fragColor;
void main() {
  vec2 xz = (gl_FragCoord.xy / u_bakeSize - 0.5) * u_mapExtent;
  float lit = 0.0;
  if (u_sunDir.y > 0.0) {
    Hit h = traceStatic(Ray(vec3(xz.x, 0.06, xz.y), u_sunDir), 3000.0, true, -1);
    lit = h.kind == HIT_NONE ? 1.0 : 0.0;
  }
  fragColor = vec4(lit, 0.0, 0.0, 1.0);
}`,
};

// Copies the small ray-traced image onto the canvas (bilinear upscaling).
export const UPSCALE = {
  vs: FULLSCREEN_VS,
  fs: HEADER + /* glsl */ `
in vec2 v_ndc;
uniform sampler2D u_image;
out vec4 fragColor;
void main() {
  fragColor = texture(u_image, v_ndc * 0.5 + 0.5);
}`,
};

// ------------------------------------------------------------------ ground plane
export const GROUND = {
  vs: HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
uniform mat4 u_viewProj;
out vec3 v_worldPos;
void main() {
  v_worldPos = a_position;
  gl_Position = u_viewProj * vec4(a_position, 1.0);
}`,
  fs: LIT + /* glsl */ `
uniform sampler2D u_groundShadow;   // 1 = sunlit, 0 = shadowed by a building or tree
in vec3 v_worldPos;
out vec4 fragColor;
void main() {
  vec3 p = v_worldPos;
  vec3 toCamera = u_cameraPos - p;
  float dist = length(toCamera);
  vec3 v = toCamera / dist;
  float mpp = max(length(dFdx(p.xz)), length(dFdy(p.xz)));   // meters per pixel

  vec4 w = landuseWeights(p.xz, mpp);
  vec3 albedo = groundAlbedo(p.xz, mpp);
  vec3 n = vec3(0.0, 1.0, 0.0);

  // Shadows: buildings and trees from the ray-traced shadow map (baked when the sun
  // moves), moving shapes (swan, ducks) traced for this pixel every frame.
  float shadow = 1.0;
  if (u_shadowsOn == 1) {
    vec2 suv = p.xz / u_mapExtent + 0.5;
    if (suv.x > 0.0 && suv.y > 0.0 && suv.x < 1.0 && suv.y < 1.0) shadow = textureLod(u_groundShadow, suv, 0.0).r;
    if (shadow > 0.0) shadow *= dynamicShadow(p, n);
  }
  vec3 color = shadeSurface(albedo, n, v, 0.04 + 0.08 * w.r, shadow);

  if (w.a > 0.01) color = mix(color, shadeWater(p, v, shadow), smoothstep(0.15, 0.6, w.a));

  color = applyFog(color, dist, -v);
  fragColor = vec4(toneMap(color), 1.0);
}`,
};

// ------------------------------------------------------------------ buildings
export const BUILDING = {
  vs: HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_extra;   // wall layer, 0 = wall / 1 = roof, roof height, base height
layout(location = 4) in vec3 a_color;   // per-building tint
uniform mat4 u_viewProj;
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out vec4 v_extra;
out vec3 v_tint;
void main() {
  v_worldPos = a_position;
  v_normal = a_normal;
  v_uv = a_uv;
  v_extra = a_extra;
  v_tint = a_color;
  gl_Position = u_viewProj * vec4(a_position, 1.0);
}`,
  fs: LIT + /* glsl */ `
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in vec4 v_extra;
in vec3 v_tint;
out vec4 fragColor;
void main() {
  vec3 n = normalize(v_normal);
  vec3 toCamera = u_cameraPos - v_worldPos;
  float dist = length(toCamera);
  vec3 v = toCamera / dist;

  // Sample both textures first (keeps mipmapping well defined), then pick one.
  vec4 wall = texture(u_wallArray, vec3(v_uv, v_extra.x));
  vec3 roof = texture(u_roofTex, v_worldPos.xz / 6.0).rgb;
  bool isRoof = v_extra.y > 0.5;
  vec3 albedo = srgbToLinear(isRoof ? roof : wall.rgb);
  float gloss = isRoof ? 0.05 : wall.a;
  if (!isRoof) {
    float belowTop = v_extra.z - v_worldPos.y;
    albedo *= mix(0.8, 1.0, smoothstep(0.12, 0.3, belowTop));                  // parapet coping
    albedo *= mix(0.82, 1.0, smoothstep(0.0, 0.9, v_worldPos.y - v_extra.w));  // grime at the base

    // Vigas: the round wooden roof-beam ends that stick out of UNM's Pueblo Revival walls,
    // drawn procedurally as a row of dark discs (with a small cast shadow) under the parapet.
    if (v_extra.x < 0.5 || abs(v_extra.x - 2.0) < 0.5) {
      float along = fract(v_uv.x * WALL_TILE_M / 1.4) - 0.5;      // one beam every 1.4 m
      vec2 d = vec2(along * 1.4, belowTop - 1.2);
      float beam = 1.0 - smoothstep(0.11, 0.14, length(d));
      float shade = (1.0 - smoothstep(0.1, 0.16, abs(along * 1.4 + 0.08))) * smoothstep(1.25, 1.33, belowTop) * (1.0 - smoothstep(1.45, 1.6, belowTop));
      albedo *= 1.0 - 0.35 * shade;
      albedo = mix(albedo, srgbToLinear(vec3(0.30, 0.20, 0.13)) * (0.8 + 0.4 * smoothstep(0.13, 0.0, length(d - vec2(-0.03, 0.03)))), beam);
      gloss *= 1.0 - beam;
    }
  }
  albedo *= v_tint;

  float shadow = sunShadow(v_worldPos, n, -1, ivec2(-1));
  vec3 color = shadeSurface(albedo, n, v, gloss, shadow);

  // Glass picks up the painted sky. This is an environment lookup, not a traced ray.
  float F = schlick(max(dot(n, v), 0.0), 1.5);
  color += gloss * F * skyColor(reflect(-v, n)) * 0.6;

  color = applyFog(color, dist, -v);
  fragColor = vec4(toneMap(color), 1.0);
}`,
};

// ------------------------------------------------------------------ trees (instanced)
export const TREE = {
  vs: HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 5) in vec4 a_tree;    // x, z, height, canopy radius
layout(location = 6) in vec4 a_tree2;   // ray tracer object id, color variation
uniform mat4 u_viewProj;
uniform int u_part;                     // 0 = trunk, 1 = canopy
uniform float u_time;
out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_local;
out float v_variation;
flat out int v_objectId;
void main() {
  float h = a_tree.z, r = a_tree.w;
  vec3 base = vec3(a_tree.x, 0.0, a_tree.y);
  vec3 p;
  if (u_part == 0) {
    float trunkHeight = h - r * 1.1;
    float trunkRadius = 0.05 + 0.035 * r;
    p = base + vec3(a_position.x * trunkRadius, a_position.y * trunkHeight, a_position.z * trunkRadius);
  } else {
    p = base + vec3(0.0, h - r, 0.0) + a_position * r;
    p.xz += sin(u_time * 1.1 + a_tree.x * 0.3) * 0.06 * (a_position.y + 1.0);   // gentle wind
  }
  v_worldPos = p;
  v_normal = a_normal;
  v_local = a_position;
  v_variation = a_tree2.y;
  v_objectId = int(a_tree2.x);
  gl_Position = u_viewProj * vec4(p, 1.0);
}`,
  fs: LIT + /* glsl */ `
uniform int u_part;
in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_local;
in float v_variation;
flat in int v_objectId;
out vec4 fragColor;
void main() {
  vec3 n = normalize(v_normal);
  vec3 toCamera = u_cameraPos - v_worldPos;
  float dist = length(toCamera);
  vec3 v = toCamera / dist;

  vec3 leaves = texture(u_foliageTex, v_local.xz * 0.6 + v_local.y * 0.35 + v_variation).rgb;
  vec3 tint = mix(vec3(0.85, 1.0, 0.85), vec3(1.1, 1.05, 0.78), v_variation);
  vec3 albedo = u_part == 0 ? srgbToLinear(vec3(0.32, 0.27, 0.23)) : srgbToLinear(leaves) * tint;

  // Trees cast ray-traced shadows (they are spheres in the ray tracer) but are not
  // shadowed themselves: leaves cover many pixels, and a shadow ray for each one costs a
  // lot of frame rate for little visible difference.
  vec3 color = shadeSurface(albedo, n, v, 0.02, 1.0);
  color = applyFog(color, dist, -v);
  fragColor = vec4(toneMap(color), 1.0);
}`,
};

// ------------------------------------------------------------------ generic objects
// Used for the swan placeholder, ducks, the teammate GLB swan and anything teammates add.

export const OBJECT = {
  vs: HEADER + /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform mat3 u_normalMatrix;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;

void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  v_normal = u_normalMatrix * a_normal;
  v_uv = a_uv;
  gl_Position = u_viewProj * world;
}`,
  fs: LIT + /* glsl */ `
uniform vec3 u_color;
uniform float u_gloss;

uniform ivec2 u_ignoreDyn;

// Optional object texture (mianly used for food objects).
uniform sampler2D u_objectTex;
uniform bool u_useTexture;
uniform float u_glow;

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;

out vec4 fragColor;

void main() {
  vec3 n = normalize(v_normal);
  vec3 toCamera = u_cameraPos - v_worldPos;
  float dist = length(toCamera);
  vec3 v = toCamera / dist;
  float shadow = sunShadow(
    v_worldPos, n, -1, u_ignoreDyn
  );
  vec3 albedo = srgbToLinear(u_color);
  // Only sample the texture if the object has one.
  if (u_useTexture) {
    vec4 texel = texture(u_objectTex, v_uv);
    albedo *= mix(
      vec3(1.0),
      srgbToLinear(texel.rgb),
      texel.a
    );
  }
  vec3 color = shadeSurface(albedo, n, v, u_gloss, shadow);
  float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.0);
  color += vec3(1.0, 0.85, 0.15) * u_glow * (0.3 + rim);
  color = applyFog(color, dist, -v);
  fragColor = vec4(toneMap(color), 1.0);
}`,
};

