// Mesh edit → Material: the selected faces get a material of the project (the material field and its menu, as for
// layers). A mesh keeps its own material(s) as the first slots; each material given to faces is an extra slot,
// a reference to the object it was picked from (like a picked material: its file and place, so it survives a reload),
// in userData.faceMats. The faces carry their slot as the geometry's material groups (runs of triangles — the
// triangles are not reordered, so nothing else that counts them changes). Picking the mesh's own material puts the
// faces back on it. One ⌘Z; kept with the session (the groups with the edited mesh, the slots with the looks).
import { copyLook, copySource } from './looks.js';
import { geomState, setGeomState } from './geomstate.js';

const same = (a, b) => a && b && a.file === b.file && a.src === b.src;

/** How many slots the mesh's own material takes (its file's material array, else one). */
export function baseSlots(mesh) {
  const o = mesh.userData.origMaterial ?? mesh.material;
  return Array.isArray(o) ? o.length : 1;
}

/** applyLooks: the mesh's material(s) followed by the faces' materials (only when it has some). */
export function composeFaceMats(mesh) {
  const fm = mesh.userData.faceMats;
  if (!fm?.length) return;
  const n = baseSlots(mesh), cur = mesh.material;
  const base = Array.isArray(cur) ? (cur.length === n ? cur : Array.from({ length: n }, (_, i) => cur[i] || cur[0])) : Array.from({ length: n }, () => cur);
  const extra = fm.map((r) => {
    const src = r ? copySource(r) : null;
    const m = src && src !== mesh ? src.material : null;
    return (Array.isArray(m) ? m[0] : m) || base[0];
  });
  mesh.material = [...base, ...extra];
}

/** The material slot of every triangle (from the groups; 0 without them). */
function triSlots(geom) {
  const nt = (geom.index ? geom.index.count : geom.attributes.position.count) / 3 | 0, out = new Int32Array(nt);
  for (const g of geom.groups) for (let t = Math.floor(g.start / 3); t < Math.min(nt, Math.floor((g.start + g.count) / 3)); t++) out[t] = g.materialIndex;
  return out;
}

/** The triangles whose three corners are selected. */
function selectedTris(vs, d) {
  const geom = d.geom, I = geom.index ? geom.index.array : null, n = geom.index ? geom.index.count : geom.attributes.position.count, out = [];
  const at = (i) => (I ? I[i] : i);
  for (let i = 0; i + 2 < n; i += 3) if (vs.sel[d.gid[at(i)]] && vs.sel[d.gid[at(i + 1)]] && vs.sel[d.gid[at(i + 2)]]) out.push(i / 3);
  return out;
}

/** The selected faces' slots: the set of material indices they use (empty without faces). */
export function selectedSlots(vs) {
  const d = vs.mesh && vs.data();
  if (!d || !vs.sel) return { tris: [], slots: new Set() };
  const tris = selectedTris(vs, d), ts = triSlots(d.geom);
  return { tris, slots: new Set(tris.map((t) => ts[t])) };
}

/** The object whose material a slot shows (the mesh itself for its own slots). */
export function slotSource(mesh, slot) {
  const n = baseSlots(mesh);
  return slot < n ? mesh : copySource(mesh.userData.faceMats?.[slot - n] || {}) || mesh;
}

/** Give the selected faces src's material (src = the edited mesh: back to its own). One ⌘Z. */
export function assignFaceMaterial(app, src) {
  const vs = app.vsel, mesh = vs.mesh, d = mesh && vs.data();
  if (!d) return false;
  const geom = d.geom, { tris } = selectedSlots(vs);
  if (!tris.length) { app.toast('Select faces to give them a material', '', 1500); return false; }
  const before = { g: geomState(geom), fm: [...(mesh.userData.faceMats || [])] };
  const n = baseSlots(mesh), fm = [...(mesh.userData.faceMats || [])];
  let slot = 0;
  if (src !== mesh) {
    const ref = copyLook(src);
    if (!ref) return false;
    const r = { src: ref.src, file: ref.file };
    let k = fm.findIndex((x) => same(x, r));
    if (k < 0) { fm.push(r); k = fm.length - 1; }
    slot = n + k;
  }
  const ts = triSlots(geom);
  for (const t of tris) ts[t] = slot;
  // groups: runs of triangles with one slot
  geom.clearGroups();
  for (let t = 0; t < ts.length;) {
    let e = t + 1;
    while (e < ts.length && ts[e] === ts[t]) e++;
    geom.addGroup(t * 3, (e - t) * 3, ts[t]);
    t = e;
  }
  if (geom.groups.length === 1 && geom.groups[0].materialIndex === 0 && n === 1 && !fm.some(Boolean)) geom.clearGroups(); // all back on its own
  mesh.userData.faceMats = fm;
  const after = { g: geomState(geom), fm: [...fm] };
  const put = (s) => { setGeomState(geom, s.g); mesh.userData.faceMats = [...s.fm]; app.relook(mesh); vs.changed(geom); app.renderSelection(); };
  put(after);
  const name = src === mesh ? 'its own material' : (src.name || 'that material');
  app.toast(`${tris.length} triangle${tris.length === 1 ? '' : 's'}: ${name} · ⌘Z undoes`, '', 1600);
  const undo = () => { put(before); return () => { put(after); return undo; }; };
  app.pushUndo({ undo });
  return true;
}
