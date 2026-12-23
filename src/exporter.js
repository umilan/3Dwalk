// Save an edited model back to a file: the same format it came from where the browser can write it
// (glb, gltf, obj, stl, ply, usdz), else glb. Saved: what is visible (hidden / deleted layers are left
// out), replaced textures and plain looks (solid, unlit, clay, UV, vertex colours); measurements and
// the app's helpers are not part of the file. The model keeps the file's own units and axes.
//
// Big models: the Save dialog opens first (while the click still counts as the user's), then the file
// is built in pieces with a % progress and can be cancelled; the pieces go to the file as they come
// (no single giant string or buffer: that is what failed with "Invalid string length").
import * as THREE from 'three';
import { quadInfo, quadOfTriangle } from './primitives.js';
import { compactGeometry } from './simplify.js';
import { mirroredCopiesOf } from './objsym.js';
import { boolResultOf } from './boollive.js';
import { bakePaint, paintUvGeometry } from './paintlayer.js';

/** Format written for a loaded format (missing = can't write it here: glb instead). */
const WRITES = { glb: 'glb', gltf: 'gltf', obj: 'obj', stl: 'stl', ply: 'ply', usdz: 'usdz', usda: 'usdz', usdc: 'usdz', usd: 'usdz' };
const MIME = { glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'text/plain', stl: 'model/stl', ply: 'application/octet-stream', usdz: 'model/vnd.usdz+zip' };
const GLTF_EMBED_MAX = 64 * 1024 * 1024; // .gltf embeds its data as text: above this, save .glb

/** { ext, note } — the format a model loaded as `fmt` is saved as. */
export function saveFormat(fmt, bytes = 0) {
  let ext = WRITES[fmt] || 'glb';
  let note = '';
  if (!WRITES[fmt]) note = `.${fmt} can't be written in the browser — saved as .glb`;
  else if (ext !== fmt) note = `.${fmt} is saved as .${ext} (the packaged USD format)`;
  else if (ext === 'gltf' && bytes > GLTF_EMBED_MAX) { ext = 'glb'; note = 'too big for a single .gltf text file — saved as .glb (the same glTF, binary)'; }
  else if (ext === 'obj') note = 'OBJ keeps geometry only (no materials or textures)';
  else if (ext === 'stl') note = 'STL keeps geometry only (no colours or textures)';
  return { ext, note };
}

/** Bytes of geometry in what would be saved (for the plan and the progress). */
function geometryBytes(root) {
  let n = 0;
  const seen = new Set();
  root.traverse((o) => {
    const g = o.geometry;
    if (!g || seen.has(g)) return;
    seen.add(g);
    for (const a of Object.values(g.attributes)) n += a.array.byteLength;
    if (g.index) n += g.index.array.byteLength;
  });
  return n;
}

// a look's material that a file can carry (the rest — matcap, x-ray, toon… — saves the file's material)
const plain = (m) => m && (m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isPointsMaterial || m.isLineBasicMaterial) && !m.wireframe;

// mesh edit greys the other objects with temporary copies: save their real material
const undim = (m) => m?.userData?.dimOf ?? m;

function materialFor(o) {
  const shown = Array.isArray(o.material) ? o.material.map(undim) : undim(o.material), orig = o.userData.origMaterial ?? shown;
  const ok = Array.isArray(shown) ? shown.every(plain) : plain(shown);
  return ok ? shown : orig;
}

/** USDZ wants MeshStandardMaterial: keep colour, texture, opacity. */
function toStandard(m) {
  if (Array.isArray(m)) return m.map(toStandard);
  if (!m || m.isMeshStandardMaterial) return m;
  return new THREE.MeshStandardMaterial({
    name: m.name, color: m.color ? m.color.clone() : 0xffffff, map: m.map || null, transparent: m.transparent,
    opacity: m.opacity ?? 1, side: m.side, vertexColors: !!m.vertexColors, roughness: 0.8, metalness: 0,
  });
}

/** A copy of the model to write: only visible layers, without the app's own parts. */
function exportCopy(entry, ext) {
  const named = new Map(); // material + own name → its renamed copy (shared, like the original)
  const rename = (m, name) => {
    if (!name || !m || m.name === name) return m;
    const k = `${m.uuid}|${name}`;
    if (!named.has(k)) { const c = m.clone(); c.name = name; named.set(k, c); }
    return named.get(k);
  };
  const skip = (o) => !o.visible || o.userData.measure || o.userData.measurePart || o.userData.lookPart;
  const copy = (o) => {
    if (o.userData.symPlane) return mirrorMarker(o, ext);
    const ud = o.userData;
    if (ud.symLink || ud.symOp || ud.symDim || ud.symPart) { o.userData = { ...ud }; for (const k of ['symLink', 'symOp', 'symDim', 'symPart', 'src']) delete o.userData[k]; } // (links to other layers: not for the file)
    const c = o.clone(false);
    o.userData = ud;
    if (ud.symLink) c.userData.symmetry = `mirror of ${ud.symLink.src.name || 'a layer'}`;
    if (ud.symPart && ext === 'obj' && !/ mirrored$/.test(c.name)) c.name = `${c.name || 'Layer'} mirrored`; // (OBJ has no groups: each part says it)
    if (ud.symPart && o.parent?.userData.mirrorRoot) c.userData.symmetry = `mirror of ${ud.src?.name || 'a layer'}`;
    if (o.children.some((k) => k.userData.symPlane)) c.userData.symmetry = 'group';
    if (o.isMesh || o.isPoints || o.isLine) {
      c.material = materialFor(o);
      if (o.isMesh) c.material = bakePaint(o.geometry, c.material); // the paint layer, into the written texture
      if (o.isMesh) c.geometry = paintUvGeometry(o.geometry, compactGeometry(o.geometry)); // simplified: drop the vertices no triangle uses (painted on its own coordinates: those)
      if (ext === 'usdz' && o.isMesh) c.material = toStandard(c.material);
      if (o.userData.matName && !Array.isArray(c.material)) c.material = rename(c.material, o.userData.matName); // renamed in the Materials tab
      delete c.userData.matName;
      delete c.userData.origMaterial; delete c.userData.look;
    }
    if (ud.boolLive) { // a live Boolean: its result (not its objects)
      delete c.userData.boolLive;
      const r = boolResultOf(o);
      if (r) { const k = new THREE.Mesh(r.geometry, r.material); k.name = o.name || 'Boolean'; const kc = copy(k); if (kc) c.add(kc); }
      return c;
    }
    for (const k of o.children) if (!skip(k)) { const kc = copy(k); if (kc) c.add(kc); }
    // a Symmetry group: its mirrored copies too (made by the mirror, not layers of the model), after the plane
    if (o.children.some((k) => k.userData.symPlane)) {
      o.updateWorldMatrix(true, false);
      const inv = o.matrixWorld.clone().invert();
      for (const m of mirroredCopiesOf(o)) {
        if (!m.visible) continue;
        m.updateWorldMatrix(true, false);
        const kc = copy(m);
        new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld).decompose(kc.position, kc.quaternion, kc.scale);
        kc.matrixAutoUpdate = true;
        c.add(kc);
      }
    }
    return c;
  };
  const root = copy(entry.inner);
  root.visible = true;
  root.updateMatrixWorld(true);
  // a mirrored layer (negative scale): OBJ / STL / PLY write world positions, so turn its triangles round to keep
  // them facing out (glTF / USD keep the mirror in the node and turn them themselves)
  if (ext === 'obj' || ext === 'stl' || ext === 'ply') root.traverse((o) => { if (o.isMesh && o.matrixWorld.determinant() < 0) o.geometry = flipWinding(o.geometry); });
  return root;
}

/**
 * The Symmetry group's mirror plane / point, written so the symmetry can be rebuilt from the names: a "Mirror plane"
 * (its normal: local Z) or "Mirror point" next to "Symmetry"'s original and "… mirrored" copy. Nothing to see: an
 * empty node in glTF / USD, a few loose points (the plane's corners, or its middle) in OBJ; left out of STL / PLY.
 */
function mirrorMarker(o, ext) {
  if (ext === 'stl' || ext === 'ply') return null;
  const sp = o.userData.symPlane, h = (sp.size || 1) / 2;
  let c;
  if (ext === 'obj') {
    const pts = sp.kind === 'point' ? [0, 0, 0] : [-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0];
    c = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)), new THREE.PointsMaterial());
  } else c = new THREE.Object3D();
  c.name = o.name;
  c.position.copy(o.position); c.quaternion.copy(o.quaternion); c.scale.copy(o.scale);
  c.userData = { symmetry: sp.kind === 'point' ? 'mirror point' : 'mirror plane (normal: local Z)', size: sp.size };
  return c;
}

/** A copy of a geometry with every triangle (and quad / n-gon) turned round. */
function flipWinding(g) {
  const f = g.clone();
  f.userData = { ...g.userData }; // (not shared with the shown one)
  if (!f.index) { const n = f.attributes.position.count, I = new Uint32Array(n); for (let i = 0; i < n; i++) I[i] = i; f.setIndex(new THREE.BufferAttribute(I, 1)); }
  const I = f.index.array.slice();
  for (let i = 0; i + 2 < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
  f.setIndex(new THREE.BufferAttribute(I, 1));
  const q = g.userData?.quads, ng = g.userData?.ngons;
  if (q) { const r = Array.from(q); for (let i = 0; i + 3 < r.length; i += 4) { const t = r[i + 1]; r[i + 1] = r[i + 3]; r[i + 3] = t; } f.userData.quads = r; }
  if (ng) { const r = Array.from(ng); for (let i = 0; i < r.length;) { const n = r[i]; if (!(n >= 3)) break; const seg = r.slice(i + 2, i + 1 + n).reverse(); r.splice(i + 2, n - 1, ...seg); i += n + 1; } f.userData.ngons = r; }
  return f;
}

// ------------------------------------------------------------------ writing in pieces

const cancelled = () => Object.assign(new Error('Cancelled'), { name: 'AbortError' });

/** Where the pieces go: the file chosen in the Save dialog, or (no dialog) a list for one download. */
class Sink {
  constructor(writable) { this.w = writable; this.parts = []; this.buf = []; this.bufBytes = 0; this.bytes = 0; }
  async put(chunk) { // string, Uint8Array, ArrayBuffer, DataView or Blob
    const n = typeof chunk === 'string' ? chunk.length : chunk.byteLength ?? chunk.size ?? 0;
    this.bytes += n;
    if (!this.w) { this.parts.push(chunk); return; }
    this.buf.push(chunk); this.bufBytes += n;
    if (this.bufBytes > 8 * 1024 * 1024) await this.flush();
  }
  async flush() {
    if (!this.w || !this.buf.length) return;
    const b = new Blob(this.buf); this.buf = []; this.bufBytes = 0;
    await this.w.write(b);
  }
}

/** A job: the progress callback, the cancel flag, and a breather for the page now and then. */
class Job {
  constructor(onProgress) { this.onProgress = onProgress; this.cancel = false; this.last = 0; }
  async step(frac, text) {
    if (this.cancel) throw cancelled();
    const now = performance.now();
    if (now - this.last < 60) return; // let the page draw ~15× a second
    this.last = now;
    this.onProgress?.(frac, text);
    await new Promise((r) => setTimeout(r, 0));
    if (this.cancel) throw cancelled();
  }
}

const num = (v) => (Number.isFinite(v) ? +v.toPrecision(7) : 0);
const STEP = 20000; // vertices / faces per piece

/** OBJ, written mesh by mesh in pieces (the stock exporter builds one giant string). */
async function writeOBJ(root, sink, job, total) {
  let done = 0, vOff = 1, tOff = 1, nOff = 1;
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  const objs = [];
  root.traverse((o) => { if ((o.isMesh || o.isLine || o.isPoints) && o.geometry?.attributes.position) objs.push(o); });
  await sink.put('# saved by FreeDee\n');
  for (const o of objs) {
    const g = o.geometry, pos = g.attributes.position, nor = o.isMesh ? g.attributes.normal : null, uv = o.isMesh ? g.attributes.uv : null;
    const m = o.matrixWorld;
    nm.getNormalMatrix(m);
    await sink.put(`o ${(o.name || 'object').replace(/\s+/g, '_')}\n`);
    // a parametric shape (Add): each point, UV and normal written once and shared by the faces (welded, also for
    // its hard edges); other meshes keep one of each per vertex, as they are
    let vMap = null, tMap = null, nMap = null, nV = pos.count, nT = uv ? uv.count : 0, nN = nor ? nor.count : 0;
    if (o.isMesh && o.userData.prim) {
      const uniq = (count, line) => {
        const seen = new Map(), map = new Int32Array(count);
        let t = '';
        for (let i = 0; i < count; i++) {
          const l = line(i);
          let j = seen.get(l);
          if (j === undefined) { j = seen.size; seen.set(l, j); t += l; }
          map[i] = j;
        }
        return { map, t, n: seen.size };
      };
      const V = uniq(pos.count, (i) => { v.fromBufferAttribute(pos, i).applyMatrix4(m); return `v ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`; });
      const T = uv ? uniq(uv.count, (i) => `vt ${num(uv.getX(i))} ${num(uv.getY(i))}\n`) : null;
      const N = nor ? uniq(nor.count, (i) => { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); return `vn ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`; }) : null;
      await sink.put(V.t + (T ? T.t : '') + (N ? N.t : ''));
      vMap = V.map; nV = V.n;
      if (T) { tMap = T.map; nT = T.n; }
      if (N) { nMap = N.map; nN = N.n; }
      done += pos.count * 12;
    } else for (let s = 0; s < pos.count; s += STEP) {
      const e = Math.min(pos.count, s + STEP);
      let t = '';
      for (let i = s; i < e; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m); t += `v ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`; }
      if (uv) for (let i = s; i < e; i++) t += `vt ${num(uv.getX(i))} ${num(uv.getY(i))}\n`;
      if (nor) for (let i = s; i < e; i++) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); t += `vn ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`; }
      await sink.put(t);
      done += (e - s) * 12;
      await job.step(done / total);
    }
    const idx = g.index;
    const count = idx ? idx.count : pos.count;
    const at = (i) => (idx ? idx.getX(i) : i);
    const vi = (a) => (vMap ? vMap[a] : a) + vOff, ti = (a) => (tMap ? tMap[a] : a) + tOff, ni = (a) => (nMap ? nMap[a] : a) + nOff;
    const refV = (a) => (uv || nor ? `${vi(a)}/${uv ? ti(a) : ''}${nor ? `/${ni(a)}` : ''}` : `${vi(a)}`);
    const ref = (i) => refV(at(i));
    const qi = o.isMesh && idx ? quadInfo(g) : null; // a parametric shape's quads stay quads
    if (o.isMesh) {
      for (let s = 0; s < count; s += STEP * 3) {
        const e = Math.min(count, s + STEP * 3);
        let t = '';
        for (let i = s; i + 2 < e; i += 3) {
          if (qi && quadOfTriangle(qi, at(i), at(i + 1), at(i + 2)) >= 0) continue; // written as a quad below
          t += `f ${ref(i)} ${ref(i + 1)} ${ref(i + 2)}\n`;
        }
        await sink.put(t);
        await job.step(done / total);
      }
      if (qi) for (let s = 0; s < qi.p.length; s += STEP) {
        let t = '';
        for (let i = s; i < Math.min(qi.p.length, s + STEP); i++) t += `f ${qi.p[i].map(refV).join(' ')}\n`;
        await sink.put(t);
      }
    } else if (o.isLine) {
      let t = 'l';
      for (let i = 0; i < count; i++) t += ` ${at(i) + vOff}`;
      await sink.put(t + '\n');
    } else {
      for (let s = 0; s < pos.count; s += STEP * 5) {
        let t = 'p';
        for (let i = s; i < Math.min(pos.count, s + STEP * 5); i++) t += ` ${i + vOff}`;
        await sink.put(t + '\n');
      }
    }
    if (idx) done += idx.array.byteLength;
    vOff += nV; tOff += nT; nOff += nN;
  }
}

/** USDZ: every mesh's geometry file built in pieces first (with progress), then the stock exporter packs it. */
async function writeUSDZ(root, sink, job, total) {
  const mod = await import('three/addons/exporters/USDZExporter.js');
  const enc = new TextEncoder();
  const files = new Map();
  let done = 0;
  const geos = [];
  root.traverse((o) => { if (o.isMesh && o.geometry?.attributes.position && !geos.includes(o.geometry)) geos.push(o.geometry); });
  for (const g of geos) {
    const parts = [];
    const put = (s) => parts.push(enc.encode(s));
    const a = g.attributes, n = a.position.count, idx = g.index, count = idx ? idx.count : n;
    put(`${mod.buildHeader()}\ndef "Geometry"\n{\n\tdef Mesh "Geometry"\n\t{\n`);
    // faceVertexCounts: all triangles
    put('\t\tint[] faceVertexCounts = [');
    for (let s = 0; s < count / 3; s += STEP * 5) { const k = Math.min(count / 3, s + STEP * 5) - s; put((s ? ', ' : '') + Array(k).fill(3).join(', ')); await job.step(done / total); }
    put(']\n\t\tint[] faceVertexIndices = [');
    for (let s = 0; s < count; s += STEP * 5) {
      const e = Math.min(count, s + STEP * 5); let t = '';
      for (let i = s; i < e; i++) t += (i ? ', ' : '') + (idx ? idx.getX(i) : i);
      put(t); await job.step(done / total);
    }
    put(']\n');
    const vec = async (attr, head, two = false, flipV = false) => {
      put(head);
      for (let s = 0; s < attr.count; s += STEP) {
        const e = Math.min(attr.count, s + STEP); let t = '';
        for (let i = s; i < e; i++) {
          t += (i ? ', ' : '') + (two ? `(${num(attr.getX(i))}, ${num(flipV ? 1 - attr.getY(i) : attr.getY(i))})` : `(${num(attr.getX(i))}, ${num(attr.getY(i))}, ${num(attr.getZ(i))})`);
        }
        put(t);
        done += (e - s) * attr.itemSize * 4;
        await job.step(done / total);
      }
    };
    if (a.normal) { await vec(a.normal, '\t\tnormal3f[] normals = ['); put('] (\n\t\t\tinterpolation = "vertex"\n\t\t)\n'); }
    await vec(a.position, '\t\tpoint3f[] points = ['); put(']\n');
    for (let i = 0; i < 4; i++) {
      const id = i > 0 ? i : '', uv = a['uv' + id];
      // the stock exporter writes 1 - v (USD's texture origin is bottom left)
      if (uv) { await vec(uv, `\t\ttexCoord2f[] primvars:st${id} = [`, true, true); put('] (\n\t\t\tinterpolation = "vertex"\n\t\t)\n'); }
    }
    if (a.color) { await vec(a.color, '\t\tcolor3f[] primvars:displayColor = ['); put('] (\n\t\t\tinterpolation = "vertex"\n\t\t)\n'); }
    put('\t\tuniform token subdivisionScheme = "none"\n\t}\n}\n');
    let size = 0;
    for (const p of parts) size += p.length;
    const bytes = new Uint8Array(size);
    let off = 0;
    for (const p of parts) { bytes.set(p, off); off += p.length; }
    files.set(g, bytes);
    if (idx) done += idx.array.byteLength;
  }
  job.onProgress?.(0.97, 'Packing USDZ…');
  await new Promise((r) => setTimeout(r, 30));
  if (job.cancel) throw cancelled();
  const out = await new mod.USDZExporter().parseAsync(root, { geometryFiles: files });
  await putBuffer(out, sink, job, 0.97);
}

/** A finished buffer to the file in pieces (progress from `from` to 1). */
async function putBuffer(buf, sink, job, from) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf.buffer ?? buf, buf.byteOffset ?? 0, buf.byteLength);
  const CH = 16 * 1024 * 1024;
  for (let s = 0; s < u8.length; s += CH) {
    await sink.put(u8.subarray(s, Math.min(u8.length, s + CH)));
    await job.step(from + (1 - from) * Math.min(1, (s + CH) / u8.length), 'Writing the file…');
  }
}

async function write(root, ext, clips, sink, job, total) {
  switch (ext) {
    case 'glb': case 'gltf': {
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
      // the model's top layers as the file's scene (no extra unnamed level), unless the root itself is moved
      const plainRoot = root.matrix.equals(new THREE.Matrix4()) && root.children.length;
      const input = plainRoot ? root.children : root;
      job.onProgress?.(null, `Building ${ext.toUpperCase()}… (no % for this step)`);
      await new Promise((r) => setTimeout(r, 30));
      const run = (animations) => new GLTFExporter().parseAsync(input, { binary: ext === 'glb', animations, onlyVisible: false }); // (hidden layers are left out already; the mirror marker is an empty node)
      let out;
      try { out = await run(clips || []); } catch (err) { if (!clips?.length || err.name === 'RangeError') throw err; out = await run([]); } // a clip may target a deleted layer
      if (job.cancel) throw cancelled();
      if (ext === 'glb') return putBuffer(out, sink, job, 0.5);
      return sink.put(JSON.stringify(out));
    }
    case 'obj': return writeOBJ(root, sink, job, total);
    case 'usdz': return writeUSDZ(root, sink, job, total);
    case 'stl': { // binary STL is one buffer of a known size: fine even when big
      const { STLExporter } = await import('three/addons/exporters/STLExporter.js');
      job.onProgress?.(null, 'Building STL…');
      await new Promise((r) => setTimeout(r, 30));
      return putBuffer(new STLExporter().parse(root, { binary: true }), sink, job, 0.5);
    }
    case 'ply': {
      const { PLYExporter } = await import('three/addons/exporters/PLYExporter.js');
      job.onProgress?.(null, 'Building PLY…');
      await new Promise((r) => setTimeout(r, 30));
      return putBuffer(new PLYExporter().parse(root, null, { binary: true }), sink, job, 0.5);
    }
  }
  throw new Error(`Can't write .${ext}`);
}

/** What saving a model would write: { ext, note, name } (cheap: no file is built). */
export function planSave(entry) {
  const fmt = entry.formats?.[0] || 'glb';
  let bytes = 0;
  entry.inner.traverse((o) => { if (o.visible && o.geometry) { for (const a of Object.values(o.geometry.attributes)) bytes += a.array.byteLength; } });
  const { ext, note } = saveFormat(fmt, bytes);
  // never the original's name, so a slip in the dialog does not overwrite it
  const base = (entry.fileName || entry.name || 'model').replace(/\.[^./]+$/, '').replace(/-edited(-\d+)?$/, '');
  return { ext, note, name: `${base}-edited.${ext}` };
}

/**
 * Ask where to save — call straight from the click (the browser only opens the dialog then).
 * Returns a writable file, null when the browser has no Save dialog (download instead), or false (cancelled).
 */
export async function chooseFile(name, ext) {
  if (!window.showSaveFilePicker) return null;
  try {
    const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: `.${ext} file`, accept: { [MIME[ext]]: [`.${ext}`] } }] });
    return { handle: h, writable: await h.createWritable() };
  } catch (err) {
    if (err?.name === 'AbortError') return false;
    console.warn('Save dialog failed, downloading instead', err);
    return null;
  }
}

/**
 * Build and write the file. target: from chooseFile (or null = download). onProgress(frac|null, text).
 * Returns { job, done: Promise<{bytes}> } — job.cancel = true stops it (the chosen file is left untouched).
 */
export function saveEntry(entry, plan, target, onProgress) {
  const job = new Job(onProgress);
  const done = (async () => {
    const root = exportCopy(entry, plan.ext);
    const total = Math.max(1, geometryBytes(root));
    const sink = new Sink(target?.writable || null);
    try {
      await write(root, plan.ext, entry.clips, sink, job, total);
      if (job.cancel) throw cancelled();
      await sink.flush();
      if (target?.writable) await target.writable.close();
      else download(new Blob(sink.parts, { type: MIME[plan.ext] }), plan.name);
      return { bytes: sink.bytes };
    } catch (err) {
      try { await target?.writable?.abort(); } catch { /* already closed */ }
      throw err;
    }
  })();
  return { job, done };
}

/** The formats Save as… offers: [ext, label, what it keeps]. */
export const SAVE_FORMATS = [
  ['glb', 'GLB', 'glTF in one binary file — geometry, materials, textures, animation (recommended)'],
  ['gltf', 'glTF', 'glTF as text, data embedded'],
  ['usdz', 'USDZ', 'packaged USD — Apple Quick Look / AR, Reality Composer'],
  ['obj', 'OBJ', 'geometry only (no materials or textures)'],
  ['stl', 'STL', 'geometry only — for 3D printing'],
  ['ply', 'PLY', 'geometry, vertex colours, points'],
];

/** The whole scene as one file: every visible model where it stands, in metres, Y up (glTF's own frame). */
export function planScene(entries, ext) {
  const base = entries.length === 1 ? (entries[0].fileName || entries[0].name || 'scene').replace(/\.[^./]+$/, '').replace(/-edited(-\d+)?$/, '') : 'scene';
  const { note } = saveFormat(ext);
  return { ext, note: ext === 'obj' || ext === 'stl' ? note : '', name: `${base}-edited.${ext}`, scene: true };
}

/** Like saveEntry, for the whole scene (planScene). */
export function saveScene(entries, plan, target, onProgress) {
  const job = new Job(onProgress);
  const done = (async () => {
    const root = new THREE.Group();
    root.name = 'Scene';
    for (const e of entries) {
      if (!e.wrapper.visible) continue;
      const c = exportCopy(e, plan.ext);
      e.inner.updateWorldMatrix(true, false);
      e.inner.matrixWorld.decompose(c.position, c.quaternion, c.scale); // placement, unit scale and up axis
      c.name = e.name || c.name;
      root.add(c);
    }
    root.updateMatrixWorld(true);
    const total = Math.max(1, geometryBytes(root));
    const sink = new Sink(target?.writable || null);
    try {
      const clips = entries.length === 1 ? entries[0].clips : null;
      await write(root, plan.ext, clips, sink, job, total);
      if (job.cancel) throw cancelled();
      await sink.flush();
      if (target?.writable) await target.writable.close();
      else download(new Blob(sink.parts, { type: MIME[plan.ext] }), plan.name);
      return { bytes: sink.bytes };
    } catch (err) {
      try { await target?.writable?.abort(); } catch { /* already closed */ }
      throw err;
    }
  })();
  return { job, done };
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
