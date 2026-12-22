// Thick lines (WebGL draws plain lines 1 px wide): each segment is a quad turned to face the camera, a fixed number
// of pixels wide. Used for the selected edges in mesh edit (yellow over a black outline).
import * as THREE from 'three';

const VERT = `
attribute vec3 aStart; attribute vec3 aEnd; attribute vec2 aSide;
uniform float width; uniform vec2 res;
void main() {
  vec4 a = projectionMatrix * modelViewMatrix * vec4(aStart, 1.0);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(aEnd, 1.0);
  vec4 p = aSide.x < 0.5 ? a : b;
  vec2 sa = a.xy / max(a.w, 1e-6), sb = b.xy / max(b.w, 1e-6);
  vec2 d = (sb - sa) * res;
  d = length(d) < 1e-6 ? vec2(1.0, 0.0) : normalize(d);
  vec2 n = vec2(-d.y, d.x);
  p.xy += (n * aSide.y + d * (aSide.x < 0.5 ? -1.0 : 1.0) * 0.5) * width / res * p.w; // a little past the ends: joints close
  gl_Position = p;
}`;
const FRAG = `uniform vec3 color; uniform float opacity; void main() { gl_FragColor = vec4(color, opacity); }`;

/** A thick-line object (no segments yet): color, width in pixels. */
export function fatLines(color, width) {
  const m = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: 1 }, width: { value: width }, res: { value: new THREE.Vector2(1, 1) } },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  });
  const o = new THREE.Mesh(new THREE.BufferGeometry(), m);
  o.frustumCulled = false; o.raycast = () => {};
  o.onBeforeRender = (r) => { r.getDrawingBufferSize(m.uniforms.res.value); m.uniforms.res.value.divideScalar(r.getPixelRatio()); m.uniforms.width.value = width; };
  return o;
}

/** Give o the segments: pos (Float32Array xyz per point), list (pairs of point indices). */
export function setFatSegments(o, pos, list) {
  const n = list.length / 2, S = new Float32Array(n * 12), E = new Float32Array(n * 12), A = new Float32Array(n * 8);
  const idx = n * 4 > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6);
  const side = [0, -1, 0, 1, 1, -1, 1, 1];
  for (let s = 0; s < n; s++) {
    const a = list[2 * s], b = list[2 * s + 1];
    for (let k = 0; k < 4; k++) {
      const v = s * 4 + k;
      for (let c = 0; c < 3; c++) { S[3 * v + c] = pos[3 * a + c]; E[3 * v + c] = pos[3 * b + c]; }
      A[2 * v] = side[2 * k]; A[2 * v + 1] = side[2 * k + 1];
    }
    const v = s * 4;
    idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], s * 6);
  }
  o.geometry.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('aStart', new THREE.BufferAttribute(S, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(E, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(A, 2));
  g.setAttribute('position', new THREE.BufferAttribute(S, 3)); // for bounds only
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  o.geometry = g;
}
