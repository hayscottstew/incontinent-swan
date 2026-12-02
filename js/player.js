// Temporary movement, until the swan and its movement (a teammate's part) are ready.
// WASD moves, Space / Shift go up / down, drag the mouse (or use the arrow keys) to look.
// No physics: you move at a fixed speed while a key is held and stop when you let go.
// Coordinates: heading 0 = north (-Z), increasing clockwise; pitch > 0 looks up.

import { CONFIG } from './config.js';
import { input } from './input.js';

// Starts a little behind the Duck Pond, looking across it.
export function createPlayer(spawn) {
  const back = 45;
  return {
    position: [spawn.x - Math.sin(spawn.heading) * back, CONFIG.player.startHeight, spawn.z + Math.cos(spawn.heading) * back],
    heading: spawn.heading,
    pitch: -0.3,

    update(dt) {
      const P = CONFIG.player;

      // Look around.
      if (input.mouse.dragging) {
        this.heading += input.mouse.dx * P.mouseSensitivity;
        this.pitch -= input.mouse.dy * P.mouseSensitivity;
      }
      if (input.isDown('ArrowLeft')) this.heading -= P.turnSpeed * dt;
      if (input.isDown('ArrowRight')) this.heading += P.turnSpeed * dt;
      if (input.isDown('ArrowUp')) this.pitch += P.turnSpeed * dt;
      if (input.isDown('ArrowDown')) this.pitch -= P.turnSpeed * dt;
      this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch));

      // Move along the ground in the direction we face (looking up or down does not
      // change the walking direction), plus straight up and down.
      const forward = [Math.sin(this.heading), 0, -Math.cos(this.heading)];
      const right = [Math.cos(this.heading), 0, Math.sin(this.heading)];
      const move = [0, 0, 0];
      const add = (v, s) => { move[0] += v[0] * s; move[1] += v[1] * s; move[2] += v[2] * s; };
      if (input.isDown('KeyW')) add(forward, 1);
      if (input.isDown('KeyS')) add(forward, -1);
      if (input.isDown('KeyD')) add(right, 1);
      if (input.isDown('KeyA')) add(right, -1);
      if (input.isDown('Space')) move[1] += 1;
      if (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) move[1] -= 1;

      const length = Math.hypot(move[0], move[1], move[2]);
      if (length > 0) {
        const step = (P.moveSpeed * dt) / length;   // same speed in every direction
        for (let i = 0; i < 3; i++) this.position[i] += move[i] * step;
      }

      // Stay above the ground and over the map.
      const limit = CONFIG.world.mapExtent / 2;
      this.position[0] = Math.max(-limit, Math.min(limit, this.position[0]));
      this.position[2] = Math.max(-limit, Math.min(limit, this.position[2]));
      this.position[1] = Math.max(P.minHeight, Math.min(P.maxHeight, this.position[1]));
    },
  };
}
