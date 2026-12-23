// Paint layer: what the Paint brush sprays goes into a transparent texture of its own, kept per geometry (a mirrored
// copy shares its original's), and is drawn on top of whatever the object shows — its texture, a Solid colour, a
// Shader — by a see-through copy of the mesh just above its surface (an overlay, not a layer of the model). The
// model's own texture stays as it was; Save (⌘S) bakes the paint into the written material's texture.
import * as THREE from 'three';
import { uvOverlap, unwrapGeometry, bakeInto } from './unwrap.js';

const overlays = new Set(); // every overlay mesh made
let layers = 0; // how many geometries have a paint layer (nothing to look for while 0)

/** The geometry's paint layer { tex, ctx, mat } or null. */
export const layerOf = (geom) => geom?.userData?.paintLayer || null;

/**
 * The texture coordinates the paint layer uses: the model's own when every spot of the texture belongs to one place
 * (no two faces share it, nothing repeats), else a layout of their own in a spare channel (uv1 … uv3) — the model's
 * own coordinates, and so its texture, stay exactly as they were. Returns the attribute.
 */
export function layerUv(geom) {
  const ud = geom.userData;
  if (ud.paintUvName && geom.attributes[ud.paintUvName]) return geom.attributes[ud.paintUvName];
  const uv = geom.attributes.uv;
  let inUnit = true;
  for (let i = 0; i < uv.count && inUnit; i++) { const u = uv.getX(i), v = uv.getY(i); if (u < -1e-3 || u > 1.001 || v < -1e-3 || v > 1.001) inUnit = false; }
  if (inUnit && uvOverlap(geom) < 0.02) { ud.paintUvName = 'uv'; return uv; }
  const name = ['uv1', 'uv2', 'uv3'].find((n) => !geom.attributes[n]);
  const r = name && unwrapGeometry(geom, 2048);
  if (!r) { ud.paintUvName = 'uv'; return uv; }
  geom.setAttribute(name, r.geom.attributes.uv);
  ud.paintUvName = name;
  return geom.attributes[name];
}

/**
 * The geometry's paint layer, made at the first stroke: a transparent canvas the size of the material's texture
 * (1024–4096 px), or 2048 px when it has none.
 */
export function ensureLayer(geom, base, renderer) {
  let L = layerOf(geom);
  if (L) return L;
  layerUv(geom);
  const uvName = geom.userData.paintUvName || 'uv';
  let S = 2048;
  for (const m of [base].flat()) { const img = m?.map?.image; if (img?.width > 0) S = Math.min(4096, Math.max(1024, 2 ** Math.ceil(Math.log2(Math.max(img.width, img.height))))); }
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = true; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = renderer?.capabilities.getMaxAnisotropy() || 1;
  tex.name = 'paint';
  tex.userData.paintCtx = ctx;
  tex.userData.paintLayer = true;
  tex.channel = uvName === 'uv' ? 0 : +uvName.slice(2); // (its own coordinates: layerUv)
  const mat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, depthWrite: false, roughness: 0.8, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.FrontSide,
  });
  mat.name = 'paint layer';
  L = geom.userData.paintLayer = { tex, ctx, mat, uvName };
  layers++;
  return L;
}

/** A see-through copy of the mesh carrying its paint (not picked, not saved, not in Layers). */
function addOverlay(mesh) {
  const L = layerOf(mesh.geometry);
  const ov = new THREE.Mesh(mesh.geometry, L.mat);
  ov.name = 'paint';
  Object.assign(ov.userData, { lookPart: true, noCollide: true, paintOverlay: true });
  ov.raycast = () => {};
  ov.renderOrder = (mesh.renderOrder || 0) + 1;
  mesh.add(ov);
  overlays.add(ov);
}

/** Every frame: the overlays follow their mesh's geometry; now and then, meshes with paint get one. */
export function initPaintLayers(app) {
  let pending = null;
  const scan = () => {
    let added = 0;
    app.viewer.scene.traverse((o) => { // (the whole scene: a Symmetry's mirrored copies are not layers of the model)
      if (!o.isMesh || o.userData.lookPart || !layerOf(o.geometry)) return;
      if (!o.children.some((c) => c.userData.paintOverlay)) { addOverlay(o); added++; }
    });
    return added;
  };
  app.viewer.onUpdate(() => {
    if (!layers) return;
    // five times a second: meshes that now show a painted geometry (a new mirrored copy, a duplicate) get their overlay
    if (!pending) pending = setTimeout(() => { pending = null; scan(); }, 200);
    for (const ov of overlays) {
      const m = ov.parent;
      if (!m) { overlays.delete(ov); continue; }
      const L = layerOf(m.geometry);
      ov.visible = !!L && m.material?.visible !== false;
      if (!L) continue;
      if (ov.geometry !== m.geometry) ov.geometry = m.geometry;
      if (ov.material !== L.mat) ov.material = L.mat;
      const side = [m.material].flat()[0]?.side ?? THREE.FrontSide; // (seen from the same side as the object: a room seen from inside)
      if (L.mat.side !== side) { L.mat.side = side; L.mat.needsUpdate = true; }
    }
  });
  return { scan };
}

/** Has the layer any paint (a pixel that isn't clear)? Checked on a small copy. */
function painted(L) {
  if (!L.tex.userData.painted) return false;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(L.ctx.canvas, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data;
  for (let i = 3; i < d.length; i += 4) if (d[i]) return true;
  return false;
}

/** One material with the paint baked into its texture (its texture, or its colour, under the layer). */
function bakeOne(m, L, geom) {
  if (!m || !('map' in m)) return m;
  if (L.uvName !== 'uv' && m.map) { // the paint has coordinates of its own: the texture is laid into that layout first
    const map = m.map;
    if (map.isCompressedTexture || map.isDataTexture || !(map.image?.width > 0) || (map.channel || 0) !== 0) return m;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', geom.attributes.position); lg.setAttribute('uv', geom.attributes[L.uvName]);
    if (geom.index) lg.setIndex(geom.index);
    const cv = bakeInto(lg, geom.attributes.uv, map, L.ctx.canvas.width);
    cv.getContext('2d').drawImage(L.ctx.canvas, 0, 0, cv.width, cv.height);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace; t.flipY = true;
    t.name = `${m.name || 'material'}-painted`;
    const c = m.clone();
    c.map = t;
    return c;
  }
  const W = L.ctx.canvas.width, H = L.ctx.canvas.height;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const map = m.map, img = map?.image;
  if (map) {
    if (map.isCompressedTexture || map.isDataTexture || !(img?.width > 0)) return m; // (unreadable: left as it is)
    if (map.matrixAutoUpdate) map.updateMatrix();
    const e = map.matrix.elements;
    const plain = e[0] === 1 && e[4] === 1 && e[1] === 0 && e[3] === 0 && e[6] === 0 && e[7] === 0 && map.flipY && (map.channel || 0) === 0;
    if (plain) g.drawImage(img, 0, 0, W, H);
    else { // tiled / moved / turned: each texel looks its colour up through the texture's transform
      const bw = img.width, bh = img.height, bc = document.createElement('canvas');
      bc.width = bw; bc.height = bh;
      const bg = bc.getContext('2d', { willReadFrequently: true });
      bg.drawImage(img, 0, 0);
      const src = bg.getImageData(0, 0, bw, bh).data, out = g.createImageData(W, H), D = out.data;
      const wrap = (v, mode) => (mode === THREE.ClampToEdgeWrapping ? Math.min(1 - 1e-6, Math.max(0, v)) : v - Math.floor(v));
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const u0 = (x + 0.5) / W, v0 = 1 - (y + 0.5) / H;
        const u = wrap(e[0] * u0 + e[3] * v0 + e[6], map.wrapS), v = wrap(e[1] * u0 + e[4] * v0 + e[7], map.wrapT);
        const X = Math.floor(u * bw), Y = Math.floor((map.flipY ? 1 - v : v) * bh) % bh, s = (Y * bw + X) * 4, o = (y * W + x) * 4;
        D[o] = src[s]; D[o + 1] = src[s + 1]; D[o + 2] = src[s + 2]; D[o + 3] = 255;
      }
      g.putImageData(out, 0, 0);
    }
  } else {
    g.fillStyle = `#${(m.color || new THREE.Color(1, 1, 1)).getHexString(THREE.SRGBColorSpace)}`;
    g.fillRect(0, 0, W, H);
  }
  g.drawImage(L.ctx.canvas, 0, 0, W, H);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = true; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.name = `${m.name || 'material'}-painted`;
  const c = m.clone();
  c.map = t;
  if (!map && c.color) c.color.set(0xffffff); // (the colour is in the texture now)
  return c;
}

/** For Save: the material(s) to write for a mesh — with its paint baked in when it has any. */
export function bakePaint(geom, material) {
  const L = layerOf(geom);
  if (!L || !painted(L)) return material;
  const done = new Map();
  const one = (m) => { if (!done.has(m)) done.set(m, bakeOne(m, L, geom)); return done.get(m); };
  return Array.isArray(material) ? material.map(one) : one(material);
}

/** For Save: the geometry to write — when the baked paint uses coordinates of its own, those become its texture coordinates. */
export function paintUvGeometry(src, out) {
  const L = layerOf(src);
  if (!L || L.uvName === 'uv' || !painted(L) || !out.attributes[L.uvName]) return out;
  const g = out.clone();
  g.setAttribute('uv', g.attributes[L.uvName]);
  g.deleteAttribute(L.uvName);
  return g;
}

/** Has this geometry's paint layer any paint? */
export function hasPaint(geom) { const L = layerOf(geom); return !!L && painted(L); }

/** A small picture of a geometry's paint (over a checkerboard) for the Material section's Paint row. */
export function paintThumb(geom) {
  const L = layerOf(geom);
  if (!L) return null;
  const c = Object.assign(document.createElement('canvas'), { width: 48, height: 48 }), g = c.getContext('2d');
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) { g.fillStyle = (x + y) % 2 ? '#9aa0a8' : '#c9ccd1'; g.fillRect(x * 8, y * 8, 8, 8); }
  g.drawImage(L.ctx.canvas, 0, 0, 48, 48);
  return c.toDataURL();
}

/** Clear the paint of these geometries (the texture under it was never changed). Returns the undo (→ redo → undo …). */
export function clearPaint(geoms) {
  const saved = geoms.map((g) => layerOf(g)).filter(Boolean).map((L) => ({ L, data: L.ctx.getImageData(0, 0, L.ctx.canvas.width, L.ctx.canvas.height) }));
  const clear = () => { for (const { L } of saved) { L.ctx.clearRect(0, 0, L.ctx.canvas.width, L.ctx.canvas.height); L.tex.needsUpdate = true; } };
  const put = () => { for (const { L, data } of saved) { L.ctx.putImageData(data, 0, 0); L.tex.needsUpdate = true; } };
  clear();
  const undo = () => { put(); return () => { clear(); return undo; }; };
  return undo;
}
