// The swan model (assets/swan.glb): one bird floating on the Duck Pond and one playermnodel
// Both use the renderer's existing glb hook
import { CONFIG } from './config.js';
import { world } from './world.js';
import { pointInRings } from './campus.js';
import { parseGLB } from './glb.js';
import { sampleAnimations, updateNodeHierarchy } from './animation.js';
import { mat4Identity, chain, translate, rotateX, rotateY, rotateZ, scale, transformPoint } from './math.js';

const SCALE = 0.45;
const CLEARANCE = 2.5;

const FEATHER = [0.97, 0.97, 0.98];
const PARTS = [
  { local: [0, 0.42, 0], radii: [1.35, 0.55, 0.62] },
  { local: [1.42, 2.38, 0], radii: [0.34, 0.32, 0.30] },
];

export function fetchSwan() {
  return fetch('assets/swan.glb').then((res) => {
    if (!res.ok) throw new Error('assets/swan.glb returned ' + res.status);
    return res.arrayBuffer();
  });
}

export function createSwanModel(gl, buffer) {
  return parseGLB(gl, buffer);
}

// A second bird needs its own node transforms. The uploaded meshes are shared.
function cloneModel(model) {
  const nodes = model.nodes.map((n) => ({
    name: n.name,
    mesh: n.mesh,
    children: n.children.slice(),
    matrix: n.matrix ? new Float32Array(n.matrix) : null,
    translation: new Float32Array(n.translation),
    rotation: new Float32Array(n.rotation),
    scale: new Float32Array(n.scale),
    localMatrix: mat4Identity(),
    worldMatrix: mat4Identity(),
    normalMatrix: new Float32Array(9),
  }));
  return {
    nodes,
    rootNodes: model.rootNodes.slice(),
    gpuMeshes: model.gpuMeshes,
    animations: model.animations.map((anim) => ({
      name: anim.name,
      samplers: anim.samplers,
      channels: anim.channels.map((ch) => ({
        sampler: ch.sampler,
        node: nodes[model.nodes.indexOf(ch.node)],
        path: ch.path,
      })),
    })),
    waterY: model.waterY,
    waterRadius: model.waterRadius,
  };
}

function poseMatrix(x, y, z, heading, pitch = 0, roll = 0) {
  return chain(translate(x, y, z), rotateY(Math.PI / 2 - heading), rotateZ(pitch), rotateX(roll), scale(SCALE, SCALE, SCALE));
}

function rayShapes(matrix, heading) {
  const yaw = heading - Math.PI / 2;
  return PARTS.map((part) => ({
    center: transformPoint(matrix, part.local),
    radii: part.radii.map((r) => r * SCALE),
    yaw,
    color: FEATHER,
    gloss: 0.45,
  }));
}

function syncShapes(shapes, matrix, heading) {
  const yaw = heading - Math.PI / 2;
  for (let i = 0; i < PARTS.length; i++) {
    const center = transformPoint(matrix, PARTS[i].local);
    shapes[i].center[0] = center[0];
    shapes[i].center[1] = center[1];
    shapes[i].center[2] = center[2];
    shapes[i].yaw = yaw;
  }
}

function animate(model, time) {
  sampleAnimations(model, time);
  for (const root of model.rootNodes) updateNodeHierarchy(model, root, null);
}

// In the water, as close as possible to where `player` is looking, with room
// around the bird so it does not sit on the bank. The pond's center point is
// on land, so it is not a safe spot.
function spotInView(pond, player) {
  const heading = player.heading;
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  const rx = Math.cos(heading), rz = Math.sin(heading);
  const rings = [pond.ring];
  const inWater = (x, z) => pointInRings(x, z, rings);
  const clear = (x, z) => inWater(x, z)
    && inWater(x + fx * CLEARANCE, z + fz * CLEARANCE)
    && inWater(x - fx * CLEARANCE, z - fz * CLEARANCE)
    && inWater(x + rx * CLEARANCE, z + rz * CLEARANCE)
    && inWater(x - rx * CLEARANCE, z - rz * CLEARANCE);

  let best = null, bestScore = Infinity;
  for (let dist = 6; dist <= 160; dist += 2) {
    const x = player.position[0] + fx * dist;
    const z = player.position[2] + fz * dist;
    if (!clear(x, z)) continue;
    const belowHorizon = Math.atan2(player.position[1], dist);
    const score = Math.abs(belowHorizon + player.pitch);
    if (score < bestScore) { bestScore = score; best = [x, z]; }
  }
  return best || [pond.center[0], pond.center[1]];
}

export function addPondSwan(model, pond, player) {
  const [x, z] = spotInView(pond, player);
  const px = player.position[0], pz = player.position[2];
  const heading = Math.atan2(px - x, -(pz - z));
  const baseY = -model.waterY * SCALE;
  const glbMatrix = poseMatrix(x, baseY, z, heading);

  const swan = {
    glb: model,
    glbMatrix,
    rtShapes: rayShapes(glbMatrix, heading),
    time: 0,
    update(dt) {
      this.time += dt;
      const bob = Math.sin(this.time * 1.4) * 0.02;
      this.glbMatrix[13] = baseY + bob;
      for (const shape of this.rtShapes) shape.center[1] = shape.restY + bob;
      animate(model, this.time);
    },
  };
  for (const shape of swan.rtShapes) shape.restY = shape.center[1];
  swan.update(0);
  world.addObject(swan);
  return swan;
}

// Rotate the wings for flight
function setFlightWing(wing, side, angle) {
  const sweep = side * Math.PI * 0.42;
  const flatten = -side * Math.PI / 2;
  const flap = -side * angle;

  // Combine the three rotations
  const halfYaw = sweep / 2;
  const halfSum = (flap + flatten) / 2;
  const halfDiff = (flap - flatten) / 2;

  wing.rotation[0] = Math.cos(halfYaw) * Math.sin(halfSum);
  wing.rotation[1] = Math.sin(halfYaw) * Math.cos(halfDiff);
  wing.rotation[2] = Math.sin(halfYaw) * Math.sin(halfDiff);
  wing.rotation[3] = Math.cos(halfYaw) * Math.cos(halfSum);
}

// The player is this swan. Position and heading come from player.js; the camera follows it.
export function addPlayerSwan(model, player) {
  const body = cloneModel(model);

  // Find the left and right wing meshes
  const leftWing = body.nodes.find(n => n.name === "Wing_+1");
  const rightWing = body.nodes.find(n => n.name === "Wing_-1");

  // Adjust the wing attachment points
  if (leftWing) {
    leftWing.translation.set([0.55, 0.56, -0.24]);
  }

  if (rightWing) {
    rightWing.translation.set([0.55, 0.56, 0.24]);
  } 

  const placed = poseMatrix(player.position[0], player.position[1], player.position[2], player.heading);

  const swan = {
    glb: body,
    glbMatrix: placed,
    rtShapes: rayShapes(placed, player.heading),
    time: 0,
    wingAngle: 0,

    update(dt) {
      this.time += dt;

      const [x, y, z] = player.position;
      const bob = Math.sin(this.time * 1.6) * 0.03;

      this.glbMatrix = poseMatrix(x, y - body.waterY * SCALE + bob, z, player.heading, player.pitch, player.roll);
      syncShapes(this.rtShapes, this.glbMatrix, player.heading);

      // Calculate the progress of the wing flap
      const progress = 1 - player.flapTime / CONFIG.player.flapDuration;
      // Return to gliding when the timed challenge ends.
      const flapping = player.flapTime > 0 && !world.challenge?.finished;
      const targetAngle = flapping ? -0.75 * Math.sin(progress * Math.PI * 2) : 0;

      // Smooth wing movement
      const blend = 1 - Math.exp(-25 * dt);
      this.wingAngle += (targetAngle - this.wingAngle) * blend;

      if (!player.started) {
        this.wingAngle = 0;
      }

      // Apply the wing rotations
      if (leftWing) {
        setFlightWing(leftWing, -1, this.wingAngle);
      }

      if (rightWing) {
        setFlightWing(rightWing, 1, this.wingAngle);
      }

      // Update the model transformations
      for (const root of body.rootNodes) {
        updateNodeHierarchy(body, root, null);
      }
    },
  };

  swan.update(0);
  world.addObject(swan);

  return swan;
}
