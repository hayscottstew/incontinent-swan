// Vertex buffers / VAOs and simple primitive shapes.
// Attribute locations are fixed for every shader in the project:
export const ATTR = { POSITION: 0, NORMAL: 1, UV: 2, EXTRA: 3, COLOR: 4, INSTANCE_A: 5, INSTANCE_B: 6 };

function addAttribute(gl, location, data, size) {
  if (!data) return;
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
}

// geometry = { positions, normals, uvs?, extras? (vec4), colors? (vec3), indices? }
export function createMesh(gl, geometry) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  addAttribute(gl, ATTR.POSITION, geometry.positions, 3);
  addAttribute(gl, ATTR.NORMAL, geometry.normals, 3);
  addAttribute(gl, ATTR.UV, geometry.uvs, 2);
  addAttribute(gl, ATTR.EXTRA, geometry.extras, 4);
  addAttribute(gl, ATTR.COLOR, geometry.colors, 3);

  const mesh = { vao, count: geometry.positions.length / 3, indexed: false, indexType: 0, instances: 0 };
  if (geometry.indices) {
    const big = geometry.positions.length / 3 > 65535;
    const indices = big ? new Uint32Array(geometry.indices) : new Uint16Array(geometry.indices);
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    mesh.indexed = true;
    mesh.count = indices.length;
    mesh.indexType = big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
  }
  gl.bindVertexArray(null);
  return mesh;
}

// Per-instance data (two vec4s per instance) for instanced drawing, e.g. trees.
export function addInstanceData(gl, mesh, instanceA, instanceB) {
  gl.bindVertexArray(mesh.vao);
  const pairs = [[ATTR.INSTANCE_A, instanceA], [ATTR.INSTANCE_B, instanceB]];
  for (const [location, data] of pairs) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(location, 1);
  }
  gl.bindVertexArray(null);
  mesh.instances = instanceA.length / 4;
}

export function drawMesh(gl, mesh) {
  gl.bindVertexArray(mesh.vao);
  if (mesh.instances > 0) {
    if (mesh.indexed) gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, mesh.indexType, 0, mesh.instances);
    else gl.drawArraysInstanced(gl.TRIANGLES, 0, mesh.count, mesh.instances);
  } else if (mesh.indexed) {
    gl.drawElements(gl.TRIANGLES, mesh.count, mesh.indexType, 0);
  } else {
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }
}

// ----------------------------------------------------------------- primitives

// Unit sphere (radius 1) with smooth normals.
export function sphereGeometry(stacks = 14, slices = 20) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (let i = 0; i <= stacks; i++) {
    const v = i / stacks;
    const phi = v * Math.PI;
    for (let j = 0; j <= slices; j++) {
      const u = j / slices;
      const theta = u * Math.PI * 2;
      const x = Math.sin(phi) * Math.cos(theta);
      const y = Math.cos(phi);
      const z = Math.sin(phi) * Math.sin(theta);
      positions.push(x, y, z);
      normals.push(x, y, z);
      uvs.push(u, v);
    }
  }
  for (let i = 0; i < stacks; i++) {
    for (let j = 0; j < slices; j++) {
      const a = i * (slices + 1) + j;
      const b = a + slices + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);   // counter-clockwise seen from outside
    }
  }
  return { positions, normals, uvs, indices };
}

// Unit cylinder: radius 1, from y = 0 to y = 1, with caps.
export function cylinderGeometry(segments = 12) {
  const positions = [], normals = [], indices = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a), z = Math.sin(a);
    positions.push(x, 0, z, x, 1, z);
    normals.push(x, 0, z, x, 0, z);
  }
  for (let i = 0; i < segments; i++) {
    const k = i * 2;
    indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  for (const [y, ny] of [[0, -1], [1, 1]]) {
    const center = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, ny, 0);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      positions.push(Math.cos(a), y, Math.sin(a));
      normals.push(0, ny, 0);
    }
    for (let i = 0; i < segments; i++) indices.push(center, center + 1 + i, center + 2 + i);
  }
  return { positions, normals, indices };
}

// Unit cone: base radius 1 at y = 0, tip at y = 1.
export function coneGeometry(segments = 12) {
  const positions = [], normals = [], indices = [];
  const slope = 1 / Math.sqrt(2);
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a), z = Math.sin(a);
    positions.push(x, 0, z, 0, 1, 0);
    normals.push(x * slope, slope, z * slope, x * slope, slope, z * slope);
  }
  for (let i = 0; i < segments; i++) {
    const k = i * 2;
    indices.push(k, k + 1, k + 2);
  }
  return { positions, normals, indices };
}

// A lumpy canopy: three overlapping spheres pushed around by a little noise,
// so trees look like the blobby greens in the painting. Unit size, centered at 0.
export function canopyGeometry(stacks = 9, slices = 12) {
  const lumps = [[0, 0, 0, 1.0], [0.45, 0.25, 0.2, 0.68], [-0.35, 0.3, -0.3, 0.62], [0.05, -0.2, 0.5, 0.55]];
  const positions = [], normals = [], indices = [];
  for (const [cx, cy, cz, r] of lumps) {
    const s = sphereGeometry(stacks, slices);
    const base = positions.length / 3;
    for (let i = 0; i < s.positions.length; i += 3) {
      const nx = s.normals[i], ny = s.normals[i + 1], nz = s.normals[i + 2];
      const bump = 1 + 0.09 * Math.sin(nx * 7.1 + nz * 5.3) * Math.cos(ny * 6.7 + nx * 3.1);
      positions.push(cx + nx * r * bump, cy + ny * r * bump, cz + nz * r * bump);
      normals.push(nx, ny, nz);
    }
    for (const idx of s.indices) indices.push(base + idx);
  }
  return { positions, normals, indices };
}

// A full-screen triangle (cheaper than a quad, no seam) for sky and ray-traced passes.
export function createFullscreenTriangle(gl) {
  return createMesh(gl, { positions: [-1, -1, 0, 3, -1, 0, -1, 3, 0] });
}
