// GLSL shared by every lit shader: header, frame uniforms, noise, the painted sky,
// fog, Blinn-Phong lighting and tone mapping.

export const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
`;

export const COMMON = /* glsl */ `
uniform vec3 u_cameraPos;
uniform vec3 u_sunDir;        // unit vector pointing toward the sun
uniform vec3 u_sunColor;      // linear color * intensity
uniform float u_time;
uniform float u_fogDensity;
uniform int u_shadowsOn;
uniform int u_waterRT;

const float PI = 3.14159265;

vec3 srgbToLinear(vec3 c) { return pow(c, vec3(2.2)); }

// HW7's tone mapping: Reinhard c / (c + 1), then gamma 2.2.
vec3 toneMap(vec3 c) {
  c *= 1.6;
  c = c / (c + vec3(1.0));
  return pow(c, vec3(1.0 / 2.2));
}

// ---------------------------------------------------------------- noise
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x),
             mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}

float fbm(vec2 p) {
  float sum = 0.0, amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * valueNoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    amp *= 0.5;
  }
  return sum;
}

// ---------------------------------------------------------------- painted sky
// Colors are taken from the painting: muted blue-gray sky, salmon sun, dark green tree line.
const vec3 SKY_TOP = vec3(0.37, 0.42, 0.56);
const vec3 SKY_HORIZON = vec3(0.62, 0.64, 0.73);
const vec3 SUN_DISC = vec3(0.97, 0.50, 0.40);

// Haze at the horizon; also used as the fog color so distant ground melts into the sky.
vec3 hazeColor(vec3 dir) {
  vec3 c = srgbToLinear(SKY_HORIZON);
  float toSun = max(dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(u_sunDir.x, 0.0, u_sunDir.z))), 0.0);
  c += srgbToLinear(vec3(0.85, 0.55, 0.45)) * pow(toSun, 6.0) * 0.35;
  return c;
}

vec3 skyColor(vec3 dir) {
  float h = dir.y;
  vec3 c = mix(srgbToLinear(SKY_HORIZON), srgbToLinear(SKY_TOP), smoothstep(0.0, 0.55, h));

  // Long brushy cloud streaks.
  vec2 ring = normalize(dir.xz + 1e-5);
  float streak = fbm(vec2(ring.x * 2.5 + h * 3.0, ring.y * 2.5) * 1.5 + vec2(0.0, h * 14.0));
  c = mix(c, srgbToLinear(vec3(0.74, 0.70, 0.78)), smoothstep(0.55, 0.8, streak) * 0.45 * (1.0 - smoothstep(0.1, 0.7, h)));

  // Pink glow around the sun, then the big salmon disc.
  float toSun = max(dot(dir, u_sunDir), 0.0);
  c += srgbToLinear(vec3(0.75, 0.42, 0.35)) * pow(toSun, 12.0) * 0.45;
  float disc = smoothstep(0.99780, 0.99815, toSun);
  float discTexture = 0.9 + 0.1 * fbm(dir.xy * 300.0);
  c = mix(c, srgbToLinear(SUN_DISC) * 2.2 * discTexture, disc);

  // Below the horizon the sky is just haze (the ground plane covers most of it).
  if (h < 0.0) c = hazeColor(dir);

  // A dark green tree line all around the horizon, like the painting.
  float treeTop = 0.012 + 0.03 * pow(fbm(ring * 5.0 + 3.1), 1.6) + 0.008 * valueNoise(ring * 60.0);
  if (h < treeTop && h > -0.03) {
    float leaf = fbm(vec2(ring.x * 70.0 + ring.y * 40.0, h * 160.0));
    vec3 tree = mix(srgbToLinear(vec3(0.04, 0.20, 0.13)), srgbToLinear(vec3(0.17, 0.44, 0.23)), leaf);
    float edge = smoothstep(treeTop, treeTop - 0.003, h);
    float fade = smoothstep(-0.03, 0.0, h);
    c = mix(c, mix(hazeColor(dir), tree, 0.85), edge * fade);
  }
  return c;
}

vec3 applyFog(vec3 color, float dist, vec3 viewDir) {
  float f = 1.0 - exp(-pow(dist * u_fogDensity, 2.0));
  return mix(color, hazeColor(viewDir), clamp(f, 0.0, 1.0));
}

// ---------------------------------------------------------------- lighting
// Hemisphere ambient: blue-gray from the sky, warm orange bounce from the ground.
vec3 ambientLight(vec3 n) {
  vec3 sky = srgbToLinear(vec3(0.60, 0.64, 0.76)) * 0.72;
  vec3 ground = srgbToLinear(vec3(0.80, 0.56, 0.46)) * 0.24;
  return mix(ground, sky, n.y * 0.5 + 0.5);
}

// Lambert diffuse + Blinn-Phong specular (HW5 / HW7), with a ray-traced shadow factor.
vec3 shadeSurface(vec3 albedo, vec3 n, vec3 v, float gloss, float shadow) {
  float ndl = max(dot(n, u_sunDir), 0.0);
  vec3 h = normalize(u_sunDir + v);
  float shininess = mix(12.0, 120.0, gloss);
  float spec = pow(max(dot(n, h), 0.0), shininess) * mix(0.03, 1.2, gloss);
  return albedo * ambientLight(n) + shadow * u_sunColor * (albedo * ndl + vec3(spec) * ndl);
}

// HW7's Schlick approximation for Fresnel reflectance.
float schlick(float cosine, float ior) {
  float r0 = (1.0 - ior) / (1.0 + ior);
  r0 *= r0;
  return r0 + (1.0 - r0) * pow(1.0 - cosine, 5.0);
}

// Picks a texture mip level by hand from how many meters one screen pixel covers.
// Used where implicit derivatives are not available (inside ray-traced branches).
float lodFor(float metersPerPixel, float texelsPerMeter) {
  return max(0.0, log2(max(metersPerPixel * texelsPerMeter, 1e-6)));
}
`;
