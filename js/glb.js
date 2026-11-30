import { mat4Identity } from './math.js';

const TYPE_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMP_ARRAY = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};

// Parses a binary glTF 2.0 file and uploads its meshes to the given WebGL 2 context.
export function parseGLB(gl, arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new Error('Invalid GLB header.');
  }
  const version = dv.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`Unsupported glTF version: ${version}`);
  }

  let offset = 12;
  let gltf = null;
  let binChunk = null;

  while (offset < arrayBuffer.byteLength) {
    const chunkLength = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (chunkType === 0x4e4f534a) {
      const jsonBytes = new Uint8Array(arrayBuffer, offset, chunkLength);
      gltf = JSON.parse(new TextDecoder().decode(jsonBytes));
    } else if (chunkType === 0x004e4942) {
      binChunk = new Uint8Array(arrayBuffer, offset, chunkLength);
    }
    offset += chunkLength;
  }

  if (!gltf || !binChunk) {
    throw new Error('Incomplete GLB chunks.');
  }

  function getAccessorData(accessorIndex) {
    const acc = gltf.accessors[accessorIndex];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOffset = binChunk.byteOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const numComponents = TYPE_COMPONENTS[acc.type];
    const TypedArr = COMP_ARRAY[acc.componentType];
    const byteStride = bv.byteStride || 0;

    if (byteStride && byteStride !== numComponents * TypedArr.BYTES_PER_ELEMENT) {
      // De-interleave strided buffer view if needed
      const out = new TypedArr(acc.count * numComponents);
      const view = new DataView(binChunk.buffer, byteOffset, acc.count * byteStride);
      for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < numComponents; c++) {
          const elemOff = i * byteStride + c * TypedArr.BYTES_PER_ELEMENT;
          if (acc.componentType === 5126) out[i * numComponents + c] = view.getFloat32(elemOff, true);
          else if (acc.componentType === 5123) out[i * numComponents + c] = view.getUint16(elemOff, true);
          else if (acc.componentType === 5125) out[i * numComponents + c] = view.getUint32(elemOff, true);
          else if (acc.componentType === 5121) out[i * numComponents + c] = view.getUint8(elemOff);
        }
      }
      return { array: out, acc, numComponents };
    }

    const byteLen = acc.count * numComponents * TypedArr.BYTES_PER_ELEMENT;
    const alignedBuf =
      byteOffset % TypedArr.BYTES_PER_ELEMENT === 0
        ? new TypedArr(binChunk.buffer, byteOffset, acc.count * numComponents)
        : new TypedArr(binChunk.buffer.slice(byteOffset, byteOffset + byteLen));

    return {
      array: alignedBuf,
      acc,
      numComponents,
    };
  }

  const materials = (gltf.materials || []).map((m) => {
    const pbr = m.pbrMetallicRoughness || {};
    return {
      baseColorFactor: new Float32Array(pbr.baseColorFactor || [1, 1, 1, 1]),
      metallicFactor: pbr.metallicFactor !== undefined ? pbr.metallicFactor : 0.0,
      roughnessFactor: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 0.5,
      doubleSided: Boolean(m.doubleSided),
    };
  });
  const defaultMaterial = {
    baseColorFactor: new Float32Array([0.9, 0.9, 0.9, 1]),
    metallicFactor: 0.0,
    roughnessFactor: 0.5,
    doubleSided: true,
  };

  // Upload meshes to WebGL VAOs
  const gpuMeshes = (gltf.meshes || []).map((mesh) => {
    return mesh.primitives.map((prim) => {
      const pos = getAccessorData(prim.attributes.POSITION);
      let norm = prim.attributes.NORMAL !== undefined ? getAccessorData(prim.attributes.NORMAL) : null;

      // Compute flat normals if missing
      if (!norm) {
        const generated = new Float32Array(pos.array.length);
        for (let i = 0; i < generated.length; i += 3) generated[i + 1] = 1;
        norm = { array: generated, acc: { componentType: gl.FLOAT }, numComponents: 3 };
      }

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, pos.array, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, norm.array, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

      let indexCount = pos.acc.count;
      let indexType = 0;
      let indexed = false;

      if (prim.indices !== undefined) {
        const idx = getAccessorData(prim.indices);
        const idxBuf = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx.array, gl.STATIC_DRAW);
        indexCount = idx.acc.count;
        indexType = idx.acc.componentType;
        indexed = true;
      }

      gl.bindVertexArray(null);

      return {
        vao,
        mode: prim.mode !== undefined ? prim.mode : gl.TRIANGLES,
        indexed,
        indexCount,
        indexType,
        material: prim.material !== undefined ? materials[prim.material] : defaultMaterial,
      };
    });
  });

  const nodes = (gltf.nodes || []).map((n) => ({
    name: n.name || '',
    mesh: n.mesh,
    children: n.children || [],
    matrix: n.matrix ? new Float32Array(n.matrix) : null,
    translation: new Float32Array(n.translation || [0, 0, 0]),
    rotation: new Float32Array(n.rotation || [0, 0, 0, 1]),
    scale: new Float32Array(n.scale || [1, 1, 1]),
    localMatrix: mat4Identity(),
    worldMatrix: mat4Identity(),
    normalMatrix: new Float32Array(9),
  }));

  const animations = (gltf.animations || []).map((anim) => {
    const samplers = anim.samplers.map((s) => {
      const input = getAccessorData(s.input);
      const output = getAccessorData(s.output);
      return {
        times: input.array,
        values: output.array,
        interpolation: s.interpolation || 'LINEAR',
        tMin: input.array[0],
        tMax: input.array[input.array.length - 1],
      };
    });
    return {
      name: anim.name || '',
      samplers,
      channels: anim.channels
        .filter((ch) => ch.target && ch.target.node !== undefined)
        .map((ch) => ({
          sampler: samplers[ch.sampler],
          node: nodes[ch.target.node],
          path: ch.target.path,
        })),
    };
  });

  const sceneIndex = gltf.scene !== undefined ? gltf.scene : 0;
  const rootNodes = gltf.scenes && gltf.scenes[sceneIndex] ? gltf.scenes[sceneIndex].nodes : [];
  const waterNode = nodes.find((n) => n.name.toLowerCase() === 'water' && n.mesh === undefined);

  return {
    nodes,
    rootNodes,
    gpuMeshes,
    animations,
    waterY: waterNode ? waterNode.translation[1] : 0.03,
    waterRadius: waterNode ? Math.max(waterNode.scale[0], waterNode.scale[2]) * 0.55 : 5.0,
  };
}
