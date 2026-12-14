// Point cloud helpers and parsers: LAS / LAZ / XYZ-like text, plus building THREE.Points.
import * as THREE from 'three';

const yieldToUI = () => new Promise((r) => setTimeout(r, 0));

/** Build a THREE.Points from positions (Float32Array, xyz) and optional colors (Float32Array 0..1). */
export function makePoints(positions, colors, name = 'points') {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colors) geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  else heightColors(geom);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return finishPoints(geom, name);
}

export function finishPoints(geom, name = 'points') {
  if (!geom.attributes.color) heightColors(geom);
  const mat = new THREE.PointsMaterial({ size: 0.02, vertexColors: true, sizeAttenuation: true, map: dotTexture(), alphaTest: 0.5 });
  const pts = new THREE.Points(geom, mat);
  pts.name = name;
  pts.userData.isPointCloud = true;
  return pts;
}

let _dot = null;
function dotTexture() {
  if (_dot) return _dot;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
  _dot = new THREE.CanvasTexture(c);
  _dot.colorSpace = THREE.SRGBColorSpace;
  return _dot;
}

/** Color by elevation (z if up is z is unknown here; we use the axis with the smallest extent later, so color by y and z mix). */
export function heightColors(geom, upAxis = null) {
  const pos = geom.attributes.position;
  geom.computeBoundingBox();
  const bb = geom.boundingBox;
  const size = new THREE.Vector3(); bb.getSize(size);
  // Guess the vertical axis: the smallest extent for wide scans, y otherwise.
  let axis = upAxis ?? 1;
  if (upAxis == null && size.z < size.y * 0.5 && size.z < size.x * 0.5) axis = 2;
  const min = bb.min.getComponent(axis), range = size.getComponent(axis) || 1;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getComponent(i, axis) - min) / range;
    c.setHSL(0.66 - 0.66 * t, 0.75, 0.5);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Estimate a pleasant world-space point size from the cloud's density. */
export function estimatePointSize(points) {
  const geom = points.geometry;
  geom.computeBoundingBox();
  const s = new THREE.Vector3(); geom.boundingBox.getSize(s);
  const dims = [s.x, s.y, s.z].sort((a, b) => b - a);
  // assume points lie mostly on surfaces spanned by the two largest dimensions
  const area = Math.max(dims[0] * dims[1], 1e-9);
  const n = geom.attributes.position.count;
  return Math.sqrt(area / Math.max(n, 1)) * 2.4;
}

/** Gaussian-splat PLY: convert spherical-harmonic DC terms to colors. */
export function fixSplatColors(geom) {
  const dc = geom.attributes.fdc;
  if (!dc) return;
  const col = new Float32Array(dc.count * 3);
  const SH0 = 0.28209479177387814;
  for (let i = 0; i < dc.count; i++) {
    for (let k = 0; k < 3; k++) col[i * 3 + k] = Math.min(1, Math.max(0, 0.5 + SH0 * dc.getComponent(i, k)));
  }
  geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geom.deleteAttribute('fdc');
}

// ---------------------------------------------------------------------------
// XYZ / TXT / CSV / PTS / ASC
// ---------------------------------------------------------------------------
export async function parseXYZ(buffer, name, { maxPoints, onProgress } = {}) {
  const text = new TextDecoder().decode(buffer);
  const len = text.length;
  // first pass: count lines roughly to decide decimation
  let lines = 0;
  for (let i = 0; i < len; i++) if (text.charCodeAt(i) === 10) lines++;
  const stride = Math.max(1, Math.ceil(lines / maxPoints));
  const cap = Math.ceil(lines / stride) + 1;
  const pos = new Float32Array(cap * 3);
  let col = null;
  let n = 0, lineNo = 0, colorScale = 0; // 0 = undecided
  let origin = null;
  let start = 0;
  const sep = /[\s,;]+/;
  let maxColor = 0, minColor = 0;
  let colorIdx = -1;
  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = len;
    if (lineNo % stride === 0) {
      const line = text.slice(start, end).trim();
      if (line && !line.startsWith('#') && !line.startsWith('//')) {
        const parts = line.split(sep);
        if (parts.length >= 3) {
          const x = +parts[0], y = +parts[1], z = +parts[2];
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            if (!origin) origin = [x, y, z];
            pos[n * 3] = x - origin[0]; pos[n * 3 + 1] = y - origin[1]; pos[n * 3 + 2] = z - origin[2];
            if (colorIdx === -1) {
              colorIdx = parts.length === 7 ? 4 : parts.length >= 6 ? 3 : 0;
              if (colorIdx) col = new Float32Array(cap * 3);
            }
            if (col) {
              for (let k = 0; k < 3; k++) {
                const v = +parts[colorIdx + k] || 0;
                col[n * 3 + k] = v; if (v > maxColor) maxColor = v; if (v < minColor) minColor = v;
              }
            }
            n++;
          }
        }
      }
    }
    lineNo++;
    start = end + 1;
    if ((lineNo & 0x3ffff) === 0) { onProgress?.(start / len); await yieldToUI(); }
  }
  if (n === 0) throw new Error('No points found in ' + name);
  if (col && minColor < 0) col = null; // those columns were normals, not colors
  if (col) {
    colorScale = maxColor > 255 ? 1 / 65535 : maxColor > 1 ? 1 / 255 : 1;
    for (let i = 0; i < n * 3; i++) col[i] *= colorScale;
  }
  const pts = makePoints(pos.slice(0, n * 3), col ? col.slice(0, n * 3) : null, name);
  pts.userData.sourcePoints = lineNo; pts.userData.origin = origin;
  return { object: pts, meta: { decimated: stride > 1, totalPoints: lines } };
}

// ---------------------------------------------------------------------------
// LAS / LAZ
// ---------------------------------------------------------------------------
let lazPerfPromise = null;
function loadLazPerf() {
  if (!lazPerfPromise) {
    lazPerfPromise = new Promise((resolve, reject) => {
      const base = new URL('../vendor/laz-perf/', import.meta.url).href;
      const s = document.createElement('script');
      s.src = base + 'laz-perf.js';
      s.onload = () => {
        // eslint-disable-next-line no-undef
        const factory = window.createLazPerf;
        if (!factory) return reject(new Error('laz-perf failed to load'));
        factory({ locateFile: (p) => base + p }).then(resolve, reject);
      };
      s.onerror = () => reject(new Error('Could not load the LAZ decompressor'));
      document.head.appendChild(s);
    });
  }
  return lazPerfPromise;
}

function readLasHeader(dv) {
  const sig = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (sig !== 'LASF') throw new Error('Not a LAS/LAZ file');
  const h = {
    versionMajor: dv.getUint8(24), versionMinor: dv.getUint8(25),
    headerSize: dv.getUint16(94, true),
    pointOffset: dv.getUint32(96, true),
    numVlrs: dv.getUint32(100, true),
    formatRaw: dv.getUint8(104),
    recordLength: dv.getUint16(105, true),
    count: dv.getUint32(107, true),
    scale: [dv.getFloat64(131, true), dv.getFloat64(139, true), dv.getFloat64(147, true)],
    offset: [dv.getFloat64(155, true), dv.getFloat64(163, true), dv.getFloat64(171, true)],
    max: [dv.getFloat64(179, true), dv.getFloat64(195, true), dv.getFloat64(211, true)],
    min: [dv.getFloat64(187, true), dv.getFloat64(203, true), dv.getFloat64(219, true)],
  };
  h.compressed = (h.formatRaw & 0x80) !== 0 || (h.formatRaw & 0x40) !== 0;
  h.format = h.formatRaw & 0x3f;
  if (h.versionMinor >= 4 && h.headerSize >= 375 && h.count === 0) {
    h.count = Number(dv.getBigUint64(247, true));
  }
  return h;
}

/** Look for a linear unit (meters per unit) in GeoTIFF keys or WKT VLRs. */
function readLasUnits(dv, h) {
  let p = h.headerSize;
  for (let i = 0; i < h.numVlrs && p + 54 <= dv.byteLength; i++) {
    const recordId = dv.getUint16(p + 18, true);
    const length = dv.getUint16(p + 20, true);
    const body = p + 54;
    if (recordId === 34735 && body + 8 <= dv.byteLength) {
      const nKeys = dv.getUint16(body + 6, true);
      for (let k = 0; k < nKeys; k++) {
        const o = body + 8 + k * 8;
        if (o + 8 > dv.byteLength) break;
        const keyId = dv.getUint16(o, true), loc = dv.getUint16(o + 2, true), val = dv.getUint16(o + 6, true);
        if ((keyId === 3076 || keyId === 4099) && loc === 0) {
          if (val === 9001) return { mpu: 1, detail: 'GeoTIFF keys: metre' };
          if (val === 9002) return { mpu: 0.3048, detail: 'GeoTIFF keys: foot' };
          if (val === 9003) return { mpu: 0.3048006096, detail: 'GeoTIFF keys: US survey foot' };
        }
      }
    }
    if ((recordId === 2112 || recordId === 2111) && body + length <= dv.byteLength) {
      const wkt = new TextDecoder().decode(new Uint8Array(dv.buffer, dv.byteOffset + body, length));
      const units = [...wkt.matchAll(/UNIT\s*\[\s*"([^"]+)"\s*,\s*([\d.eE+-]+)/g)]
        .map((m) => ({ name: m[1], v: parseFloat(m[2]) }))
        .filter((u) => u.v > 0.1 && u.v < 2 && !/degree|radian/i.test(u.name));
      if (units.length) {
        const u = units[units.length - 1];
        return { mpu: u.v, detail: `WKT: ${u.name}` };
      }
    }
    p = body + length;
  }
  return null;
}

function colorOffsetFor(format) {
  switch (format) {
    case 2: return 20;
    case 3: case 5: return 28;
    case 7: case 8: case 10: return 30;
    default: return -1;
  }
}

export async function parseLAS(buffer, name, { maxPoints, onProgress } = {}) {
  const dv = new DataView(buffer);
  const h = readLasHeader(dv);
  const units = readLasUnits(dv, h);
  const total = h.count;
  if (!total) throw new Error('LAS file has no points');
  const stride = Math.max(1, Math.ceil(total / maxPoints));
  const cap = Math.ceil(total / stride);
  const pos = new Float32Array(cap * 3);
  const colOff = colorOffsetFor(h.format);
  const col = colOff >= 0 ? new Float32Array(cap * 3) : null;
  const intens = colOff < 0 ? new Float32Array(cap) : null;
  const cx = (h.min[0] + h.max[0]) / 2, cy = (h.min[1] + h.max[1]) / 2, cz = h.min[2];
  let n = 0, maxC = 0;

  const readPoint = (view, base) => {
    const X = view.getInt32(base, true), Y = view.getInt32(base + 4, true), Z = view.getInt32(base + 8, true);
    pos[n * 3] = X * h.scale[0] + h.offset[0] - cx;
    pos[n * 3 + 1] = Y * h.scale[1] + h.offset[1] - cy;
    pos[n * 3 + 2] = Z * h.scale[2] + h.offset[2] - cz;
    if (col) {
      const r = view.getUint16(base + colOff, true), g = view.getUint16(base + colOff + 2, true), b = view.getUint16(base + colOff + 4, true);
      col[n * 3] = r; col[n * 3 + 1] = g; col[n * 3 + 2] = b;
      if (r > maxC) maxC = r; if (g > maxC) maxC = g; if (b > maxC) maxC = b;
    } else if (intens) {
      intens[n] = view.getUint16(base + 12, true);
    }
    n++;
  };

  if (!h.compressed) {
    for (let i = 0; i < total; i += stride) {
      const base = h.pointOffset + i * h.recordLength;
      if (base + h.recordLength > dv.byteLength) break;
      readPoint(dv, base);
      if ((n & 0x3ffff) === 0) { onProgress?.(i / total); await yieldToUI(); }
    }
  } else {
    const lp = await loadLazPerf();
    const filePtr = lp._malloc(buffer.byteLength);
    lp.HEAPU8.set(new Uint8Array(buffer), filePtr);
    const laszip = new lp.LASZip();
    let ptPtr = 0;
    try {
      laszip.open(filePtr, buffer.byteLength);
      const recLen = laszip.getPointLength();
      ptPtr = lp._malloc(recLen);
      const count = Math.min(total, laszip.getCount());
      for (let i = 0; i < count; i++) {
        laszip.getPoint(ptPtr);
        if (i % stride === 0) {
          const view = new DataView(lp.HEAPU8.buffer, ptPtr, recLen);
          readPoint(view, 0);
        }
        if ((i & 0x7ffff) === 0) { onProgress?.(i / count); await yieldToUI(); }
      }
    } finally {
      laszip.delete();
      if (ptPtr) lp._free(ptPtr);
      lp._free(filePtr);
    }
  }

  let colors = null;
  if (col && maxC > 0) {
    const s = maxC > 255 ? 1 / 65535 : 1 / 255;
    colors = col.subarray(0, n * 3);
    for (let i = 0; i < n * 3; i++) colors[i] *= s;
  } else if (intens) {
    // intensity as grayscale with a mild ramp, robust to outliers (use 98th percentile)
    const sample = Array.from(intens.subarray(0, Math.min(n, 50000))).sort((a, b) => a - b);
    const hi = sample[Math.floor(sample.length * 0.98)] || 1;
    if (hi > 0 && sample[sample.length - 1] > 0) {
      colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = Math.min(1, intens[i] / hi) * 0.85 + 0.15;
        colors[i * 3] = v; colors[i * 3 + 1] = v; colors[i * 3 + 2] = v;
      }
    }
  }
  const pts = makePoints(pos.slice(0, n * 3), colors ? colors.slice(0, n * 3) : null, name);
  if (!colors) heightColors(pts.geometry, 2);
  pts.userData.origin = [cx, cy, cz];
  return {
    object: pts,
    meta: {
      upAxis: 'Z',
      mpu: units?.mpu ?? 1,
      mpuSource: units ? `LAS ${units.detail}` : 'LAS (assumed metres)',
      mpuConfidence: units ? 'high' : 'medium',
      decimated: stride > 1, totalPoints: total,
    },
  };
}
