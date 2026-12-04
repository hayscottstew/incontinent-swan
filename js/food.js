
import { world } from './world.js';
import { pointInRings, closestPointOnRing } from './campus.js';
import { createMesh, sphereGeometry } from './meshes.js';
import { loadTexture } from './textures.js';
import { chain, translate, rotateX, rotateY, rotateZ, scale } from './math.js';

// Location of the texture and sound files.
const ASSETS = new URL('../assets/', import.meta.url);

// Each food type has a texture and an eating sound.
const FILES = {
  guts: ['guts.jpg', 'guts_eat.mp3'],
  pizza: ['pizza.png', 'pizza_eat.mp3'],
  fish: ['bone.jpg', 'bone_eat.mp3'],
  diaper: ['diaper.png', 'diaper_eat.mp3']
};

// Generates positions, normals and UV coordinates for custom meshes.
function geometryBuilder(uv) {
  const positions = [], normals = [], uvs = [];

  // Creates a triangle and calculates its surface normal.
  function tri(a, b, c) {
    const u = b.map((x, i) => x - a[i]);
    const v = c.map((x, i) => x - a[i]);
    const n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
    const len = Math.hypot(...n);
    if (len < 1e-9) return;
    for (const p of [a, b, c]) {
      positions.push(...p);
      normals.push(...n.map(x => x / len));
      uvs.push(...uv(p));
    }
  }

  // Creates a rectangular surface using two triangles.
  function quad(a, b, c, d) {
    tri(a, b, c);
    tri(a, c, d);
  }
  return { tri, quad, data: { positions, normals, uvs } };
}


// Creates a flat circular ring around a food item(used for glow and game-like asthetic)
function ringGeometry() {
  const m = geometryBuilder(p => [(p[0]+1)/2, (p[2]+1)/2]);
  const segments = 40;
  const inner = 0.84;
  for (let i = 0; i < segments; i++) {
    const a = i*2*Math.PI/segments;
    const b = (i+1)*2*Math.PI/segments;
    m.quad(
      [Math.cos(a),0,Math.sin(a)],
      [inner*Math.cos(a),0,inner*Math.sin(a)],
      [inner*Math.cos(b),0,inner*Math.sin(b)],
      [Math.cos(b),0,Math.sin(b)]
    );
  }
  return m.data;
}

// Extrudes a pizza outline to create its top, bottom and sides.
function pizzaGeometry(outline, topOnly = false) {
  const m = geometryBuilder(p => [(p[0]/0.0005+400)/820, (430-p[2]/0.0005)/889]);
  const lo = outline.map(([x, z]) => [x, 0, z]);
  const hi = outline.map(([x, z]) => [x, 1, z]);

  // Creates the top and bottom surfaces.
  for (let i = 1; i < lo.length-1; i++) {
    m.tri(hi[0], hi[i+1], hi[i]);
    if (!topOnly) m.tri(lo[0], lo[i], lo[i+1]);
  }

  // Creates the sides unless only the textured top is needed.
  if (!topOnly) {
    for (let i = 0; i < lo.length; i++) {
      const j = (i+1) % lo.length;
      m.quad(lo[i], hi[i], hi[j], lo[j]);
    }
  }
  return m.data;
}

// Creates a curved diaper with a narrow center and wider ends.
function diaperGeometry() {
  const m = geometryBuilder(p => [(p[0]+0.15)/0.30, (p[2]+0.19)/0.38]);

  // Each row contains a Z position, half width and height.
  const rows = [
    [-0.19, 0.13, 0.09], [-0.13, 0.15, 0.06],
    [-0.05, 0.08, 0.03], [0.05, 0.07, 0.02],
    [0.13, 0.13, 0.05], [0.19, 0.12, 0.09]
  ];

  // Connects adjacent rows to create the diaper surface.
  for (let i = 0; i < rows.length-1; i++) {
    const [z, w, h] = rows[i], [z2, w2, h2] = rows[i+1];
    const a = [-w, h, z], b = [w, h, z];
    const c = [w2, h2, z2], d = [-w2, h2, z2];
    const aa = [-w, h-0.018, z], bb = [w, h-0.018, z];
    const cc = [w2, h2-0.018, z2], dd = [-w2, h2-0.018, z2];

    // Top, bottom and side surfaces.
    m.quad(a, d, c, b);
    m.quad(aa, bb, cc, dd);
    m.quad(aa, dd, d, a);
    m.quad(bb, b, c, cc);

    // Closes the front and back ends.
    if (i === 0) m.quad(aa, a, b, bb);
    if (i === rows.length-2) m.quad(dd, cc, c, d);
  }
  return m.data;
}

// Creates the geometry and materials for all four food types.
function buildModels(gl, textures) {
  // Reuses the existing sphere generator for rounded shapes.
  const sphere = createMesh(gl, sphereGeometry(10, 14));

  // Defines the triangular pizza outline.
  // Matches the outline of the pizza in the texture image.
const outline = [[361,802], [660,100], [550,65], [394,52], [245,65], [135,105]]
  .map(([x,y]) => [(x-400)*0.0005, (430-y)*0.0005]);
  const slice = createMesh(gl, pizzaGeometry(outline));
  const top = createMesh(gl, pizzaGeometry(outline, true));
  const cloth = createMesh(gl, diaperGeometry());

  // Creates a mesh part with its transformation, color and texture.
  function part(mesh, pos, size, color, type = null, gloss = 0.2, yaw = 0, tint = [1,1,1]) {
    const texture = type ? textures[type] : null;
    return {
      mesh,
      local: chain(translate(...pos), rotateY(yaw), scale(...size)),
      color: texture ? tint : color,
      texture,
      gloss
    };
  }

  // Creates a rounded shape by scaling the shared sphere mesh.
  function ball(pos, size, color, type = null, gloss = 0.2, yaw = 0, tint = [1,1,1]) {
    return part(sphere, pos, size, color, type, gloss, yaw, tint);
  }

  // Creates an elongated shape between two points for guts and bones.
  function segment(a, b, y, r, color, type, gloss, tint = [1,1,1]) {
    const dx = b[0]-a[0], dz = b[1]-a[1];
    const pos = [(a[0]+b[0])/2, y, (a[1]+b[1])/2];
    const size = [r, r, Math.hypot(dx, dz)/2+r*0.65];
    return ball(pos, size, color, type, gloss, Math.atan2(dx, dz), tint);
  }

  // Creates the main pile of mystery guts.
  const guts = [
    ball([0,0.03,0], [0.18,0.05,0.15], [0.48,0.25,0.22], 'guts', 0.8)
  ];

  // Points that form the tangled intestines.
  const coils = [
    [-0.12,-0.06], [-0.13,0.04], [-0.07,0.10],
    [0.02,0.08], [0.07,0.01], [0.02,-0.06],
    [-0.05,-0.02], [-0.01,0.04], [0.09,0.08],
    [0.14,0.02], [0.12,-0.08]
  ];

  // Connects the points with textured rounded segments.
  for (let i = 0; i < coils.length-1; i++) {
    guts.push(segment(coils[i], coils[i+1], 0.065+0.015*Math.sin(i), 0.043, [0.65,0.35,0.30], 'guts', 0.8));
  }

  // Creates a pizza slice.
  // The texture image is used only on the top face.
  // The bottom and sides stay plain dough colors.
 
  const pizza = [
    // Bottom and side dough.
    part(slice,[0,0.005,0],[1,0.032,1],[0.55,0.34,0.16]),

    // Textured pizza top.
    part(top,[0,0.036,0],[1,0.012,1],[1,1,1],'pizza')
  ];
  // Yellowish tint makes the bones look old and rotten.
  const bone = [0.82,0.77,0.61];

  // Creates the fish spine, skull, eye sockets and mouth.
  const fish = [
    ball([0,0.045,0.015], [0.015,0.016,0.19], bone, 'fish', 0.12, 0, bone),
    ball([0,0.053,-0.155], [0.075,0.045,0.070], bone, 'fish', 0.12, 0, bone),
    ball([-0.037,0.085,-0.165], [0.019,0.012,0.019], [0.12,0.13,0.10]),
    ball([0.037,0.085,-0.165], [0.019,0.012,0.019], [0.12,0.13,0.10]),
    ball([0,0.047,-0.211], [0.041,0.018,0.019], [0.18,0.16,0.12])
  ];

  // Creates an individual textured bone segment.
  function rib(a, b, r = 0.009) {
    return segment(a, b, 0.045, r, bone, 'fish', 0.12, bone);
  }

  // Generates six pairs of ribs that decrease in size toward the tail.
  for (let i = 0; i < 6; i++) {
    const z = -0.09+i*0.043, w = 0.095-i*0.009;
    for (const s of [-1,1]) {
      fish.push(rib([0,z], [s*w*0.7,z+0.025]));
      fish.push(rib([s*w*0.7,z+0.025], [s*w,z+0.057], 0.007));
    }

    // Adds individual vertebrae along the spine.
    fish.push(ball([0,0.055,z], [0.018,0.014,0.016], bone, 'fish', 0.12, 0, bone));
  }

  // Creates the forked fish tail.
  fish.push(
    rib([0,0.17], [-0.075,0.235]),
    rib([0,0.17], [0.075,0.235]),
    rib([-0.075,0.235], [-0.055,0.255]),
    rib([0.075,0.235], [0.055,0.255])
  );

  // Creates the dirty diaper and its textured fabric.
  const diaper = [
    part(cloth, [0,0,0], [1,1,1], [0.82,0.80,0.71], 'diaper'),

    // Front and back padding.
    ball([0,0.075,-0.15], [0.125,0.032,0.048], [0.88,0.85,0.76]),
    ball([0,0.075,0.15], [0.11,0.03,0.042], [0.85,0.82,0.72]),

    // Blue fastening tabs.
    ball([-0.14,0.075,-0.135], [0.045,0.008,0.026], [0.43,0.60,0.68], null, 0.15, -0.25),
    ball([0.14,0.075,-0.135], [0.045,0.008,0.026], [0.43,0.60,0.68], null, 0.15, 0.25),

    // Brown stains and raised waste.
    ball([0,0.045,0.015], [0.055,0.008,0.065], [0.50,0.34,0.15]),
    ball([-0.01,0.057,0.02], [0.037,0.023,0.041], [0.30,0.19,0.09], null, 0.5),
    ball([0.026,0.053,-0.025], [0.028,0.018,0.032], [0.38,0.24,0.11], null, 0.5)
  ];

  return { guts, pizza, fish, diaper };
}

// Initializes the food system using the existing WebGL context and campus.
export async function createFood(gl, campus) {
  const textures = {}, sounds = {};

  // Loads all food textures and audio files.
  await Promise.all(Object.entries(FILES).map(async ([type, [image, sound]]) => {
    try {
      textures[type] = await loadTexture(gl, new URL('textures/'+image, ASSETS).href, { repeat: false });
    } catch (err) {
      // Uses solid colors if a texture is missing.
      textures[type] = null;
      console.warn(err.message);
    }
    const audio = new Audio(new URL('sounds/'+sound, ASSETS).href);
    audio.preload = 'auto';
    audio.volume = 0.6;
    sounds[type] = audio;
  }));

  // Stores the food models and individual food objects.
  const models = buildModels(gl, textures); 
  const ring = createMesh(gl, ringGeometry());
  const pieces = [];
  let soundTimer, currentSound;

  // Stops the current eating sound and resets its playback position.
  function stopSound() {
    clearTimeout(soundTimer);
    if (currentSound) {
      currentSound.pause();
      currentSound.currentTime = 0;
    }
    currentSound = null;
  }

  // Plays the sound associated with the eaten food.
  function playSound(type) {
    stopSound();
    currentSound = sounds[type];
    currentSound.play().catch(err => console.warn('Eating sound:', err.message));

    // Limits each eating sound to 4 seconds.
    soundTimer = setTimeout(stopSound, 4000);
  }

  
  // Number of food objects generated around the map.
  //const foodCount = 10;
  const foodTypes = Object.keys(FILES);

  // Gets the boundaries of the playable campus.
  const minX = Math.min(...campus.outline.map(p => p[0]));
  const maxX = Math.max(...campus.outline.map(p => p[0]));
  const minZ = Math.min(...campus.outline.map(p => p[1]));
  const maxZ = Math.max(...campus.outline.map(p => p[1]));

  // Generates random food types and valid locations.
  function generateFoodPositions() {
    //25-65 food items generated randomly on the map
    const foodCount = Math.floor(Math.random() * 41) + 25;
    const starts = [];

    // Limits attempts to prevent an infinite loop.
    for (let i = 0; i < 5000 && starts.length < foodCount; i++) {
      const x = minX + Math.random() * (maxX - minX);
      const z = minZ + Math.random() * (maxZ - minZ);

      // Prevents food from spawning outside the campus.
      if (!pointInRings(x, z, [campus.outline])) continue;

      // Keeps food away from the map boundary.
      if (closestPointOnRing(x, z, campus.outline).distance < 1) continue;

      // Prevents food from spawning inside buildings.
      if (world.buildingAt(x, z)) continue;

      // Prevents food from spawning underneath trees.
      if (campus.trees.some(t => Math.hypot(t.x-x, t.z-z) < t.radius)) continue;

      // Keeps food at least five meters apart.
      if (starts.some(([type, px, pz]) => Math.hypot(px-x, pz-z) < 5)) continue;

      // Randomly selects one of the four food types.
      const type = foodTypes[Math.floor(Math.random() * foodTypes.length)];
      starts.push([type, x, z]);
    }
    return starts;
  }

  // Controls the overall size of the food objects.
  const size = 2.5;

  // Approximate colors for ray-traced reflections and shadows.
  const rtColors = {
    guts: [0.50,0.24,0.20],
    pizza: [0.60,0.45,0.20],
    fish: [0.82,0.77,0.61],
    diaper: [0.76,0.72,0.60]
  };

  // Restores all food objects to their starting positions.
  function reset() {
    stopSound();
    for (const p of pieces) world.removeObject(p);
    pieces.length = 0;

    // Creates and registers each food object with the existing world.
    generateFoodPositions().forEach(([type,x,z], id) => {
      const floating = world.isOverWater(x, z);
      const startYaw = Math.random() * Math.PI * 2;
      const p = {
        id,
        type,
        eaten: false,
        position: [x,0,z],
        parts: [],
        rtShapes: [],

        // Called automatically by the existing world update function.
        update() {
          const t = world.time;

          // Food floats on water and remains stationary on land.
          this.position = floating ? [x +0.04*Math.sin(t+id),0.025+0.012*Math.sin(1.7*t+id),z+0.04*Math.cos(t+id)] : [x,0.01,z];

          // Random rotation with rocking movement only on water. stays still on land
          const yaw = startYaw + (floating ? 0.09*Math.sin(t*0.55+id) : 0);
          const root = chain(translate(...this.position),rotateY(yaw),rotateX(floating ? 0.04*Math.sin(t+id) : 0),rotateZ(floating ? 0.04*Math.cos(t+id) : 0),scale(size,size,size));

          // Applies the food object's transformation to each mesh part.
          // Pulsates the food glow over time.
          const glow = 0.40 + 0.45*Math.sin(t*3+id);
          this.parts = models[type].map(part => ({...part,glow,matrix: chain(root, part.local)}));

          // Adds a pulsating golden ring underneath the food.
          const ringSize = 1.4 + 0.15*Math.sin(t*3+id);
          this.parts.push({
            mesh: ring,
            color: [1.0,0.9,0.15],
            gloss: 0,
            glow: 2.0 + 0.5*Math.sin(t*3+id),
            matrix: chain(translate(this.position[0], this.position[1]+0.04, this.position[2]),scale(ringSize,1,ringSize))});
          // Limits food ray-tracing shapes to leave room for other objects.
          this.rtShapes = id < 12 ? [{
            center: [this.position[0],this.position[1]+0.065,this.position[2]],
            radii: [0.16*size,0.06*size,0.21*size],
            yaw,
            color: rtColors[type],
            gloss: type === 'guts' ? 0.8 : 0.15
          }] : [];
        }
      };
      // Initializes the food transformation and adds it to the world.
      p.update();
      pieces.push(p);
      world.addObject(p);
    });
  }

  // Eats a specific food object using its ID.
  function eat(id) {
    const p = pieces.find(p => p.id === id && !p.eaten);
    if (!p) return null;

    // Prevents the same food from being eaten twice.
    p.eaten = true;

    // Removes the food from the world and plays its eating sound.
    world.removeObject(p);
    playSound(p.type);
    return p.id;
  }

  // Finds and eats the closest available food within the given radius.
  function eatNear(position, radius = 5.25) {
    let nearest = null, best = radius;
    for (const p of pieces) {
      if (p.eaten) continue;

      // Calculates the 3D distance between the beak and the food.
      const distance = Math.hypot(
        p.position[0]-position[0],
        p.position[1]+0.06*size-position[1],
        p.position[2]-position[2]
      );
      // Stores the closest food within eating range.
      if (distance <= best) {
        nearest = p;
        best = distance;
      }
    }
    return nearest ? eat(nearest.id) : null;
  }
  // Returns food information for other gameplay systems.
  function getPieces() {
    return pieces.map(p => ({ id: p.id, type: p.type, eaten: p.eaten, position: [...p.position] }));
  }
  // Spawns the food when the game starts.
  reset();
  // Exposes methods that other project files can access.
  return { eat, eatNear, reset, getPieces };
}
