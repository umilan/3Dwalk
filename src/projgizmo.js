// Material → Texture projection, placed by hand: while you work with the projection (pick Planar, Box, Spherical or
// Cylindrical, or press Adjust), the projector shows on the canvas as a yellow wireframe of its shape — a square,
// a cube, a ball or a cylinder, each one texture tile big — and the gizmo takes it instead of the object: move it to
// shift the texture, turn it to turn the texture, scale it (the scale handles) to make the tiles bigger or smaller.
// The texture follows live. The projector is kept with the material (matAdj.pm, in the owner's space), one ⌘Z per
// gizmo drag. Done, Esc or selecting something else ends it.
import * as THREE from 'three';
import { applyLooks } from './looks.js';
import { defaultFrame } from './texproj.js';

const YELLOW = 0xffd400;

/** One tile of the projection's shape, in projector space (see defaultFrame). */
function wire(kind) {
  const pts = [];
  const seg = (a, b) => pts.push(new THREE.Vector3(...a), new THREE.Vector3(...b));
  const circle = (f, n = 48) => { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2; seg(f(a), f(b)); } };
  if (kind === 'planar') {
    seg([0, 0, 0], [1, 0, 0]); seg([1, 0, 0], [1, 1, 0]); seg([1, 1, 0], [0, 1, 0]); seg([0, 1, 0], [0, 0, 0]);
    seg([0.5, 0, 0], [0.5, 1, 0]); seg([0, 0.5, 0], [1, 0.5, 0]);
    seg([0.5, 0.5, 0], [0.5, 0.5, 0.25]); // the way it looks
  } else if (kind === 'sphere') {
    circle((a) => [Math.cos(a), Math.sin(a), 0]); circle((a) => [Math.cos(a), 0, Math.sin(a)]); circle((a) => [0, Math.cos(a), Math.sin(a)]);
  } else if (kind === 'cyl') {
    circle((a) => [Math.cos(a), 0, Math.sin(a)]); circle((a) => [Math.cos(a), 1, Math.sin(a)]);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; seg([Math.cos(a), 0, Math.sin(a)], [Math.cos(a), 1, Math.sin(a)]); }
  } else { // box
    const c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) seg(c[a], c[b]);
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

export class ProjectorEdit {
  constructor(app) {
    this.app = app;
    this.owner = null; // the layer whose matAdj holds the projection
    this.helper = null;
    app.viewer.onUpdate(() => this.update());
    window.addEventListener('keydown', (e) => { if (this.owner && e.key === 'Escape' && !e.target.closest?.('input, textarea')) { e.stopImmediatePropagation(); this.stop(); } }, true);
  }

  get active() { return !!this.owner; }

  /** Start (or switch to) placing the projector of owner's projection. */
  start(owner) {
    const kind = owner?.userData.matAdj?.proj;
    if (!kind || kind === 'uv') { this.stop(); return; }
    if (this.owner !== owner || this.kind !== kind) this.stop(true);
    this.owner = owner; this.kind = kind;
    if (!owner.userData.matAdj.pm) owner.userData.matAdj.pm = this.fitted(owner, kind).toArray(); // where it is now (the default)
    if (!this.helper) {
      const h = new THREE.LineSegments(wire(kind), new THREE.LineBasicMaterial({ color: YELLOW, depthTest: false, transparent: true, opacity: 0.95 }));
      h.name = 'Texture projector';
      h.renderOrder = 999;
      h.userData.lookPart = true; // not a layer, not saved, not exported
      this.app.viewer.helpers.add(h);
      this.helper = h;
      h.userData.onCommit = () => this.commit();
    }
    this.committed = owner.userData.matAdj.pm.slice();
    this.placeHelper();
    this.app.gizmo.override = this.helper;
    this.app.gizmo.sync();
    document.body.classList.add('proj-edit');
  }

  /** A gizmo drag (or a typed value) ended: one ⌘Z for the projector's new place. */
  commit() {
    const o = this.owner;
    if (!o) return;
    this.update(); // take the last move
    const before = this.committed, after = o.userData.matAdj.pm.slice(), app = this.app;
    this.committed = after;
    if (!before || before.every((v, i) => v === after[i])) return;
    const set = (pm) => {
      if (!o.userData.matAdj?.proj) return;
      o.userData.matAdj.pm = pm.slice();
      if (this.owner === o) { this.committed = pm.slice(); this.placeHelper(); }
      const e = app.models.entryOf(o);
      if (e) applyLooks(e);
      app.session.saveState();
    };
    const undo = () => { set(before); app.toast('Undo projector move', '', 900); return () => { set(after); return undo; }; };
    app.pushUndo({ undo });
    app.session.saveState();
  }

  /** End: the wireframe goes, the gizmo takes the selection again. */
  stop(quiet = false) {
    if (this.helper) { this.helper.removeFromParent(); this.helper.geometry.dispose(); this.helper.material.dispose(); this.helper = null; }
    const was = !!this.owner;
    this.owner = null; this.kind = null; this.last = null;
    if (this.app.gizmo.override) { this.app.gizmo.override = null; this.app.gizmo.sync(); }
    document.body.classList.remove('proj-edit');
    if (was && !quiet) this.app.renderSelection?.();
  }

  /** The default projector for owner (fitted to its meshes' box, in owner's space). */
  fitted(owner, kind) {
    owner.updateWorldMatrix(true, true);
    const inv = owner.matrixWorld.clone().invert(), box = new THREE.Box3(), b = new THREE.Box3();
    owner.traverse((x) => {
      if (!x.isMesh || x.userData.lookPart || !x.geometry?.attributes?.position) return;
      if (!x.geometry.boundingBox) x.geometry.computeBoundingBox();
      box.union(b.copy(x.geometry.boundingBox).applyMatrix4(inv.clone().multiply(x.matrixWorld)));
    });
    return defaultFrame(kind, box.isEmpty() ? new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1)) : box);
  }

  /** Where the helper should be: owner's world × pm. */
  expected() {
    this.owner.updateWorldMatrix(true, false);
    return this.owner.matrixWorld.clone().multiply(new THREE.Matrix4().fromArray(this.owner.userData.matAdj.pm));
  }

  placeHelper() {
    const w = this.expected();
    w.decompose(this.helper.position, this.helper.quaternion, this.helper.scale);
    this.helper.updateMatrixWorld(true);
    this.last = this.helper.matrix.clone();
  }

  /** Each frame: the gizmo (or ⌘Z) moved the wireframe → the projection follows; the object moved → the wireframe follows. */
  update() {
    const o = this.owner;
    if (!o) return;
    const sel = this.app.tree.selection;
    const adj = o.userData.matAdj;
    let inScene = false; for (let p = o; p; p = p.parent) if (p === this.app.viewer.scene) inScene = true;
    if (!inScene || !adj?.proj || adj.proj !== this.kind || !adj.pm || !sel.some((x) => x === o || x.getObjectById(o.id) || o.getObjectById(x.id)) || this.app.meshEdit) { this.stop(); return; }
    const h = this.helper;
    h.updateMatrix();
    const near = (a, b) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1e-7 * (1 + Math.abs(v)));
    if (this.last && !near(h.matrix, this.last)) { // the wireframe was moved: a new projector
      o.updateWorldMatrix(true, false);
      adj.pm = o.matrixWorld.clone().invert().multiply(h.matrix).toArray().map((v) => +v.toFixed(7));
      this.last = h.matrix.clone();
      const e = this.app.models.entryOf(o);
      if (e) applyLooks(e);
      clearTimeout(this._save); this._save = setTimeout(() => this.app.session.saveState(), 300);
      return;
    }
    if (!near(this.expected(), h.matrix)) this.placeHelper(); // the object (or a material ⌘Z) moved it
  }
}
