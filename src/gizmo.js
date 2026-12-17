// One gizmo for the selected layers: move (arrows and planes), rotate (rings around it) and scale
// (the cubes past the arrow tips), in world (Global) or the layer's own (Local) axes. Built from three
// TransformControls on one pivot at the selection's centre; where their handles overlap, scale wins over
// move and move over rotate. The Transform section of the right panel shows and edits the same values.
// Every change is one undo step (⌘Z / ⌘⇧Z).
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { settings, setSetting } from './settings.js';

const MODES = [['scale', 1], ['translate', 1], ['rotate', 1.8]]; // priority order (first wins), gizmo size
const DEG = 180 / Math.PI;
const PREC = { pos: 2, rot: 1, scale: 3 }; // decimals shown: centimetres, tenths of a degree
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _w = new THREE.Matrix4();

const snap = (o) => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
const put = (o, st) => { o.position.copy(st.p); o.quaternion.copy(st.q); o.scale.copy(st.s); o.updateMatrixWorld(true); };
const same = (a, b) => a.p.equals(b.p) && a.q.equals(b.q) && a.s.equals(b.s);
/** A number for a field: no -0, at most 4 decimals, no trailing zeros. */
const num = (v, d = 3) => { const r = +v.toFixed(d); return Object.is(r, -0) ? 0 : r; };

export class Gizmo {
  constructor(app) {
    this.app = app;
    const v = app.viewer, el = v.renderer.domElement;
    this.proxy = new THREE.Object3D();
    this.proxy.name = 'gizmo pivot';
    v.scene.add(this.proxy);
    this.ctrls = MODES.map(([mode, size]) => {
      const c = new TransformControls(v.camera, el);
      c.setMode(mode);
      c.setSize(size);
      trim(c);
      c.addEventListener('dragging-changed', (e) => (e.value ? this.dragStart(c) : this.dragEnd()));
      c.addEventListener('objectChange', () => this.dragMove(c));
      const h = c.getHelper();
      h.name = `gizmo ${mode}`;
      v.helpers.add(h);
      return c;
    });
    this.objs = [];
    this.pressAt = 0;
    // before OrbitControls / the app see the press: which control has a handle under the pointer?
    const hover = (e) => {
      if (!this.objs.length || this.dragging) return null;
      let win = null;
      for (const c of this.ctrls) {
        c.enabled = true;
        c.flatView = !!this.app.viewer.ortho;
        c.pointerHover(c._getPointer(e));
        if (!win && c.axis) win = c;
      }
      for (const c of this.ctrls) if (c !== win) { c.axis = null; if (win) c.enabled = false; }
      return win;
    };
    el.addEventListener('pointermove', (e) => { if (e.target === el && !e.buttons) hover(e); }, { capture: true });
    el.addEventListener('pointerdown', (e) => {
      this.pressAt = 0;
      if (e.button !== 0 || this.app.spacePan || e.metaKey) return; // ⌘ / Space: the view, not the gizmo
      const win = hover(e);
      if (!win) return;
      this.pressAt = performance.now();
      this.app.orbit.enabled = false; // the press is the gizmo's
    }, { capture: true });
    const up = () => {
      if (this.dragging) return;
      for (const c of this.ctrls) c.enabled = true;
      if (this.pressAt) this.app.orbit.enabled = this.app.mode.orbit;
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  /** The press that just ended was on the gizmo (its click must not select or deselect). */
  get tookClick() { return this.pressAt > 0; }

  get space() { return settings.gizmoSpace === 'local' ? 'local' : 'world'; }

  /** The objects the selection moves: a whole model moves its content (the app keeps its own units and axes above). */
  targets() {
    const out = [];
    for (const o of this.app.tree?.selection || []) {
      if (o.userData.measure) continue;
      const t = o.userData.entry ? o.userData.entry.inner : o;
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  }

  /** Where it can be used: the 3D view with Select, not while editing a mesh. */
  get usable() {
    const a = this.app;
    return a.mode.orbit && (!a.tool || a.tool === 'pick') && !a.meshEdit && !a.matPick && !a.pegman?.armed;
  }

  /** Follow the selection, the mode and the settings (cheap: call it after any of them changes). */
  sync() {
    if (this.dragging) return;
    const t = settings.gizmo !== false && this.usable ? this.targets() : [];
    this.objs = t;
    if (!t.length) {
      for (const c of this.ctrls) { if (c.object) c.detach(); c.axis = null; }
      return;
    }
    this.place();
    for (const c of this.ctrls) {
      c.camera = this.app.viewer.camera;
      c.space = this.space;
      if (c.object !== this.proxy) c.attach(this.proxy);
    }
  }

  /** The pivot: the centre of the selection's box, turned like the (first) layer in Local. */
  place() {
    const box = new THREE.Box3(), tmp = new THREE.Box3();
    for (const o of this.objs) { tmp.setFromObject(o); if (!tmp.isEmpty()) box.union(tmp); }
    const p = this.proxy;
    if (box.isEmpty()) this.objs[0].getWorldPosition(p.position); else box.getCenter(p.position);
    if (this.space === 'local') this.objs[0].getWorldQuaternion(p.quaternion); else p.quaternion.identity();
    p.scale.set(1, 1, 1);
    p.updateMatrixWorld(true);
  }

  dragStart(c) {
    this.dragging = c.mode;
    this.app.orbit.enabled = false;
    this.m0inv = this.proxy.matrixWorld.clone().invert();
    this.start = this.objs.map((o) => ({ o, w: o.matrixWorld.clone(), before: snap(o) }));
  }

  dragMove(c) {
    if (!this.dragging) return;
    const p = this.proxy;
    if (c.mode === 'scale' && settings.scaleLock !== false) {
      // locked: the axis pulled sets all three (keeps the shape)
      const s = p.scale, k = [s.x, s.y, s.z].reduce((a, b) => (Math.abs(Math.log(Math.abs(b) || 1e-9)) > Math.abs(Math.log(Math.abs(a) || 1e-9)) ? b : a), 1);
      s.setScalar(k);
    }
    p.updateMatrixWorld(true);
    const d = _m.multiplyMatrices(p.matrixWorld, this.m0inv);
    for (const st of this.start) setWorld(st.o, _m2.multiplyMatrices(d, st.w));
    this.app.onTransformed(false);
  }

  dragEnd() {
    const mode = this.dragging;
    this.dragging = null;
    for (const c of this.ctrls) c.enabled = true;
    this.app.orbit.enabled = this.app.mode.orbit;
    const st = this.start || [];
    this.start = null;
    for (const s of st) s.after = snap(s.o);
    this.commit(st, { translate: 'Move', rotate: 'Rotate', scale: 'Scale' }[mode]);
    this.sync();
  }

  /** One undo step for the states (each {o, before, after}); nothing if nothing changed. */
  commit(states, what = 'Transform') {
    const ch = states.filter((s) => s.after && !same(s.before, s.after));
    if (!ch.length) { this.app.onTransformed(true); return; }
    for (const s of ch) s.o.userData.moved = true;
    const app = this.app;
    const apply = (k) => { for (const s of ch) put(s.o, s[k]); app.onTransformed(true); this.sync(); };
    const undo = () => { apply('before'); app.toast(`Undo ${what.toLowerCase()}`, '', 900); return () => { apply('after'); return undo; }; };
    app.pushUndo({ undo });
    app.onTransformed(true);
  }

  // ------------------------------------------------------------------ the Transform section (right panel)

  /** The values the fields show: {pos, rot (degrees), scale} or null. Multi: the centre only. */
  values() {
    const t = this.targets();
    if (!t.length) return null;
    const o = t[0];
    const box = new THREE.Box3(), tmp = new THREE.Box3();
    for (const x of t) { tmp.setFromObject(x); if (!tmp.isEmpty()) box.union(tmp); }
    const centre = box.isEmpty() ? o.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
    const local = this.space === 'local';
    let pos;
    if (t.length > 1 || !local) pos = centre;
    else pos = o.position.clone().multiplyScalar(parentScale(o)); // in its parent, in metres
    const e = new THREE.Euler().setFromQuaternion(local ? o.quaternion : o.getWorldQuaternion(new THREE.Quaternion()));
    return { multi: t.length > 1, centre, pos, rot: new THREE.Vector3(e.x * DEG, e.y * DEG, e.z * DEG), scale: o.scale.clone() };
  }

  panelHtml() {
    const v = this.values();
    if (!v) return '';
    const local = this.space === 'local';
    const lock = settings.scaleLock !== false;
    const field = (kind, ax, val, unit, title) => `<label class="xf-field" title="${title}"><span class="xf-ax ax-${ax}" data-k="${kind}" data-a="${ax}" title="Drag to change ${ax.toUpperCase()}">${ax.toUpperCase()}</span><input type="number" step="any" data-k="${kind}" data-a="${ax}" value="${num(val[ax], PREC[kind])}" aria-label="${title} ${ax.toUpperCase()}"></label>`;
    const row = (kind, label, val, unit, title, extra = '') => // unit: in the label's tooltip
      `<div class="xf-row"><span class="xf-label" title="${title}">${label} <span class="xf-unit">${unit}</span></span><div class="xf-fields">${['x', 'y', 'z'].map((a) => field(kind, a, val, unit, title)).join('')}</div>${extra}</div>`;
    const posTitle = v.multi || !local ? 'Centre of the selection in the scene (metres)' : 'Origin of the layer in its parent (metres)';
    return `<div class="divider"></div>
      <div class="section-title">Transform</div>
      <div class="xf-head">
        <div class="segmented small xf-space" role="radiogroup" aria-label="Axes">
          <button type="button" data-sp="world" class="${local ? '' : 'active'}" title="Global: the scene's axes (Y up)">Global</button>
          <button type="button" data-sp="local" class="${local ? 'active' : ''}" title="Local: the layer's own axes">Local</button>
        </div>
        <button type="button" class="icon-btn xf-gz${settings.gizmo !== false ? ' active' : ''}" data-gz title="${settings.gizmo !== false ? 'Hide' : 'Show'} the gizmo in the view">${GZ_ICON}</button>
      </div>
      ${row('pos', 'Position', v.pos, 'm', posTitle)}
      ${v.multi ? '<div class="xf-hint">Rotate and scale several layers with the gizmo</div>' : `
      ${row('rot', 'Rotation', v.rot, '°', local ? 'Rotation in its parent (degrees, XYZ order)' : 'Rotation in the scene (degrees, XYZ order)')}
      ${row('scale', 'Scale', v.scale, '×', 'Scale factor of the layer (1 = as in the file)', `<button type="button" class="icon-btn xf-lock${lock ? ' active' : ''}" data-lock title="${lock ? 'Scale is locked: all axes together (click to unlock)' : 'Scale per axis (click to lock all axes together)'}">${lock ? LOCK_ICON : UNLOCK_ICON}</button>`)}`}`;
  }

  bindPanel(el) {
    el.querySelectorAll('[data-sp]').forEach((b) => { b.onclick = () => this.setSpace(b.dataset.sp); });
    el.querySelector('[data-gz]')?.addEventListener('click', () => this.toggle());
    el.querySelector('[data-lock]')?.addEventListener('click', () => { setSetting('scaleLock', settings.scaleLock === false); this.app.renderSelection(); });
    el.querySelectorAll('.xf-field input').forEach((inp) => {
      inp.addEventListener('change', () => {
        const val = parseFloat(inp.value);
        if (!Number.isFinite(val)) { this.syncInputs(); return; }
        this.begin();
        this.setField(inp.dataset.k, inp.dataset.a, val);
        this.end();
      });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); e.stopPropagation(); });
    });
    // drag the axis letter (like Figma): position 1 cm / rotation 1° / scale 1 % a pixel; Shift ×10
    el.querySelectorAll('.xf-ax').forEach((ax) => {
      ax.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const inp = ax.parentElement.querySelector('input');
        const k = ax.dataset.k, a = ax.dataset.a;
        const v0 = this.values();
        if (!v0) return;
        const start = v0[k][a], x0 = e.clientX;
        this.begin();
        ax.setPointerCapture(e.pointerId);
        document.body.classList.add('xf-scrub');
        const move = (ev) => {
          const step = { pos: 0.01, rot: 1, scale: 0.01 }[k] * (ev.shiftKey ? 10 : 1);
          let val = start + Math.round(ev.clientX - x0) * step;
          if (k === 'scale') val = Math.max(val, 1e-4);
          this.setField(k, a, val);
          inp.value = num(val, PREC[k]);
        };
        const stop = () => {
          ax.removeEventListener('pointermove', move); ax.removeEventListener('pointerup', stop); ax.removeEventListener('pointercancel', stop);
          document.body.classList.remove('xf-scrub');
          this.end();
        };
        ax.addEventListener('pointermove', move); ax.addEventListener('pointerup', stop); ax.addEventListener('pointercancel', stop);
      });
    });
  }

  /** Put the current values in the fields (while dragging the gizmo; not the one being typed in). */
  syncInputs() {
    const el = document.querySelector('#design-selection');
    const v = this.values();
    if (!el || !v) return;
    for (const inp of el.querySelectorAll('.xf-field input')) {
      if (inp === document.activeElement) continue;
      const val = v[inp.dataset.k]?.[inp.dataset.a];
      if (val != null) inp.value = num(val, PREC[inp.dataset.k]);
    }
  }

  begin() { this.edit = this.targets().map((o) => ({ o, before: snap(o) })); }

  end() {
    const st = this.edit || [];
    this.edit = null;
    for (const s of st) s.after = snap(s.o);
    this.commit(st);
    this.syncInputs();
  }

  /** A field changed: kind pos / rot / scale, axis x / y / z. Turns and sizes keep the selection's centre in place. */
  setField(kind, axis, val) {
    const t = this.targets();
    const v = this.values();
    if (!t.length || !v) return;
    const local = this.space === 'local';
    if (kind === 'pos') {
      if (t.length === 1 && local) {
        const o = t[0];
        o.position[axis] = val / parentScale(o);
        o.updateMatrixWorld(true);
      } else {
        const d = _v.set(0, 0, 0); d[axis] = val - v.pos[axis];
        _m.makeTranslation(d.x, d.y, d.z);
        for (const o of t) setWorld(o, _m2.multiplyMatrices(_m, o.matrixWorld));
      }
    } else {
      const o = t[0], c = v.centre;
      const cl = o.worldToLocal(c.clone()); // the centre stays where it is
      if (kind === 'rot') {
        const r = v.rot.clone(); r[axis] = val;
        _q.setFromEuler(new THREE.Euler(r.x / DEG, r.y / DEG, r.z / DEG));
        if (local) o.quaternion.copy(_q);
        else { // the turn in the scene → the turn in its parent
          const pq = o.parent ? o.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
          o.quaternion.copy(pq.invert().multiply(_q));
        }
      } else {
        const lock = settings.scaleLock !== false;
        if (lock) { const f = o.scale[axis] ? val / o.scale[axis] : 1; o.scale.multiplyScalar(f); if (!o.scale[axis]) o.scale.setScalar(val); }
        else o.scale[axis] = val;
      }
      o.updateMatrixWorld(true);
      const nc = o.localToWorld(cl);
      if (o.parent) {
        const a = o.parent.worldToLocal(c.clone()), b = o.parent.worldToLocal(nc.clone());
        o.position.add(a.sub(b));
      } else o.position.add(_v2.copy(c).sub(nc));
      o.updateMatrixWorld(true);
    }
    this.app.onTransformed(false);
    this.place();
  }

  setSpace(sp) {
    setSetting('gizmoSpace', sp === 'local' ? 'local' : 'world');
    this.sync();
    this.app.renderSelection();
    this.app.toast(sp === 'local' ? 'Local axes — the layer\'s own' : 'Global axes — the scene\'s', '', 1000);
  }

  toggle() {
    setSetting('gizmo', settings.gizmo === false);
    this.sync();
    this.app.renderSelection();
    this.app.toast(settings.gizmo !== false ? 'Gizmo on' : 'Gizmo off', '', 900);
  }
}

/** Give o this world matrix (through its parent; a shear, from scaling a turned layer per axis, is dropped). */
function setWorld(o, w) {
  if (o.parent) { o.parent.updateMatrixWorld(); _w.copy(o.parent.matrixWorld).invert().multiply(w); } else _w.copy(w);
  _w.decompose(o.position, o.quaternion, o.scale);
  o.updateMatrixWorld(true);
}

/** Metres per unit of the layer's parent (the model's units). */
function parentScale(o) {
  if (!o.parent) return 1;
  o.parent.getWorldScale(_v2);
  return _v2.x || 1;
}

/**
 * Fewer handles, so the three fit together: one arrow per axis (move), one cube per axis further out (scale),
 * the rings outside both (rotate). No trackball sphere and no screen ring (they would cover the rest).
 */
function trim(c) {
  const g = c._gizmo, mode = c.mode;
  const neg = (h) => { // a handle on the negative side of its axis
    if (!h.geometry.boundingBox) h.geometry.computeBoundingBox();
    const m = h.geometry.boundingBox.getCenter(_v);
    return m.x + m.y + m.z < -0.05;
  };
  for (const part of [g.gizmo[mode], g.picker[mode]]) {
    for (const h of [...part.children]) {
      let drop = false;
      if (mode === 'rotate') drop = h.name === 'E' || h.name === 'XYZE';
      if (mode === 'translate') drop = ['X', 'Y', 'Z'].includes(h.name) && neg(h);
      if (mode === 'scale') drop = !['X', 'Y', 'Z'].includes(h.name) || part === g.gizmo.scale && h.geometry.type !== 'BoxGeometry' || neg(h);
      if (drop) part.remove(h);
    }
  }
  if (mode === 'translate') { // pickers: from the centre to just past the arrow tip
    for (const h of g.picker.translate.children) {
      const d = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[h.name];
      if (!d) continue;
      h.geometry.dispose();
      h.geometry = new THREE.BoxGeometry(0.1 + d[0] * 0.5, 0.1 + d[1] * 0.5, 0.1 + d[2] * 0.5).translate(d[0] * 0.38, d[1] * 0.38, d[2] * 0.38);
    }
  }
  if (mode === 'scale') { // a small cube out at 0.78, and a picker box around it
    for (const part of [g.gizmo.scale, g.picker.scale]) {
      for (const h of part.children) {
        const d = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[h.name];
        const k = part === g.picker.scale ? 0.16 : 0.07;
        h.geometry.dispose();
        h.geometry = new THREE.BoxGeometry(k, k, k).translate(d[0] * 0.78, d[1] * 0.78, d[2] * 0.78);
      }
    }
  }
}

const GZ_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 8V2.5M6.5 4L8 2.5 9.5 4M8 8l4.8 2.8M11.2 11.3l1.6-.5-.4-1.6M8 8l-4.8 2.8M3.6 9.2l-.4 1.6 1.6.5"/><circle cx="8" cy="8" r="1.2"/></svg>';
const LOCK_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const UNLOCK_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.6"/></svg>';

// ------------------------------------------------------------------ remembered between sessions

/** The moved layers of a model as [path from its content ('' = all of it), position, quaternion, scale]. */
export function movedPaths(entry) {
  const out = [];
  const walk = (o, path) => {
    if (o.userData.moved) out.push([path.join('/'), o.position.toArray(), o.quaternion.toArray(), o.scale.toArray()]);
    o.children.forEach((c, i) => { if (!c.userData.measure && !c.userData.lookPart) walk(c, [...path, i]); });
  };
  walk(entry.inner, []);
  return out;
}

/** Put moved layers back where they were (after the deleted ones are taken out, as when they were saved). */
export function applyMovedPaths(entry, list = []) {
  for (const [path, p, q, s] of list || []) {
    let o = entry.inner;
    for (const i of path ? path.split('/') : []) { o = o?.children[+i]; }
    if (!o) continue;
    o.position.fromArray(p); o.quaternion.fromArray(q); o.scale.fromArray(s);
    o.userData.moved = true;
    o.updateMatrixWorld(true);
  }
}
