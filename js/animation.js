import { mat4FromTRS, mat4Multiply, mat3NormalFromMat4, quatSlerp } from './math.js';

export function sampleAnimations(model, timeSec) {
  const qA = [0, 0, 0, 1], qB = [0, 0, 0, 1];
  for (const anim of model.animations) {
    for (const ch of anim.channels) {
      const s = ch.sampler;
      const times = s.times;
      const vals = s.values;
      const n = times.length;
      if (!n) continue;

      const duration = s.tMax - s.tMin;
      const t = duration > 1e-5 ? s.tMin + (((timeSec % duration) + duration) % duration) : s.tMin;

      // Binary search keyframe interval
      let lo = 0, hi = n - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= t) lo = mid;
        else hi = mid;
      }
      const span = times[hi] - times[lo];
      const alpha = span > 1e-6 && s.interpolation !== 'STEP' ? Math.max(0, Math.min(1, (t - times[lo]) / span)) : 0;

      if (ch.path === 'rotation') {
        const i0 = lo * 4, i1 = hi * 4;
        qA[0] = vals[i0]; qA[1] = vals[i0 + 1]; qA[2] = vals[i0 + 2]; qA[3] = vals[i0 + 3];
        qB[0] = vals[i1]; qB[1] = vals[i1 + 1]; qB[2] = vals[i1 + 2]; qB[3] = vals[i1 + 3];
        quatSlerp(ch.node.rotation, qA, qB, alpha);
      } else if (ch.path === 'translation' || ch.path === 'scale') {
        const dst = ch.path === 'translation' ? ch.node.translation : ch.node.scale;
        const i0 = lo * 3, i1 = hi * 3;
        dst[0] = vals[i0] + (vals[i1] - vals[i0]) * alpha;
        dst[1] = vals[i0 + 1] + (vals[i1 + 1] - vals[i0 + 1]) * alpha;
        dst[2] = vals[i0 + 2] + (vals[i1 + 2] - vals[i0 + 2]) * alpha;
      }
    }
  }
}

export function updateNodeHierarchy(model, nodeIndex, parentWorld) {
  const node = model.nodes[nodeIndex];
  if (node.matrix && !model.animations.length) {
    node.localMatrix.set(node.matrix);
  } else {
    mat4FromTRS(node.localMatrix, node.translation, node.rotation, node.scale);
  }

  if (parentWorld) {
    mat4Multiply(node.worldMatrix, parentWorld, node.localMatrix);
  } else {
    node.worldMatrix.set(node.localMatrix);
  }
  mat3NormalFromMat4(node.normalMatrix, node.worldMatrix);

  for (const childIdx of node.children) {
    updateNodeHierarchy(model, childIdx, node.worldMatrix);
  }
}
