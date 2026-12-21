// File gathering (drag & drop, folders, ZIP) and format dispatch.
import * as THREE from 'three';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { parseLAS, parseXYZ, finishPoints, fixSplatColors } from './pointclouds.js';
import { settings } from './settings.js';

const LIBS = new URL('../vendor/three/addons/libs/', import.meta.url).href;

/** Main (loadable) formats, in priority order. Everything else is treated as a resource (textures, .bin, .mtl…). */
export const MODEL_EXTS = ['gltf', 'glb', 'usdz', 'usda', 'usdc', 'usd', 'fbx', 'obj', 'dae', '3mf', 'stl', 'ply',
  'pcd', 'xyz', 'pts', 'csv', 'txt', 'asc', 'las', 'laz', '3ds', 'wrl', 'vrml', 'amf', 'vtk', 'vtp', 'kmz'];
const POINT_TEXT_EXTS = ['xyz', 'pts', 'csv', 'txt', 'asc'];
/** Images dropped on their own (no model with them) open as flat plates; beside a model they are its textures. */
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'];

/** An image as a 2D plate: standing upright, its real proportions, the longer side 1 m, seen from both sides. */
async function imagePlate(name, buffer) {
  const blob = new Blob([buffer]);
  const bmp = await createImageBitmap(blob);
  const cv = document.createElement('canvas'); // a canvas: painting and saving work on it like on any texture
  const max = 4096, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close?.();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.name = basename(name);
  const aspect = cv.width / cv.height, w = aspect >= 1 ? 1 : aspect, h = aspect >= 1 ? 1 / aspect : 1;
  const geom = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0); // standing on its bottom edge
  const alpha = /\.(png|webp|gif|avif)$/i.test(name);
  const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9, metalness: 0, transparent: alpha, alphaTest: alpha ? 0.01 : 0, name: basename(name).replace(/\.[^.]+$/, '') });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = basename(name);
  mesh.userData.imagePlate = true;
  return { object: mesh, meta: { upAxis: 'Y', unitHint: 'm' } };
}

export const ext = (name) => {
  const m = /\.([^./\\]+)$/.exec(name.split(/[?#]/)[0]);
  return m ? m[1].toLowerCase() : '';
};
const basename = (p) => p.split(/[\\/]/).pop();
const dirname = (p) => { const i = p.replace(/\\/g, '/').lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i + 1); };
const normPath = (p) => {
  const out = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return out.join('/').toLowerCase();
};

// ---------------------------------------------------------------------------
// Gathering dropped files
// ---------------------------------------------------------------------------

/** Turn a DataTransfer (drop event) into [{path, file}], walking folders. */
export async function filesFromDataTransfer(dt) {
  const items = [...(dt.items || [])].filter((i) => i.kind === 'file');
  const entries = items.map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
  if (entries.length && entries.every(Boolean)) {
    const out = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        out.push({ path: prefix + entry.name, file });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do {
          batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          for (const e of batch) await walk(e, prefix + entry.name + '/');
        } while (batch.length);
      }
    };
    for (const e of entries) await walk(e, '');
    return out;
  }
  return [...(dt.files || [])].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}

export function filesFromInput(fileList) {
  return [...fileList].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}

/** Expand ZIP archives into virtual files. */
async function expandZips(files) {
  const out = [];
  for (const f of files) {
    if (ext(f.path) === 'zip') {
      const data = unzipSync(new Uint8Array(await f.file.arrayBuffer()));
      const prefix = dirname(f.path);
      for (const [name, bytes] of Object.entries(data)) {
        if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
        out.push({ path: prefix + name, file: new Blob([bytes]), zipName: f.path });
      }
    } else out.push(f);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Resource resolution
// ---------------------------------------------------------------------------

class LocalFileSet {
  constructor(files) {
    this.files = files;
    this.byPath = new Map();
    this.byBase = new Map();
    this.urls = [];
    for (const f of files) {
      this.byPath.set(normPath(f.path), f);
      const b = basename(f.path).toLowerCase();
      if (!this.byBase.has(b)) this.byBase.set(b, f);
    }
  }
  urlFor(f) {
    if (!f.url) { f.url = URL.createObjectURL(f.file); this.urls.push(f.url); }
    return f.url;
  }
  /** Find a file referenced as `ref` from a file located in `fromDir`. */
  find(ref, fromDir = '') {
    let r = ref;
    try { r = decodeURIComponent(ref); } catch { /* keep raw */ }
    r = r.split(/[?#]/)[0].replace(/^file:\/\/\/?/i, '');
    return this.byPath.get(normPath(fromDir + r))
      || this.byPath.get(normPath(r))
      || [...this.byPath.entries()].find(([p]) => p.endsWith('/' + normPath(r)))?.[1]
      || this.byBase.get(basename(r).toLowerCase());
  }
  makeManager(fromDir) {
    const mgr = new THREE.LoadingManager();
    mgr.setURLModifier((url) => {
      if (/^(blob:|data:)/.test(url)) return url;
      const f = this.find(url, fromDir);
      if (f) return this.urlFor(f);
      if (/^https?:/i.test(url)) return url;
      console.warn('FreeDee: missing resource', url);
      return url;
    });
    return mgr;
  }
  dispose() { this.urls.forEach((u) => URL.revokeObjectURL(u)); }
}

// ---------------------------------------------------------------------------
// Loader instances (created lazily)
// ---------------------------------------------------------------------------
let shared = null;
async function sharedDecoders(renderer) {
  if (shared) return shared;
  const [{ DRACOLoader }, { KTX2Loader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/DRACOLoader.js'),
    import('three/addons/loaders/KTX2Loader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const draco = new DRACOLoader().setDecoderPath(LIBS + 'draco/');
  const ktx2 = new KTX2Loader().setTranscoderPath(LIBS + 'basis/').detectSupport(renderer);
  shared = { draco, ktx2, meshopt: MeshoptDecoder };
  return shared;
}

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} while loading ${url}`);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !total) return res.arrayBuffer();
  const reader = res.body.getReader();
  const buf = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > buf.length) { // content-length lied (e.g. compressed transfer)
      const bigger = new Uint8Array(Math.max(buf.length * 2, got + value.length));
      bigger.set(buf.subarray(0, got));
      return finishGrow(reader, bigger, got, value, onProgress);
    }
    buf.set(value, got); got += value.length;
    onProgress?.(got / total);
  }
  return buf.buffer.slice(0, got);
}
async function finishGrow(reader, buf, got, value, onProgress) {
  const chunks = [buf.subarray(0, got), value];
  for (;;) {
    const { done, value: v } = await reader.read();
    if (done) break;
    chunks.push(v);
  }
  onProgress?.(1);
  return new Blob(chunks).arrayBuffer();
}

const textOf = (buf) => new TextDecoder().decode(buf);

/**
 * Unzip + parse a USD file in a worker (src/usd-worker.js), so a huge file does not freeze the page.
 * onProgress is polled while it runs: it throws once the load is cancelled, which stops the worker at once.
 * Resolves null when module workers are not available (the caller then parses on the main thread).
 */
function parseUsdInWorker(buffer, onProgress) {
  let worker;
  try { worker = new Worker(new URL('./usd-worker.js', import.meta.url), { type: 'module' }); } catch { return Promise.resolve(null); }
  return new Promise((resolve, reject) => {
    let frac = null, started = false, timer = 0;
    const end = () => { clearInterval(timer); worker.terminate(); };
    const tick = () => { try { onProgress?.(frac != null && frac < 0.02 ? null : frac); } catch (err) { end(); reject(err); return false; } return true; };
    worker.onerror = (e) => { e.preventDefault?.(); end(); if (started) reject(new Error(e.message || 'USD worker failed')); else resolve(null); };
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'ready') {
        started = true;
        timer = setInterval(tick, 200);
        worker.postMessage({ buffer }, [buffer]);
      } else if (m.type === 'progress') { frac = m.frac; tick(); }
      else if (m.type === 'done') { end(); if (tick()) resolve(m.result); }
      else if (m.type === 'error') { end(); reject(new Error(m.message)); }
    };
  });
}

// ---------------------------------------------------------------------------
// Per-format parse
// ---------------------------------------------------------------------------

/**
 * Parse one model file.
 * @returns {Promise<{object: THREE.Object3D, animations?: THREE.AnimationClip[], meta: object}>}
 */
async function parseModel({ name, buffer, manager, path, renderer, onProgress, findRef }) {
  const e = ext(name);
  const opts = { maxPoints: settings.maxPoints, onProgress };
  if (IMAGE_EXTS.includes(e)) return imagePlate(name, buffer);
  switch (e) {
    case 'gltf': case 'glb': {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const dec = await sharedDecoders(renderer);
      const loader = new GLTFLoader(manager).setDRACOLoader(dec.draco).setKTX2Loader(dec.ktx2).setMeshoptDecoder(dec.meshopt);
      const gltf = await loader.parseAsync(buffer, path);
      const object = gltf.scene || gltf.scenes[0];
      return { object, animations: gltf.animations, meta: { mpu: 1, mpuSource: 'glTF (metres by spec)', mpuConfidence: 'high' } };
    }
    case 'usdz': case 'usda': case 'usdc': case 'usd': {
      const { USDLoader } = await import('three/addons/loaders/USDLoader.js');
      const loader = new USDLoader(manager);
      const parsed = await parseUsdInWorker(buffer, onProgress);
      const object = await new Promise((res, rej) => {
        try {
          if (parsed) loader.composeParsed(parsed, path, res, rej);
          else loader.parse(buffer, path, res, rej); // no module workers: parse here
        } catch (err) { rej(err); }
      });
      fixResetXformStack(object);
      const s = object.scale.x;
      // The loader already applies metersPerUnit / upAxis from the stage.
      return {
        object,
        meta: s !== 1
          ? { mpu: 1, mpuSource: `USD metersPerUnit = ${+s.toPrecision(4)} (converted to metres)`, mpuConfidence: 'high' }
          : { mpu: 1, mpuSource: 'USD stage (metres)', mpuConfidence: 'medium' },
      };
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      const object = new FBXLoader(manager).parse(buffer, path);
      const usf = object.userData.unitScaleFactor;
      const meta = usf
        ? { mpu: usf / 100, mpuSource: `FBX UnitScaleFactor = ${usf} (${usf === 1 ? 'cm' : usf === 100 ? 'm' : usf / 100 + ' m'})`, mpuConfidence: 'high' }
        : { mpu: 0.01, mpuSource: 'FBX default (cm)', mpuConfidence: 'medium' };
      return { object, animations: object.animations, meta };
    }
    case 'obj': {
      const [{ OBJLoader }, { MTLLoader }] = await Promise.all([
        import('three/addons/loaders/OBJLoader.js'), import('three/addons/loaders/MTLLoader.js')]);
      const text = textOf(buffer);
      const loader = new OBJLoader(manager);
      const libs = [...text.matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)].map((m) => m[1]);
      for (const lib of libs) {
        try {
          const mtlText = await findRef(lib);
          if (mtlText == null) continue;
          const mtl = new MTLLoader(manager).parse(mtlText, path);
          mtl.preload();
          loader.setMaterials(mtl);
          break;
        } catch (err) { console.warn('MTL failed', err); }
      }
      return { object: loader.parse(text), meta: {} };
    }
    case 'dae': {
      const { ColladaLoader } = await import('three/addons/loaders/ColladaLoader.js');
      const text = textOf(buffer);
      const res = new ColladaLoader(manager).parse(text, path);
      const unit = /<unit[^>]*meter\s*=\s*"([\d.eE+-]+)"/.exec(text);
      // ColladaLoader applies the unit scale to the scene; account for it.
      const meta = unit
        ? { mpu: 1, mpuSource: `Collada <unit meter="${unit[1]}">`, mpuConfidence: 'high' }
        : {};
      return { object: res.scene, animations: res.scene.animations || res.animations, meta };
    }
    case '3mf': {
      const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
      const object = new ThreeMFLoader(manager).parse(buffer);
      let unit = 'millimeter';
      try {
        const files = unzipSync(new Uint8Array(buffer), { filter: (f) => /\.model$/i.test(f.name) });
        const xml = textOf(Object.values(files)[0] || new Uint8Array());
        unit = /<model[^>]*\sunit\s*=\s*"([a-z]+)"/i.exec(xml)?.[1] || 'millimeter';
      } catch { /* keep default */ }
      const table = { micron: 1e-6, millimeter: 0.001, centimeter: 0.01, inch: 0.0254, foot: 0.3048, meter: 1 };
      return { object, meta: { mpu: table[unit] ?? 0.001, mpuSource: `3MF unit = ${unit}`, mpuConfidence: 'high', upAxis: 'Z' } };
    }
    case 'stl': {
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      const geom = new STLLoader(manager).parse(buffer);
      const mat = new THREE.MeshStandardMaterial({ color: 0xb8bec8, roughness: 0.6, metalness: 0.05, vertexColors: !!geom.hasColors });
      if (!geom.attributes.normal) geom.computeVertexNormals();
      const mesh = new THREE.Mesh(geom, mat); mesh.name = basename(name);
      return { object: mesh, meta: { upAxis: 'Z?', unitHint: 'mm' } };
    }
    case 'ply': {
      const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
      const loader = new PLYLoader(manager);
      loader.setCustomPropertyNameMapping({ fdc: ['f_dc_0', 'f_dc_1', 'f_dc_2'] });
      const geom = loader.parse(buffer);
      if (geom.attributes.fdc && !geom.attributes.color) fixSplatColors(geom); else if (geom.attributes.fdc) geom.deleteAttribute('fdc');
      const isMesh = geom.index && geom.index.count > 0;
      if (isMesh) {
        if (!geom.attributes.normal) geom.computeVertexNormals();
        const mat = new THREE.MeshStandardMaterial({ color: geom.attributes.color ? 0xffffff : 0xb8bec8, vertexColors: !!geom.attributes.color, roughness: 0.8 });
        const mesh = new THREE.Mesh(geom, mat); mesh.name = basename(name);
        return { object: mesh, meta: { upAxis: 'auto' } };
      }
      decimateGeometry(geom, settings.maxPoints);
      return { object: finishPoints(geom, basename(name)), meta: { upAxis: 'auto' } };
    }
    case 'pcd': {
      const { PCDLoader } = await import('three/addons/loaders/PCDLoader.js');
      const pts = new PCDLoader(manager).parse(buffer);
      decimateGeometry(pts.geometry, settings.maxPoints);
      const out = finishPoints(pts.geometry, basename(name));
      return { object: out, meta: { upAxis: 'auto' } };
    }
    case 'las': case 'laz': {
      const { object, meta } = await parseLAS(buffer, basename(name), opts);
      return { object, meta };
    }
    case '3ds': {
      const { TDSLoader } = await import('three/addons/loaders/TDSLoader.js');
      return { object: new TDSLoader(manager).parse(buffer, path), meta: { upAxis: 'Z' } };
    }
    case 'wrl': case 'vrml': {
      const { VRMLLoader } = await import('three/addons/loaders/VRMLLoader.js');
      return { object: new VRMLLoader(manager).parse(textOf(buffer), path), meta: { mpu: 1, mpuSource: 'VRML (metres by spec)', mpuConfidence: 'medium' } };
    }
    case 'amf': {
      const { AMFLoader } = await import('three/addons/loaders/AMFLoader.js');
      return { object: new AMFLoader(manager).parse(buffer), meta: { upAxis: 'Z', unitHint: 'mm' } };
    }
    case 'vtk': case 'vtp': {
      const { VTKLoader } = await import('three/addons/loaders/VTKLoader.js');
      const geom = new VTKLoader(manager).parse(buffer, path);
      if (!geom.attributes.normal) geom.computeVertexNormals();
      const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xb8bec8, vertexColors: !!geom.attributes.color }));
      return { object: mesh, meta: {} };
    }
    case 'kmz': {
      const { KMZLoader } = await import('three/addons/loaders/KMZLoader.js');
      const res = new KMZLoader(manager).parse(buffer);
      return { object: res.scene, meta: { mpu: 1, mpuSource: 'KMZ/Collada', mpuConfidence: 'medium' } };
    }
    default:
      if (POINT_TEXT_EXTS.includes(e)) {
        const { object, meta } = await parseXYZ(buffer, basename(name), opts);
        return { object, meta: { ...meta, upAxis: 'auto' } };
      }
      throw new Error(`Unsupported format: .${e}`);
  }
}

/** Keep at most `max` points by striding (in place). */
function decimateGeometry(geom, max) {
  const n = geom.attributes.position.count;
  if (n <= max) return;
  const stride = Math.ceil(n / max);
  for (const key of Object.keys(geom.attributes)) {
    const a = geom.attributes[key];
    const m = Math.ceil(n / stride);
    const out = new a.array.constructor(m * a.itemSize);
    for (let i = 0, j = 0; i < n; i += stride, j++) {
      for (let k = 0; k < a.itemSize; k++) out[j * a.itemSize + k] = a.array[i * a.itemSize + k];
    }
    geom.setAttribute(key, new THREE.BufferAttribute(out, a.itemSize, a.normalized));
  }
  geom.setIndex(null);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Load dropped/selected local files. Returns an array of parsed results (one per model file).
 * `progress(text, fraction|null)` reports status.
 */
export async function loadLocalFiles(rawFiles, renderer, progress) {
  progress('Reading files…', null);
  const files = await expandZips(rawFiles);
  const set = new LocalFileSet(files);
  let mains = files.filter((f) => MODEL_EXTS.includes(ext(f.path)));
  // If a folder contains a glTF, don't treat its .txt/.csv readme files as point clouds.
  const hasRealModel = mains.some((f) => !POINT_TEXT_EXTS.includes(ext(f.path)));
  if (hasRealModel) mains = mains.filter((f) => !POINT_TEXT_EXTS.includes(ext(f.path)) || ['xyz', 'pts'].includes(ext(f.path)));
  // only images: each one becomes a flat plate
  if (!mains.length) mains = files.filter((f) => IMAGE_EXTS.includes(ext(f.path)));
  // Prefer one representation when the same model exists in several formats (e.g. model.gltf + model.glb).
  if (!mains.length) {
    throw new Error('No supported 3D file or image found. Supported: ' + MODEL_EXTS.join(', ') + ', and images (' + IMAGE_EXTS.join(', ') + ')');
  }
  const results = [];
  for (let i = 0; i < mains.length; i++) {
    const f = mains[i];
    const label = `Loading ${basename(f.path)}${mains.length > 1 ? ` (${i + 1}/${mains.length})` : ''}…`;
    progress(label, null);
    const fromDir = dirname(f.path);
    try {
      const buffer = await f.file.arrayBuffer();
      const res = await parseModel({
        name: f.path, buffer, path: '', renderer,
        manager: set.makeManager(fromDir),
        onProgress: (p) => progress(label, p),
        findRef: async (ref) => { const r = set.find(ref, fromDir); return r ? r.file.text() : null; },
      });
      res.name = basename(f.path); res.format = ext(f.path); res.bytes = f.file.size;
      results.push(res);
    } catch (err) {
      console.error(err);
      results.push({ error: err, name: basename(f.path) });
    }
  }
  // Blob URLs must stay alive until textures have decoded; release later.
  setTimeout(() => set.dispose(), 60_000);
  return results;
}

/** Load a model from a URL (relative or absolute). */
export async function loadURL(url, renderer, progress) {
  const name = decodeURIComponent(basename(new URL(url, location.href).pathname)) || 'model';
  const label = `Downloading ${name}…`;
  progress(label, 0);
  const buffer = await fetchWithProgress(url, (p) => progress(label, p));
  if (ext(name) === 'zip') {
    return loadLocalFiles([{ path: name, file: new Blob([buffer]) }], renderer, progress);
  }
  progress(`Parsing ${name}…`, null);
  const bytes = buffer.byteLength; // the buffer may be handed to a worker (USD)
  const abs = new URL(url, location.href).href;
  const path = abs.slice(0, abs.lastIndexOf('/') + 1);
  const res = await parseModel({
    name, buffer, path, renderer,
    manager: new THREE.LoadingManager(),
    onProgress: (p) => progress(`Parsing ${name}…`, p),
    findRef: async (ref) => {
      const r = await fetch(new URL(ref, path));
      return r.ok ? r.text() : null;
    },
  });
  res.name = name; res.format = ext(name); res.bytes = bytes;
  return [res];
}

/**
 * USD "!resetXformStack!": the prim's transform is relative to the stage, not to its parents.
 * The loader marks such objects; give them a local transform that cancels the parents' (top-down).
 */
function fixResetXformStack(root) {
  const marked = [];
  root.traverse((o) => { if (o.userData.usdResetXformStack && o !== root) marked.push(o); });
  if (!marked.length) return;
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  for (const o of marked) { // traverse order: parents before children
    o.parent.updateWorldMatrix(true, false);
    const parentRel = rootInv.clone().multiply(o.parent.matrixWorld);
    o.updateMatrix();
    o.matrix.premultiply(parentRel.invert());
    o.matrix.decompose(o.position, o.quaternion, o.scale);
    o.updateMatrixWorld(true);
  }
}
