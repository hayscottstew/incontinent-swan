// Left-drag orbits, right/middle/Shift-drag pans, wheel zooms. Returns a camera whose `eye` stays up to date.
export function createOrbitCamera(canvas) {
  const camera = {
    theta: 0.72,
    phi: 1.22,
    radius: 5.2,
    target: [0.25, 1.15, 0.0],
    eye: [0, 0, 0],
  };

  function updateCameraEye() {
    const sinPhi = Math.sin(camera.phi);
    camera.eye[0] = camera.target[0] + camera.radius * sinPhi * Math.cos(camera.theta);
    camera.eye[1] = camera.target[1] + camera.radius * Math.cos(camera.phi);
    camera.eye[2] = camera.target[2] + camera.radius * sinPhi * Math.sin(camera.theta);
  }
  updateCameraEye();

  let pointerDown = false;
  let panMode = false;
  let lastX = 0, lastY = 0;

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    panMode = e.button === 2 || e.button === 1 || e.shiftKey;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointerDown) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    if (panMode || e.shiftKey) {
      const panScale = camera.radius * 0.0016;
      const rightX = -Math.sin(camera.theta);
      const rightZ = Math.cos(camera.theta);
      camera.target[0] -= dx * rightX * panScale;
      camera.target[2] -= dx * rightZ * panScale;
      camera.target[1] += dy * panScale;
    } else {
      camera.theta += dx * 0.007;
      camera.phi = Math.max(0.08, Math.min(Math.PI * 0.495, camera.phi - dy * 0.007));
    }
    updateCameraEye();
  });

  const endPointer = () => { pointerDown = false; };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    camera.radius = Math.max(1.2, Math.min(30.0, camera.radius * Math.exp(e.deltaY * 0.0012)));
    updateCameraEye();
  }, { passive: false });

  return camera;
}
