// Camera at the player's position, looking where the player looks (first person).
// When the swan is added, this is the place to move the camera behind it.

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
      this.eye = [...player.position];
      const target = [
        this.eye[0] + Math.sin(h) * Math.cos(p),
        this.eye[1] + Math.sin(p),
        this.eye[2] - Math.cos(h) * Math.cos(p),
      ];
      mat4Perspective(this.proj, (this.fov * Math.PI) / 180, aspect, C.near, C.far);
      mat4LookAt(this.view, this.eye, target, [0, 1, 0]);
      mat4Multiply(this.viewProj, this.proj, this.view);
      mat4Invert(this.invViewProj, this.viewProj);
    },
  };
}
