// Tunable numbers for the whole game, in one place.
// World units are meters: +X east, +Y up, +Z south (see docs/technical_notes.md).

export const CONFIG = {
  world: {
    buildingHeightScale: 1.0,  // multiply every building height
    groundSize: 4000,          // the orange ground plane is groundSize x groundSize meters
    mapExtent: 840,            // landuse.png covers -420..420 m (must match generate_campus.py)
  },

    // Swan flight.
    player: {
      // Starting state
      startHeight: 25,
      startSpeed: 18,

      // Forward speed
      minSpeed: 8,
      maxSpeed: 35,
      acceleration: 12,

      // Steering
      turnSpeed: 1.6,
      maxBankAngle: 0.45,
      bankResponse: 5.0,

      // Vertical flight
      gravity: 7.0,
      flapStrength: 5.5,
      flapDuration: 0.5,
      maxRiseSpeed: 10,
      maxFallSpeed: 12,

      // Collision / altitude
      minClearance: 1.5,
      collisionRadius: 0.8,
      maxHeight: 200,

      // Smooth camera pitch when climbing/falling
      pitchResponse: 5.0,
    },

  poop: {
    foodGain: 20,              // percent gained per successful meal
    releaseCost: 4,           // percent used per poop release
    gravity: 9.81,             // m/s^2
    forwardInheritance: 0.85, // fraction of the swan's forward speed
    maxDrops: 8,              // bounded mesh / ray-tracing cost
    splatLifetime: 25,        // seconds after impact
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
    { name: 'Ultra', renderScale: 2.0, shadows: true, waterRT: true, rtViewScale: 1.00, rtBounces: 5 },
  ],
  defaultQuality: 1,
  maxPixelRatio: 1,            
  antialias: false,           

  rt: {
    gridCellSize: 16,         
    maxDynamicShapes: 48,      // 2 swans x 9 parts, 7 ducks, 12 food, up to 8 poop (45).
                               // Each costs 4 shader uniforms; above ~50 the shaders outgrow
                               // what every WebGL2 GPU must support (224).
  },
};

export function sunDirection() {
  const az = (CONFIG.sun.azimuthDeg * Math.PI) / 180;
  const el = (CONFIG.sun.elevationDeg * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}
