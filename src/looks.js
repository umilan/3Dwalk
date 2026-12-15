// Looks: how selected layers are drawn (original materials, solid colour, clay, matcap, rim light, x-ray,
// wireframe, normals…). A look set on a layer applies to every mesh below it, unless a deeper layer has its own.
import * as THREE from 'three';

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
  const e = entriesFn()[look.file || 0];
  return e && look.src != null ? fromPath(e, look.src) : null;
}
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
  for (const c of [...mesh.children]) if (c.userData.lookPart) mesh.remove(c);
  if (!look) { mesh.material = ud.origMaterial; return; }
  if (look.mode === 'copy') { // the source's own material (one slot per group when the counts match)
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

/** Re-apply looks under a model (after any change). */
export function applyLooks(entry) {
  const walk = (o, look) => {
    if (o.userData.lookPart || o.userData.measure) return;
    if (o.userData.look) look = o.userData.look.mode === 'original' ? null : o.userData.look;
    if (o.isMesh) setMeshLook(o, look);
    for (const c of [...o.children]) walk(c, look);
  };
  walk(entry.wrapper, null);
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
  entry.wrapper.traverse((o) => { if (o.userData.look && !o.userData.lookPart) out.push({ path: pathOf(entry, o), ...o.userData.look }); });
  return out;
}
export function restoreLooks(entry, list = []) {
  for (const l of list) {
    const o = fromPath(entry, l.path);
    if (o && BY_ID.has(l.mode) && !BY_ID.get(l.mode).soon) o.userData.look = l.mode === 'copy' ? { mode: 'copy', src: l.src, file: l.file } : { mode: l.mode, color: l.color };
  }
  applyLooks(entry);
}
