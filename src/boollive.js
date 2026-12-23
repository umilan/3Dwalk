// Live Boolean (the bottom bar's Boolean, object mode) — like Symmetry, a relation you can still edit:
// the selected objects go into a "Boolean" group (its own icon in Layers); the first one is what the others are
// taken from (Subtract) or combined with (Union, Intersect). The group shows only the result, worked out anew
// whenever an object in it moves or changes; its objects are hidden and can't be clicked (a click on the result
// selects the group). With the group or anything in it selected, the objects show see-through (so they can be
// picked and moved with the gizmo) and the right panel has the Boolean section: the operation and the main
// Apply — the result becomes a plain mesh in the group's place (one ⌘Z). The group and its operation are kept with
// the session ({ boolg } / { boolApply } steps); saving a file writes the result.
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { meshesOf, itemsOf, combine } from './boolean.js';

const GROUPS = new Set();          // every live Boolean group made or replayed
const REAL = new WeakMap();         // a hidden / see-through object mesh → its own material(s)
const STAND = new WeakMap();        // own material → { hidden, ghost } stand-ins
let INSTANCE = null;
const OP_LABEL = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' };

/** Make g a live Boolean group (op: its session step { boolg, op }). */
export function registerBoolGroup(g, op) { g.userData.boolLive = op; GROUPS.add(g); }

/** A live Boolean group's result mesh (for saving), or null. */
export function boolResultOf(g) { return INSTANCE?.results.get(g)?.mesh || null; }

const within = (o, root) => { for (let x = o; x; x = x.parent) if (x === root) return true; return false; };
const isShown = (o, scene) => { for (let x = o; x; x = x.parent) { if (!x.visible) return false; if (x === scene) return true; } return false; };

/** A stand-in for a material: invisible (hidden) or see-through (ghost); userData.dimOf: the real one. */
function standIn(m, mode) {
  if (!m) return m;
  let s = STAND.get(m);
  if (!s) {
    const mk = (f) => { const d = m.clone(); d.userData = { ...m.userData, editDim: true, dimOf: m, boolStand: true }; f(d); return d; };
    s = { hidden: mk((d) => { d.visible = false; }), ghost: mk((d) => { d.transparent = true; d.depthWrite = false; d.opacity = (m.opacity ?? 1) * 0.28; }) };
    STAND.set(m, s);
  }
  return s[mode];
}

/** The operation's result for group g, in its parent's frame (g's own transform): a mesh or null. */
function resultOf(g) {
  const op = g.userData.boolLive?.op || 'subtract', par = g.parent;
  const ops = g.children.filter((c) => !c.userData.measure && meshesOf(c).length);
  if (ops.length < 2 || !par) return null;
  g.updateMatrix();
  const name = g.name || 'Boolean';
  const own = (x) => (x?.userData?.boolStand ? x.userData.dimOf : x); // their own materials, not the stand-ins
  const items = (o) => itemsOf(o, par).map((it) => ({ ...it, material: Array.isArray(it.material) ? it.material.map(own) : own(it.material) }));
  return combine(g.matrix.clone(), items(ops[0]), ops.slice(1).map(items), op, name);
}

/** Session replay of Apply ({ boolApply: path }): the group becomes its result. */
export function replayBoolApply(p, at) {
  const g = at(p.boolApply);
  if (!g?.parent) return false;
  let m = null;
  try { m = resultOf(g); } catch (e) { console.warn('boolean apply replay', e); return false; }
  const par = g.parent, i = par.children.indexOf(g);
  par.remove(g);
  if (m) { m.name = p.name || m.name; par.add(m); par.children.splice(par.children.indexOf(m), 1); par.children.splice(i, 0, m); }
  return true;
}

export class LiveBoolean {
  constructor(app) {
    this.app = app;
    this.root = new THREE.Group(); // the results (not layers of a model)
    this.root.name = 'Boolean results';
    this.root.userData.boolRoot = true;
    app.viewer.content.add(this.root);
    this.results = new Map(); // group → { mesh, key, t }
    this.touched = new Map(); // group → Set of object meshes given stand-ins
    this._scan = 0;
    INSTANCE = this;
    app.viewer.onUpdate(() => this.update());
  }

  /** The live Boolean group the selection is about: a selected group, something in one, or its result. */
  groupOf(sel) {
    for (const o of sel) {
      if (o?.userData?.boolPart) return o.userData.src;
      for (let x = o; x; x = x.parent) if (x.userData?.boolLive && GROUPS.has(x)) return x;
    }
    return null;
  }

  /** The objects of a group, in order (the first: what the others work on). */
  operandsOf(g) { return g.children.filter((c) => !c.userData.measure && meshesOf(c).length); }

  /** Bottom bar → Boolean: two or more objects into a live Boolean group (one ⌘Z). */
  make(sel) {
    const app = this.app, parts = app.boolTool.parts(sel);
    if (parts.length < 2) { app.toast('Select two or more objects (⇧-click) to combine them', '', 1800); return; }
    const e = app.models.entryOf(parts[0]);
    if (!e || parts.some((o) => app.models.entryOf(o) !== e)) { app.toast('Boolean works on objects of one model', 'warn', 1800); return; }
    const A = app.boolTool.primary(parts), list = [A, ...parts.filter((o) => o !== A)];
    const par = A.parent, index = par.children.indexOf(A);
    let g = null;
    app.restructure(e, 'Boolean', ({ move, group }) => {
      g = group(par, index, app.uniqueName(par, 'Boolean'));
      for (const o of list) move(o, g, g.children.length);
      const op = { boolg: app.layerPath(e, g), op: settings.boolOp || 'subtract' };
      e.deleted.push(op);
      registerBoolGroup(g, op);
    }, { select: () => [g], expand: () => [g] });
    this.update(true);
    app.toast(`Boolean: ${OP_LABEL[g.userData.boolLive.op]} — the group shows the result; Apply makes it a mesh · ⌘Z undoes`, '', 2600);
  }

  /** The operation of a group (one ⌘Z, kept with the session). */
  setOp(g, op) {
    const app = this.app, rec = g.userData.boolLive, was = rec.op;
    if (was === op) return;
    const put = (v) => { rec.op = v; setSetting('boolOp', v); app.session.saveState(); this.update(true); app.renderSelection(); };
    put(op);
    const undo = () => { put(was); app.toast(`Undone: ${OP_LABEL[op]}`, '', 1000); return () => { put(op); return undo; }; };
    app.pushUndo({ undo });
  }

  /** Apply: the result becomes a plain mesh in the group's place (one ⌘Z, kept with the session). */
  apply(g) {
    const app = this.app, e = app.models.entryOf(g), par = g.parent;
    if (!e || !par) return;
    let m;
    try { m = resultOf(g); } catch (err) { console.warn(err); app.toast('Couldn\'t combine these shapes (a Boolean needs closed shapes)', 'warn', 2600); return; }
    const i = par.children.indexOf(g), op = { boolApply: app.layerPath(e, g), name: m?.name }, prevSel = app.tree.selection.slice();
    const ins = (o, k) => { par.add(o); par.children.splice(par.children.indexOf(o), 1); par.children.splice(k, 0, o); };
    const refresh = (sel) => { this.update(true); app.tree.setSelection(sel, sel[0] || null); app.onTransformed(true); };
    const doIt = () => { par.remove(g); if (m) ins(m, i); e.deleted.push(op); refresh(m ? [m] : []); };
    const undoIt = () => { if (m) par.remove(m); ins(g, i); const k = e.deleted.lastIndexOf(op); if (k >= 0) e.deleted.splice(k, 1); refresh(prevSel); };
    doIt();
    const undo = () => { undoIt(); app.toast('Undone: Apply Boolean', '', 1000); return () => { doIt(); app.toast('Redone: Apply Boolean', '', 1000); return undo; }; };
    app.pushUndo({ undo });
    app.toast(m ? `Applied: ${m.name} is a mesh now · ⌘Z undoes` : 'Applied: nothing was left · ⌘Z undoes', '', 2000);
  }

  /** The Boolean section (a live group or something in it selected). */
  sectionHtml(sel) {
    const g = this.app.meshEdit ? null : this.groupOf(sel);
    if (!g) return '';
    const op = g.userData.boolLive.op || 'subtract', ops = this.operandsOf(g), A = ops[0];
    const esc = (s) => String(s || 'Mesh').replace(/[&<"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;' }[c]));
    const seg = (v, label, title) => `<button role="radio" aria-checked="${op === v}" class="${op === v ? 'active' : ''}" data-lbool-op="${v}" title="${title}">${label}</button>`;
    const ok = ops.length >= 2, err = this.results.get(g)?.err;
    return `<div class="divider"></div><div class="section-title">Boolean</div>
      <div class="cut-seg"><label>Operation</label><div class="segmented" role="radiogroup" aria-label="Boolean operation">
        ${seg('union', 'Union', 'One shape: everything the objects cover')}${seg('subtract', 'Subtract', 'The others are taken out of the first one')}${seg('intersect', 'Intersect', 'Only what all of them share')}</div></div>
      ${A ? `<div class="row"><label title="The first object in the group (drag another one to the top in Layers to change it)">${op === 'subtract' ? 'Cut from' : 'First'}</label><span class="val sel-name-val">${esc(A.name)}</span></div>` : ''}
      <p class="muted">${ok ? 'A live relation: move or edit the objects in the group and the result follows. Deselect it to see only the result.' : 'Put two or more objects in the group.'}${err ? ' — couldn\'t work it out (a Boolean needs closed shapes)' : ''}</p>
      <div class="paint-row vs-apply"><button class="btn primary" data-lbool-apply${ok ? '' : ' disabled'} title="Make the result a plain mesh in the group's place (one ⌘Z)">Apply to geometry</button></div>`;
  }

  bind(el, sel) {
    const g = this.groupOf(sel);
    if (!g) return;
    for (const b of el.querySelectorAll('[data-lbool-op]')) b.onclick = () => this.setOp(g, b.dataset.lboolOp);
    el.querySelector('[data-lbool-apply]')?.addEventListener('click', () => this.apply(g));
  }

  /** A click on a result picks its group. */
  redirect(o) { return o?.userData?.boolPart ? o.userData.src : o; }

  /** Each frame: results follow their objects; the objects show see-through while the group is selected, else hide. */
  update(force = false) {
    const app = this.app, scene = app.viewer.scene, now = performance.now();
    if (now - this._scan > 600) { // groups that came in another way (a duplicate, an undo): live too
      this._scan = now;
      for (const e of app.models.entries) e.inner.traverse((o) => { if (o.userData.boolLive && !GROUPS.has(o)) GROUPS.add(o); });
    }
    const sel = app.tree?.selection || [];
    let collide = false;
    const live = new Set();
    for (const g of GROUPS) {
      if (!within(g, scene) || !g.userData.boolLive) continue;
      live.add(g);
      const selected = sel.some((s) => within(s, g) || s?.userData?.boolPart && s.userData.src === g);
      // the result: worked out again when an object moved, changed or the operation did
      const ops = this.operandsOf(g);
      g.updateWorldMatrix(true, true);
      let key = `${g.userData.boolLive.op}|${ops.length}`;
      for (const o of ops) for (const m of meshesOf(o)) key += `|${m.geometry.uuid}:${m.geometry.attributes.position?.version || 0}:${m.matrixWorld.elements.map((v) => v.toFixed(5)).join(',')}`;
      let r = this.results.get(g);
      if (!r) this.results.set(g, (r = { mesh: null, key: '', t: 0 }));
      if (r.key !== key && (force || now - r.t > 90)) {
        r.key = key; r.t = now; r.err = false;
        let m = null;
        try { m = resultOf(g); } catch (err) { console.warn('boolean', err); r.err = true; }
        if (r.mesh) { this.root.remove(r.mesh); r.mesh.geometry.dispose(); }
        r.mesh = m;
        if (m) {
          m.userData = { boolPart: true, src: g };
          this.root.add(m);
        }
        collide = true;
      }
      if (r.mesh) { // placed where the group's parent is
        this.root.updateWorldMatrix(true, false); g.parent.updateWorldMatrix(true, false);
        r.mesh.matrixAutoUpdate = false;
        r.mesh.matrix.copy(this.root.matrixWorld).invert().multiply(g.parent.matrixWorld).multiply(g.matrix);
        r.mesh.matrixWorldNeedsUpdate = true;
        const vis = isShown(g, scene);
        if (r.mesh.visible !== vis) { r.mesh.visible = vis; collide = true; }
      }
      if (app.meshEdit) continue; // (mesh edit sets its own looks)
      // the objects: see-through while selected, hidden (and not clickable) otherwise
      const mode = selected ? 'ghost' : 'hidden';
      let set = this.touched.get(g);
      if (!set) this.touched.set(g, (set = new Set()));
      for (const o of ops) for (const m of meshesOf(o)) {
        set.add(m);
        const cur = m.material, isStand = (x) => x?.userData?.boolStand;
        if (Array.isArray(cur) ? !cur.some(isStand) : !isStand(cur)) REAL.set(m, cur);
        const real = REAL.get(m);
        const want = Array.isArray(real) ? real.map((x) => standIn(x, mode)) : standIn(real, mode);
        if (Array.isArray(want) ? !(Array.isArray(cur) && want.every((x, i) => cur[i] === x)) : cur !== want) m.material = want;
        const hide = mode === 'hidden';
        if (!!m.userData.boolHidden !== hide) { if (hide) m.userData.boolHidden = true; else delete m.userData.boolHidden; collide = true; }
      }
      // meshes that left the group: their own look again
      for (const m of [...set]) if (!within(m, g)) { this.restore(m); set.delete(m); collide = true; }
    }
    for (const [g, r] of [...this.results]) if (!live.has(g)) { if (r.mesh) this.root.remove(r.mesh); this.results.delete(g); collide = true; }
    for (const [g, set] of [...this.touched]) if (!live.has(g)) { for (const m of set) this.restore(m); this.touched.delete(g); collide = true; }
    if (collide) app.scheduleColliderRebuild?.();
  }

  restore(m) {
    const real = REAL.get(m);
    if (real) m.material = real;
    REAL.delete(m);
    delete m.userData.boolHidden;
  }
}
