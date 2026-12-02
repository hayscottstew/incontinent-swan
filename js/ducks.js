// A mallard family on the Duck Pond: a hen leading a line of ducklings, and a drake.
// Each duck is a small hierarchical model (body -> head -> bill, body -> wings, tail)
// built from spheres, animated with bobbing, head nods and the odd dabble (tail up!).
// The ducklings follow the hen's trail; everyone paddles away from a swan that gets too close.

import { world } from './world.js';
import { pointInRings } from './campus.js';
import { createMesh, sphereGeometry } from './meshes.js';
import { chain, translate, rotateX, rotateY, rotateZ, scale, transformPoint } from './math.js';

const LOOKS = {
  hen: { body: [0.55, 0.40, 0.26], head: [0.50, 0.36, 0.24], wing: [0.42, 0.30, 0.2], bill: [0.85, 0.55, 0.2], size: 1.5 },
  drake: { body: [0.72, 0.70, 0.66], head: [0.10, 0.42, 0.22], wing: [0.45, 0.40, 0.38], bill: [0.92, 0.82, 0.25], size: 1.55 },
  duckling: { body: [0.93, 0.80, 0.32], head: [0.90, 0.75, 0.28], wing: [0.80, 0.62, 0.25], bill: [0.85, 0.55, 0.25], size: 0.7 },
};

function randomPointInPond(pond, margin) {
  const xs = pond.ring.map((p) => p[0]), zs = pond.ring.map((p) => p[1]);
  for (let i = 0; i < 200; i++) {
    const x = Math.min(...xs) + Math.random() * (Math.max(...xs) - Math.min(...xs));
    const z = Math.min(...zs) + Math.random() * (Math.max(...zs) - Math.min(...zs));
    if (insidePond(pond, x, z, margin)) return [x, z];
  }
  return [pond.center[0], pond.center[1]];
}

// Inside the pond and at least `margin` meters from the shore (checked at 4 points).
function insidePond(pond, x, z, margin) {
  const rings = [pond.ring];
  return pointInRings(x, z, rings) && pointInRings(x + margin, z, rings) && pointInRings(x - margin, z, rings)
    && pointInRings(x, z + margin, rings) && pointInRings(x, z - margin, rings);
}

function turnToward(current, target, maxStep) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + Math.max(-maxStep, Math.min(maxStep, d));
}

export function createDuckFamily(gl, pond, ducklingCount = 5) {
  const sphere = createMesh(gl, sphereGeometry(10, 14));
  const ducks = [];
  const [hx, hz] = randomPointInPond(pond, 3);

  function makeDuck(role, x, z) {
    const duck = {
      role, look: LOOKS[role], x, z,
      heading: Math.random() * Math.PI * 2,
      speed: 0,
      target: randomPointInPond(pond, 3),
      phase: Math.random() * 10,
      dabble: 0,          // 0..1, how far the duck is tipped forward
      dabbleTimer: 4 + Math.random() * 8,
      parts: [],
      rtShapes: [],
    };
    ducks.push(duck);
    world.addObject(duck);
    return duck;
  }

  const hen = makeDuck('hen', hx, hz);
  const drake = makeDuck('drake', ...randomPointInPond(pond, 3));
  const ducklings = [];
  for (let i = 0; i < ducklingCount; i++) ducklings.push(makeDuck('duckling', hx + (Math.random() - 0.5) * 0.6, hz + (Math.random() - 0.5) * 0.6));
  const trail = [[hx, hz]];   // breadcrumbs left by the hen for the ducklings to follow

  function wander(duck, dt, speed, margin) {
    const player = world.player;
    const dxp = duck.x - player.position[0], dzp = duck.z - player.position[2];
    const nearSwan = Math.hypot(dxp, dzp) < 7 && player.position[1] < 3;
    if (nearSwan) {
      const away = [duck.x + dxp * 2, duck.z + dzp * 2];
      duck.target = insidePond(pond, away[0], away[1], margin) ? away : randomPointInPond(pond, margin);
    } else if (Math.hypot(duck.target[0] - duck.x, duck.target[1] - duck.z) < 1.5) {
      duck.target = randomPointInPond(pond, margin);
    }
    const want = Math.atan2(duck.target[0] - duck.x, -(duck.target[1] - duck.z));
    duck.heading = turnToward(duck.heading, want, 1.4 * dt);
    duck.speed += ((nearSwan ? speed * 2.2 : speed) * (1 - duck.dabble) - duck.speed) * Math.min(1, 2 * dt);
    move(duck, dt, margin);
  }

  function move(duck, dt, margin) {
    const nx = duck.x + Math.sin(duck.heading) * duck.speed * dt;
    const nz = duck.z - Math.cos(duck.heading) * duck.speed * dt;
    if (insidePond(pond, nx, nz, margin)) {
      duck.x = nx; duck.z = nz;
    } else {
      duck.target = randomPointInPond(pond, margin);
      duck.speed *= 0.5;
    }
  }

  function updateDabble(duck, dt) {
    duck.dabbleTimer -= dt;
    if (duck.dabbleTimer < 0) duck.dabbleTimer = 6 + Math.random() * 10;
    const dabbling = duck.dabbleTimer < 1.8;
    duck.dabble += ((dabbling ? 1 : 0) - duck.dabble) * Math.min(1, 5 * dt);
  }

  function follow(duck, targetX, targetZ, dt) {
    const dx = targetX - duck.x, dz = targetZ - duck.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) duck.heading = turnToward(duck.heading, Math.atan2(dx, -dz), 4 * dt);
    duck.speed = Math.min(1.8, dist * 1.5);
    move(duck, dt, 1.0);
  }

  // One update for the whole family, registered with the world.
  world.onUpdate((dt) => {
    wander(hen, dt, 0.55, 3);
    updateDabble(hen, dt);
    const last = trail[trail.length - 1];
    if (Math.hypot(hen.x - last[0], hen.z - last[1]) > 0.25) {
      trail.push([hen.x, hen.z]);
      if (trail.length > 200) trail.shift();
    }
    ducklings.forEach((d, i) => {
      const k = Math.max(0, trail.length - 1 - (i + 1) * 4);   // about 1 m apart along the trail
      follow(d, trail[k][0], trail[k][1], dt);
    });
    wander(drake, dt, 0.5, 3);
    updateDabble(drake, dt);
    for (const d of ducks) buildDuck(d, sphere, dt);
  });

  return { hen, drake, ducklings, all: ducks };
}

function buildDuck(d, sphere, dt) {
  d.phase += dt * (2.5 + d.speed * 3);
  const L = d.look;
  const s = L.size;
  const bob = Math.sin(d.phase * 0.7) * 0.015 * s;
  const tip = d.dabble * 1.25;                          // radians: head down, tail up
  const root = chain(translate(d.x, bob, d.z), rotateY(-d.heading), rotateX(-tip), rotateZ(Math.sin(d.phase * 0.5) * 0.05));
  const nod = Math.sin(d.phase) * 0.12 * Math.min(1, d.speed * 2);
  const head = chain(root, translate(0, 0.2 * s, -0.24 * s), rotateX(nod));

  d.parts = [
    { mesh: sphere, matrix: chain(root, translate(0, 0.06 * s, 0), scale(0.2 * s, 0.13 * s, 0.33 * s)), color: L.body, gloss: 0.2 },
    { mesh: sphere, matrix: chain(head, scale(0.1 * s, 0.1 * s, 0.11 * s)), color: L.head, gloss: 0.5 },
    { mesh: sphere, matrix: chain(head, translate(0, -0.03 * s, -0.12 * s), scale(0.045 * s, 0.02 * s, 0.075 * s)), color: L.bill, gloss: 0.4 },
    { mesh: sphere, matrix: chain(head, translate(0.075 * s, 0.025 * s, -0.04 * s), scale(0.018 * s)), color: [0.05, 0.05, 0.05], gloss: 0.9 },
    { mesh: sphere, matrix: chain(head, translate(-0.075 * s, 0.025 * s, -0.04 * s), scale(0.018 * s)), color: [0.05, 0.05, 0.05], gloss: 0.9 },
    { mesh: sphere, matrix: chain(root, translate(0, 0.1 * s, 0.32 * s), rotateX(-0.6), scale(0.07 * s, 0.04 * s, 0.11 * s)), color: L.wing, gloss: 0.2 },
    { mesh: sphere, matrix: chain(root, translate(0.15 * s, 0.1 * s, 0.03 * s), scale(0.06 * s, 0.08 * s, 0.24 * s)), color: L.wing, gloss: 0.2 },
    { mesh: sphere, matrix: chain(root, translate(-0.15 * s, 0.1 * s, 0.03 * s), scale(0.06 * s, 0.08 * s, 0.24 * s)), color: L.wing, gloss: 0.2 },
  ];
  d.rtShapes = [{ center: transformPoint(root, [0, 0.08 * s, -0.04 * s]), radii: [0.22 * s, 0.16 * s, 0.4 * s], yaw: d.heading, color: L.body }];
}
