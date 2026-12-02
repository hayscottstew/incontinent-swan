export const MESH_VS = `#version 300 es
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;


uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform mat3 u_normalMatrix;

out vec3 v_worldPos;
out vec3 v_normal;

void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  v_normal = normalize(u_normalMatrix * a_normal);
  gl_Position = u_viewProj * world;
}`;

export const MESH_FS = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_normal;

uniform vec3 u_cameraPos;
uniform vec4 u_baseColor;
uniform float u_metallic;
uniform float u_roughness;

out vec4 fragColor;

const float PI = 3.14159265359;

float distributionGGX(vec3 N, vec3 H, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float NdotH = max(dot(N, H), 0.0);
  float denom = (NdotH * NdotH * (a2 - 1.0) + 1.0);
  return a2 / max(PI * denom * denom, 1e-6);
}

float geometrySchlickGGX(float NdotV, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return NdotV / max(NdotV * (1.0 - k) + k, 1e-6);
}

float geometrySmith(vec3 N, vec3 V, vec3 L, float roughness) {
  return geometrySchlickGGX(max(dot(N, V), 0.0), roughness) *
         geometrySchlickGGX(max(dot(N, L), 0.0), roughness);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 evalDirectLight(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 albedo, float metallic, float roughness, vec3 F0) {
  vec3 H = normalize(V + L);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 1e-4);
  if (NdotL <= 0.0) return vec3(0.0);

  float D = distributionGGX(N, H, roughness);
  float G = geometrySmith(N, V, L, roughness);
  vec3 F = fresnelSchlick(max(dot(H, V), 0.0), F0);

  vec3 specular = (D * G * F) / max(4.0 * NdotV * NdotL, 1e-4);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
  return (kD * albedo / PI + specular) * radiance * NdotL;
}

void main() {
  vec3 N = normalize(v_normal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(u_cameraPos - v_worldPos);

  vec3 albedo = u_baseColor.rgb;
  float metallic = clamp(u_metallic, 0.0, 1.0);
  float roughness = clamp(u_roughness, 0.05, 1.0);
  vec3 F0 = mix(vec3(0.04), albedo, metallic);

  // Key sun light + soft cool fill light
  vec3 sunDir = normalize(vec3(5.0, 9.0, 5.5));
  vec3 fillDir = normalize(vec3(-4.0, 3.0, -5.0));

  vec3 Lo = vec3(0.0);
  Lo += evalDirectLight(N, V, sunDir, vec3(2.35, 2.30, 2.20), albedo, metallic, roughness, F0);
  Lo += evalDirectLight(N, V, fillDir, vec3(0.55, 0.68, 0.85), albedo, metallic, roughness, F0);

  // Hemisphere ambient (sky + pond bounce)
  float hemi = N.y * 0.5 + 0.5;
  vec3 skyCol = vec3(0.68, 0.78, 0.90);
  vec3 groundCol = vec3(0.22, 0.30, 0.38);
  vec3 ambientIrradiance = mix(groundCol, skyCol, hemi);

  vec3 R = reflect(-V, N);
  vec3 envSpec = mix(vec3(0.28, 0.38, 0.48), vec3(0.88, 0.93, 1.0), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 F = fresnelSchlick(max(dot(N, V), 0.0), F0);
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  vec3 ambient = kD * albedo * ambientIrradiance * 0.68 + envSpec * F * (1.0 - roughness * 0.75) * 0.45;

  vec3 color = ambient + Lo;

  // ACES filmic tone mapping + sRGB gamma
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));

  fragColor = vec4(color, u_baseColor.a);
}`;

export const WATER_VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform mat4 u_viewProj;
uniform float u_y;
uniform float u_radius;
out vec3 v_worldPos;
out vec2 v_uv;
void main() {
  v_uv = a_pos;
  vec3 world = vec3(a_pos.x * u_radius, u_y, a_pos.y * u_radius);
  v_worldPos = world;
  gl_Position = u_viewProj * vec4(world, 1.0);
}`;

export const WATER_FS = `#version 300 es
precision highp float;
in vec3 v_worldPos;
in vec2 v_uv;
uniform vec3 u_cameraPos;
uniform float u_time;
out vec4 fragColor;

void main() {
  float r = length(v_uv);
  if (r > 1.0) discard;

  float dist = length(v_worldPos.xz);
  float ripple = sin(dist * 7.5 - u_time * 2.4) * exp(-dist * 0.32) * 0.035;
  vec2 grad = normalize(v_worldPos.xz + vec2(1e-5)) *
              cos(dist * 7.5 - u_time * 2.4) * exp(-dist * 0.32) * 0.18;
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 V = normalize(u_cameraPos - v_worldPos);

  float fresnel = 0.04 + 0.96 * pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 4.0);
  vec3 deepWater = vec3(0.46, 0.62, 0.74);
  vec3 skyReflect = vec3(0.84, 0.90, 0.95);
  vec3 col = mix(deepWater, skyReflect, fresnel * 0.65) + ripple;

  // Soft shadow under the swan body
  float shadow = smoothstep(0.2, 1.65, length(v_worldPos.xz * vec2(0.75, 1.25)));
  col *= mix(0.76, 1.0, shadow);

  float edgeAlpha = smoothstep(1.0, 0.55, r) * 0.82;
  fragColor = vec4(col, edgeAlpha);
}`;
