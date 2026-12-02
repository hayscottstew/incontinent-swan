// Keyboard and mouse state, polled once per frame by the game loop.
// Keys use KeyboardEvent.code names: 'KeyW', 'Space', 'ShiftLeft', ...

const down = new Set();
const pressedThisFrame = new Set();
const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

window.addEventListener('keydown', (e) => {
  if (!down.has(e.code)) pressedThisFrame.add(e.code);
  down.add(e.code);
  if (GAME_KEYS.has(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => down.delete(e.code));
window.addEventListener('blur', () => down.clear());

export const input = {
  isDown: (code) => down.has(code),
  wasPressed: (code) => pressedThisFrame.has(code),

  // Mouse drag is used to look around the swan.
  mouse: { dragging: false, dx: 0, dy: 0 },

  attachMouse(canvas) {
    let lastX = 0, lastY = 0;
    canvas.addEventListener('pointerdown', (e) => {
      this.mouse.dragging = true;
      lastX = e.clientX; lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.mouse.dragging) return;
      this.mouse.dx += e.clientX - lastX;
      this.mouse.dy += e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
    });
    const stop = () => { this.mouse.dragging = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  },

  // Called at the end of every frame.
  endFrame() {
    pressedThisFrame.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
  },
};
