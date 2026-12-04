// Entry point: loads the campus, builds the ray tracer's scene data, creates the
// player (temporary WASD movement), the camera, the ducks and the swan, and runs the frame loop.

import { CONFIG } from './config.js';
import { input } from './input.js';
import { world } from './world.js';
import { loadCampus } from './campus.js';
import { buildRTScene } from './rtscene.js';
import { loadTexture, createTexture, loadWallTextureArray } from './textures.js';
import { createRenderer } from './renderer.js';
import { createPlayer } from './player.js';
import { createCamera } from './camera.js';
import { createDuckFamily } from './ducks.js';
import { createFood } from './food.js';
import { createPoop } from './poop.js';
import { createChallenge } from './challenge.js';
import { fetchSwan, createSwanModel, addPondSwan, addPlayerSwan } from './swan.js';
import { createHud } from './hud.js';
import { createLabels } from './labels.js';
import { createMinimap } from './minimap.js';
import { createAimGuide } from './aim.js';

const canvas = document.getElementById('glcanvas');
const params = new URLSearchParams(location.search);

//swan lake music that plays in the background of the game
const backgroundMusic = new Audio('assets/sounds/swan_lake.ogg');
backgroundMusic.loop = true;
backgroundMusic.volume = 0.30;
backgroundMusic.preload = 'auto';

function showError(message) {
  const box = document.getElementById('error');
  box.style.display = 'flex';
  box.textContent = message;
  console.error(message);
}

// landuse.png is data, not a picture: load it without color management or
// premultiplied alpha so the channel values arrive exactly as written.
async function loadDataImage(gl, url) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  return createTexture(gl, bitmap, { repeat: false });
}

async function loadTextures(gl) {
  const T = 'assets/textures/';
  const styles = ['pueblo', 'modern', 'chapel', 'brick', 'garage', 'house'];
  const [ground, path, grass, road, roof, foliage, landuse, walls] = await Promise.all([
    loadTexture(gl, T + 'ground_orange.jpg'),
    loadTexture(gl, T + 'path_cream.jpg'),
    loadTexture(gl, T + 'grass.jpg'),
    loadTexture(gl, T + 'road.jpg'),
    loadTexture(gl, T + 'roof.jpg'),
    loadTexture(gl, T + 'foliage.jpg'),
    loadDataImage(gl, 'assets/maps/landuse.png'),
    loadWallTextureArray(gl, styles.map((s, i) => ({ color: `${T}wall_${i}_${s}.jpg`, gloss: `${T}wall_${i}_${s}_gloss.png` }))),
  ]);
  return { ground, path, grass, road, roof, foliage, landuse, walls };
}

async function main() {
  // 'high-performance' asks laptops with two GPUs for the faster one.
  const gl = canvas.getContext('webgl2', { antialias: CONFIG.antialias, alpha: false, powerPreference: 'high-performance' });
  if (!gl) {
    showError('This page needs WebGL 2. Try a recent Chrome, Edge, Firefox or Safari.');
    return;
  }

  const [campus, textures, swanBuf] = await Promise.all([loadCampus(gl), loadTextures(gl), fetchSwan()]);
  world.init(campus);
  const rt = buildRTScene(gl, campus);

  const food = await createFood(gl, campus);
  world.food = food;

  console.log('ray tracer scene:', rt.stats);
  const renderer = createRenderer(gl, { campus, rt, textures });

  const player = createPlayer(campus.spawn);
  world.player = player;
  const challenge = createChallenge(gl, campus);
  world.challenge = challenge;

  const poop = await createPoop(
    gl,
    player,
    hit => challenge.recordHit(hit)
  );

  world.poop = poop;
  createDuckFamily(gl, campus.pond);
  const swanModel = createSwanModel(gl, swanBuf);
  addPondSwan(swanModel, campus.pond, player);
  addPlayerSwan(swanModel, player);

  const camera = createCamera();
  world.camera = camera;
  const hud = createHud();
  const labels = createLabels(document.getElementById('labels'));
  const minimap = createMinimap(document.getElementById('minimap'));
  const aim = createAimGuide(canvas, player, poop, challenge);
  input.attachMouse(canvas);

  // Gets the ending screen elements and tracks successful shots.
  const endScreen = document.getElementById('endScreen');
  const restartButton = document.getElementById('restartButton');
  

  let qualityIndex = params.has('quality') ? Number(params.get('quality')) : CONFIG.defaultQuality;
  let autoQuality = !params.has('quality');
  let rayTracedView = params.get('rt') === '1';
  window.world = world;   // handy for poking around in the browser console

  // Debug / screenshots: ?pose=x,y,z,headingDeg,pitchDeg puts the player there.
  if (params.has('pose')) {
    const [x, y, z, h, pitch] = params.get('pose').split(',').map(Number);
    player.position = [x, y, z];
    player.heading = (h * Math.PI) / 180;
    player.pitch = ((pitch || 0) * Math.PI) / 180;
  }

  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, CONFIG.maxPixelRatio) * CONFIG.quality[qualityIndex].renderScale;
    const w = Math.max(1, Math.floor(canvas.clientWidth * scale));
    const h = Math.max(1, Math.floor(canvas.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }






// Displays the final score and gameplay statistics.
  function showEndScreen() {
    const shotsFired = poop.shots;
    const score = Math.round(challenge.score);
    const hits = challenge.hits;
    const eaten = food.getPieces().filter(p => p.eaten).length;
    const accuracy = shotsFired > 0 ? Math.round(hits / shotsFired * 100) : 0;

    // Saves the player's highest score in the browser.
    let best = score;
    try {
      const previousBest = Number(localStorage.getItem('ibsBestScore')) || 0;
      best = Math.round(Math.max(score, previousBest));
      localStorage.setItem('ibsBestScore', String(best));
    } catch (err) {
      console.warn('Could not save high score:', err.message);
    }

    // Updates the ending screen with the final results.
    document.getElementById('finalScore').textContent = score.toLocaleString();
    document.getElementById('bestScore').textContent = best.toLocaleString();
    document.getElementById('finalFood').textContent = eaten;
    document.getElementById('finalShots').textContent = shotsFired;
    document.getElementById('finalHits').textContent = hits;
    document.getElementById('finalAccuracy').textContent = accuracy + '%';
    endScreen.hidden = false;
    restartButton.focus();
  }

  // Resets the player, food, projectiles, timer and statistics.
  function restartRound() {
    Object.assign(player, createPlayer(campus.spawn));
    poop.reset();
    challenge.reset();
    food.reset();
    endScreen.hidden = true;
    restartButton.blur();
    input.endFrame();
  }

  // Restarts the game when the player clicks Play Again.
  restartButton.addEventListener('click', restartRound);

  function handleKeys() {
    if (input.wasPressed('KeyT')) rayTracedView = !rayTracedView;
    if (input.wasPressed('KeyQ')) {
      qualityIndex = (qualityIndex + 1) % CONFIG.quality.length;
      autoQuality = false;
    }
    // Eats nearby food and checks its type for digestive effects.
    if (challenge.active && input.wasPressed('KeyE')) {
      const eatenId = food.eatNear(player.position, 5.25);
      if (eatenId !== null) {
        const eatenFood = food.getPieces().find(p => p.id === eatenId);
        poop.onEat(eatenFood?.type);
      }
    }
    // Counts a shot only if a projectile is successfully released.
    // Releases normal poop when diarrhea mode is inactive.
    if (challenge.active && input.wasPressed('KeyP') && poop.diarrheaTime <= 0) poop.release();
    // Toggles background music using the B key.
    if (input.wasPressed('KeyB')) backgroundMusic.muted = !backgroundMusic.muted;
    if (input.wasPressed('KeyH')) hud.toggleHelp();
    if (input.wasPressed('KeyL')) labels.toggle();
    if (input.wasPressed('KeyV')) aim.toggle();
    if (input.wasPressed('KeyM')) minimap.toggle();
    if (input.wasPressed('KeyR')) restartRound();
    if (input.isDown('BracketLeft')) CONFIG.sun.elevationDeg = Math.max(3, CONFIG.sun.elevationDeg - 1);
    if (input.isDown('BracketRight')) CONFIG.sun.elevationDeg = Math.min(80, CONFIG.sun.elevationDeg + 1);
    if (input.isDown('Comma')) CONFIG.sun.azimuthDeg -= 2;
    if (input.isDown('Period')) CONFIG.sun.azimuthDeg += 2;
  }

  // Step down a quality preset if the first seconds run slowly (checked at 3 s and 6 s).
  let fpsChecks = 0;
  function adjustQuality(time) {
    if (!autoQuality || rayTracedView || time < 3 + fpsChecks * 3 || fpsChecks >= 2) return;
    fpsChecks++;
    if (hud.fps < 40 && qualityIndex > 0) qualityIndex--;
  }

  //document.getElementById('loading').style.display = 'none';
  // Display the start button after the game finishes loading Display custom loading screen.
  const loading = document.getElementById('loading');
  const startButton = document.getElementById('startButton');
  document.getElementById('loadingText').textContent = 'Ready to play!';
  document.getElementById('loadingBar').hidden = true;
  startButton.hidden = false;
  // Wait for the player to start the game.
  // Starts the swan lake music when the player clicks the start button, and resolves the promise to continue the game loop.
  await new Promise(resolve => {startButton.addEventListener('click', () => {backgroundMusic.play().catch(err => console.warn('Music:', err.message));resolve();}, { once: true });});
  loading.style.display = 'none';
  input.endFrame();

  let last = performance.now();
  let time = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;

    challenge.update(now, player.started);

    handleKeys();

    if (!challenge.finished) {
      player.update(dt);
      challenge.update(now, player.started);
      // Allows the player to hold P to spray during diarrhea mode.
      poop.update(dt, challenge.active && (input.isDown('KeyP') || input.wasPressed('KeyP')));
    }

    world.update(dt);

    resize();
    camera.update(player, canvas.width / canvas.height);

    const quality = CONFIG.quality[qualityIndex];
    renderer.render({ camera, time, quality, objects: world.objects, rayTracedView }, canvas.width, canvas.height);
    hud.update(dt, { player, quality, rayTracedView, poop });
    // Displays the ending screen once the challenge finishes.
    if (challenge.finished && endScreen.hidden) showEndScreen();
    labels.update(camera, canvas.clientWidth, canvas.clientHeight);
    minimap.update(player);
    aim.update(camera, challenge.active, now);
    adjustQuality(time);
    input.endFrame();
  }
  requestAnimationFrame(frame);
}

main().catch((err) => showError('Could not start: ' + err.message));
