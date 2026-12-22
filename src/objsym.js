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
import { SymmetryView, SYM_AXES } from './symmetry.js';
import { formatLen } from './scale.js';
import { parseLength } from './gizmo.js';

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
  delete c.userData.symLink;
  LINKS.delete(c);
  c.traverse((x) => { if (x.isMesh) x.geometry = cloneGeom(x.geometry); });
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
    this.view = null;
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
  mirror(sel) {
    const b = this.box(sel);
    if (b.isEmpty()) return null;
    const ax = this.axis, point = ax === 'point', through = settings.osymThrough || 'middle', off = settings.osymOffset || 0;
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

  sectionHtml(sel) {
    if (!this.open || this.app.meshEdit) return '';
    const s = settings, ax = this.axis, th = s.osymThrough || 'middle', ok = this.parts(sel).length;
    const seg = (key, val, cur, label, title, cls = '') => `<button role="radio" aria-checked="${cur === val}" class="${cur === val ? 'active' : ''} ${cls}" data-osym="${key}" data-v="${val}" title="${title}">${label}</button>`;
    return `<div class="divider"></div><div class="section-title">Symmetry</div>
      <div class="row osym-row"><label>Mirror</label><div class="segmented sym-axes" role="radiogroup" aria-label="Mirror across">
        ${SYM_AXES.map(([a, l]) => seg('osymAxis', a, ax, l, `Across the plane square to ${l}${a === 'z' ? ' (up)' : a === 'y' ? ' (depth)' : ''}`, `ax-${a}`)).join('')}
        ${seg('osymAxis', 'point', ax, '•', 'Through a point: every side turns over (a copy lands upside down and back to front)')}</div></div>
      <div class="row osym-row"><label>Through</label><div class="segmented" role="radiogroup" aria-label="Through">
        ${seg('osymThrough', 'origin', th, 'Origin', 'The scene\'s origin (0, 0, 0 — where the grid\'s lines cross)')}
        ${seg('osymThrough', 'middle', th, 'Middle', 'The middle of the selection')}
        ${ax === 'point' ? '' : seg('osymThrough', 'side', th, 'Side', 'The selection\'s side along the axis: the copy lands right next to it')}</div></div>
      <div class="row osym-row"><label for="osym-off">Offset</label><input id="osym-off" class="num" type="text" data-osym-off value="${formatLen(s.osymOffset || 0)}" title="Move the plane along the axis (type a length; ↑ ↓ step, Shift ×10)"></div>
      <div class="row"><label for="osym-live" title="The copy follows its original — moves, turns, scaling and mesh edits — until you move it on its own or Unlink">Live copy (follows the original)</label><input id="osym-live" type="checkbox" data-osym-live${s.osymLive !== false ? ' checked' : ''}></div>
      <div class="btn-row">
        <button class="btn small primary" data-osym-do="copy"${ok ? '' : ' disabled'} title="A mirrored copy of the selection (one ⌘Z)">Mirror copy</button>
        <button class="btn small" data-osym-do="flip"${ok ? '' : ' disabled'} title="Mirror the selection itself (one ⌘Z)">Flip in place</button>
        <button class="btn small" data-osym-close title="Close Symmetry (the plane hides)">Close</button>
      </div>
      ${ok ? '' : '<p class="muted">Select layers (not a whole model) to mirror them.</p>'}`;
  }

  /** The live-link line for a selected copy (Selection section). */
  linkHtml(sel) {
    const c = sel.find((o) => o.userData.symLink && LINKS.has(o));
    if (!c) return '';
    return `<div class="row osym-link"><span class="muted">Live mirror of <b>${(c.userData.symLink.src.name || 'a layer').replace(/</g, '&lt;')}</b></span><button class="btn small" data-osym-unlink title="Stop following the original (the copy stays where it is)">Unlink</button></div>`;
  }

  bind(el, sel) {
    for (const b of el.querySelectorAll('[data-osym]')) b.onclick = () => {
      setSetting(b.dataset.osym, b.dataset.v);
      if (b.dataset.osym === 'osymAxis' && b.dataset.v === 'point' && settings.osymThrough === 'side') setSetting('osymThrough', 'middle');
      this.app.renderSelection();
    };
    el.querySelector('[data-osym-close]')?.addEventListener('click', () => { this.open = false; this.app.renderSelection(); });
    const off = el.querySelector('[data-osym-off]');
    if (off) {
      const set = (v) => { setSetting('osymOffset', v); off.value = formatLen(v); };
      off.onchange = () => { const v = parseLength(off.value); if (v == null) off.value = formatLen(settings.osymOffset || 0); else set(v); };
      off.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); off.onchange(); }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set(+((settings.osymOffset || 0) + (e.key === 'ArrowUp' ? 0.01 : -0.01) * (e.shiftKey ? 10 : 1)).toFixed(4)); }
      };
    }
    el.querySelector('[data-osym-live]')?.addEventListener('change', (e) => setSetting('osymLive', e.target.checked));
    el.querySelector('[data-osym-do="copy"]')?.addEventListener('click', () => this.copy(sel));
    el.querySelector('[data-osym-do="flip"]')?.addEventListener('click', () => this.flip(sel));
    el.querySelector('[data-osym-unlink]')?.addEventListener('click', () => { for (const o of sel) if (o.userData.symLink) this.unlink(o, true); this.app.renderSelection(); });
  }

  /** Mirror copy: ⌘D's copies, moved to their mirror place (and linked when Live). One ⌘Z (the duplicate's). */
  copy(sel) {
    const app = this.app, parts = this.parts(sel), mir = this.mirror(parts);
    if (!parts.length || !mir) return;
    for (const o of parts) o.updateWorldMatrix(true, true);
    const worlds = parts.map((o) => o.matrixWorld.clone());
    const before = app.tree.selection;
    app.tree.setSelection(parts, parts[0]);
    const entry = app.duplicateSelected({ quiet: true });
    if (!entry) { app.tree.setSelection(before, before[0]); return; }
    const copies = [...app.tree.selection], live = settings.osymLive !== false, ops = [];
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
    const kind = mir.n ? 'plane' : 'point', ax = this.axis;
    const size = kind === 'point' ? Math.max(0.03, mir.size.length() * 0.03) : +(Math.max(mir.size.x, mir.size.y, mir.size.z) * 1.4 || 1).toFixed(4);
    let g = null, plane = null;
    const done = app.restructure(e, 'symmetry', ({ move, group, add }) => {
      g = group(par, index, app.uniqueName(par, 'Symmetry'));
      for (let i = 0; i < parts.length; i++) { move(parts[i], g, g.children.length); move(copies[i], g, g.children.length); }
      plane = makeMirrorPlane(kind, size, ax);
      const gp = app.layerPath(e, g);
      add(plane, g, g.children.length, { symp: gp, i: g.children.length, kind, size, ax, name: plane.name });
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
  flip(sel) {
    const app = this.app, parts = this.parts(sel), mir = this.mirror(parts);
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
    const sel = this.app.tree.selection;
    const show = this.open && !this.app.meshEdit && sel.length && this.app.mode.orbit;
    if (!show) { this.view?.hide(); return; }
    const mir = this.mirror(sel);
    if (!mir) { this.view?.hide(); return; }
    this.view ||= new SymmetryView(this.app);
    const col = SYM_AXES.find((x) => x[0] === this.axis)?.[2] ?? 0xffffff;
    if (!mir.n) { this.view.showPoint(mir.c, col, Math.max(0.03, mir.size.length() * 0.02)); return; }
    const big = Math.max(mir.size.length() * 0.75, 0.5);
    this.view.showWorldPlane(mir.c, mir.n, big, col);
  }
}
