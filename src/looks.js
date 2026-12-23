// Looks: how selected layers are drawn (original materials, solid colour, clay, matcap, rim light, x-ray,
// wireframe, normals…). A look set on a layer applies to every mesh below it, unless a deeper layer has its own.
import * as THREE from 'three';
import { applyProjection } from './texproj.js';
import { quadEdges } from './primitives.js';
import { libSource } from './matlib.js';

/** Menu of looks. `color`: the look uses the colour picker (value = default colour). `soon`: listed, not built yet. */
export const LOOKS = [
  { group: 'Materials', items: [
    { id: 'original', label: 'Original (textures)' },
    { id: 'solid', label: 'Solid colour', color: '#d0d4da' },
    { id: 'unlit', label: 'Flat colour (unlit)', color: '#d0d4da' },
    { id: 'clay', label: 'Clay' },
  ] },
  { group: 'Shaders', items: [
    { id: 'matcap', label: 'Matcap (studio gradient)' },
    { id: 'rim', label: 'Fresnel / rim light', color: '#4da3ff' },
    { id: 'toon', label: 'Toon (cel shading)', color: '#e8b46a' },
    { id: 'xray', label: 'X-ray', color: '#7cc4ff' },
  ] },
  { group: 'Structure & diagnostics', items: [
    { id: 'wire', label: 'Wireframe', color: '#d0d4da' },
    { id: 'wirefill', label: 'Wireframe + fill', color: '#1b1f26' },
    { id: 'normals', label: 'Normals (direction colours)' },
    { id: 'faces', label: 'Face orientation (front / back)' },
    { id: 'uv', label: 'UV checker' },
    { id: 'vcolor', label: 'Vertex colours' },
  ] },
  { group: 'Not available yet', items: [
    { id: 'edges', label: 'Feature edges / outlines', soon: true },
    { id: 'hiddenline', label: 'Hidden-line drawing', soon: true },
    { id: 'curvature', label: 'Curvature', soon: true },
    { id: 'density', label: 'Triangle density heatmap', soon: true },
    { id: 'thickness', label: 'Wall thickness', soon: true },
    { id: 'aobake', label: 'Baked ambient occlusion', soon: true },
    { id: 'section', label: 'Section / clipping plane', soon: true },
  ] },
];
// 'copy': the material of another object, picked in the view (Actions → Pick material); not in the menu
const BY_ID = new Map([...LOOKS.flatMap((g) => g.items), { id: 'copy', label: 'Picked material' }].map((i) => [i.id, i]));
let entriesFn = () => [];
/** Tell the looks where the open files are (to find the object a picked material comes from). */
export function setLookEntries(fn) { entriesFn = fn; }
/** The object a 'copy' look takes its material from (null when it is gone). */
export function copySource(look) {
  if (look.lib) return libSource(look.lib); // a material that comes with the app (matlib.js)
  const e = entriesFn()[look.file || 0];
  return e && look.src != null ? fromPath(e, look.src) : null;
}
/** What a 'copy' look shows, as a key (a painted copy of it is kept for this key). */
export const copyKey = (look) => JSON.stringify([look.file || 0, look.src ?? null, look.lib || null]);
/** Make a 'copy' look for source mesh src (keeps its file and place, so it survives a reload). */
export function copyLook(src) {
  const list = entriesFn();
  const i = list.findIndex((e) => e.wrapper === src || isInside(e.wrapper, src));
  return i < 0 ? null : { mode: 'copy', src: pathOf(list[i], src), file: i };
}
const isInside = (a, b) => { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; };
export const lookInfo = (id) => BY_ID.get(id) || BY_ID.get('original');

// ------------------------------------------------------------------ textures
function canvasTex(size, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Matcap: soft studio sphere, light from the top left. */
const matcapTex = () => canvasTex(256, (g, s) => {
  const gr = g.createRadialGradient(s * 0.36, s * 0.3, s * 0.02, s * 0.5, s * 0.5, s * 0.52);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.35, '#cfd3d8'); gr.addColorStop(0.8, '#6d737c'); gr.addColorStop(1, '#2a2e35');
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
});
/** Rim matcap: dark in the middle, the colour towards the silhouette (a fresnel look). */
const rimTex = (color) => canvasTex(256, (g, s) => {
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, '#16191f'); gr.addColorStop(0.55, '#1f242c'); gr.addColorStop(0.85, color); gr.addColorStop(1, '#ffffff');
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
});
/** UV checker: 8 × 8 tiles with a colour per row, so stretching and seams show. */
const uvTex = () => {
  const t = canvasTex(512, (g, s) => {
    const n = 8, d = s / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      g.fillStyle = `hsl(${(y / n) * 300}, 55%, ${(x + y) % 2 ? 72 : 40}%)`;
      g.fillRect(x * d, y * d, d, d);
    }
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.font = `bold ${d * 0.32}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) g.fillText(`${String.fromCharCode(65 + x)}${n - y}`, x * d + d / 2, y * d + d / 2);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};
/** Three hard steps for toon shading. */
function toonRamp() {
  const t = new THREE.DataTexture(new Uint8Array([70, 70, 70, 255, 160, 160, 160, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ materials
const cache = new Map();
let texMatcap, texUv, texToon;

function material(mode, color, mesh) {
  const vcol = mode === 'vcolor' && !!mesh.geometry?.attributes?.color;
  const key = `${mode}|${color}|${vcol}`;
  if (cache.has(key)) return cache.get(key);
  const side = THREE.DoubleSide;
  let m;
  switch (mode) {
    case 'solid': m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, side }); break;
    case 'unlit': m = new THREE.MeshBasicMaterial({ color, side }); break;
    case 'clay': m = new THREE.MeshStandardMaterial({ color: 0xc9c3ba, roughness: 1, metalness: 0, side }); break;
    case 'matcap': m = new THREE.MeshMatcapMaterial({ matcap: (texMatcap ||= matcapTex()), side }); break;
    case 'rim': m = new THREE.MeshMatcapMaterial({ matcap: rimTex(color), side }); break;
    case 'xray':
      // see-through: faces seen head-on almost vanish, silhouettes stay (fresnel alpha)
      m = new THREE.MeshMatcapMaterial({ matcap: rimTex(color), side, transparent: true, depthWrite: false });
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
          '#include <dithering_fragment>\n  gl_FragColor.a = clamp(pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0) * 0.95 + 0.06, 0.0, 1.0);');
      };
      m.customProgramCacheKey = () => 'xray-fresnel';
      break;
    case 'toon': m = new THREE.MeshToonMaterial({ color, gradientMap: (texToon ||= toonRamp()), side }); break;
    case 'wire': m = new THREE.MeshBasicMaterial({ color, wireframe: true }); break;
    case 'wirefill': // the fill; the wire is drawn by a child mesh (see setMeshLook)
      m = new THREE.MeshStandardMaterial({ color: 0xd6d2cb, roughness: 0.9, metalness: 0, side, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      break;
    case 'normals': m = new THREE.MeshNormalMaterial({ side }); break;
    case 'faces':
      // front faces blue, back faces red (shows flipped normals / open shells)
      m = new THREE.MeshLambertMaterial({ color: 0x4d8dff, side });
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
          '#include <dithering_fragment>\n  if (!gl_FrontFacing) gl_FragColor.rgb = vec3(dot(gl_FragColor.rgb, vec3(0.45))) * vec3(1.7, 0.35, 0.3);');
      };
      m.customProgramCacheKey = () => 'faces-orientation';
      break;
    case 'uv': m = new THREE.MeshStandardMaterial({ map: (texUv ||= uvTex()), roughness: 0.9, side }); break;
    case 'vcolor': m = new THREE.MeshStandardMaterial({ vertexColors: vcol, color: vcol ? 0xffffff : 0x9aa0a8, roughness: 0.8, side }); break;
    default: return null;
  }
  m.userData.lookMaterial = true;
  cache.set(key, m);
  return m;
}

// ------------------------------------------------------------------ applying
/** The look that applies to o: its own, else the nearest layer above it with one (null = original). */
function setMeshLook(mesh, look) {
  const ud = mesh.userData;
  if (!('origMaterial' in ud)) ud.origMaterial = mesh.material;
  for (const c of [...mesh.children]) if (c.userData.lookPart && !c.userData.paintOverlay) mesh.remove(c); // (the paint layer stays: it shows over every look)
  if (!look) { mesh.material = ud.origMaterial; return; }
  if (look.mode === 'copy') { // the source's own material (one slot per group when the counts match)
    if (ud.paintMat?.key === copyKey(look)) { mesh.material = ud.paintMat.m; return; } // painted: its own copy of it
    const src = copySource(look);
    const sm = src ? (src.userData.origMaterial ?? src.material) : null;
    if (!sm) { mesh.material = ud.origMaterial; return; }
    mesh.material = Array.isArray(sm) ? (sm.length === (mesh.geometry.groups?.length || 0) ? sm : sm[0]) : sm;
    return;
  }
  const color = look.color || lookInfo(look.mode).color || '#cccccc';
  const m = material(look.mode, color, mesh);
  if (!m) { mesh.material = ud.origMaterial; return; }
  mesh.material = m;
  // a parametric shape (Add) draws its quads without the diagonals: lines over a hidden (still clickable) mesh
  const qe = (look.mode === 'wire' || look.mode === 'wirefill') && !mesh.isInstancedMesh && !mesh.isSkinnedMesh ? quadEdges(mesh.geometry) : null;
  if (qe) {
    if (look.mode === 'wire') {
      if (!cache.has('hidden')) cache.set('hidden', Object.assign(new THREE.MeshBasicMaterial({ visible: false }), { userData: { lookMaterial: true } }));
      mesh.material = cache.get('hidden');
    }
    const key = `qwire|${color}|${look.mode}`;
    let lm = cache.get(key);
    if (!lm) { lm = new THREE.LineBasicMaterial({ color, transparent: look.mode === 'wirefill', opacity: look.mode === 'wirefill' ? 0.85 : 1 }); cache.set(key, lm); }
    const w = new THREE.LineSegments(qe, lm);
    Object.assign(w.userData, { lookPart: true, noCollide: true });
    w.raycast = () => {};
    mesh.add(w);
    return;
  }
  if (look.mode === 'wirefill' && !mesh.isSkinnedMesh) {
    const key = `wire|${color}`;
    let wm = cache.get(key);
    if (!wm) { wm = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.85 }); cache.set(key, wm); }
    const w = mesh.isInstancedMesh ? new THREE.InstancedMesh(mesh.geometry, wm, mesh.count) : new THREE.Mesh(mesh.geometry, wm);
    if (mesh.isInstancedMesh) w.instanceMatrix = mesh.instanceMatrix;
    Object.assign(w.userData, { lookPart: true, noCollide: true });
    w.raycast = () => {};
    w.frustumCulled = mesh.frustumCulled;
    mesh.add(w);
  }
}

/** The projector (pm: a frame in owner's space, 16 numbers) in mesh's own space. */
export function projFrame(mesh, owner, pm) {
  owner.updateWorldMatrix(true, false);
  mesh.updateWorldMatrix(true, false);
  return mesh.matrixWorld.clone().invert().multiply(owner.matrixWorld).multiply(new THREE.Matrix4().fromArray(pm));
}

/** Re-apply looks under a model (after any change). */
export function applyLooks(entry) {
  const walk = (o, look, adj, pOwner) => {
    if (o.userData.lookPart || o.userData.measure || o.userData.symPlane) return; // (the mirror plane keeps its colour)
    if (o.userData.look) look = o.userData.look.mode === 'original' ? null : o.userData.look;
    if (o.userData.matAdj) { adj = { ...(adj || {}), ...o.userData.matAdj }; if ('proj' in o.userData.matAdj) pOwner = o; }
    if (o.isMesh) {
      setMeshLook(o, look);
      if (adj) o.material = Array.isArray(o.material) ? o.material.map((m) => adjusted(m, adj)) : adjusted(o.material, adj);
      if (adj?.proj || o.geometry?.userData.uvProj) applyProjection(o.geometry, adj?.proj || null, adj?.pm && pOwner ? projFrame(o, pOwner, adj.pm) : null);
    }
    for (const c of [...o.children]) walk(c, look, adj, pOwner);
  };
  walk(entry.wrapper, null, null, null);
}

// ------------------------------------------------------------------ adjustments
// Material section → Adjust: colour, texture on / off, opacity, roughness, metalness, glow, double-sided — on top
// of whatever the layer shows (its own material or a look). Set on a layer, they reach every mesh below it; a
// deeper layer's own values win, key by key.
export const ADJ_KEYS = ['color', 'tex', 'texMix', 'opacity', 'rough', 'metal', 'glow', 'double', 'flat', 'repX', 'repY', 'offX', 'offY', 'rot'];
// also 'proj' (Texture projection): not a material setting — it gives the meshes new texture coordinates

/** The adjustments that apply to o (merged from the top layer down), or null. */
export function effectiveAdj(o) {
  const chain = [];
  for (let p = o; p; p = p.parent) if (p.userData.matAdj) chain.unshift(p.userData.matAdj);
  return chain.length ? Object.assign({}, ...chain) : null;
}

const ADJUSTABLE = (m) => m && (m.isMeshStandardMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial || m.isMeshBasicMaterial || m.isMeshToonMaterial || m.isMeshMatcapMaterial);
const adjCache = new WeakMap(); // source material → Map(adjustments → adjusted copy)

/** A MeshStandardMaterial that looks like m (for roughness and metalness on Phong / Lambert / Basic). */
function standardOf(m) {
  const c = new THREE.MeshStandardMaterial({
    name: m.name, color: m.color ? m.color.clone() : 0xffffff, map: m.map || null, normalMap: m.normalMap || null,
    alphaMap: m.alphaMap || null, aoMap: m.aoMap || null, emissiveMap: m.emissiveMap || null,
    emissive: m.emissive ? m.emissive.clone() : 0x000000, transparent: m.transparent, opacity: m.opacity ?? 1,
    alphaTest: m.alphaTest || 0, side: m.side, vertexColors: !!m.vertexColors, flatShading: !!m.flatShading,
    roughness: m.shininess != null ? Math.sqrt(2 / (m.shininess + 2)) : 0.8, metalness: 0,
  });
  if (m.normalScale && c.normalScale) c.normalScale.copy(m.normalScale);
  return c;
}

const mapCache = new WeakMap(); // texture → Map(placement → copy sharing its image)
/** Material → Texture transformation: the texture repeated (tiling), moved (offset) and turned (rotation, degrees). */
function placedMap(t, adj) {
  const rx = adj.repX ?? 1, ry = adj.repY ?? 1, ox = adj.offX ?? 0, oy = adj.offY ?? 0, r = adj.rot ?? 0;
  if (!t || (rx === 1 && ry === 1 && !ox && !oy && !r)) return t;
  const key = `${rx},${ry},${ox},${oy},${r}`;
  let per = mapCache.get(t);
  if (!per) mapCache.set(t, (per = new Map()));
  let c = per.get(key);
  if (!c) {
    c = t.clone(); // the same image, its own placement
    c.wrapS = c.wrapT = THREE.RepeatWrapping;
    c.repeat.set(rx, ry); c.offset.set(ox, oy); c.center.set(0.5, 0.5); c.rotation = THREE.MathUtils.degToRad(r);
    c.needsUpdate = true;
    per.set(key, c);
  }
  return c;
}

/** Texture opacity (Adjust → Texture %): the texture shows this strongly over the colour (0: only the colour). */
function texStrength(c, k) {
  const prev = c.onBeforeCompile, prevKey = c.customProgramCacheKey;
  c.onBeforeCompile = (sh, r) => {
    prev?.call(c, sh, r);
    sh.uniforms.uTexMix = { value: k };
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform float uTexMix;\nvoid main() {')
      .replace('#include <map_fragment>', '#ifdef USE_MAP\n\tdiffuseColor *= mix( vec4( 1.0 ), texture2D( map, vMapUv ), uTexMix );\n#endif');
  };
  c.customProgramCacheKey = () => `${prevKey ? prevKey.call(c) : ''}|texmix${k}`;
  c.needsUpdate = true;
}

/** m with the adjustments (one shared copy per material and set of values; the textures follow m's). */
export function adjusted(m, adj) {
  if (!ADJUSTABLE(m) || !adj || !ADJ_KEYS.some((k) => adj[k] != null)) return m;
  const key = JSON.stringify(ADJ_KEYS.map((k) => adj[k] ?? null));
  let per = adjCache.get(m);
  if (!per) adjCache.set(m, (per = new Map()));
  let c = per.get(key);
  if (!c) {
    c = (adj.rough != null || adj.metal != null) && !m.isMeshStandardMaterial ? standardOf(m) : m.clone();
    // a look's own shader tweak (x-ray, face orientation) is not copied by clone()
    if (c !== m && m.onBeforeCompile && !(adj.rough != null || adj.metal != null)) { c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; }
    if (adj.color && c.color) c.color.set(adj.color);
    if (adj.opacity != null && adj.opacity < 1) { c.transparent = true; c.opacity = (m.opacity ?? 1) * adj.opacity; c.depthWrite = false; }
    if (adj.rough != null && 'roughness' in c) c.roughness = adj.rough;
    if (adj.metal != null && 'metalness' in c) c.metalness = adj.metal;
    if (adj.glow && c.emissive) { c.emissive.set(adj.color || (c.color ? `#${c.color.getHexString()}` : '#ffffff')); c.emissiveIntensity = adj.glow; }
    if (adj.double === true) c.side = THREE.DoubleSide;
    else if (adj.double === false) { const o = m.userData.origSide ?? m.side; c.side = o === THREE.DoubleSide ? THREE.FrontSide : o; } // one-sided even with Show back faces
    if (adj.flat && 'flatShading' in c) c.flatShading = true;
    if (adj.texMix != null && adj.texMix < 1) texStrength(c, adj.texMix);
    per.set(key, c);
  }
  // no own choice: the side follows the source (the file's, or Settings → Show back faces)
  if (adj.double == null && c !== m && c.side !== m.side) { c.side = m.side; c.needsUpdate = true; }
  // the texture: off, or the source's current one (painting and healing may swap it), tiled / moved / turned
  const map = adj.tex === false ? null : placedMap(m.map ?? null, adj);
  if (c.map !== map) { c.map = map; c.needsUpdate = true; }
  if (adj.glow && c.emissive) { const em = adj.tex === false ? null : m.map ?? null; if (c.emissiveMap !== em) { c.emissiveMap = em; c.needsUpdate = true; } }
  return c;
}

/** Look id shown for a layer: its own, else the inherited one, else original. */
export function effectiveLook(o) {
  for (let p = o; p; p = p.parent) if (p.userData.look) return p.userData.look;
  return { mode: 'original' };
}

// ------------------------------------------------------------------ saving
function pathOf(entry, o) {
  if (o === entry.wrapper) return '@';
  const path = [];
  for (let p = o; p && p !== entry.inner; p = p.parent) path.unshift(p.parent?.children.indexOf(p));
  return path.join('/');
}
function fromPath(entry, path) {
  if (path === '@') return entry.wrapper;
  let o = entry.inner;
  if (path !== '') for (const i of path.split('/')) { o = o?.children[+i]; if (!o) return null; }
  return o;
}
export function serializeLooks(entry) {
  const out = [];
  entry.wrapper.traverse((o) => {
    if (o.userData.lookPart || !(o.userData.look || o.userData.matAdj || o.userData.matName)) return;
    out.push({ path: pathOf(entry, o), ...(o.userData.look || {}), ...(o.userData.matAdj ? { adj: { ...o.userData.matAdj } } : {}),
      ...(o.userData.matName ? { name: o.userData.matName } : {}) });
  });
  return out;
}
export function restoreLooks(entry, list = []) {
  for (const l of list) {
    const o = fromPath(entry, l.path);
    if (!o) continue;
    if (BY_ID.has(l.mode) && !BY_ID.get(l.mode).soon) o.userData.look = l.mode === 'copy' ? (l.lib ? { mode: 'copy', lib: l.lib } : { mode: 'copy', src: l.src, file: l.file }) : { mode: l.mode, color: l.color };
    if (typeof l.name === 'string' && l.name) o.userData.matName = l.name; // its own material, unlinked from the file's
    if (l.adj && typeof l.adj === 'object') {
      o.userData.matAdj = Object.fromEntries([...ADJ_KEYS, 'proj'].filter((k) => l.adj[k] != null).map((k) => [k, l.adj[k]])); // proj: Texture projection
      if (o.userData.matAdj.proj && Array.isArray(l.adj.pm) && l.adj.pm.length === 16 && l.adj.pm.every(Number.isFinite)) o.userData.matAdj.pm = l.adj.pm; // its projector
    }
  }
  applyLooks(entry);
}
