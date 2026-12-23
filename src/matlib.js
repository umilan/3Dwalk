// Material library: a set of simple materials that come with the app (wood, stone, metal, grass, glass …), in the
// material field's menu under "In the app". Their textures are drawn in code (a few lines of noise each, 256 px,
// tiling) the first time one is used — nothing is downloaded and the app stays small. Picking one gives the
// selection a 'copy' look whose source is the library entry ({ mode: 'copy', lib: id }) — kept with the session,
// one ⌘Z, painted as its own copy like any picked material.
import * as THREE from 'three';

const S = 256; // the texture's size (it tiles); the patterns are drawn in its pixels
let SZ = S; // the size being drawn now (S, or small for a menu preview)

/** Seeded random (the same texture every time). */
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Tiling value noise (period p cells over S px): a Float32Array S×S in 0 … 1, octaves summed. */
function noise(seed, p = 8, oct = 4, persist = 0.5) {
  const out = new Float32Array(SZ * SZ), r = rng(seed);
  const want = Math.max(1, Math.round(Math.log2(SZ / p)) + 1); // (a preview: no octaves finer than a pixel)
  oct = Math.min(oct, want);
  let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++, p *= 2, amp *= persist) {
    const g = new Float32Array(p * p).map(() => r());
    const cell = SZ / p;
    for (let y = 0; y < SZ; y++) {
      const fy = y / cell, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      const ya = (y0 % p) * p, yb = ((y0 + 1) % p) * p;
      for (let x = 0; x < SZ; x++) {
        const fx = x / cell, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const xa = x0 % p, xb = (x0 + 1) % p;
        const a = g[ya + xa] + (g[ya + xb] - g[ya + xa]) * sx, b = g[yb + xa] + (g[yb + xb] - g[yb + xa]) * sx;
        out[y * SZ + x] += (a + (b - a) * sy) * amp;
      }
    }
    tot += amp;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A canvas from a per-pixel colour function f(x, y, i) → [r, g, b] (x, y in the full texture's pixels; i: the
 *  pixel's index in noise of this size). */
function paint(f) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = SZ;
  const g = cv.getContext('2d'), im = g.createImageData(SZ, SZ), d = im.data, k = S / SZ;
  for (let y = 0; y < SZ; y++) for (let x = 0; x < SZ; x++) {
    const i = y * SZ + x, c = f(Math.floor(x * k), Math.floor(y * k), i), o = i * 4;
    d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return cv;
}

/** Mottled: two colours by noise (stone, concrete, grass, sand, rust …). */
const mottled = (a, b, seed, p = 8, oct = 5, k = 1) => () => { const n = noise(seed, p, oct); const A = hex(a), B = hex(b); return paint((x, y, i) => mix(A, B, Math.min(1, Math.max(0, (n[i] - 0.5) * 2 * k + 0.5)))); };

const TEX = {
  wood: () => { const n = noise(11, 4, 4), m = noise(12, 16, 3); const A = hex(0x8a5a33), B = hex(0xb98a5c);
    return paint((x, y, i) => { const v = (y / S) * 18 + n[i] * 6; const t = 0.5 + 0.5 * Math.sin(v * Math.PI * 2); return mix(A, B, Math.min(1, t * 0.8 + m[i] * 0.35)); }); },
  planks: () => { const n = noise(21, 4, 4), m = noise(22, 32, 2); const A = hex(0x7a4e2c), B = hex(0xa87a4e);
    return paint((x, y, i) => { const row = Math.floor(y / 32), seam = y % 32 < S / SZ || ((x + row * 97) % 256) < S / SZ; const v = Math.sin(((y % 32) / 32 * 3 + n[i] * 5 + row) * Math.PI * 2) * 0.5 + 0.5;
      const c = mix(A, B, v * 0.7 + m[i] * 0.3 + (row % 3) * 0.06); return seam ? mix(c, [40, 25, 15], 0.7) : c; }); },
  stone: mottled(0x6f6f6a, 0xa8a69e, 31, 8, 6, 1.4),
  concrete: mottled(0x8f8f8a, 0xb2b1ab, 41, 16, 5, 0.8),
  marble: () => { const n = noise(51, 4, 6); const A = hex(0xf1efe9), B = hex(0x8d8f94);
    return paint((x, y, i) => { const v = Math.abs(Math.sin((x / S * 3 + y / S * 2 + n[i] * 5) * Math.PI)); return mix(B, A, Math.pow(v, 0.25)); }); },
  brick: () => { const n = noise(61, 16, 4); const A = hex(0x9a4a32), B = hex(0xb8664a), M = hex(0xcfc8bb);
    return paint((x, y, i) => { const row = Math.floor(y / 32), xx = (x + (row % 2) * 32) % 64, w = Math.max(3, S / SZ); const mortar = y % 32 < w || xx < w;
      return mortar ? mix(M, [150, 145, 135], n[i] * 0.5) : mix(A, B, n[i] + ((row * 7 + Math.floor((x + (row % 2) * 32) / 64)) % 5) * 0.05); }); },
  tiles: () => { const n = noise(71, 16, 3); const A = hex(0xe9e7e1), G = hex(0xa9a69e);
    return paint((x, y, i) => (x % 64 < Math.max(2, S / SZ) || y % 64 < Math.max(2, S / SZ) ? G : mix(A, [215, 212, 205], n[i]))); },
  metal: () => { const n = noise(81, 64, 2), m = noise(82, 4, 3); const A = hex(0x9ca3ab), B = hex(0xc9ced4);
    return paint((x, y, i) => { const xs = Math.floor(x * SZ / S), ys = Math.floor(y * SZ / S); const s = n[(ys * SZ + ((xs * 7) % SZ))] * 0.6 + m[i] * 0.4; return mix(A, B, s); }); },
  rust: mottled(0x6b3418, 0xb5652e, 91, 8, 6, 1.5),
  grass: () => { const n = noise(101, 8, 5), m = noise(102, 64, 2); const A = hex(0x3d6b25), B = hex(0x79a33f);
    return paint((x, y, i) => mix(A, B, Math.min(1, n[i] * 0.6 + m[i] * 0.6 - 0.1))); },
  sand: mottled(0xc9ad7c, 0xe3cfa3, 111, 32, 4, 0.9),
  soil: mottled(0x4a3426, 0x7a5a42, 121, 16, 6, 1.2),
  fabric: () => { const n = noise(131, 8, 3); const A = hex(0x4b5a78), B = hex(0x5e6f91);
    return paint((x, y, i) => { const w = ((x >> 1) + (y >> 1)) % 2 ? 0.15 : 0; return mix(A, B, n[i] * 0.7 + w); }); },
};

/** The library: id, shown name, its look (texture or plain colour) and surface. */
export const LIB = [
  { id: 'wood', name: 'Wood', tex: 'wood', rough: 0.7, repeat: 1 },
  { id: 'planks', name: 'Wood planks', tex: 'planks', rough: 0.75, repeat: 1 },
  { id: 'stone', name: 'Stone', tex: 'stone', rough: 0.95, repeat: 1 },
  { id: 'concrete', name: 'Concrete', tex: 'concrete', rough: 0.95, repeat: 1 },
  { id: 'marble', name: 'Marble', tex: 'marble', rough: 0.25, repeat: 1 },
  { id: 'brick', name: 'Brick', tex: 'brick', rough: 0.9, repeat: 2 },
  { id: 'tiles', name: 'Tiles', tex: 'tiles', rough: 0.3, repeat: 2 },
  { id: 'metal', name: 'Brushed metal', tex: 'metal', rough: 0.35, metal: 1, repeat: 1 },
  { id: 'steel', name: 'Polished steel', color: 0xc8ccd2, rough: 0.12, metal: 1 },
  { id: 'gold', name: 'Gold', color: 0xd4a93a, rough: 0.25, metal: 1 },
  { id: 'copper', name: 'Copper', color: 0xc2734a, rough: 0.3, metal: 1 },
  { id: 'rust', name: 'Rust', tex: 'rust', rough: 1, metal: 0.2, repeat: 1 },
  { id: 'grass', name: 'Grass', tex: 'grass', rough: 1, repeat: 2 },
  { id: 'sand', name: 'Sand', tex: 'sand', rough: 1, repeat: 2 },
  { id: 'soil', name: 'Soil', tex: 'soil', rough: 1, repeat: 2 },
  { id: 'fabric', name: 'Fabric', tex: 'fabric', rough: 0.95, repeat: 2 },
  { id: 'glass', name: 'Glass', color: 0xbfd9e6, rough: 0.05, opacity: 0.3 },
  { id: 'water', name: 'Water', color: 0x2f6f8f, rough: 0.05, opacity: 0.7 },
  { id: 'plastic', name: 'White plastic', color: 0xeeeeea, rough: 0.4 },
  { id: 'rubber', name: 'Black rubber', color: 0x222222, rough: 0.9 },
];
const BY = new Map(LIB.map((l) => [l.id, l]));
const MATS = new Map(), SRC = new Map(), CANV = new Map();

function canvasOf(t) { if (!CANV.has(t)) CANV.set(t, TEX[t]()); return CANV.get(t); }

/** The library material (made once, shared by everything that uses it). */
export function libMaterial(id) {
  const l = BY.get(id);
  if (!l) return null;
  if (MATS.has(id)) return MATS.get(id);
  const m = new THREE.MeshStandardMaterial({ name: l.name, color: l.color ?? 0xffffff, roughness: l.rough ?? 0.8, metalness: l.metal ?? 0 });
  if (l.tex) {
    const t = new THREE.CanvasTexture(canvasOf(l.tex));
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    t.repeat.set(l.repeat || 1, l.repeat || 1); t.name = l.name;
    m.map = t;
  }
  if (l.opacity != null) { m.transparent = true; m.opacity = l.opacity; m.depthWrite = l.opacity > 0.5; }
  m.userData.libId = id;
  MATS.set(id, m);
  return m;
}

/** A stand-in "object" for a 'copy' look whose source is the library (what copySource gives). */
export function libSource(id) {
  if (!BY.has(id)) return null;
  if (!SRC.has(id)) SRC.set(id, { isLib: true, libId: id, name: `${BY.get(id).name} (in the app)`, type: 'Library', userData: {}, material: libMaterial(id), parent: null });
  return SRC.get(id);
}

/** A small preview for the menu: a data URL of its texture, or its colour. */
const THUMBS = new Map();
export function libSwatch(id) {
  const l = BY.get(id);
  if (!l) return '#888';
  if (!l.tex) {
    const c = new THREE.Color(l.color);
    return `#${c.getHexString()}`;
  }
  if (!THUMBS.has(id)) {
    const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
    SZ = 32; // drawn small: the whole pattern at 32 px (a few ms; the full texture is made when it is used)
    try { c.getContext('2d').drawImage(TEX[l.tex](), 0, 0); } finally { SZ = S; }
    THUMBS.set(id, `url(${c.toDataURL()})`);
  }
  return THUMBS.get(id);
}
