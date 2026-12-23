// Actions → Symmetry: the selected layers go into a "Symmetry" group with a "Mirror plane" layer (a ball for a
// point), and everything in that group is shown mirrored across the plane — what is added, duplicated, grouped or
// edited there too. Select the plane (in Layers or the view: it shows while something in its group is selected) and
// move / turn it with the gizmo; the Symmetry section turns it square to X / Y / Z or makes it a point, puts it through
// the origin or the original's middle / side, and flips the original in place. The mirrored copies are not layers of
// the model: they are made anew from the group (kept outside it, in this.root), listed greyed in Layers after the
// plane, can't be picked (a click picks the original) and dim while their original is selected; saving writes them
// into the group (exporter.js), and opening such a file turns them back into a Symmetry (adopt).
import { cloneGeom } from './meshsave.js';
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { SYM_AXES } from './symmetry.js';
import { icon } from './icons.js';

const WORLD = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, 1), z: new THREE.Vector3(0, 1, 0) }; // shown axis → scene
const LINKS = new Set(); // (sessions from v0.305: none now) live copies: copy.userData.symLink = { src, m }
let INSTANCE = null; // (for mirroredCopiesOf)
const PLANES = new Set();
const MIRROR_COL = SYM_AXES.find((x) => x[0] === 'x')?.[2] ?? 0xff4d6a; // the mirror's see-through red // every mirror plane layer made (its Symmetry group: its parent)

/** A live mirror: copy follows src through world matrix m — or through the mirror plane layer, when given (the
 *  session replays this). */
export function linkMirror(copy, src, m, plane = null) {
  copy.userData.symLink = { src, m: m.clone(), plane };
  LINKS.add(copy);
}

/** The "Mirror plane" layer: a see-through square (its normal: local Z) or a ball for a point, in the axis' colour. */
export function makeMirrorPlane(kind, size, ax = 'x') {
  const col = MIRROR_COL; // (one colour: the plane turns any way)
  const geo = kind === 'point' ? new THREE.SphereGeometry(size, 16, 12) : new THREE.PlaneGeometry(size, size);
  const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false });
  const m = new THREE.Mesh(geo, mat);
  m.name = kind === 'point' ? 'Mirror point' : 'Mirror plane';
  m.userData.symPlane = { kind, size, ax }; // not walked into, not exported, no looks, no mesh edit
  m.userData.noCollide = true;
  m.renderOrder = 1;
  PLANES.add(m);
  return m;
}

/** What a layer's box covers: itself, and for a Symmetry group its mirrored copies too (they aren't its children). */
export function withMirrors(objs) { return INSTANCE ? objs.flatMap((o) => (o.children?.some((c) => c.userData.symPlane) ? [o, ...INSTANCE.copiesOf(o).filter((c) => c.visible)] : [o])) : objs; }

/** A Symmetry group's mirrored copies (for saving: they aren't layers of the model). */
export function mirroredCopiesOf(g) { return INSTANCE ? INSTANCE.copiesOf(g) : []; }

/** The mirror (world matrix) a plane layer stands for: across its local Z plane, or through its middle (a point). */
export function planeMirror(plane) {
  plane.updateWorldMatrix(true, false);
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  plane.matrixWorld.decompose(p, q, sc);
  if (plane.userData.symPlane?.kind === 'point') {
    return new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeScale(-1, -1, -1)).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
  }
  const R = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
  return R.clone().multiply(new THREE.Matrix4().makeScale(1, 1, -1)).multiply(R.invert());
}

/** Stop a live mirror without a session step (the session replays its own). */
export function unlinkMirror(c) {
  if (!c.userData.symLink) return;
  delete c.userData.symLink;
  LINKS.delete(c);
  c.traverse((x) => { if (x.isMesh) x.geometry = cloneGeom(x.geometry); });
}

/** A see-through stand-in for a material (userData.dimOf: the real one, which saving writes). */
const DIMS = new WeakMap();
function dimOf(m) {
  let d = DIMS.get(m);
  if (!d) { d = m.clone(); d.userData = { ...m.userData, editDim: true, dimOf: m }; d.transparent = true; d.depthWrite = false; DIMS.set(m, d); }
  d.opacity = (m.opacity ?? 1) * 0.3;
  if (d.color && m.color) d.color.copy(m.color);
  if (d.map !== m.map) { d.map = m.map; d.needsUpdate = true; }
  return d;
}

const pathOf = (app, o) => { const e = app.models.entryOf(o), p = []; for (let x = o; x && x !== e.inner; x = x.parent) p.unshift(x.parent.children.indexOf(x)); return { e, path: p.join('/') }; };

function setWorld(o, w) {
  const m = new THREE.Matrix4();
  if (o.parent) { o.parent.updateMatrixWorld(); m.copy(o.parent.matrixWorld).invert().multiply(w); } else m.copy(w);
  m.decompose(o.position, o.quaternion, o.scale);
  o.updateMatrixWorld(true);
}
const near = (a, b) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1e-5 * (1 + Math.abs(v)));

export class ObjectSymmetry {
  constructor(app) {
    this.app = app;
    this.open = false;
    this.root = new THREE.Group(); // the mirrored copies (not layers of a model): { group → { src → copy } }
    this.root.name = 'Mirrored copies';
    this.root.userData.mirrorRoot = true;
    app.viewer.content.add(this.root);
    this.copies = new Map();
    INSTANCE = this;
    app.viewer.onUpdate(() => this.update());
  }

  get axis() { return settings.osymAxis || 'x'; }

  /** The selection's box in the scene (what a layer shows). */
  box(sel) {
    const b = new THREE.Box3();
    for (const o of sel) b.expandByObject(o);
    return b;
  }

  /** The mirror: { M (world matrix), c (the plane's point), n (its normal, or null for a point), size }. */
  mirror(sel, ax = this.axis, through = settings.osymThrough || 'middle', off = settings.osymOffset || 0) {
    const b = this.box(sel);
    if (b.isEmpty()) return null;
    const point = ax === 'point';
    const mid = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3());
    const n = point ? null : WORLD[ax].clone();
    let c;
    if (through === 'origin') c = new THREE.Vector3();
    else if (through === 'side' && n) c = mid.clone().addScaledVector(n, Math.abs(n.dot(size)) / 2); // the + side of the box
    else c = mid.clone();
    if (n) c.addScaledVector(n, off); else c.x += off;
    const T = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z), Ti = new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z);
    let R;
    if (n) R = new THREE.Matrix4().set(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 0, -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 0, -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, 0, 0, 0, 0, 1);
    else R = new THREE.Matrix4().makeScale(-1, -1, -1);
    return { M: T.multiply(R).multiply(Ti), c, n, size, mid };
  }

  /** The layers it works on: like ⌘D's (not whole models or dimension lines). */
  parts(sel) { return this.app.dupParts(sel); }

  /** The mirror plane layer the selection is about: the plane itself, or its Symmetry group or a layer in it. */
  planeOf(sel) {
    for (const o of sel) {
      if (o.userData.symPlane) return o;
      for (const g of [o, o.parent]) { const pl = g?.children?.find((c) => c.userData.symPlane); if (pl) return pl; }
    }
    return null;
  }

  /** The originals a plane mirrors (the live copies' sources). */
  originalsOf(pl) { return pl.parent ? pl.parent.children.filter((c) => !c.userData.symPlane && !c.userData.symGhost) : []; }

  /** A Symmetry group's mirrored copies, in its originals' order (Layers lists them after the plane). */
  copiesOf(g) { const m = this.copies.get(g); return m ? [...m.values()] : []; }

  /** The plane's axis now: 'x' / 'y' / 'z' when square to one, 'point', or '' (turned freely). */
  axisOf(pl) {
    if (pl.userData.symPlane.kind === 'point') return 'point';
    pl.updateWorldMatrix(true, false);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(pl.matrixWorld);
    for (const [a, v] of Object.entries(WORLD)) if (Math.abs(Math.abs(n.dot(v)) - 1) < 1e-4) return a;
    return '';
  }

  /** The Symmetry section: with a mirror plane (or its group) selected — its axis, where it goes through, flip. */
  sectionHtml(sel) {
    const pl = this.app.meshEdit ? null : this.planeOf(sel);
    if (!pl) return '';
    const ax = this.axisOf(pl), point = ax === 'point';
    const seg = (attr, val, on, label, title, cls = '') => `<button role="radio" aria-checked="${on}" class="${on ? 'active' : ''} ${cls}" ${attr}="${val}" title="${title}">${label}</button>`;
    return `<div class="divider"></div><div class="section-title">Symmetry</div>
      <div class="row osym-row"><label>Mirror</label><div class="segmented" role="radiogroup" aria-label="Mirror through">
        ${seg('data-osym-kind', 'point', point, `${icon('mirrorPoint')}Point`, 'Through a point (1D): every side turns over — the copy lands upside down and back to front (one ⌘Z)', 'osym-kind')}
        ${seg('data-osym-kind', 'plane', !point, `${icon('mirrorPlane')}Plane`, 'Across a plane (2D): move and turn it with the gizmo any way you like (one ⌘Z)', 'osym-kind')}</div></div>
      <div class="row osym-row"><label>Through</label><div class="segmented" role="group" aria-label="Put the mirror through">
        ${seg('data-osym-th', 'origin', false, 'Origin', 'Put the mirror through the scene\'s origin (0, 0, 0)')}
        ${seg('data-osym-th', 'middle', false, 'Middle', 'Put the mirror through the middle of the original')}
        ${point ? '' : seg('data-osym-th', 'side', false, 'Side', 'Put the mirror at the original\'s side: the copy lands right next to it')}</div></div>
      <div class="btn-row"><button class="btn small" data-osym-flip title="Mirror the original itself across the plane (one ⌘Z)">Flip in place</button></div>
      <p class="muted">${point ? 'Move the mirror point with the gizmo (it mirrors through its middle)' : 'Move and turn the mirror plane with the gizmo'} — the mirrored copy follows.</p>`;
  }

  /** The live-link line for a selected copy (Selection section). */
  linkHtml(sel) {
    const cs = this.app.meshEdit ? [] : this.linksOf(sel).filter((c) => !c.userData.symLink.plane);
    if (!cs.length) return '';
    const nm = cs.length === 1 ? `<b>${(cs[0].name || 'the copy').replace(/</g, '&lt;')}</b>` : `${cs.length} copies`;
    return `<div class="row osym-link"><span class="muted">${nm} mirrors this (dimmed, locked)</span><button class="btn small" data-osym-unlink title="Make the mirrored copy a layer of its own: it stops following and can be selected and edited">Unlink</button></div>`;
  }

  bind(el, sel) {
    const pl = this.planeOf(sel);
    if (pl) {
      for (const b of el.querySelectorAll('[data-osym-kind]')) b.onclick = () => this.setKind(pl, b.dataset.osymKind);
      for (const b of el.querySelectorAll('[data-osym-th]')) b.onclick = () => this.placeThrough(pl, b.dataset.osymTh);
      el.querySelector('[data-osym-flip]')?.addEventListener('click', () => this.flip(this.originalsOf(pl), planeMirror(pl)));
    }
    el.querySelector('[data-osym-unlink]')?.addEventListener('click', () => { for (const c of this.linksOf(sel)) this.unlink(c, true); this.app.renderSelection(); });
  }

  /** Actions → Symmetry: the selection into a Symmetry group with a mirror plane at its side (one ⌘Z). */
  make(sel) {
    const app = this.app, parts = this.parts(sel), ax = this.axis, mir = this.mirror(parts, ax, ax === 'point' ? 'middle' : 'side', 0);
    if (!parts.length || !mir) return;
    const e = app.models.entryOf(parts[0]);
    if (!e || parts.some((o) => app.models.entryOf(o) !== e)) { app.toast('Symmetry works on layers of one model', 'warn', 1800); return; }
    const par = parts[0].parent, index = par.children.indexOf(parts[0]);
    const kind = mir.n ? 'plane' : 'point';
    const size = kind === 'point' ? Math.max(0.03, mir.size.length() * 0.03) : +(Math.max(mir.size.x, mir.size.y, mir.size.z) * 1.4 || 1).toFixed(4);
    let g = null, plane = null;
    app.restructure(e, 'symmetry', ({ move, group, add }) => {
      g = group(par, index, app.uniqueName(par, 'Symmetry'));
      for (const o of parts) move(o, g, g.children.length);
      plane = makeMirrorPlane(kind, size, ax);
      const pop = { symp: app.layerPath(e, g), i: g.children.length, kind, size, ax, name: plane.name };
      plane.userData.symOp = pop; // its shape changes are kept in this step (editPlane)
      add(plane, g, g.children.length, pop);
      g.updateWorldMatrix(true, false);
      const q = mir.n ? new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), mir.n) : new THREE.Quaternion();
      setWorld(plane, new THREE.Matrix4().compose(mir.c, q, new THREE.Vector3(1, 1, 1)));
      plane.userData.moved = true; // its place is kept with the session
    }, { select: () => [plane], expand: () => [g] });
    this.sync();
    app.toast('Symmetry: everything in the group is mirrored — move or turn the Mirror plane · ⌘Z undoes', '', 2600);
  }

  /** Change a plane (its shape, turn and place) as one ⌘Z, kept with the session. fn makes the change. */
  editPlane(pl, label, fn) {
    const app = this.app, op = pl.userData.symOp;
    const snap = () => ({ geo: pl.geometry, sp: { ...pl.userData.symPlane }, name: pl.name, col: pl.material.color.getHex(), p: pl.position.clone(), q: pl.quaternion.clone(), s: pl.scale.clone() });
    const put = (st) => {
      pl.geometry = st.geo; pl.userData.symPlane = { ...st.sp }; pl.name = st.name; pl.material.color.setHex(st.col);
      pl.position.copy(st.p); pl.quaternion.copy(st.q); pl.scale.copy(st.s); pl.updateMatrixWorld(true);
      if (op) Object.assign(op, { kind: st.sp.kind, size: st.sp.size, ax: st.sp.ax, name: st.name });
      app.session.saveState(); app.tree.render(); app.renderDesign(); app.gizmo?.sync?.();
    };
    const before = snap();
    fn();
    pl.userData.moved = true;
    const after = snap();
    put(after);
    const undo = () => { put(before); app.toast(`Undone: ${label}`, '', 1000); return () => { put(after); return undo; }; };
    app.pushUndo({ undo });
  }

  /** Mirror X / Y / Z / •: turn the plane square to an axis (where it is), or make it a point (or a plane again). */
  /** Mirror Point | Plane: the mirror becomes a point or a plane where it is (a new plane faces X). */
  setKind(pl, kind) {
    if (pl.userData.symPlane.kind === kind) return;
    this.setAxis(pl, kind === 'point' ? 'point' : 'x');
  }

  setAxis(pl, ax) {
    const orig = this.originalsOf(pl), b = this.box(orig), size = b.isEmpty() ? new THREE.Vector3(1, 1, 1) : b.getSize(new THREE.Vector3());
    this.editPlane(pl, 'mirror axis', () => {
      const kind = ax === 'point' ? 'point' : 'plane', was = pl.userData.symPlane.kind;
      if (kind !== was) {
        const sz = kind === 'point' ? Math.max(0.03, size.length() * 0.03) : +(Math.max(size.x, size.y, size.z) * 1.4 || 1).toFixed(4);
        pl.geometry = kind === 'point' ? new THREE.SphereGeometry(sz, 16, 12) : new THREE.PlaneGeometry(sz, sz);
        pl.name = kind === 'point' ? 'Mirror point' : 'Mirror plane';
        pl.userData.symPlane.kind = kind; pl.userData.symPlane.size = sz;
      }
      pl.userData.symPlane.ax = ax;
      pl.updateWorldMatrix(true, false);
      const p = new THREE.Vector3().setFromMatrixPosition(pl.matrixWorld);
      const q = kind === 'point' ? new THREE.Quaternion() : new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), WORLD[ax]);
      setWorld(pl, new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
    });
    this.app.renderSelection();
  }

  /** Through Origin / Middle / Side: put the plane there (keeping its turn). */
  placeThrough(pl, th) {
    const orig = this.originalsOf(pl), b = this.box(orig);
    if (b.isEmpty() && th !== 'origin') return;
    this.editPlane(pl, 'mirror place', () => {
      pl.updateWorldMatrix(true, false);
      const n = pl.userData.symPlane.kind === 'point' ? null : new THREE.Vector3(0, 0, 1).transformDirection(pl.matrixWorld);
      let c = new THREE.Vector3();
      if (th !== 'origin') {
        const mid = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3());
        c = mid.clone();
        if (th === 'side' && n) c.addScaledVector(n, (Math.abs(n.x) * size.x + Math.abs(n.y) * size.y + Math.abs(n.z) * size.z) / 2);
      }
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      pl.matrixWorld.decompose(p, q, sc);
      setWorld(pl, new THREE.Matrix4().compose(c, q, sc));
    });
  }

  /** Flip in place: the selection itself mirrored (a gizmo-like step: one ⌘Z, kept as a move). */
  flip(sel, M = null) {
    const app = this.app, parts = M ? sel : this.parts(sel), mir = M ? { M } : this.mirror(parts);
    if (!parts.length || !mir) return;
    const snap = (o) => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
    const states = parts.map((o) => ({ o, before: snap(o) }));
    for (const s of states) { s.o.updateWorldMatrix(true, false); setWorld(s.o, mir.M.clone().multiply(s.o.matrixWorld)); s.after = snap(s.o); }
    app.gizmo.commit(states, 'Mirror');
    app.renderDesign();
    app.toast('Mirrored in place · ⌘Z undoes', '', 1400);
  }

  /** Stop following (moved on its own, or Unlink): kept with the session. */
  unlink(c, quiet = false) {
    if (!c.userData.symLink) return;
    delete c.userData.symLink;
    LINKS.delete(c);
    // its own shape again, so editing one no longer changes the other
    c.traverse((x) => { if (x.isMesh) x.geometry = cloneGeom(x.geometry); });
    if (this.app.models.entryOf(c)) { const { e, path } = pathOf(this.app, c); e.deleted.push({ sym: path, off: true }); this.app.session.saveState(); }
    if (!quiet) this.app.toast('Mirror copy moved on its own — it no longer follows the original', '', 2000); else this.app.toast('Unlinked: the copy stays as it is', '', 1400);
  }

  /** Each frame: live copies follow; the plane shows while the section is open. */
  update() {
    for (const c of LINKS) {
      const L = c.userData.symLink;
      if (!L) { LINKS.delete(c); continue; }
      let inScene = false;
      for (let x = c; x; x = x.parent) if (x === this.app.viewer.scene) inScene = true;
      let srcIn = false;
      for (let x = L.src; x; x = x.parent) if (x === this.app.viewer.scene) srcIn = true;
      if (!inScene || !srcIn) continue;
      if (L.plane) { // the mirror plane layer sets the mirror (moved / turned with the gizmo)
        let plIn = false;
        for (let x = L.plane; x; x = x.parent) if (x === this.app.viewer.scene) plIn = true;
        if (plIn) L.m = planeMirror(L.plane);
      }
      c.updateWorldMatrix(true, false);
      if (L.last && !near(c.matrixWorld, L.last) && !this.app._replaying) { this.unlink(c); continue; } // moved on its own
      L.src.updateWorldMatrix(true, true);
      const w = L.m.clone().multiply(L.src.matrixWorld);
      if (!near(w, c.matrixWorld)) setWorld(c, w);
      L.last = c.matrixWorld.clone();
      const a = [], b = [];
      L.src.traverse((x) => { if (x.isMesh) a.push(x); });
      c.traverse((x) => { if (x.isMesh) b.push(x); });
      if (a.length === b.length) b.forEach((m, k) => { if (m.geometry !== a[k].geometry) m.geometry = a[k].geometry; });
    }
    this.sync();
    this.showState();
  }

  /** The mirror plane shows only while something in its Symmetry group is selected; a live copy dims while its
   *  original is selected (it can't be picked itself — a click picks the original). */
  showState() {
    const sel = this.app.tree.selection;
    for (const pl of PLANES) {
      const g = pl.parent, show = !!g && inScene(pl, this.app.viewer.scene) && sel.some((s) => within(s, g));
      if (pl.material.visible !== show) pl.material.visible = show;
    }
  }

  /**
   * The mirrored copies, made anew to match each Symmetry group: one per original (a layer of the group other than
   * the plane), the same tree of layers sharing shapes and materials, placed by the mirror; dimmed where the original
   * is selected. Copies of groups that are gone are dropped.
   */
  sync() {
    const app = this.app, scene = app.viewer.scene, selSet = new Set(app.tree.selection);
    let changed = false;
    const live = new Set();
    for (const pl of PLANES) {
      const g = pl.parent;
      if (!g || !inScene(pl, scene)) continue;
      live.add(g);
      const M = planeMirror(pl), orig = this.originalsOf(pl);
      let m = this.copies.get(g);
      if (!m) this.copies.set(g, (m = new Map()));
      for (const [src, c] of m) if (!orig.includes(src)) { this.root.remove(c); m.delete(src); changed = true; }
      const order = [];
      for (const src of orig) {
        let c = m.get(src);
        if (!c) { c = cloneNode(src); m.set(src, c); this.root.add(c); changed = true; }
        order.push([src, c]);
        c.name = `${src.name || 'Layer'} mirrored`;
        c.visible = isShown(src, scene);
        src.updateWorldMatrix(true, false);
        c.matrixAutoUpdate = false;
        this.root.updateWorldMatrix(true, false);
        c.matrix.copy(this.root.matrixWorld).invert().multiply(M).multiply(src.matrixWorld);
        c.matrixWorldNeedsUpdate = true;
        if (syncNode(src, c, false, selSet, true)) changed = true;
      }
      if (order.some(([s], i) => [...m.keys()][i] !== s)) this.copies.set(g, new Map(order)); // the originals' order
    }
    for (const g of [...this.copies.keys()]) if (!live.has(g)) { for (const c of this.copies.get(g).values()) this.root.remove(c); this.copies.delete(g); changed = true; }
    if (changed) { app.tree.render(); app.scheduleColliderRebuild?.(); }
  }

  /** Layers saved from FreeDee (or anything named so) opened again: a "Mirror plane" / "Mirror point" marker makes its
   *  group a Symmetry again (its "… mirrored" layers are dropped: they are made anew). */
  adopt(entry) {
    const marks = [];
    entry.inner.traverse((o) => { if (/^mirror[ _](plane|point)(\.\d+|_\d+)?$/i.test(o.name || '') && !o.userData.symPlane && o.parent) marks.push(o); });
    for (const mk of marks) {
      let g = mk.parent;
      if (g === entry.inner || !/^symmetry/i.test(g.name || '')) { // flat (OBJ) or a file's group: its layers into a Symmetry group
        const ng = new THREE.Group(); ng.name = 'Symmetry';
        for (const k of [...g.children]) ng.add(k);
        g.add(ng); g = ng;
      }
      const point = /point/i.test(mk.name);
      g.updateWorldMatrix(true, true);
      // where it stands: a node (glTF / USD), or its points (OBJ: the 4 corners, or the middle)
      const pos = mk.geometry?.attributes?.position;
      let w, size = +mk.userData?.size || 0;
      if (pos && pos.count >= 1) {
        const P = (i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mk.matrixWorld);
        const c = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) c.add(P(i));
        c.divideScalar(pos.count);
        let q = new THREE.Quaternion();
        if (!point && pos.count >= 4) {
          const a = P(0), b = P(1), d = P(3), u = b.clone().sub(a), v = d.clone().sub(a);
          q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), u.clone().cross(v).normalize());
          size = size || u.length();
        }
        w = new THREE.Matrix4().compose(c, q, new THREE.Vector3(1, 1, 1));
      } else {
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
        mk.matrixWorld.decompose(p, q, sc);
        w = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
      }
      const kids = g.children.filter((k) => k !== mk && !/[ _]mirrored(\.\d+|_\d+)?$/i.test(k.name || ''));
      if (!size) { const b = new THREE.Box3(); for (const k of kids) b.expandByObject(k); size = b.isEmpty() ? 1 : Math.max(...b.getSize(new THREE.Vector3()).toArray()) * 1.4; }
      if (point) size = Math.min(size, 0.1);
      const n = new THREE.Vector3(0, 0, 1).transformDirection(w);
      const ax = point ? 'point' : (Object.entries(WORLD).find(([, v]) => Math.abs(v.dot(n)) > 0.999)?.[0] || 'x');
      const pl = makeMirrorPlane(point ? 'point' : 'plane', +size.toFixed(4), ax);
      for (const k of [...g.children]) if (k === mk || !kids.includes(k)) g.remove(k); // the marker and the old copies
      if (entry.pointClouds) entry.pointClouds = entry.pointClouds.filter((x) => x !== mk); // (OBJ: its points)
      g.add(pl);
      setWorld(pl, w);
    }
    return marks.length;
  }

  /** Clicking or selecting a live copy (or a part of it) picks the matching part of its original. */
  redirect(o) {
    if (o?.userData?.symPart) return o.userData.src || o; // a mirrored copy's part: the original's
    for (let x = o; x; x = x.parent) {
      const L = x.userData?.symLink;
      if (!L || !LINKS.has(x)) continue;
      if (x === o) return L.src;
      const a = [], b = [];
      x.traverse((n) => a.push(n)); L.src.traverse((n) => b.push(n));
      return a.length === b.length ? b[a.indexOf(o)] : L.src;
    }
    return o;
  }

  copyRootOf(o) { for (let x = o; x; x = x.parent) if (x.parent === this.root) return x; return null; }

  /** The shown mirror planes hit by a ray (they aren't in the walk collider), nearest first. */
  pickPlanes(rc) {
    const list = [...PLANES].filter((pl) => pl.material.visible && pl.visible && inScene(pl, this.app.viewer.scene));
    return list.length ? rc.intersectObjects(list, false) : [];
  }

  /** The live copies the selection is about: of a selected original, or of a selected plane / Symmetry group. */
  linksOf(sel) {
    const pl = this.planeOf(sel);
    return [...LINKS].filter((c) => { const L = c.userData.symLink; return L && (sel.includes(L.src) || (pl && L.plane === pl)); });
  }
}

const within = (o, root) => { for (let x = o; x; x = x.parent) if (x === root) return true; return false; };
const inScene = (o, scene) => within(o, scene);
const isShown = (o, scene) => { let x = o; for (; x; x = x.parent) { if (!x.visible) return false; if (x === scene) return true; } return false; };
const kidsOf = (o) => o.children.filter((k) => !k.userData.lookPart && !k.userData.measurePart && !k.userData.symPlane && !k.userData.measure);

/** A copy of a layer's tree for the mirror: the same shapes and materials, no data of its own. */
function cloneNode(a) {
  const ud = a.userData;
  a.userData = {};
  const kids = a.children;
  a.children = [];
  const c = a.clone(false);
  a.userData = ud; a.children = kids;
  c.userData = { symPart: true, src: a, noCollide: !!ud.noCollide };
  for (const k of kidsOf(a)) c.add(cloneNode(k));
  return c;
}

/** Keep a copy's tree like its original's (top: placed by the mirror already); true when its layers changed. */
function syncNode(a, b, dim, selSet, top = false) {
  let changed = false;
  dim = dim || selSet.has(a);
  if (!top) { b.position.copy(a.position); b.quaternion.copy(a.quaternion); b.scale.copy(a.scale); b.visible = a.visible; if (b.name !== a.name) { b.name = a.name; changed = true; } }
  if (a.isMesh || a.isPoints || a.isLine) {
    if (b.geometry !== a.geometry) b.geometry = a.geometry;
    const base = a.material, want = dim ? (Array.isArray(base) ? base.map(dimOf) : dimOf(base)) : base;
    if (Array.isArray(want) ? !(Array.isArray(b.material) && want.every((x, i) => b.material[i] === x)) : b.material !== want) b.material = want;
  }
  const ak = kidsOf(a), own = () => b.children.filter((k) => !k.userData.paintOverlay); // (its paint overlay is its own: paintlayer.js)
  let bk = own();
  if (ak.length !== bk.length || ak.some((k, i) => bk[i].userData.src !== k)) {
    const have = new Map(bk.map((k) => [k.userData.src, k]));
    for (const k of bk) b.remove(k);
    for (const k of ak) b.add(have.get(k) || cloneNode(k));
    changed = true;
    bk = own();
  }
  ak.forEach((k, i) => { if (syncNode(k, bk[i], dim, selSet)) changed = true; });
  return changed;
}
