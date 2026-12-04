// Food -> poop meter -> world-space projectiles.
import { CONFIG } from './config.js';
import { world } from './world.js';
import { createMesh, sphereGeometry } from './meshes.js';
import { chain, translate, rotateY, scale } from './math.js';
import { loadTexture } from './textures.js';

export async function createPoop(gl, player, onImpact = () => {}) {
  const P = CONFIG.poop;
  const mesh = createMesh(gl, sphereGeometry(10, 14));
  const poopTexture = await loadTexture(gl, 'assets/textures/poop.jpg');
  const color = [0.58, 0.22, 0.12];
  const drops = [];
  let meter = 0;
  let diarrheaTime = 0;
  let sprayCooldown = 0;
  let shots = 0;

  //Probability of activating diarrhea based on food type.
  const diarrheaChance = {pizza: 0, fish: 0.05, guts: 0.4, diaper: 1};
  function sync(drop) {
    const shape = drop.rtShapes[0];
    drop.parts[0].matrix = chain(translate(...shape.center),
      rotateY(-shape.yaw), scale(...shape.radii));
  }

  function remove(index) {
    world.removeObject(drops[index]);
    drops.splice(index, 1);
  }

  
function release(spray = false) {
  if (meter < P.releaseCost) return false;
  // Prevents airborne droplets from being removed during rapid firing.
  while (drops.length >= P.maxDrops) {
    const index = spray ? drops.findIndex(d => d.landed) : 0;
    if (index < 0) return false;
    remove(index);
  }

  meter -= P.releaseCost;
  const fx = Math.sin(player.heading), fz = -Math.cos(player.heading);
  const [x, y, z] = player.position;
  const speed = player.started ? player.speed * P.forwardInheritance : 0;
  const center = [x - fx * 0.65, y - 0.22, z - fz * 0.65];

  // Randomizes the direction and appearance of diarrhea droplets.
  const sprayColor = [0.63, 0.57, 0.17];
  const spreadX = spray ? (Math.random()-0.5)*8 : 0;
  const spreadZ = spray ? (Math.random()-0.5)*8 : 0;
  const verticalSpeed = spray ? 5+Math.random()*3 : 2.5;

  const drop = {
    parts: [{
      mesh,
      color: spray ? sprayColor : [1, 0.75, 0.65],
      texture: spray ? null : poopTexture,
      gloss: spray ? 0.45 : 0.01
    }],
    rtShapes: [{
      center,
      radii: spray ? [0.08,0.13,0.08] : [0.14,0.26,0.14],
      yaw: 0,
      color: spray ? sprayColor : color,
      gloss: spray ? 0.45 : 0.01
    }],
    velocity: [fx*speed+spreadX, player.verticalVelocity-verticalSpeed, fz*speed+spreadZ],
    spray,
    landed: false,
    age: 0,
  };

  sync(drop);
  drops.push(drop);
  world.addObject(drop);
  shots++;
  return true;
  }


  function update(dt, sprayHeld = false) {
    // Updates the firing cooldown.
    sprayCooldown = Math.max(0, sprayCooldown-dt);

    // Continuously releases droplets while P is held.
    if (diarrheaTime > 0 && sprayHeld && sprayCooldown <= 0) {
     if (release(true)) sprayCooldown = 0.125;
    }

    // Decreases the remaining duration of diarrhea mode.
    diarrheaTime = Math.max(0, diarrheaTime-dt);

    // Iterate backward because impacts and expiry can remove objects.
    for (let i = drops.length - 1; i >= 0; i--) {
      const drop = drops[i];
      drop.age += dt;
      if (drop.landed) {
        if (drop.age >= P.splatLifetime) remove(i);
        continue;
      }
      const shape = drop.rtShapes[0];
      const v = drop.velocity;
      const delta = [v[0] * dt, v[1] * dt - 0.5 * P.gravity * dt * dt, v[2] * dt];
      v[1] -= P.gravity * dt;
      const distance = Math.hypot(...delta);
      if (distance <= 1e-8) continue;
      // Sweep the center along its movement, so fast drops don't tunnel through roofs/walls.
      const hit = world.raycast(shape.center, delta.map(d => d / distance), distance + 1e-6);
      if (hit) {
        const [nx, ny, nz] = hit.normal;
        if (!hit.building && world.isOverWater(hit.point[0], hit.point[2])) {
          remove(i); // Water absorbs the drop instead of leaving a ground splat.
          continue;
        }
        onImpact(hit);
        shape.center = hit.point.map((p, j) => p + hit.normal[j] * 0.035);
        if (Math.abs(ny) > 0.5) {
          shape.radii = drop.spray ? [0.32,0.018,0.18] : [0.62,0.028,0.22];
          shape.yaw = -Math.random() * Math.PI;
        } else {
          // Local Z points along the wall normal; the splat is thin on that axis.
          shape.radii = drop.spray ? [0.25,0.14,0.02] : [0.46,0.24,0.03];
          shape.yaw = -Math.atan2(nx, nz);
        }
        drop.landed = true;
        drop.age = 0;
      } else {
        shape.center = shape.center.map((p, j) => p + delta[j]);
        // Safety cleanup for objects outside the playable ground or bad spawn positions.
        if (shape.center[1] < -1 || drop.age > 20) {
          remove(i);
          continue;
        }
      }
      sync(drop);
    }
  }

  
return {
  get meter() { return meter; },
  get diarrheaTime() { return diarrheaTime; },
  get shots() { return shots; },

  // Adds to the poop meter and checks if diarrhea should activate.
  onEat(type) {
    meter = Math.min(100, meter+P.foodGain);
    if (Math.random() < (diarrheaChance[type] ?? 0)) {
      diarrheaTime = 15;
      sprayCooldown = 0;
    }
  },
  release,
  update,
  // Resets all projectiles, timers and statistics.
  reset() {
    meter = 0;
    diarrheaTime = 0;
    sprayCooldown = 0;
    shots = 0;
    while (drops.length) remove(drops.length-1);
  },
};

}
