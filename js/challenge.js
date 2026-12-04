// Three-minute target challenge.

import { CONFIG } from './config.js';
import { world } from './world.js';
import { pointInRings, closestPointOnRing } from './campus.js';
import { createMesh } from './meshes.js';
import { chain, translate, scale } from './math.js';

// Gameplay settings
const RULES = {
  duration: 180,
  groundCount: 8,
  roofCount: 8,
  groundRadius: 7,
  roofRadius: 5,
  minRoofRadius: 3,
  spacing: 24,
  points: [10, 25, 50],
  roofMultiplier: 1.5,
};

// Target ring colors
const COLORS = [
  [0.94, 0.82, 0.65],
  [0.92, 0.42, 0.25],
  [0.69, 0.14, 0.13]
];

const PAINT_LIFT = 0.045;

function ringDistance(x, z, rings) {
  return Math.min(
    ...rings.map(ring =>
      closestPointOnRing(x, z, ring).distance
    )
  );
}

function overlapsFootprint(x, z, r, b) {
  const [x0, z0, x1, z1] = b.bbox;

  if (
    x + r < x0 ||
    x - r > x1 ||
    z + r < z0 ||
    z - r > z1
  ) return false;

  return pointInRings(x, z, b.rings) ||
    ringDistance(x, z, b.rings) < r;
}

// Seeded random generator.
// Targets remain in the same locations every round.
function randomSource() {
  let seed = 27419;
  return () =>
    ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

// Automatically find suitable target locations.
export function chooseTargets(campus) {
  const {
    outline, buildings, trees, water, pond, spawn
  } = campus;

  const waterAreas = water || (pond ? [pond] : []);
  const limit = CONFIG.world.mapExtent / 2;
  const targets = [];

  const insideMap = (x, z, r) =>
    Math.abs(x) + r <= limit &&
    Math.abs(z) + r <= limit &&
    pointInRings(x, z, [outline]) &&
    ringDistance(x, z, [outline]) >= r;

  const spaced = (x, z) =>
    targets.every(t =>
      Math.hypot(x - t.x, z - t.z) >= RULES.spacing
    );

  const nearSpawn = t =>
    Math.hypot(t.x - spawn.x, t.z - spawn.z);

  const coveredByTree = (x, z, r, y) =>
    trees.some(t =>
      t.height > y &&
      Math.hypot(x - t.x, z - t.z) <
        t.radius + r + 0.5
    );

  // Find suitable patches of building roofs.
  const roofs = [];

  for (const b of buildings) {
    if (
      b.top <= 0 ||
      b.top + CONFIG.player.minClearance >=
        CONFIG.player.maxHeight
    ) continue;

    const [x0, z0, x1, z1] = b.bbox;
    const samples = [b.center];

    for (let i = 1; i <= 5; i++) {
      for (let j = 1; j <= 5; j++) {
        samples.push([
          x0 + (x1 - x0) * i / 6,
          z0 + (z1 - z0) * j / 6
        ]);
      }
    }

    let best = null;

    for (const [x, z] of samples) {
      if (!pointInRings(x, z, b.rings)) continue;

      const radius = Math.min(
        RULES.roofRadius,
        ringDistance(x, z, b.rings) - 0.6
      );

      if (
        radius < RULES.minRoofRadius ||
        !insideMap(x, z, radius)
      ) continue;

      if (best && best.radius >= radius) continue;
      if (coveredByTree(x, z, radius, b.top)) continue;

      // Avoid overlapping taller roof sections.
      if (buildings.some(other =>
        other !== b &&
        other.top >= b.top - 0.01 &&
        overlapsFootprint(x, z, radius + 0.2, other)
      )) continue;

      best = {
        x,
        y: b.top,
        z,
        radius,
        building: b,
        name: b.name || 'Rooftop'
      };
    }

    if (best) roofs.push(best);
  }

  roofs.sort((a, b) => nearSpawn(a) - nearSpawn(b));

  // Spread targets around campus.
  function spread(candidates, count) {
    const chosen = [];

    for (let i = 0; i < count; i++) {
      let best = null;
      let bestRank = -Infinity;

      for (const t of candidates) {
        if (!spaced(t.x, t.z)) continue;

        const separation = chosen.length
          ? Math.min(...chosen.map(c =>
              Math.hypot(c.x - t.x, c.z - t.z)
            ))
          : 0;

        const rank = i === 0
          ? -nearSpawn(t)
          : separation - nearSpawn(t) * 0.15;

        if (rank > bestRank) {
          best = t;
          bestRank = rank;
        }
      }

      if (!best) break;

      chosen.push(best);
      targets.push(best);
    }
  }

  spread(roofs, RULES.roofCount);

  // Find open ground away from buildings and water.
  const xs = outline.map(p => p[0]);
  const zs = outline.map(p => p[1]);

  const x0 = Math.max(-limit, Math.min(...xs));
  const x1 = Math.min(limit, Math.max(...xs));
  const z0 = Math.max(-limit, Math.min(...zs));
  const z1 = Math.min(limit, Math.max(...zs));

  const random = randomSource();
  const r = RULES.groundRadius;
  const ground = [];

  for (let i = 0; i < 1600; i++) {
    const x = x0 + random() * (x1 - x0);
    const z = z0 + random() * (z1 - z0);

    if (
      !insideMap(x, z, r + 0.5) ||
      !spaced(x, z)
    ) continue;

    if (buildings.some(b =>
      overlapsFootprint(x, z, r + 0.6, b)
    )) continue;

    if (waterAreas.some(w =>
      pointInRings(x, z, [w.ring]) ||
      ringDistance(x, z, [w.ring]) < r + 0.6
    )) continue;

    if (coveredByTree(x, z, r, 0)) continue;

    ground.push({
      x,
      y: 0,
      z,
      radius: r,
      building: null,
      name: 'Ground'
    });
  }

  spread(ground, RULES.groundCount);

  return targets;
}

// Create the flat circular meshes for target rings.
function ringGeometry(inner, outer, segments = 64) {
  const positions = [];
  const normals = [];

  const vertex = (r, a) => {
    positions.push(
      r * Math.cos(a),
      0,
      r * Math.sin(a)
    );

    normals.push(0, 1, 0);
  };

  for (let i = 0; i < segments; i++) {
    const a = i * Math.PI * 2 / segments;
    const b = (i + 1) * Math.PI * 2 / segments;

    vertex(inner, a);
    vertex(outer, b);
    vertex(outer, a);

    if (inner > 0) {
      vertex(inner, a);
      vertex(inner, b);
      vertex(outer, b);
    }
  }

  return { positions, normals };
}

// Calculate points from the actual poop impact.
export function scoreImpact(targets, hit) {
  if (!hit || hit.normal[1] < 0.9) return null;

  const [x, y, z] = hit.point;

  for (const t of targets) {
    if (
      (hit.building || null) !== t.building ||
      Math.abs(y - t.y) > 0.1
    ) continue;

    const distance = Math.hypot(x - t.x, z - t.z);

    if (distance > t.radius) continue;

    const ring = distance <= t.radius / 3
      ? 2
      : distance <= t.radius * 2 / 3
        ? 1
        : 0;

    return {
      target: t,
      ring,
      points: Math.round(RULES.points[ring] * (t.building ? RULES.roofMultiplier : 1))
    };
  }

  return null;
}

// Main challenge system.
export function createChallenge(gl, campus) {
  const targets = chooseTargets(campus);

  const meshes = [
    ringGeometry(2 / 3, 1),
    ringGeometry(1 / 3, 2 / 3),
    ringGeometry(0, 1 / 3)
  ].map(g => createMesh(gl, g));

  // Add the painted targets to the game world.
  for (const t of targets) {
    world.addObject({
      parts: meshes.map((mesh, i) => ({
        mesh,
        color: COLORS[i],
        gloss: 0.03,
        matrix: chain(
          translate(t.x, t.y + PAINT_LIFT, t.z),
          scale(t.radius, 1, t.radius)
        )
      }))
    });
  }

  if (!targets.length) {
    console.warn(
      'Challenge: no suitable target locations found.'
    );
  }

  // Create a separate HUD for score and timer.
  const panel = document.createElement('div');

  panel.style.cssText = `
    position: fixed;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 5;
    pointer-events: none;
    background: rgba(240,232,216,.9);
    color: #2b2a33;
    border-radius: 8px;
    padding: 8px 15px;
    text-align: center;
    font: 600 14px system-ui, sans-serif;
    box-shadow: 0 2px 9px #0002;
    max-width: 42vw;
  `;

  const stats = document.createElement('div');
  const message = document.createElement('div');

  stats.style.cssText =
    'font-size:18px;font-variant-numeric:tabular-nums;';

  message.style.cssText =
    'font-size:12px;margin-top:3px;';

  panel.append(stats, message);
  document.body.appendChild(panel);

  let phase = 'ready';
  let startedAt = null;
  let now = 0;
  let score = 0;
  let hits = 0;
  let lastHit = '';
  let messageUntil = 0;

  function secondsLeft() {
    return startedAt === null
      ? RULES.duration
      : Math.max(
          0,
          RULES.duration - (now - startedAt) / 1000
        );
  }

  function paintHud() {
    const seconds = Math.ceil(secondsLeft());

    const clock =
      `${Math.floor(seconds / 60)}:` +
      `${String(seconds % 60).padStart(2, '0')}`;

    stats.textContent =
      `${clock}  |  Score: ${score}  |  Hits: ${hits}`;

    stats.style.color =
      seconds <= 15 ? '#a52d27' : '';

    message.style.color =
      phase === 'running' && now < messageUntil
        ? '#31643a'
        : '';

    if (phase === 'ready') {
      message.textContent =
        'Space to start · Eat (E) · Aim & poop (P)';
    } else if (phase === 'finished') {
      message.textContent =
        `TIME UP! Final score: ${score} · Press R to play again`;
    } else if (now < messageUntil) {
      message.textContent = lastHit;
    } else {
      message.textContent =
        'Cream 10 · Orange 25 · Red 50 · Roofs ×1.5';
    }
  }

  // Start the timer when the player begins flying.
  function update(frameNow, playerStarted) {
    now = frameNow;

    if (phase === 'ready' && playerStarted) {
      phase = 'running';
      startedAt = now;
    }

    if (phase === 'running' && secondsLeft() <= 0) {
      phase = 'finished';
    }

    paintHud();
  }

  // Award points for a successful target hit.
  function recordHit(hit) {
    if (phase !== 'running') return 0;

    const result = scoreImpact(targets, hit);

    if (!result) return 0;

    score += result.points;
    hits++;

    lastHit =
      `${result.ring === 2 ? 'BULLSEYE!' : 'TARGET HIT!'} ` +
      `+${result.points}` +
      `${result.target.building ? ' · Roof' : ''}`;

    messageUntil = now + 2200;

    paintHud();

    return result.points;
  }

  // Restart the challenge.
  function reset() {
    phase = 'ready';
    startedAt = null;
    score = 0;
    hits = 0;
    lastHit = '';
    messageUntil = 0;

    paintHud();
  }

  paintHud();

  return {
    targets,
    update,
    recordHit,
    reset,

    get active() {
      return phase === 'running';
    },

    get finished() {
      return phase === 'finished';
    },

    get score() {
      return score;
    },

    get hits() {
      return hits;
    },

    get remaining() {
      return secondsLeft();
    }
  };
}
