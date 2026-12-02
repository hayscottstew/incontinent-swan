// Ground texturing by "texture splatting": landuse.png says how much road, grass,
// walkway and water each spot has, and the shader blends four tiling textures.

export const GROUND_LIB = /* glsl */ `
uniform sampler2D u_landuse;      // R = road, G = grass, B = walkway, A = water
uniform sampler2D u_texGround;    // orange impasto (everything not otherwise mapped)
uniform sampler2D u_texPath;
uniform sampler2D u_texGrass;
uniform sampler2D u_texRoad;
uniform float u_mapExtent;

vec4 landuseWeights(vec2 xz, float metersPerPixel) {
  vec2 uv = xz / u_mapExtent + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  vec4 w = textureLod(u_landuse, uv, lodFor(metersPerPixel, 2048.0 / u_mapExtent));
  return smoothstep(0.2, 0.8, w);   // crisper edges, like the painting's flat shapes
}

// Tile sizes in meters for each ground texture.
const float TILE_GROUND = 14.0;
const float TILE_PATH = 5.0;
const float TILE_GRASS = 9.0;
const float TILE_ROAD = 11.0;

vec3 groundAlbedo(vec2 xz, float metersPerPixel) {
  vec4 w = landuseWeights(xz, metersPerPixel);
  float texel = 512.0;
  vec3 ground = textureLod(u_texGround, xz / TILE_GROUND, lodFor(metersPerPixel, texel / TILE_GROUND)).rgb;
  // A second, much larger lookup breaks up visible tiling over the big orange areas.
  float broad = textureLod(u_texGround, xz / 230.0 + 0.37, lodFor(metersPerPixel, texel / 230.0)).g;
  ground *= 0.85 + 0.3 * broad;
  vec3 path = textureLod(u_texPath, xz / TILE_PATH, lodFor(metersPerPixel, texel / TILE_PATH)).rgb;
  vec3 grass = textureLod(u_texGrass, xz / TILE_GRASS, lodFor(metersPerPixel, texel / TILE_GRASS)).rgb;
  vec3 road = textureLod(u_texRoad, xz / TILE_ROAD, lodFor(metersPerPixel, texel / TILE_ROAD)).rgb;

  vec3 c = ground;
  c = mix(c, grass, w.g);
  c = mix(c, road, w.r);
  c = mix(c, path, w.b);
  c = mix(c, c * 0.55, w.a);      // pond bed / shoreline, the water itself is shaded separately
  return srgbToLinear(c);
}
`;
