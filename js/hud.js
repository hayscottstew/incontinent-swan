// Minimal on-screen text: status line, controls help, frame rate.

export function createHud() {
  const status = document.getElementById('hud');
  const help = document.getElementById('help');
  help.innerHTML =
    'W accelerate &middot; S slow down &middot; A / D turn &middot; Space flap<br>' +
    'E eat nearby food &middot; P poop &middot; T ray-traced view &middot; L labels &middot; M map &middot; Q quality &middot; R reset &middot; H hide help';

  const stats = document.createElement('div');
  const meterLabel = document.createElement('div');
  meterLabel.style.marginTop = '5px';
  const meter = document.createElement('progress');
  meter.max = 100;
  meter.value = 0;
  meter.setAttribute('aria-label', 'Poop meter');
  meter.style.cssText = 'display:block;width:100%;height:12px;accent-color:#91603b;';
  status.replaceChildren(stats, meterLabel, meter);

  let elapsed = 0, frames = 0, fps = 60;

  return {
    get fps() { return fps; },

    toggleHelp() {
      help.style.display = help.style.display === 'none' ? '' : 'none';
    },

    update(dt, { player, quality, rayTracedView, poop }) {
      const amount = poop.meter;
      meter.value = amount;
      meter.style.accentColor = amount >= 80 ? '#b33a2e' : '#91603b';
      meterLabel.textContent = `Poop meter: ${amount}%${amount === 100 ? ' · FULL!' : ''}`;
      meterLabel.style.color = amount >= 80 ? '#9e2e23' : '';

      frames++;
      elapsed += dt;
      if (elapsed < 0.5) return;
      fps = frames / elapsed;
      frames = 0;
      elapsed = 0;
      const render = rayTracedView ? 'Ray-traced view' : 'Hybrid: ray-traced shadows + pond';
      stats.textContent =
        `Height ${player.position[1].toFixed(0)} m · Speed ${player.speed.toFixed(1)} m/s\n` +
        `${render} · ${quality.name} quality · ${fps.toFixed(0)} fps`;
    },
  };
}
