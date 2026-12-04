import { MESH_VS, MESH_FS, WATER_VS, WATER_FS } from './shaders.js';
import { createProgram, getUniforms } from './gl.js';
import { mat4Multiply, mat4Perspective, mat4LookAt } from './math.js';
import { parseGLB } from './glb.js';
import { sampleAnimations, updateNodeHierarchy } from './animation.js';
import { createOrbitCamera } from './controls.js';

const canvas = document.getElementById('glcanvas');
const errorBox = document.getElementById('error');

function showError(msg) {
  errorBox.style.display = 'flex';
  errorBox.textContent = msg;
  console.error(msg);
}

function main() {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
  if (!gl) {
    showError('WebGL 2 is required to view this model.');
    return;
  }

  const meshProg = createProgram(gl, MESH_VS, MESH_FS);
  const meshUniforms = getUniforms(gl, meshProg, {
    viewProj: 'u_viewProj',
    model: 'u_model',
    normalMatrix: 'u_normalMatrix',
    cameraPos: 'u_cameraPos',
    baseColor: 'u_baseColor',
    metallic: 'u_metallic',
    roughness: 'u_roughness',
  });

  const waterProg = createProgram(gl, WATER_VS, WATER_FS);
  const waterUniforms = getUniforms(gl, waterProg, {
    viewProj: 'u_viewProj',
    y: 'u_y',
    radius: 'u_radius',
    cameraPos: 'u_cameraPos',
    time: 'u_time',
  });

  const waterVao = gl.createVertexArray();
  gl.bindVertexArray(waterVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const camera = createOrbitCamera(canvas);
  let activeModel = null;

  const projMat = new Float32Array(16);
  const viewMat = new Float32Array(16);
  const viewProjMat = new Float32Array(16);
  const UP = [0, 1, 0];

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  window.addEventListener('resize', resize);
  resize();

  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0xdd / 255, 0xe6 / 255, 0xee / 255, 1.0);

  function drawMeshes(model) {
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.useProgram(meshProg);
    gl.uniformMatrix4fv(meshUniforms.viewProj, false, viewProjMat);
    gl.uniform3fv(meshUniforms.cameraPos, camera.eye);

    for (const node of model.nodes) {
      if (node.mesh === undefined) continue;
      gl.uniformMatrix4fv(meshUniforms.model, false, node.worldMatrix);
      gl.uniformMatrix3fv(meshUniforms.normalMatrix, false, node.normalMatrix);

      for (const prim of model.gpuMeshes[node.mesh]) {
        const mat = prim.material;
        if (mat.doubleSided) gl.disable(gl.CULL_FACE);
        else gl.enable(gl.CULL_FACE);

        gl.uniform4fv(meshUniforms.baseColor, mat.baseColorFactor);
        gl.uniform1f(meshUniforms.metallic, mat.metallicFactor);
        gl.uniform1f(meshUniforms.roughness, mat.roughnessFactor);

        gl.bindVertexArray(prim.vao);
        if (prim.indexed) {
          gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
        } else {
          gl.drawArrays(prim.mode, 0, prim.indexCount);
        }
      }
    }
  }

  function drawWater(model, t) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.useProgram(waterProg);
    gl.uniformMatrix4fv(waterUniforms.viewProj, false, viewProjMat);
    gl.uniform1f(waterUniforms.y, model.waterY);
    gl.uniform1f(waterUniforms.radius, model.waterRadius);
    gl.uniform3fv(waterUniforms.cameraPos, camera.eye);
    gl.uniform1f(waterUniforms.time, t);
    gl.bindVertexArray(waterVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  function frame(nowMs) {
    requestAnimationFrame(frame);
    resize();

    const t = nowMs * 0.001;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (!activeModel) return;

    mat4Perspective(projMat, (45 * Math.PI) / 180, canvas.width / canvas.height, 0.1, 100.0);
    mat4LookAt(viewMat, camera.eye, camera.target, UP);
    mat4Multiply(viewProjMat, projMat, viewMat);

    sampleAnimations(activeModel, t);
    for (const rootIdx of activeModel.rootNodes) {
      updateNodeHierarchy(activeModel, rootIdx, null);
    }

    drawMeshes(activeModel);
    drawWater(activeModel, t);
  }
  requestAnimationFrame(frame);

  async function loadInitialSwan() {
    try {
      const res = await fetch('assets/swan.glb');
      if (!res.ok) throw new Error('assets/swan.glb returned ' + res.status);
      activeModel = parseGLB(gl, await res.arrayBuffer());
    } catch (err) {
      showError('Failed to load assets/swan.glb: ' + err.message);
    }
  }

  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    try {
      errorBox.style.display = 'none';
      activeModel = parseGLB(gl, await file.arrayBuffer());
    } catch (err) {
      showError('Could not parse dropped file: ' + err.message);
    }
  });

  loadInitialSwan();
}

main();
