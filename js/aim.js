
import { CONFIG } from './config.js';
import { world } from './world.js';
import { scoreImpact } from './challenge.js';

// Predicts the projectile trajectory using the existing poop physics.
function predictTrajectory(player, spray) {
  const P = CONFIG.poop;
  const fx = Math.sin(player.heading), fz = -Math.cos(player.heading);
  const [x,y,z] = player.position;
  const speed = player.started ? player.speed*P.forwardInheritance : 0;
  const origin = [x-fx*0.65,y-0.22,z-fz*0.65];
  const velocity = [fx*speed,player.verticalVelocity-(spray ? 6.5 : 2.5),fz*speed];
  const points = [origin];
  let previous = origin;
  
  for (let i = 1; i <= 100; i++) {
    const t = i*0.1;
    const next = [
      origin[0]+velocity[0]*t,
      origin[1]+velocity[1]*t-0.5*P.gravity*t*t,
      origin[2]+velocity[2]*t
    ];

    // Detects collisions with the ground, roofs and walls.
    const delta = next.map((v,j) => v-previous[j]);
    const distance = Math.hypot(...delta);
    const hit = distance > 0.000001 ? world.raycast(previous,delta.map(v => v/distance),distance+0.000001) : null;

    if (hit) {
      points.push(hit.point);
      return {points,hit};
    }

    points.push(next);
    previous = next;
    if (next[1] < -1) break;
  }
  return {points,hit:null};
}

// Projects a 3D world position onto the player's screen.
function project(point, camera, width, height) {
  const [x,y,z] = point;
  const m = camera.viewProj;
  const w = m[3]*x+m[7]*y+m[11]*z+m[15];
  if (w <= 0.1) return null;
  const sx = ((m[0]*x+m[4]*y+m[8]*z+m[12])/w*0.5+0.5)*width;
  const sy = (0.5-(m[1]*x+m[5]*y+m[9]*z+m[13])/w*0.5)*height;
  return [sx,sy];
}

export function createAimGuide(canvas, player, poop, challenge) {
  // Creates a transparent drawing layer above the WebGL canvas.
  const overlay = document.createElement('canvas');
  overlay.id = 'aimGuide';
  overlay.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;display:none;';
  canvas.insertAdjacentElement('afterend',overlay);
  const ctx = overlay.getContext('2d');

  let visible = true;
  let prediction = null;
  let lastPrediction = -Infinity;

  return {
    toggle() {visible = !visible;},

    update(camera, active, now) {
      overlay.style.display = visible && active ? 'block' : 'none';
      if (!visible || !active) {
        prediction = null;
        return;
      }
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const ratio = Math.min(window.devicePixelRatio || 1,2);
      const w = Math.round(width*ratio), h = Math.round(height*ratio);
      if (overlay.width !== w || overlay.height !== h) {
        overlay.width = w;
        overlay.height = h;
      }
      ctx.setTransform(ratio,0,0,ratio,0,0);
      ctx.clearRect(0,0,width,height);

      // Limits collision calculations to reduce performance costs.
      const spray = poop.diarrheaTime > 0;
      if (!prediction || now-lastPrediction >= 80) {
        prediction = predictTrajectory(player,spray);
        lastPrediction = now;
      }

      const {points,hit} = prediction;
      const water = hit && !hit.building && world.isOverWater(hit.point[0],hit.point[2]);
      const target = hit && !water ? scoreImpact(challenge.targets,hit) : null;
      const noAmmo = poop.meter < CONFIG.poop.releaseCost;
      const color = noAmmo ? '#bbbbbb' : target ? '#9aff65' : '#ffe58a';

      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.shadowColor = '#000000';
      ctx.shadowBlur = 4;

      // Draws the dotted projectile trajectory.
      for (const point of points) {
        const pos = project(point,camera,width,height);
        if (!pos) continue;
        ctx.beginPath();
        ctx.arc(pos[0],pos[1],2.5,0,Math.PI*2);
        ctx.fill();
      }

      // Draws a crosshair at the predicted impact position.
      if (!hit) return;
      const pos = project(hit.point,camera,width,height);
      if (!pos) return;
      const [x,y] = pos;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x,y,12,0,Math.PI*2);
      ctx.moveTo(x-19,y);
      ctx.lineTo(x+19,y);
      ctx.moveTo(x,y-19);
      ctx.lineTo(x,y+19);
      ctx.stroke();

      // Displays aiming feedback and predicted target hits.
      const text = noAmmo ? 'NO AMMO' : water ? 'WATER' : spray ? 'SPRAY ESTIMATE' : target ? 'TARGET LOCK +' + Math.round(target.points) : 'IMPACT';
      ctx.font = 'bold 12px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(text,x,y+32);
    }
  };
}
