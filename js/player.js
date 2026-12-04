// Arcade-style swan flight.
// The swan always moves forward, slowly loses altitude to gravity,
// Space flaps upward, A/D turn, and W/S adjust forward speed.

import { CONFIG } from './config.js';
import { input } from './input.js';
import { world } from './world.js';

// Starts a little behind the Duck Pond, looking across it.
export function createPlayer(spawn) {
  const back = 45;

  return {
    position: [
      spawn.x - Math.sin(spawn.heading) * back,
      CONFIG.player.startHeight,
      spawn.z + Math.cos(spawn.heading) * back,
    ],

    heading: spawn.heading,
    pitch: 0,
    roll: 0,

    speed: CONFIG.player.startSpeed,
    verticalVelocity: 0,
    started: false,
    flapTime: 0,

    update(dt) {
      const P = CONFIG.player;

      const flapPressed = input.wasPressed('Space');

      // Wait for the first flap before starting the game
      if (!this.started) {
        if (!flapPressed) {
          return;
        }
        this.started = true;
      }

      // TURNING
      let turnInput = 0;

      if (input.isDown('KeyA') || input.isDown('ArrowLeft')) {
        turnInput -= 1;
      }

      if (input.isDown('KeyD') || input.isDown('ArrowRight')) {
        turnInput += 1;
      }

      this.heading += turnInput * P.turnSpeed * dt;

      // Banking while turning
      const targetRoll = turnInput * P.maxBankAngle;
      const rollBlend = 1 - Math.exp(-P.bankResponse * dt);

      this.roll += (targetRoll - this.roll) * rollBlend;

      if (this.heading > Math.PI) {
        this.heading -= Math.PI * 2;
      }

      if (this.heading < -Math.PI) {
        this.heading += Math.PI * 2;
      }

      // SPEED / THROTTLE
      if (input.isDown('KeyW')) {
        this.speed += P.acceleration * dt;
      }

      if (input.isDown('KeyS')) {
        this.speed -= P.acceleration * dt;
      }

      this.speed = Math.max(P.minSpeed, Math.min(P.maxSpeed, this.speed));

      // FLAPPING
      if (flapPressed) {
        this.verticalVelocity += P.flapStrength;
        this.flapTime = P.flapDuration;
      }

      this.flapTime = Math.max(0, this.flapTime - dt);

      // GRAVITY
      this.verticalVelocity -= P.gravity * dt;

      this.verticalVelocity = Math.max(
        -P.maxFallSpeed,
        Math.min(P.maxRiseSpeed, this.verticalVelocity)
      );

      // FORWARD FLIGHT
      const forwardX = Math.sin(this.heading);
      const forwardZ = -Math.cos(this.heading);

      this.position[0] += forwardX * this.speed * dt;
      this.position[2] += forwardZ * this.speed * dt;
      this.position[1] += this.verticalVelocity * dt;

      // MAP BOUNDARIES
      const limit = CONFIG.world.mapExtent / 2;

      this.position[0] = Math.max(-limit, Math.min(limit, this.position[0]));
      this.position[2] = Math.max(-limit, Math.min(limit, this.position[2]));

      // BUILDING COLLISION
      const collision = world.pushOutOfBuildings(
        this.position,
        P.collisionRadius
      );

      if (collision?.roof) {
        const roofHeight = collision.building.top + P.minClearance;

        if (this.position[1] < roofHeight) {
          this.position[1] = roofHeight;
          this.verticalVelocity = Math.max(0, this.verticalVelocity);
        }
      }

      // GROUND / ROOF HEIGHT
      const minimumHeight =
        world.surfaceHeightAt(this.position[0], this.position[2]) +
        P.minClearance;

      if (this.position[1] < minimumHeight) {
        this.position[1] = minimumHeight;

        if (this.verticalVelocity < 0) {
          this.verticalVelocity = 0;
        }
      }

      this.position[1] = Math.min(P.maxHeight, this.position[1]);

      // CAMERA PITCH FEEDBACK
      const targetPitch = Math.max(
        -0.35,
        Math.min(
          0.45,
          (this.verticalVelocity / P.maxRiseSpeed) * 0.45
        )
      );

      const pitchBlend = 1 - Math.exp(-P.pitchResponse * dt);

      this.pitch += (targetPitch - this.pitch) * pitchBlend;
    },
  };
}