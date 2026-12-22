// Mesh edits kept with the session. A mesh changed in mesh edit (or a Boolean / Cut made from one) has its
// geometry stored in IndexedDB under its own key; the session state lists { path, key } for each such mesh by its
// child-index path from entry.inner, taken when the state is saved. On reload the layer edits are replayed first,
// then each listed mesh gets its stored geometry back — the last shape wins over anything a replay rebuilt.
import * as THREE from 'three';
import { idbGet, idbPut, idbDel, idbKeys, referencedGeoKeys } from './session.js';
import { geometryEdited } from './simplify.js';

const edited = new WeakSet(); // geometries changed by mesh edit (or made from ones that were)
const saved = new WeakMap(); // geometry → the editVer stored last

/** Mark a geometry as edited: it is stored with the session from now on. */
export function markEdited(geom) { if (geom) edited.add(geom); }

/** Was this geometry edited (so whatever is made from it must be stored too)? */
export function isEdited(geom) { return !!geom && edited.has(geom); }

/** A copy of a geometry with its own stored shape; a copy of an edited one is edited too (a replay would copy the unedited mesh). */
export function cloneGeom(geom) {
  const g = geom.clone();
  g.userData = { ...geom.userData }; // clone() shares the userData object itself
  delete g.userData.saveKey;
  if (edited.has(geom)) edited.add(g);
  return g;
}

/** A geometry as plain data IndexedDB can store (typed arrays are kept as they are). */
function pack(geom) {
  const attrs = {};
  for (const [name, a] of Object.entries(geom.attributes)) {
    if (a.isInterleavedBufferAttribute) continue;
    attrs[name] = { array: a.array, itemSize: a.itemSize, normalized: a.normalized };
  }
  return {
    attrs, index: geom.index ? geom.index.array : null, groups: geom.groups.map((g) => ({ ...g })),
    range: [geom.drawRange.start, geom.drawRange.count], quads: geom.userData.quads, ngons: geom.userData.ngons,
  };
}

/** The geometry back from pack(). */
function unpack(p) {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(p.attrs || {})) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize, a.normalized));
  if (p.index) g.setIndex(new THREE.BufferAttribute(p.index, 1));
  for (const gr of p.groups || []) g.addGroup(gr.start, gr.count, gr.materialIndex);
  if (p.range) g.setDrawRange(p.range[0], p.range[1] === null ? Infinity : p.range[1]);
  if (p.quads) g.userData.quads = p.quads;
  if (p.ngons) g.userData.ngons = p.ngons;
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

export class MeshSave {
  constructor(app) {
    this.app = app;
    this.pending = new Map(); // key → geometry waiting to be written
    this.timer = 0;
  }

  /** The { path, key } list of an entry's edited meshes, for the session state; their changed shapes get written. */
  list(entry) {
    const out = [], src = entry.source?.id ?? 'x';
    const walk = (o, path) => {
      if (o.isMesh && edited.has(o.geometry)) {
        const g = o.geometry, ud = g.userData;
        if (!ud.saveKey) ud.saveKey = `geo:${src}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
        out.push({ path, key: ud.saveKey });
        if (saved.get(g) !== (ud.editVer || 0)) this.pending.set(ud.saveKey, g);
      }
      o.children.forEach((c, i) => walk(c, path ? `${path}/${i}` : String(i)));
    };
    entry.inner.children.forEach((c, i) => walk(c, String(i)));
    if (this.pending.size) { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 200); }
    return out;
  }

  /** Write the changed shapes, then drop stored shapes no saved state refers to. */
  async flush() {
    const todo = [...this.pending];
    this.pending.clear();
    try {
      for (const [key, g] of todo) {
        const ver = g.userData.editVer || 0;
        await idbPut(key, pack(g));
        saved.set(g, ver);
      }
      const keep = referencedGeoKeys();
      for (const k of await idbKeys()) if (String(k).startsWith('geo:') && !keep.has(k)) await idbDel(k);
    } catch (err) {
      console.warn('FreeDee: could not keep the edited meshes', err);
      if (!this.warned) { this.warned = true; this.app.toast('Mesh edits could not be kept for next time (browser storage full)', 'warn', 5000); }
    }
  }

  /** Put stored shapes back on an entry being restored (after its layer edits were replayed). */
  async restore(entry, list = []) {
    if (!list?.length) return;
    const at = (path) => { let o = entry.inner; for (const i of String(path).split('/')) { o = o?.children[+i]; if (!o) break; } return o || null; };
    const made = new Map(); // key → geometry (meshes that shared one share it again)
    for (const { path, key } of list) {
      const o = at(path);
      if (!o?.isMesh) continue;
      let g = made.get(key);
      if (!g) {
        let p = null;
        try { p = await idbGet(key); } catch { /* no storage */ }
        if (!p) continue;
        g = unpack(p);
        g.userData.saveKey = key;
        g.userData.editVer = 1;
        geometryEdited(g);
        edited.add(g); saved.set(g, g.userData.editVer);
        made.set(key, g);
      }
      o.geometry = g;
    }
  }
}
