      // Texture loading helpers (image textures, a texture array for walls, float data textures).

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load ' + url));
    img.src = url;
  });
}

function setAnisotropy(gl, target) {
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) {
    const max = gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    gl.texParameterf(target, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, max));
  }
}

export function createTexture(gl, image, { repeat = true, mipmaps = true } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (mipmaps) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    setAnisotropy(gl, gl.TEXTURE_2D);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  return tex;
}

export async function loadTexture(gl, url, options) {
  return createTexture(gl, await loadImage(url), options);
}

// Builds one TEXTURE_2D_ARRAY from several wall textures so every building can be
// drawn in one draw call; each vertex says which layer (wall style) to use.
// The color comes from a JPEG and the alpha (gloss) from a separate PNG mask.
export async function loadWallTextureArray(gl, entries, size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = new Uint8Array(size * size * 4 * entries.length);

  for (let i = 0; i < entries.length; i++) {
    const [colorImg, glossImg] = await Promise.all([loadImage(entries[i].color), loadImage(entries[i].gloss)]);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(glossImg, 0, 0, size, size);
    const gloss = ctx.getImageData(0, 0, size, size).data;
    ctx.drawImage(colorImg, 0, 0, size, size);
    const color = ctx.getImageData(0, 0, size, size).data;
    const layer = pixels.subarray(i * size * size * 4, (i + 1) * size * size * 4);
    layer.set(color);
    for (let p = 3; p < layer.length; p += 4) layer[p] = gloss[p - 3];
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, entries.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
  setAnisotropy(gl, gl.TEXTURE_2D_ARRAY);
  return tex;
}

// Float RGBA texture used as a plain data array by the ray tracer (read with texelFetch).
export const DATA_TEXTURE_WIDTH = 1024;

export function createDataTexture(gl, values) {
  const texels = Math.max(1, Math.ceil(values.length / 4));
  const height = Math.ceil(texels / DATA_TEXTURE_WIDTH);
  const data = new Float32Array(DATA_TEXTURE_WIDTH * height * 4);
  data.set(values);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, DATA_TEXTURE_WIDTH, height, 0, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}
