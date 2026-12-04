// The swan model (assets/swan.glb): one bird floating on the Duck Pond and one playermnodel
// Both use the renderer's existing glb hook
import { CONFIG } from './config.js';
import { world } from './world.js';
import { pointInRings } from './campus.js';
import { parseGLB } from './glb.js';
import { sampleAnimations, updateNodeHierarchy } from './animation.js';
import { mat4Identity, mat4Multiply, chain, translate, rotateX, rotateY, rotateZ, scale, transformPoint } from './math.js';

const SCALE = 0.45;
const CLEARANCE = 2.5;

// What the ray tracer sees of the swan: one ellipsoid per GLB part, given in that part's
// own (node) space. Each frame the part's node matrix places it, so the shapes get the
// node's size, follow the bird's pitch and roll, and flap with the wings.
// Body and Head are unit spheres scaled by their nodes; Beak and Tail are cones, which a
// slightly smaller ellipsoid covers well enough; the wing meshes are offset ellipsoids.
const PARTS = [
  ellipsoid('Body', [0, 0, 0], [1, 1, 1]),
  ellipsoid('Head', [0, 0, 0], [1, 1, 1]),
  ellipsoid('Beak', [0, -0.1, 0], [0.55, 0.6, 0.55]),
  ellipsoid('Tail', [0, -0.1, 0], [0.55, 0.6, 0.55]),
  ellipsoid('Wing_+1', [-0.88, 0, 0], [0.82, 0.57, 0.34]),
  ellipsoid('Wing_-1', [-0.88, 0, 0], [0.82, 0.57, 0.34]),
  // The neck is a curved tube: its center line, read off the Neck mesh (x forward, y up).
  ...neckParts([[0.62, 0.55], [0.95, 1.15], [1.22, 1.65], [1.37, 2.25]], 0.17),
];

// Center plus three semi-axis vectors (see rtShapes in world.js), here lined up with the node.
function ellipsoid(node, center, radii) {
  return { node, center, axes: [[radii[0], 0, 0], [0, radii[1], 0], [0, 0, radii[2]]] };
}

// One stretched ellipsoid per piece of the neck's center line, a little longer than the
// piece so neighbors overlap and the neck has no gaps.
function neckParts(points, radius) {
  const parts = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0] = points[i], [x1, y1] = points[i + 1];
    const length = Math.hypot(x1 - x0, y1 - y0);
    const ux = (x1 - x0) / length, uy = (y1 - y0) / length;   // along this piece
    const half = length / 2 + 0.2;
    parts.push({
      node: 'Neck',
      center: [(x0 + x1) / 2, (y0 + y1) / 2, 0],
      axes: [[ux * half, uy * half, 0], [-uy * radius, ux * radius, 0], [0, 0, radius]],
    });
  }
  return parts;
}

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

// The ray tracer's shapes for one bird, colored like the matching GLB part.
function rayShapes(model) {
  const shapes = [];
  for (const part of PARTS) {
    const node = model.nodes.find((n) => n.name === part.node);
    if (!node || node.mesh === undefined) continue;
    const material = model.gpuMeshes[node.mesh][0].material;
    const c = material.baseColorFactor;   // glTF colors are linear; shapes take sRGB
    shapes.push({
      part,
      node,
      center: [0, 0, 0],
      axes: part.axes,
      color: [c[0] ** (1 / 2.2), c[1] ** (1 / 2.2), c[2] ** (1 / 2.2)],
      gloss: 1 - material.roughnessFactor,
    });
  }
  return shapes;
}

// Puts each shape where drawGLB draws its part this frame: bird matrix x node matrix.
// Call it after the node hierarchy has been updated.
const partMatrix = new Float32Array(16);
function syncShapes(shapes, matrix) {
  for (const s of shapes) {
    mat4Multiply(partMatrix, matrix, s.node.worldMatrix);
    s.center = transformPoint(partMatrix, s.part.center);
    s.axes = s.part.axes.map((e) => transformVector(partMatrix, e));
  }
}

// Like transformPoint, but for a direction (no translation).
function transformVector(m, v) {
  return [
    m[0] * v[0] + m[4] * v[1] + m[8] * v[2],
    m[1] * v[0] + m[5] * v[1] + m[9] * v[2],
    m[2] * v[0] + m[6] * v[1] + m[10] * v[2],
  ];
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
    rtShapes: rayShapes(model),
    time: 0,
    update(dt) {
      this.time += dt;
      const bob = Math.sin(this.time * 1.4) * 0.02;
      this.glbMatrix[13] = baseY + bob;
      animate(model, this.time);
      syncShapes(this.rtShapes, this.glbMatrix);
    },
  };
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
    rtShapes: rayShapes(body),
    time: 0,
    wingAngle: 0,

    update(dt) {
      this.time += dt;

      const [x, y, z] = player.position;
      const bob = Math.sin(this.time * 1.6) * 0.03;

      this.glbMatrix = poseMatrix(x, y - body.waterY * SCALE + bob, z, player.heading, player.pitch, player.roll);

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
      syncShapes(this.rtShapes, this.glbMatrix);
    },
  };

  swan.update(0);
  world.addObject(swan);

  return swan;
}
