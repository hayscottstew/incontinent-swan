// Draws a frame. Two modes:
//   * Hybrid (default): rasterize buildings, trees, objects and ground; their fragment
//     shaders cast ray-traced shadow rays, and the pond casts ray-traced reflection rays.
//     The ground's shadows from buildings and trees are ray traced into a texture once
//     (and again whenever the sun moves), since buildings and trees never move.
//   * Ray-traced view (T key): every pixel is ray traced with the HW7-style tracer, at
//     a lower resolution, then scaled up to the screen.

import { createProgram } from './gl.js';
import { drawMesh, createFullscreenTriangle } from './meshes.js';
import { mat3NormalFromMat4, mat4Multiply } from './math.js';
import { CONFIG, sunDirection } from './config.js';
import { packDynamicShapes } from './rtscene.js';
import * as SHADERS from './glsl/programs.js';

// Every texture gets a fixed texture unit for the whole run.
const UNITS = {
  u_rtObjects: 0,
  u_rtEdges: 1,
  u_rtGrid: 2,
  u_rtItems: 3,
  u_wallArray: 4,
  u_roofTex: 5,
  u_landuse: 6,
  u_texGround: 7,
  u_texPath: 8,
  u_texGrass: 9,
  u_texRoad: 10,
  u_foliageTex: 11,
  u_groundShadow: 12,
  u_objectTex: 13,
};
const RT_IMAGE_UNIT = 14; // the ray-traced view's offscreen image
const SPARE_UNIT = 15;    // left active so later texture uploads cannot disturb the units above
const SHADOW_MAP_SIZE = 2048;   // ground shadow map: 2048 x 2048 texels over the 840 m map

function makeProgram(gl, source) {
  const program = createProgram(gl, source.vs, source.fs);
  const loc = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(program, i).name.replace('[0]', '');
    loc[name] = gl.getUniformLocation(program, name);
  }
  return { program, loc };
}

// A texture we can draw into, with its framebuffer.
function createTarget(gl, w, h, unit, format) {
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0 + SPARE_UNIT);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo, w, h };
}

export function createRenderer(gl, { campus, rt, textures }) {
  const programs = {
    sky: makeProgram(gl, SHADERS.SKY),
    ground: makeProgram(gl, SHADERS.GROUND),
    building: makeProgram(gl, SHADERS.BUILDING),
    tree: makeProgram(gl, SHADERS.TREE),
    object: makeProgram(gl, SHADERS.OBJECT),
    rtView: makeProgram(gl, SHADERS.RT_VIEW),
    upscale: makeProgram(gl, SHADERS.UPSCALE),
    shadowBake: makeProgram(gl, SHADERS.SHADOW_BAKE),
  };
  const fullscreen = createFullscreenTriangle(gl);

  // Bind textures to their units once.
  const bound = {
    u_rtObjects: rt.textures.objects, u_rtEdges: rt.textures.edges, u_rtGrid: rt.textures.grid, u_rtItems: rt.textures.items,
    u_roofTex: textures.roof, u_landuse: textures.landuse, u_texGround: textures.ground, u_texPath: textures.path,
    u_texGrass: textures.grass, u_texRoad: textures.road, u_foliageTex: textures.foliage,
  };
  for (const [name, tex] of Object.entries(bound)) {
    gl.activeTexture(gl.TEXTURE0 + UNITS[name]);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }
  gl.activeTexture(gl.TEXTURE0 + UNITS.u_wallArray);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, textures.walls);
  gl.activeTexture(gl.TEXTURE0 + SPARE_UNIT);

  // Uniforms that never change.
  for (const p of Object.values(programs)) {
    gl.useProgram(p.program);
    for (const [name, unit] of Object.entries(UNITS)) if (p.loc[name]) gl.uniform1i(p.loc[name], unit);
    if (p.loc.u_gridMin) gl.uniform2fv(p.loc.u_gridMin, rt.gridMin);
    if (p.loc.u_gridCell) gl.uniform1f(p.loc.u_gridCell, rt.gridCell);
    if (p.loc.u_gridDims) gl.uniform2i(p.loc.u_gridDims, rt.gridDims[0], rt.gridDims[1]);
    if (p.loc.u_sceneTop) gl.uniform1f(p.loc.u_sceneTop, rt.sceneTop);
    if (p.loc.u_mapExtent) gl.uniform1f(p.loc.u_mapExtent, CONFIG.world.mapExtent);
    if (p.loc.u_fogDensity) gl.uniform1f(p.loc.u_fogDensity, CONFIG.fogDensity);
    if (p.loc.u_bakeSize) gl.uniform1f(p.loc.u_bakeSize, SHADOW_MAP_SIZE);
  }

  // Ground shadow map (see SHADOW_BAKE in glsl/programs.js), re-traced when the sun moves.
  const shadowMap = createTarget(gl, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE, UNITS.u_groundShadow, gl.R8);
  let bakedSun = '';

  function updateGroundShadows(frame, dyn) {
    const sun = sunDirection().map((v) => v.toFixed(4)).join();
    if (!frame.quality.shadows || sun === bakedSun) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowMap.fbo);
    gl.viewport(0, 0, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    gl.disable(gl.DEPTH_TEST);
    frameUniforms(programs.shadowBake, frame, 0, dyn);
    drawMesh(gl, fullscreen);
    bakedSun = sun;
  }

  let rtTarget = null;   // offscreen image for the ray-traced view

  function frameUniforms(p, frame, pixelAngle, dyn) {
    const L = p.loc;
    const sun = sunDirection();
    const c = CONFIG.sun.color.map((v) => v ** 2.2 * CONFIG.sun.intensity);
    gl.useProgram(p.program);
    if (L.u_viewProj) gl.uniformMatrix4fv(L.u_viewProj, false, frame.camera.viewProj);
    if (L.u_invViewProj) gl.uniformMatrix4fv(L.u_invViewProj, false, frame.camera.invViewProj);
    if (L.u_cameraPos) gl.uniform3fv(L.u_cameraPos, frame.camera.eye);
    if (L.u_sunDir) gl.uniform3fv(L.u_sunDir, sun);
    if (L.u_sunColor) gl.uniform3fv(L.u_sunColor, c);
    if (L.u_time) gl.uniform1f(L.u_time, frame.time);
    if (L.u_shadowsOn) gl.uniform1i(L.u_shadowsOn, frame.quality.shadows ? 1 : 0);
    if (L.u_waterRT) gl.uniform1i(L.u_waterRT, frame.quality.waterRT ? 1 : 0);
    if (L.u_pixelAngle) gl.uniform1f(L.u_pixelAngle, pixelAngle);
    if (L.u_maxBounces) gl.uniform1i(L.u_maxBounces, frame.quality.rtBounces);
    if (L.u_dynCount) {
      gl.uniform1i(L.u_dynCount, dyn.count);
      gl.uniform4fv(L.u_dynA, dyn.a);
      gl.uniform4fv(L.u_dynX, dyn.x);
      gl.uniform4fv(L.u_dynY, dyn.y);
      gl.uniform4fv(L.u_dynC, dyn.c);
    }
  }

  
function drawObjects(frame, pixelAngle, dyn) {
  const p = programs.object;
  frameUniforms(p, frame, pixelAngle, dyn);

  // Bind a valid default texture.
  gl.activeTexture(gl.TEXTURE0 + UNITS.u_objectTex);
  gl.bindTexture(gl.TEXTURE_2D, textures.ground);
  gl.activeTexture(gl.TEXTURE0 + SPARE_UNIT);

  const normalMatrix = new Float32Array(9);
  const model = new Float32Array(16);
  for (const obj of frame.objects) {
    const range = obj._rtRange || [-1, -1];
    gl.uniform2i(
      p.loc.u_ignoreDyn, range[0], range[1]
    );
    for (const part of obj.parts || []) {
      if (!part.matrix) continue;
      gl.uniformMatrix4fv(
        p.loc.u_model, false, part.matrix
      );
      gl.uniformMatrix3fv(
        p.loc.u_normalMatrix,
        false,
        mat3NormalFromMat4(normalMatrix, part.matrix)
      );
      gl.uniform3fv(p.loc.u_color, part.color);
      // turns glow on for food objects
      gl.uniform1f(p.loc.u_glow, part.glow ?? 0.0);
      gl.uniform1f(p.loc.u_gloss, part.gloss ?? 0.2);
      // texture support.
      gl.activeTexture(
        gl.TEXTURE0 + UNITS.u_objectTex
      );
      gl.bindTexture(
        gl.TEXTURE_2D,
        part.texture || textures.ground
      );
      gl.uniform1i(
        p.loc.u_useTexture,
        part.texture ? 1 : 0
      );
      gl.activeTexture(gl.TEXTURE0 + SPARE_UNIT);
      drawMesh(gl, part.mesh);
    }

    if (obj.glb) {
      // Keep existing GLB rendering unchanged.
      gl.uniform1i(p.loc.u_useTexture, 0);
      gl.uniform1f(p.loc.u_glow, 0.0);
      drawGLB(
        obj.glb,
        obj.glbMatrix,
        p,
        model,
        normalMatrix
      );
    }
  }
}


  // Draws a model from the teammate's GLB loader (js/glb.js) with our lit object shader.
  function drawGLB(glb, matrix, p, model, normalMatrix) {
    for (const node of glb.nodes) {
      if (node.mesh === undefined) continue;
      mat4Multiply(model, matrix, node.worldMatrix);
      gl.uniformMatrix4fv(p.loc.u_model, false, model);
      gl.uniformMatrix3fv(p.loc.u_normalMatrix, false, mat3NormalFromMat4(normalMatrix, model));
      for (const prim of glb.gpuMeshes[node.mesh]) {
        const c = prim.material.baseColorFactor;   // glTF colors are linear; the shader expects sRGB
        gl.uniform3f(p.loc.u_color, c[0] ** (1 / 2.2), c[1] ** (1 / 2.2), c[2] ** (1 / 2.2));
        gl.uniform1f(p.loc.u_gloss, 1 - prim.material.roughnessFactor);
        gl.bindVertexArray(prim.vao);
        if (prim.indexed) gl.drawElements(prim.mode, prim.indexCount, prim.indexType, 0);
        else gl.drawArrays(prim.mode, 0, prim.indexCount);
      }
    }
  }

  function renderHybrid(frame, width, height, dyn) {
    updateGroundShadows(frame, dyn);
    const pixelAngle = (2 * Math.tan((frame.camera.fov * Math.PI) / 360)) / height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Near, tall things first so the depth test skips hidden ground pixels.
    frameUniforms(programs.building, frame, pixelAngle, dyn);
    drawMesh(gl, campus.meshes.buildings);

    frameUniforms(programs.tree, frame, pixelAngle, dyn);
    gl.uniform1i(programs.tree.loc.u_part, 0);
    drawMesh(gl, campus.meshes.trunks);
    gl.uniform1i(programs.tree.loc.u_part, 1);
    drawMesh(gl, campus.meshes.canopies);
    drawMesh(gl, campus.meshes.forest);

    drawObjects(frame, pixelAngle, dyn);

    frameUniforms(programs.ground, frame, pixelAngle, dyn);
    drawMesh(gl, campus.meshes.ground);

    frameUniforms(programs.sky, frame, pixelAngle, dyn);
    drawMesh(gl, fullscreen);
  }

  function renderRayTraced(frame, width, height, dyn) {
    const w = Math.max(1, Math.round(width * frame.quality.rtViewScale));
    const h = Math.max(1, Math.round(height * frame.quality.rtViewScale));
    if (!rtTarget || rtTarget.w !== w || rtTarget.h !== h) {
      if (rtTarget) { gl.deleteFramebuffer(rtTarget.fbo); gl.deleteTexture(rtTarget.tex); }
      rtTarget = createTarget(gl, w, h, RT_IMAGE_UNIT, gl.RGBA8);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtTarget.fbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    const pixelAngle = (2 * Math.tan((frame.camera.fov * Math.PI) / 360)) / h;
    frameUniforms(programs.rtView, frame, pixelAngle, dyn);
    drawMesh(gl, fullscreen);

    // Scale the small ray-traced image up to the canvas with a textured full-screen triangle.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(programs.upscale.program);
    gl.uniform1i(programs.upscale.loc.u_image, RT_IMAGE_UNIT);
    drawMesh(gl, fullscreen);
  }

  return {
    programs,
    // frame = { camera, time, quality, objects, rayTracedView }
    render(frame, width, height) {
      const dyn = packDynamicShapes(frame.objects);
      if (frame.rayTracedView) renderRayTraced(frame, width, height, dyn);
      else renderHybrid(frame, width, height, dyn);
    },
  };
}
