// Chase camera: just behind and above the player swan, looking where it looks.

import { CONFIG } from './config.js';
import { mat4Perspective, mat4LookAt, mat4Multiply, mat4Invert } from './math.js';

export function createCamera() {
  return {
    eye: [0, 0, 0],
    fov: CONFIG.camera.fov,
    view: new Float32Array(16),
    proj: new Float32Array(16),
    viewProj: new Float32Array(16),
    invViewProj: new Float32Array(16),   // used by the sky and the ray-traced view

    update(player, aspect) {
      const C = CONFIG.camera;
      const h = player.heading, p = player.pitch;
      const fx = Math.sin(h), fz = -Math.cos(h);
      const pos = player.position;
      const back = C.followDistance;
      this.eye = [
        pos[0] - fx * back,
        pos[1] + C.followHeight - Math.sin(p) * back * 0.35,
        pos[2] - fz * back,
      ];
      const target = [
        pos[0] + fx * 4,
        pos[1] + 0.6 + Math.sin(p) * 6,
        pos[2] + fz * 4,
      ];
      mat4Perspective(this.proj, (this.fov * Math.PI) / 180, aspect, C.near, C.far);
      mat4LookAt(this.view, this.eye, target, [0, 1, 0]);
      mat4Multiply(this.viewProj, this.proj, this.view);
      mat4Invert(this.invViewProj, this.viewProj);
    },
  };
}
