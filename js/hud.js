// Minimal on-screen text: status line, controls help, frame rate.

export function createHud() {
  const status = document.getElementById('hud');
  const help = document.getElementById('help');
  help.innerHTML =
    'W A S D move &middot; Space up &middot; Shift down &middot; drag or arrow keys to look<br>' +
    'T ray-traced view &middot; L labels &middot; M map &middot; Q quality &middot; [ ] sun height &middot; , . sun direction &middot; R reset &middot; H hide help';

  let elapsed = 0, frames = 0, fps = 60;

  return {
    get fps() { return fps; },

    toggleHelp() {
      help.style.display = help.style.display === 'none' ? '' : 'none';
    },

    update(dt, { player, quality, rayTracedView }) {
      frames++;
      elapsed += dt;
      if (elapsed < 0.5) return;
      fps = frames / elapsed;
      frames = 0;
      elapsed = 0;
      const render = rayTracedView ? 'Ray-traced view' : 'Hybrid: ray-traced shadows + pond';
      status.textContent =
        `Height ${player.position[1].toFixed(0)} m\n` +
        `${render} · ${quality.name} quality · ${fps.toFixed(0)} fps`;
    },
  };
}
