// Actions → Symmetry: mirror the selected layers across a plane of the scene (square to X, Y depth or Z up) or
// through a point. The plane goes through the scene's origin, the selection's middle or its side (the copy then
// lands right next to it), moved by Offset; it shows in the view like Sculpt's symmetry (symmetry.js): a
// see-through sheet in the axis' colour, or a ball for a point.
// Mirror copy: a mirrored duplicate (⌘D's copy, in Layers right after the original). Live: the copy keeps
// following its original — moves, turns, scaling and mesh edits (it shares the shape) — until it is moved on its
// own (then it lets go) or Unlink. Flip in place: the selection itself is mirrored. One ⌘Z each; kept with the session.
// A live copy goes into a "Symmetry" group with its original and a "Mirror plane" layer (a ball for a point): select
// the plane (in Layers or the view) and move / turn it with the gizmo — the copy follows.
import { cloneGeom } from './meshsave.js';
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { SYM_AXES } from './symmetry.js';

const WORLD = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, 1), z: new THREE.Vector3(0, 1, 0) }; // shown axis → scene
const LINKS = new Set(); // live copies: copy.userData.symLink = { src, m }

/** A live mirror: copy follows src through world matrix m — or through the mirror plane layer, when given (the
 *  session replays this). */
export function linkMirror(copy, src, m, plane = null) {
  copy.userData.symLink = { src, m: m.clone(), plane };
  LINKS.add(copy);
}

/** The "Mirror plane" layer: a see-through square (its normal: local Z) or a ball for a point, in the axis' colour. */
export function makeMirrorPlane(kind, size, ax = 'x') {
  const col = SYM_AXES.find((x) => x[0] === ax)?.[2] ?? 0xffffff;
  const geo = kind === 'point' ? new THREE.SphereGeometry(size, 16, 12) : new THREE.PlaneGeometry(size, size);
  const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: kind === 'point' ? 0.6 : 0.18, side: THREE.DoubleSide, depthWrite: false });
  const m = new THREE.Mesh(geo, mat);
  m.name = kind === 'point' ? 'Mirror point' : 'Mirror plane';
  m.userData.symPlane = { kind, size, ax }; // not walked into, not exported, no looks, no mesh edit
  m.userData.noCollide = true;
  m.renderOrder = 1;
  return m;
}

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
  setDim(c, false);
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

/** Dim a live copy (its original is selected) or show it as it is again. */
function setDim(c, on) {
  c.traverse((x) => {
    if (!x.isMesh) return;
    const was = x.userData.symDim;
    if (on) {
      if (was && x.material === was.shown) { x.material = Array.isArray(was.orig) ? was.orig.map(dimOf) : dimOf(was.orig); was.shown = x.material; return; }
      const orig = x.material; // (new, or changed meanwhile)
      x.material = Array.isArray(orig) ? orig.map(dimOf) : dimOf(orig);
      x.userData.symDim = { orig, shown: x.material };
    } else if (was) {
      if (x.material === was.shown) x.material = was.orig;
      delete x.userData.symDim;
    }
  });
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
  originalsOf(pl) { return [...LINKS].filter((c) => c.userData.symLink?.plane === pl).map((c) => c.userData.symLink.src); }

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
      <div class="row osym-row"><label>Mirror</label><div class="segmented sym-axes" role="radiogroup" aria-label="Mirror across">
        ${SYM_AXES.map(([a, l]) => seg('data-osym-ax', a, ax === a, l, `Turn the plane square to ${l}${a === 'z' ? ' (up)' : a === 'y' ? ' (depth)' : ''} (one ⌘Z)`, `ax-${a}`)).join('')}
        ${seg('data-osym-ax', 'point', point, '•', 'Through a point: every side turns over (the copy lands upside down and back to front)')}</div></div>
      <div class="row osym-row"><label>Through</label><div class="segmented" role="group" aria-label="Put the mirror through">
        ${seg('data-osym-th', 'origin', false, 'Origin', 'Put the mirror through the scene\'s origin (0, 0, 0)')}
        ${seg('data-osym-th', 'middle', false, 'Middle', 'Put the mirror through the middle of the original')}
        ${point ? '' : seg('data-osym-th', 'side', false, 'Side', 'Put the mirror at the original\'s side: the copy lands right next to it')}</div></div>
      <div class="btn-row"><button class="btn small" data-osym-flip title="Mirror the original itself across the plane (one ⌘Z)">Flip in place</button></div>
      <p class="muted">Select ${point ? 'the mirror point' : 'the mirror plane'} and move or turn it with the gizmo — the mirrored copy follows.</p>`;
  }

  /** The live-link line for a selected copy (Selection section). */
  linkHtml(sel) {
    const cs = this.app.meshEdit ? [] : this.linksOf(sel);
    if (!cs.length) return '';
    const nm = cs.length === 1 ? `<b>${(cs[0].name || 'the copy').replace(/</g, '&lt;')}</b>` : `${cs.length} copies`;
    return `<div class="row osym-link"><span class="muted">${nm} mirrors this (dimmed, locked)</span><button class="btn small" data-osym-unlink title="Make the mirrored copy a layer of its own: it stops following and can be selected and edited">Unlink</button></div>`;
  }

  bind(el, sel) {
    const pl = this.planeOf(sel);
    if (pl) {
      for (const b of el.querySelectorAll('[data-osym-ax]')) b.onclick = () => this.setAxis(pl, b.dataset.osymAx);
      for (const b of el.querySelectorAll('[data-osym-th]')) b.onclick = () => this.placeThrough(pl, b.dataset.osymTh);
      el.querySelector('[data-osym-flip]')?.addEventListener('click', () => this.flip(this.originalsOf(pl), planeMirror(pl)));
    }
    el.querySelector('[data-osym-unlink]')?.addEventListener('click', () => { for (const c of this.linksOf(sel)) this.unlink(c, true); this.app.renderSelection(); });
  }

  /** Actions → Symmetry…: a live mirrored copy right away (in a Symmetry group with a mirror plane to move). */
  make(sel) {
    const ax = this.axis;
    this.copy(sel, { live: true, ax, through: ax === 'point' ? 'middle' : 'side' });
  }

  /** Change a plane (its shape, turn and place) as one ⌘Z, kept with the session. fn makes the change. */
  editPlane(pl, label, fn) {
    const app = this.app, op = pl.userData.symOp;
    const snap = () => ({ geo: pl.geometry, sp: { ...pl.userData.symPlane }, name: pl.name, col: pl.material.color.getHex(), p: pl.position.clone(), q: pl.quaternion.clone(), s: pl.scale.clone() });
    const put = (st) => {
      pl.geometry = st.geo; pl.userData.symPlane = { ...st.sp }; pl.name = st.name; pl.material.color.setHex(st.col);
      pl.material.opacity = st.sp.kind === 'point' ? 0.6 : 0.18;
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
      pl.material.color.setHex(SYM_AXES.find((x) => x[0] === ax)?.[2] ?? 0xffffff);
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

  /** Mirror copy: ⌘D's copies, moved to their mirror place (and linked when Live). One ⌘Z (the duplicate's). */
  copy(sel, opts = {}) {
    const app = this.app, parts = this.parts(sel), mir = this.mirror(parts, opts.ax, opts.through, opts.ax ? 0 : undefined);
    if (!parts.length || !mir) return;
    for (const o of parts) o.updateWorldMatrix(true, true);
    const worlds = parts.map((o) => o.matrixWorld.clone());
    const before = app.tree.selection;
    app.tree.setSelection(parts, parts[0]);
    const entry = app.duplicateSelected({ quiet: true });
    if (!entry) { app.tree.setSelection(before, before[0]); return; }
    const copies = [...app.tree.selection], live = opts.live ?? settings.osymLive !== false, ops = [];
    copies.forEach((c, i) => {
      const src = parts[i];
      setWorld(c, mir.M.clone().multiply(worlds[i]));
      c.userData.moved = true;
      c.name = `${src.name || 'Layer'} mirrored`;
      if (live) {
        // share the shape, so mesh edits of the original show in the copy too
        const a = [], b = [];
        src.traverse((x) => { if (x.isMesh) a.push(x); });
        c.traverse((x) => { if (x.isMesh) b.push(x); });
        if (a.length === b.length) b.forEach((m, k) => { m.geometry = a[k].geometry; });
      }
      const { e, path } = pathOf(app, c);
      e.deleted.push({ ren: path, name: c.name }); ops.push({ e, op: e.deleted[e.deleted.length - 1], c });
    });
    // the duplicate's undo takes these with it
    const undo0 = entry.undo;
    const takeOps = () => { for (const { e, op, c } of ops) { const i = e.deleted.lastIndexOf(op); if (i >= 0) e.deleted.splice(i, 1); LINKS.delete(c); } };
    const putOps = () => { for (const { e, op, c } of ops) { e.deleted.push(op); if (c.userData.symLink) LINKS.add(c); } };
    const wrap = (u) => () => { takeOps(); const r = u(); return () => { const u2 = r(); putOps(); app.session.saveState(); return wrap(u2); }; };
    entry.undo = wrap(undo0);
    if (live) this.groupLive(parts, copies, mir, entry);
    app.onTransformed?.(true);
    app.session.saveState();
    app.tree.render();
    app.renderDesign();
    app.toast(`Mirrored copy${copies.length > 1 ? `: ${copies.length} layers` : ` of ${parts[0].name || 'the layer'}`}${live ? ' — live: it follows the original' : ''} · ⌘Z undoes`, '', 2200);
  }

  /**
   * Live copy: the originals, their copies and a mirror plane layer into a "Symmetry" group (one ⌘Z together with
   * the copy); the copies follow the plane from then on.
   */
  groupLive(parts, copies, mir, dupEntry) {
    const app = this.app, e = app.models.entryOf(parts[0]);
    if (!e || copies.some((c) => app.models.entryOf(c) !== e)) { copies.forEach((c, i) => linkMirror(c, parts[i], mir.M)); return; }
    const par = parts[0].parent, index = par.children.indexOf(parts[0]);
    const kind = mir.n ? 'plane' : 'point', ax = mir.n ? (Object.entries(WORLD).find(([, v]) => Math.abs(v.dot(mir.n)) > 0.999)?.[0] || 'x') : 'point';
    const size = kind === 'point' ? Math.max(0.03, mir.size.length() * 0.03) : +(Math.max(mir.size.x, mir.size.y, mir.size.z) * 1.4 || 1).toFixed(4);
    let g = null, plane = null;
    const done = app.restructure(e, 'symmetry', ({ move, group, add }) => {
      g = group(par, index, app.uniqueName(par, 'Symmetry'));
      for (let i = 0; i < parts.length; i++) { move(parts[i], g, g.children.length); move(copies[i], g, g.children.length); }
      plane = makeMirrorPlane(kind, size, ax);
      const gp = app.layerPath(e, g);
      const pop = { symp: gp, i: g.children.length, kind, size, ax, name: plane.name };
      plane.userData.symOp = pop; // its shape changes are kept in this step (editPlane)
      add(plane, g, g.children.length, pop);
      // where it stands: the mirror's point, its normal along the plane's Z
      g.updateWorldMatrix(true, false);
      const q = mir.n ? new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), mir.n) : new THREE.Quaternion();
      setWorld(plane, new THREE.Matrix4().compose(mir.c, q, new THREE.Vector3(1, 1, 1)));
      plane.userData.moved = true; // its place is kept with the session
      const pp = app.layerPath(e, plane);
      copies.forEach((c, i) => {
        linkMirror(c, parts[i], mir.M, plane);
        e.deleted.push({ sym: app.layerPath(e, c), src: app.layerPath(e, parts[i]), m: mir.M.toArray().map((v) => +v.toFixed(6)), plane: pp });
      });
    }, { select: () => [plane], expand: () => [g] });
    if (!done) return;
    // one ⌘Z with the copy: the grouping's step and the duplicate's together
    const st = app.undoStack, at = st.lastIndexOf(dupEntry);
    if (at < 0) return;
    const u2 = st.pop(), u1 = st.splice(at)[0]; // (selection steps in between go: the grouping's undo selects anyway)
    const both = (ua, ub) => () => { const ra = ua(); const rb = ub(); return () => { const ub2 = rb(); const ua2 = ra(); return both(ua2, ub2); }; };
    app.pushUndo({ undo: both(u2.undo, u1.undo) });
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
    setDim(c, false);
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
    this.showState();
  }

  /** The mirror plane shows only while something in its Symmetry group is selected; a live copy dims while its
   *  original is selected (it can't be picked itself — a click picks the original). */
  showState() {
    const sel = this.app.tree.selection, scene = this.app.viewer.scene;
    const within = (o, root) => { for (let x = o; x; x = x.parent) if (x === root) return true; return false; };
    const planes = new Set();
    for (const c of LINKS) {
      const L = c.userData.symLink;
      if (L?.plane) planes.add(L.plane);
      setDim(c, !!L && sel.some((s) => within(s, L.src)));
    }
    for (const pl of planes) {
      const g = pl.parent, show = !!g && within(pl, scene) && sel.some((s) => within(s, g));
      if (pl.material.visible !== show) pl.material.visible = show;
    }
  }

  /** Clicking or selecting a live copy (or a part of it) picks the matching part of its original. */
  redirect(o) {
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

  /** The shown mirror planes hit by a ray (they aren't in the walk collider), nearest first. */
  pickPlanes(rc) {
    const list = [];
    for (const c of LINKS) { const pl = c.userData.symLink?.plane; if (pl?.material.visible && !list.includes(pl)) list.push(pl); }
    return list.length ? rc.intersectObjects(list, false) : [];
  }

  /** The live copies the selection is about: of a selected original, or of a selected plane / Symmetry group. */
  linksOf(sel) {
    const pl = this.planeOf(sel);
    return [...LINKS].filter((c) => { const L = c.userData.symLink; return L && (sel.includes(L.src) || (pl && L.plane === pl)); });
  }
}
