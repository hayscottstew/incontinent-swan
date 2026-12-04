// A small north-up map of the campus in the corner with the swan's position and heading.
// The campus (outline, pond, trees, buildings) is drawn once into an offscreen canvas;
// each frame copies it and draws the swan arrow on top. Toggle with M.

import { world } from './world.js';

export function createMinimap(canvas) {
  const cssSize = 190;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = canvas.height = Math.round(cssSize * ratio);
  canvas.style.width = canvas.style.height = cssSize + 'px';
  const ctx = canvas.getContext('2d');

  const outline = world.campus.outline;
  const xs = outline.map((p) => p[0]), zs = outline.map((p) => p[1]);
  const pad = 25;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minZ = Math.min(...zs) - pad, maxZ = Math.max(...zs) + pad;
  const scale = canvas.width / Math.max(maxX - minX, maxZ - minZ);
  const offX = (canvas.width - (maxX - minX) * scale) / 2;
  const offY = (canvas.height - (maxZ - minZ) * scale) / 2;
  const toMap = (x, z) => [offX + (x - minX) * scale, offY + (z - minZ) * scale];   // +Z (south) is down

  // Static layer.
  const base = document.createElement('canvas');
  base.width = base.height = canvas.width;
  const b = base.getContext('2d');
  const path = (ring) => {
    b.beginPath();
    ring.forEach((p, i) => { const [u, v] = toMap(p[0], p[1]); if (i) b.lineTo(u, v); else b.moveTo(u, v); });
    b.closePath();
  };
  b.fillStyle = 'rgba(226, 133, 104, 0.85)';
  b.fillRect(0, 0, base.width, base.height);
  path(outline);
  b.fillStyle = '#f0e6d2';
  b.fill();
  b.strokeStyle = '#8a3a2a';
  b.lineWidth = 1.5 * ratio;
  b.stroke();
  if (world.pond) { path(world.pond.ring); b.fillStyle = '#6f88a3'; b.fill(); }
  b.fillStyle = 'rgba(40, 100, 60, 0.55)';
  for (const t of world.trees) {
    const [u, v] = toMap(t.x, t.z);
    b.beginPath();
    b.arc(u, v, Math.max(1, t.radius * scale * 0.8), 0, Math.PI * 2);
    b.fill();
  }
  for (const bld of world.buildings) {
    for (const ring of bld.rings.slice(0, 1)) {
      path(ring);
      b.fillStyle = '#c49a6c';
      b.fill();
      b.strokeStyle = '#6b4a33';
      b.lineWidth = 0.7 * ratio;
      b.stroke();
    }
  }

  let visible = true;

  return {
    toggle() {
      visible = !visible;
      canvas.style.display = visible ? '' : 'none';
    },

    update(player) {
      if (!visible) return;
      ctx.drawImage(base, 0, 0);
      // Draw challenge targets on the minimap.
      for (const target of world.challenge?.targets || []) {
        const [tx, tz] = toMap(target.x, target.z);

        ctx.beginPath();
        ctx.arc(tx, tz, 4 * ratio, 0, Math.PI * 2);

        ctx.fillStyle = target.building
          ? '#b52626'
          : '#ef8b37';

        ctx.fill();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1 * ratio;
        ctx.stroke();
      }
      const [u, v] = toMap(player.position[0], player.position[2]);
      ctx.save();
      ctx.translate(u, v);
      ctx.rotate(player.heading);   // heading 0 = north (up), clockwise
      ctx.beginPath();
      ctx.moveTo(0, -9 * ratio);
      ctx.lineTo(6 * ratio, 7 * ratio);
      ctx.lineTo(0, 3 * ratio);
      ctx.lineTo(-6 * ratio, 7 * ratio);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 1.5 * ratio;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    },
  };
}
