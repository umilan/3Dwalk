// Loaded model entries: placement, unit scale, up axis, materials, animations.
import * as THREE from 'three';
import { detectScale, guessUpAxis } from './scale.js';
import { estimatePointSize } from './pointclouds.js';
import { settings, onSettingChange } from './settings.js';

const AXIS_ROT = {
  Y: [0, 0, 0],
  Z: [-Math.PI / 2, 0, 0],
  X: [0, 0, Math.PI / 2],
  '-Y': [Math.PI, 0, 0],
  '-Z': [Math.PI / 2, 0, 0],
};
export const UP_AXES = Object.keys(AXIS_ROT);

let nextId = 1;

export class ModelManager extends EventTarget {
  constructor(viewer) {
    super();
    this.viewer = viewer;
    this.entries = [];
    onSettingChange((k) => {
      if (k === 'pointSize') this.entries.forEach((e) => this.updatePointSize(e));
      if (k === 'doubleSided') this.entries.forEach((e) => this.applyMaterialSide(e));
      if (k === 'playAnimations') this.entries.forEach((e) => e.actions?.forEach((a) => (a.paused = !settings.playAnimations)));
    });
  }

  emitChange(geometry = true) { this.dispatchEvent(new CustomEvent('change', { detail: { geometry } })); }

  /**
   * Create an entry from loader results (one drop/URL = one entry, so parts keep their relative placement).
   */
  addEntry(results, name) {
    const ok = results.filter((r) => r.object);
    if (!ok.length) return null;
    const wrapper = new THREE.Group();
    const orient = new THREE.Group();
    const inner = new THREE.Group();
    wrapper.add(orient); orient.add(inner);
    wrapper.name = name;
    for (const r of ok) {
      if (!r.object.name) r.object.name = r.name;
      if (ok.length > 1 || r.object.isMesh || r.object.isPoints) {
        const holder = new THREE.Group();
        holder.name = r.name;
        holder.add(r.object);
        inner.add(holder);
      } else {
        r.object.name = r.name;
        inner.add(r.object);
      }
    }
    const entry = {
      id: nextId++, name, wrapper, orient, inner, fileName: ok.length === 1 ? ok[0].name : name, deleted: [],
      formats: [...new Set(ok.map((r) => r.format))],
      bytes: ok.reduce((s, r) => s + (r.bytes || 0), 0),
      metas: ok.map((r) => r.meta || {}),
      userScale: 1,
      decimated: ok.some((r) => r.meta?.decimated),
      totalPoints: ok.reduce((s, r) => s + (r.meta?.totalPoints || 0), 0),
    };
    wrapper.userData.entry = entry;
    this.viewer.content.add(wrapper);
    this.prepareObjects(entry);

    // Up axis
    const hint = entry.metas.find((m) => m.upAxis)?.upAxis;
    entry.upAxis = guessUpAxis(inner, hint);
    this.applyOrientation(entry);
    // Units
    entry.detected = detectScale(orient, entry.metas);
    entry.mpu = entry.detected.mpu;

    // Animations
    const clips = ok.flatMap((r) => r.animations || []);
    if (clips.length) {
      entry.mixer = new THREE.AnimationMixer(inner);
      entry.actions = clips.map((c) => { const a = entry.mixer.clipAction(c); a.play(); a.paused = !settings.playAnimations; return a; });
      entry.clips = clips;
    }
    this.entries.push(entry);
    this.layout();
    this.emitChange();
    return entry;
  }

  prepareObjects(entry) {
    let tris = 0, points = 0, meshes = 0;
    entry.pointClouds = [];
    entry.inner.traverse((o) => {
      if (o.isMesh) {
        meshes++;
        const g = o.geometry;
        tris += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
        if (o.isInstancedMesh) tris *= 1; // counted once
        o.frustumCulled = true;
      } else if (o.isPoints) {
        points += o.geometry.attributes.position.count;
        entry.pointClouds.push(o);
        o.userData.rawPointSize = estimatePointSize(o);
      }
    });
    entry.stats = { tris: Math.round(tris), points, meshes };
    entry.kind = points && !meshes ? 'points' : meshes && !points ? 'mesh' : 'mixed';
    this.applyMaterialSide(entry);
  }

  applyMaterialSide(entry) {
    entry.inner.traverse((o) => {
      if (!o.isMesh || o.userData.lookPart) return;
      const own = 'origMaterial' in o.userData ? o.userData.origMaterial : o.material; // not the look's override
      const mats = Array.isArray(own) ? own : [own];
      for (const m of mats) {
        if (!m) continue;
        if (m.userData.origSide === undefined) m.userData.origSide = m.side;
        m.side = settings.doubleSided ? THREE.DoubleSide : m.userData.origSide;
        m.needsUpdate = true;
      }
    });
  }

  applyOrientation(entry) {
    const r = AXIS_ROT[entry.upAxis] || AXIS_ROT.Y;
    entry.orient.rotation.set(r[0], r[1], r[2]);
    entry.orient.position.set(0, 0, 0);
    const w = entry.wrapper;
    w.position.set(0, 0, 0); w.scale.setScalar(1);
    w.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(entry.orient);
    if (box.isEmpty()) box.set(new THREE.Vector3(), new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    entry.orient.position.set(-c.x, -box.min.y, -c.z);
    entry.rawSize = box.getSize(new THREE.Vector3());
  }

  scaleOf(entry) { return entry.mpu * entry.userScale; }

  /** Place entries side by side along X (first one centred at origin) — unless one has its own place — and apply scales. */
  layout() {
    let cursor = 0;
    this.entries.forEach((e, i) => {
      const s = this.scaleOf(e);
      e.wrapper.scale.setScalar(s);
      const w = e.rawSize.x * s;
      if (e.place) { e.wrapper.position.copy(e.place); e.wrapper.updateMatrixWorld(true); this.updatePointSize(e); return; } // put where you looked when it was opened
      if (i === 0) { e.wrapper.position.set(0, 0, 0); cursor = w / 2; } else {
        e.wrapper.position.set(cursor + 2 + w / 2, 0, 0);
        cursor += 2 + w;
      }
      e.wrapper.updateMatrixWorld(true);
      this.updatePointSize(e);
    });
  }

  updatePointSize(entry) {
    const s = this.scaleOf(entry);
    for (const p of entry.pointClouds) {
      p.material.size = Math.max(p.userData.rawPointSize * s, 0.002) * settings.pointSize;
    }
  }

  setUnit(entry, mpu) { entry.mpu = mpu; this.layout(); this.emitChange(); }
  setUserScale(entry, s) { entry.userScale = s; this.layout(); this.emitChange(); }
  setUpAxis(entry, axis) { entry.upAxis = axis; this.applyOrientation(entry); this.layout(); this.emitChange(); }

  /** Multiply the model's scale so that a measured length becomes `actual`. */
  rescaleByFactor(entry, factor) { this.setUserScale(entry, entry.userScale * factor); }

  /** Take a model out of the scene without throwing it away (Remove model: ⌘Z puts it back). */
  /** Every model keeps the place it has now (removing or bringing back one does not shift the others). */
  pin() { for (const e of this.entries) if (!e.place) e.place = e.wrapper.position.clone(); }

  detach(entry) {
    const index = this.entries.indexOf(entry);
    if (index < 0) return -1;
    this.pin();
    const par = entry.wrapper.parent;
    entry.home = par ? { par, i: par.children.indexOf(entry.wrapper) } : null; // its place (also in a project group), for ⌘Z
    par?.remove(entry.wrapper);
    this.entries = this.entries.filter((e) => e !== entry);
    this.layout();
    this.emitChange();
    return index;
  }

  /** Put a detached model back where it was in the list. */
  reattach(entry, index) {
    if (this.entries.includes(entry)) return;
    this.pin(); entry.place ||= entry.wrapper.position.clone();
    const h = entry.home, content = this.viewer.content;
    let par = content;
    if (h?.par) for (let x = h.par; x; x = x.parent) if (x === content) { par = h.par; break; }
    par.add(entry.wrapper);
    if (par === h?.par) { par.children.splice(par.children.indexOf(entry.wrapper), 1); par.children.splice(Math.min(h.i, par.children.length), 0, entry.wrapper); }
    this.entries.splice(Math.max(0, Math.min(index, this.entries.length)), 0, entry);
    this.layout();
    this.emitChange();
  }

  remove(entry) {
    const par = entry.wrapper.parent;
    par?.remove(entry.wrapper);
    // project groups (⌘G on models) that are left empty go too
    for (let f = par; f?.userData.folder && !f.children.length;) { const up = f.parent; up?.remove(f); f = up; }
    entry.mixer?.stopAllAction();
    entry.wrapper.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
        m.dispose();
      }
    });
    this.entries = this.entries.filter((e) => e !== entry);
    if (!this.entries.length) for (const f of this.viewer.content.children.filter((c) => c.userData.folder)) this.viewer.content.remove(f);
    this.layout();
    this.emitChange();
  }

  clear() { [...this.entries].forEach((e) => this.remove(e)); }

  entryOf(object) {
    for (let o = object; o; o = o.parent) if (o.userData.entry) return o.userData.entry;
    return null;
  }

  /** World-space bounds of visible content. */
  bounds() {
    const box = new THREE.Box3();
    for (const e of this.entries) if (e.wrapper.visible) box.union(new THREE.Box3().setFromObject(e.wrapper));
    return box;
  }

  update(dt) { for (const e of this.entries) e.mixer?.update(dt); }
}
