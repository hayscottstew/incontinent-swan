// Tunable numbers for the whole game, in one place.
// World units are meters: +X east, +Y up, +Z south (see docs/technical_notes.md).

export const CONFIG = {
  world: {
    buildingHeightScale: 1.0,  // multiply every building height
    groundSize: 4000,          // the orange ground plane is groundSize x groundSize meters
    mapExtent: 840,            // landuse.png covers -420..420 m (must match generate_campus.py)
  },

  // Temporary WASD movement (js/player.js) until the swan is ready.
  player: {
    startHeight: 25,           // meters above the ground at the start (over the Duck Pond)
    moveSpeed: 20,             // meters per second while a movement key is held
    mouseSensitivity: 0.004,   // radians per pixel of mouse drag
    turnSpeed: 1.6,            // radians per second with the arrow keys
    minHeight: 1.5,
    maxHeight: 200,
  },

  camera: {
    fov: 65,                   // degrees, vertical
    near: 0.3,
    far: 3000,
    followDistance: 8,         // meters behind the player swan
    followHeight: 2.8,         // meters above the player swan
  },

  sun: {
    azimuthDeg: 215,           // 0 = north, 90 = east, 180 = south, 270 = west
    elevationDeg: 32,
    color: [1.0, 0.89, 0.80],  // warm, like the painting's setting sun
    intensity: 2.2,
  },

  fogDensity: 0.0012,

  // Frame-rate settings. Q cycles the presets; the game starts on Medium and steps down
  // once or twice if the first seconds run slower than 40 fps.
  //   renderScale: fraction of the window's resolution to draw at
  //   shadows:     ray-traced sun shadows on buildings, objects and the ground
  //   waterRT:     ray-traced reflections in the Duck Pond
  quality: [
    { name: 'Low', renderScale: 0.6, shadows: false, waterRT: false, rtViewScale: 0.22, rtBounces: 1 },
    { name: 'Medium', renderScale: 0.8, shadows: true, waterRT: true, rtViewScale: 0.3, rtBounces: 2 },
    { name: 'High', renderScale: 1.0, shadows: true, waterRT: true, rtViewScale: 0.45, rtBounces: 3 },
  ],
  defaultQuality: 1,
  maxPixelRatio: 1,            // 1 = ignore high-DPI screens' extra pixels (much faster)
  antialias: false,            // true = smoother edges, but slower

  rt: {
    gridCellSize: 16,          // meters per cell of the ray tracer's uniform grid
    maxDynamicShapes: 24,      // moving ellipsoids (swan, ducks, teammates' objects)
  },
};

export function sunDirection() {
  const az = (CONFIG.sun.azimuthDeg * Math.PI) / 180;
  const el = (CONFIG.sun.elevationDeg * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}
