// Floating building names, so it is easy to tell where you are. Each label is an HTML
// element placed every frame by projecting a 3D point above the building's roof with the
// camera's view-projection matrix. Only the nearest few are shown. Toggle with L.

import { world } from './world.js';

const MAX_DISTANCE = 230;     // meters
const MAX_LABELS = 10;
const SMALL_BUILDING = 700;    // m^2 of bounding box; smaller buildings are only labeled up close
const SMALL_DISTANCE = 70;

export function createLabels(container) {
  // One label per name: the biggest piece gives the position, the tallest piece the height
  // (so Scholes Hall's label sits above its tower).
  const byName = new Map();
  for (const b of world.buildings) {
    if (!b.name) continue;
    const area = (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]);
    const entry = byName.get(b.name) || { name: b.name, area: 0, top: 0 };
    if (area > entry.area) { entry.area = area; entry.x = b.center[0]; entry.z = b.center[1]; }
    entry.top = Math.max(entry.top, b.top);
    byName.set(b.name, entry);
  }
  const entries = [...byName.values()].map((e) => ({ name: e.name, area: e.area, pos: [e.x, e.top + 3, e.z] }));
  if (world.pond) entries.push({ name: world.pond.name, area: 5000, pos: [world.pond.center[0], 4, world.pond.center[1]] });

  for (const e of entries) {
    e.el = document.createElement('div');
    e.el.className = 'label';
    e.el.textContent = e.name;
    e.el.style.display = 'none';
    container.appendChild(e.el);
  }

  let visible = true;

  return {
    toggle() {
      visible = !visible;
      container.style.display = visible ? '' : 'none';
    },

    update(camera, width, height) {
      if (!visible) return;
      const m = camera.viewProj;
      const shown = [];
      for (const e of entries) {
        const [x, y, z] = e.pos;
        const dist = Math.hypot(x - camera.eye[0], y - camera.eye[1], z - camera.eye[2]);
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        e.el.style.display = 'none';
        if (w <= 0.1 || dist > (e.area < SMALL_BUILDING ? SMALL_DISTANCE : MAX_DISTANCE)) continue;
        const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * width;
        const sy = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * height;
        if (sx < -50 || sx > width + 50 || sy < 0 || sy > height) continue;
        shown.push({ e, dist, sx, sy });
      }
      // Nearest first; skip labels hidden behind a building or overlapping one already placed.
      shown.sort((a, b) => a.dist - b.dist);
      const placed = [];
      for (const { e, dist, sx, sy } of shown) {
        if (placed.length >= MAX_LABELS) break;
        const halfW = e.name.length * 3.4 + 8;
        const box = [sx - halfW, sy - 22, sx + halfW, sy];
        if (placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
        const toLabel = [e.pos[0] - camera.eye[0], e.pos[1] - camera.eye[1], e.pos[2] - camera.eye[2]];
        const len = Math.hypot(...toLabel);
        const hit = world.raycast(camera.eye, toLabel.map((v) => v / len), len - 2);
        if (hit && hit.building && hit.building.name !== e.name) continue;
        placed.push(box);
        e.el.style.display = '';
        e.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
        e.el.style.opacity = Math.min(1, (MAX_DISTANCE - dist) / 50).toFixed(2);
      }
    },
  };
}
