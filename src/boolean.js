// Actions → Boolean and Cut (object mode).
// Boolean: two or more selected objects (meshes or groups — a group counts as everything in it) become one mesh:
// Union (all of them), Subtract (the others taken out of the first — the primary selection) or Intersect (only what
// they share). The others go, unless "Keep the others" is on.
// Cut: a cutter shows on the canvas while the section is open — a plane (with an arrow to the side it takes), a box,
// a sphere or a cylinder, red and see-through — placed with the gizmo (move, turn, scale); Apply cuts every
// selected object: Cut away removes what is inside the cutter (the arrow's side of the plane), Keep (crop) keeps only
// that, Keep both splits it into the two pieces. While Cut is open the right panel shows only it (an X closes it)
// and the Select tool is off; Apply cuts, closes Cut and brings Select back. Each Apply is one ⌘Z. Both are kept with the session as steps that are worked out again on reload
// ({bool} / {cut} in the layer edits), so the result stays a plain mesh that can be edited, cut or combined again.
import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { settings, setSetting } from './settings.js';
import { buildPrimitive, primParams } from './primitives.js';
import { markEdited, isEdited } from './meshsave.js';

const OPS = { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION };
const SIGN = { union: '+', subtract: '−', intersect: '∩' };
const OP_LABEL = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' };
const CUTTER = 0xff5a5a;
const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

/** The meshes in o (o itself if a mesh), without dimension lines, notes and look parts. */
export function meshesOf(o) {
  const out = [];
  const walk = (x) => {
    if (x.userData.measure || x.userData.lookPart) return;
    if (x.isMesh && x.geometry?.attributes?.position) out.push(x);
    for (const c of x.children) walk(c);
  };
  walk(o);
  return out;
}

/** Non-indexed geometry with position / normal / uv of the meshes, in frame space (inv: world → frame), one group
 *  per material: { geom, mats }. */
function brushGeometry(items, inv) {
  const P = [], N = [], U = [], groups = [], mats = [];
  const v = new THREE.Vector3(), nv = new THREE.Vector3(), M = new THREE.Matrix4(), NM = new THREE.Matrix3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const m of items) {
    M.multiplyMatrices(inv, m.rel);
    NM.getNormalMatrix(M);
    const flip = M.determinant() < 0;
    const g = m.geometry, pos = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv, idx = g.index;
    const n = idx ? idx.count : pos.count;
    const ranges = g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }];
    for (const r of ranges) {
      const mat = Array.isArray(m.material) ? m.material[r.materialIndex ?? 0] || m.material[0] : m.material;
      let mi = mats.indexOf(mat);
      if (mi < 0) { mi = mats.length; mats.push(mat); }
      const start = P.length / 3;
      const end = Math.min(n, r.start + r.count);
      for (let i = r.start; i + 2 < end; i += 3) {
        const corner = flip ? [i, i + 2, i + 1] : [i, i + 1, i + 2];
        const vi = corner.map((k) => (idx ? idx.getX(k) : k));
        for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, vi[k]).applyMatrix4(M); P.push(v.x, v.y, v.z); }
        if (nrm) for (let k = 0; k < 3; k++) { nv.fromBufferAttribute(nrm, vi[k]).applyMatrix3(NM).normalize(); N.push(nv.x, nv.y, nv.z); }
        else {
          const o = P.length - 9;
          a.fromArray(P, o); b.fromArray(P, o + 3); c.fromArray(P, o + 6);
          nv.subVectors(b, a).cross(c.sub(a)).normalize();
          for (let k = 0; k < 3; k++) N.push(nv.x, nv.y, nv.z);
        }
        for (let k = 0; k < 3; k++) U.push(uv ? uv.getX(vi[k]) : 0, uv ? uv.getY(vi[k]) : 0);
      }
      const count = P.length / 3 - start;
      if (count) groups.push({ start, count, materialIndex: mi });
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  for (const g of groups) geom.addGroup(g.start, g.count, g.materialIndex);
  return { geom, mats };
}

function brushOf(items, inv) {
  const { geom, mats } = brushGeometry(items, inv);
  const br = new Brush(geom, mats);
  br.updateMatrixWorld();
  return br;
}

/** A result brush as a mesh in frame space (only the materials it uses; indexed), or null if nothing is left. */
function toMesh(r, name) {
  const g = r.geometry, mats = Array.isArray(r.material) ? r.material : [r.material];
  const n = g.attributes.position?.count || 0;
  if (n < 3) return null;
  const used = [], groups = [];
  for (const gr of g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }]) {
    if (!gr.count) continue;
    const mat = mats[gr.materialIndex ?? 0] || mats[0];
    let mi = used.indexOf(mat);
    if (mi < 0) { mi = used.length; used.push(mat); }
    groups.push({ start: gr.start, count: gr.count, materialIndex: mi });
  }
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) if (g.attributes[k]) out.setAttribute(k, g.attributes[k].clone());
  const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  out.setIndex(new THREE.BufferAttribute(idx, 1)); // mesh edit welds the corners by position
  if (used.length > 1) for (const gr of groups) out.addGroup(gr.start, gr.count, gr.materialIndex);
  out.computeBoundingBox(); out.computeBoundingSphere();
  const m = new THREE.Mesh(out, used.length > 1 ? used : used[0]);
  m.name = name;
  m.castShadow = m.receiveShadow = true;
  return m;
}

const evaluator = () => { const ev = new Evaluator(); ev.attributes = ['position', 'normal', 'uv']; ev.useGroups = true; return ev; };

/**
 * The result of op: a (items) with each list of others in turn. Every item is { geometry, material, rel } with rel
 * its matrix relative to the parent of the result; am is the result's own (local) matrix. All relative, so a
 * session replay gives the same shape wherever the file sits and whenever its moves are put back.
 */
export function combine(am, a, others, op, name) {
  const inv = am.clone().invert(), ev = evaluator();
  let r = brushOf(a, inv);
  for (const list of others) {
    r = ev.evaluate(r, brushOf(list, inv), OPS[op]);
    r.updateMatrixWorld();
  }
  const m = toMesh(r, name);
  if (m) am.decompose(m.position, m.quaternion, m.scale);
  if (m && [a, ...others].flat().some((x) => isEdited(x.geometry))) markEdited(m.geometry); // its replay would start from the unedited mesh
  return m;
}

/** The meshes of o as items relative to par (rels: stored matrices, used when they match). */
export function itemsOf(o, par, rels) {
  par.updateWorldMatrix(true, false); o.updateWorldMatrix(true, true);
  const inv = par.matrixWorld.clone().invert(), ms = meshesOf(o), ok = Array.isArray(rels) && rels.length === ms.length;
  return ms.map((m, i) => ({ geometry: m.geometry, material: m.material, rel: ok ? new THREE.Matrix4().fromArray(rels[i]) : inv.clone().multiply(m.matrixWorld) }));
}
const arr = (m) => m.toArray().map((v) => +v.toFixed(9));

/** The unit cutter shapes (also the wireframes on the canvas): 1 across, centred. */
function cutterGeometry(shape) {
  if (shape === 'sphere') return new THREE.SphereGeometry(0.5, 48, 32);
  if (shape === 'cyl') return new THREE.CylinderGeometry(0.5, 0.5, 1, 48);
  return new THREE.BoxGeometry(1, 1, 1);
}


/** Insert o into par at index i. */
function insert(par, o, i) {
  par.add(o);
  par.children.splice(par.children.indexOf(o), 1);
  par.children.splice(Math.min(i, par.children.length), 0, o);
}

/**
 * A Boolean step from its record ({ op, am, ra, b: [{ p, r } | { prim, pp, m, name }] }) on the live objects:
 * the result mesh (or null). A's and the others' meshes use the matrices stored with the step.
 */
function boolStep(A, Bs, rec) {
  const par = A.parent, am = new THREE.Matrix4().fromArray(rec.am);
  const others = rec.b.map((x, i) => (x.prim
    ? [{ geometry: buildPrimitive(x.prim, x.pp), material: new THREE.MeshStandardMaterial(), rel: new THREE.Matrix4().fromArray(x.m) }]
    : itemsOf(Bs[i], par, x.r)));
  const name = `${A.name || 'Mesh'} ${SIGN[rec.op]} ${rec.b.map((x, i) => (x.prim ? x.name : Bs[i]?.name) || 'Mesh').join(', ')}`;
  return combine(am, itemsOf(A, par, rec.ra), others, rec.op, name);
}

/** A cut of T from its record ({ shape, mode, am, ra, m }): the result meshes — one, or two for Keep both (split);
 *  none when nothing is left. */
function cutStep(T, rec) {
  const items = itemsOf(T, T.parent, rec.ra);
  const mat = items[0]?.material;
  const cutter = { geometry: cutterGeometry(rec.shape), material: Array.isArray(mat) ? mat[0] : mat, rel: new THREE.Matrix4().fromArray(rec.m) };
  const am = new THREE.Matrix4().fromArray(rec.am), name = T.name || 'Mesh';
  if (rec.mode === 'split') {
    const a = combine(am, items, [[cutter]], 'subtract', name), b = combine(am, items, [[cutter]], 'intersect', `${name} (cut)`);
    return [a, b].filter(Boolean);
  }
  const m = combine(am, items, [[cutter]], rec.mode === 'keep' ? 'intersect' : 'subtract', name);
  return m ? [m] : [];
}

/** Session replay of a Boolean step ({ bool: pathA, …record, b: [{ p, r } | { prim, … }], keep, name }). */
export function replayBool(p, at) {
  const A = at(p.bool);
  if (!A || !A.parent || !p.am) return false;
  const Bs = (p.b || []).map((x) => (x.p != null ? at(x.p) : x.prim ? { isStandIn: true } : null));
  if (Bs.some((b) => !b)) return false;
  let m = null;
  try { m = boolStep(A, Bs, p); } catch (e) { console.warn('boolean replay', e); return false; }
  const par = A.parent;
  if (m) { m.name = p.name || m.name; insert(par, m, par.children.indexOf(A) + 1); }
  par.remove(A);
  if (!p.keep) for (const b of Bs) if (!b.isStandIn) b.parent?.remove(b);
  return true;
}

/** Session replay of a cut ({ cut: path, shape, mode, m }). */
export function replayCut(p, at) {
  const T = at(p.cut);
  if (!T || !T.parent || !p.am) return false;
  let ms = null;
  try { ms = cutStep(T, p); } catch (e) { console.warn('cut replay', e); return false; }
  const par = T.parent;
  ms.forEach((m, k) => insert(par, m, par.children.indexOf(T) + 1 + k));
  par.remove(T);
  return true;
}

export class BooleanTool {
  constructor(app) {
    this.app = app;
    this.open = null; // 'bool' | 'cut' | null — which section is open
    this.helper = null;
    app.viewer.onUpdate(() => this.update());
    window.addEventListener('keydown', (e) => {
      if (this.open !== 'cut' || e.key !== 'Escape' || e.target.closest?.('input, textarea')) return;
      e.stopImmediatePropagation(); this.close();
    }, true);
  }

  /** The selected objects these work on: layers (meshes or groups with meshes), not whole files. */
  parts(sel = this.app.tree.selection) { return this.app.dupParts(sel).filter((o) => meshesOf(o).length); }

  toggle(which) {
    this.open = this.open === which ? null : which;
    if (this.open === 'cut') this.showCutter(); else this.hideCutter();
    this.app.renderSelection();
  }

  close() { this.open = null; this.hideCutter(); this.app.renderSelection(); }

  sectionHtml(sel) {
    if (!this.open || this.app.meshEdit) return '';
    const seg = (key, val, cur, label, title) => `<button role="radio" aria-checked="${cur === val}" class="${cur === val ? 'active' : ''}" data-bool-set="${key}" data-v="${val}" title="${title}">${label}</button>`;
    const parts = this.parts(sel), esc = (s) => String(s || 'Mesh').replace(/[&<"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;' }[c]));
    if (this.open === 'bool') {
      const op = settings.boolOp || 'subtract', A = this.primary(parts), ok = parts.length >= 2;
      return `<div class="divider"></div><div class="section-title">Boolean</div>
        <div class="row"><label>Operation</label><div class="segmented" role="radiogroup" aria-label="Boolean operation">
          ${seg('boolOp', 'union', op, 'Union', 'One shape: everything the objects cover')}
          ${seg('boolOp', 'subtract', op, 'Subtract', 'The others are taken out of the first one')}
          ${seg('boolOp', 'intersect', op, 'Intersect', 'Only what all of them share')}</div></div>
        ${ok ? `<div class="row"><label>${op === 'subtract' ? 'Cut from' : 'Result in'}</label><span class="val sel-name-val" title="The primary selection (the one you selected last) — the result takes its place in Layers">${esc(A?.name)}</span></div>` : ''}
        <div class="row"><label for="bool-keep" title="The other objects stay (as tools you can use again); otherwise they go">Keep the others</label><input id="bool-keep" type="checkbox" data-bool-keep${settings.boolKeep ? ' checked' : ''}></div>
        <div class="btn-row">
          <button class="btn small primary" data-bool-do${ok ? '' : ' disabled'} title="${OP_LABEL[op]} the selection into one mesh (one ⌘Z)">${OP_LABEL[op]}</button>
          <button class="btn small" data-bool-close title="Close Boolean">Close</button>
        </div>
        ${ok ? '' : '<p class="muted">Select two or more objects or groups (⇧-click in Layers or the view).</p>'}`;
    }
    const sh = settings.cutShape || 'plane', md = settings.cutMode || 'cut', ok = parts.length > 0;
    return `<div class="section-title tool-close">Cut <span class="sec-count" title="Objects it cuts">(${parts.length})</span><button type="button" class="icon-btn sm sec-close" data-bool-close title="Close Cut — nothing is cut (Esc)" aria-label="Close Cut">${CLOSE_ICON}</button></div>
      <div class="cut-seg"><label>Cutter</label><div class="segmented" role="radiogroup" aria-label="Cutter shape">
        ${seg('cutShape', 'plane', sh, 'Plane', 'A plane: what is on its arrow side')}
        ${seg('cutShape', 'box', sh, 'Box', 'A box')}
        ${seg('cutShape', 'sphere', sh, 'Sphere', 'A sphere')}
        ${seg('cutShape', 'cyl', sh, 'Cylinder', 'A cylinder')}</div></div>
      <div class="cut-seg"><label>Mode</label><div class="segmented" role="radiogroup" aria-label="Cut mode">
        ${seg('cutMode', 'cut', md, 'Cut away', sh === 'plane' ? 'Remove what is on the arrow side of the plane' : 'Remove what is inside the cutter')}
        ${seg('cutMode', 'keep', md, 'Keep', sh === 'plane' ? 'Keep only what is on the arrow side of the plane (crop)' : 'Keep only what is inside the cutter (crop)')}
        ${seg('cutMode', 'split', md, 'Keep both', 'Divide it: both pieces stay, as two objects')}</div></div>
      <p class="muted">The red cutter is selected: move, turn and scale it with the gizmo.</p>
      <div class="btn-row">
        ${sh === 'plane' ? '<button class="btn small" data-cut-flip title="Turn the plane over: the arrow points to the other side">Flip</button>' : ''}
        <button class="btn small" data-cut-fit title="Put the cutter back around the selection">Fit</button>
      </div>
      <div class="paint-row vs-apply"><button class="btn primary" data-cut-do${ok ? '' : ' disabled'} title="Cut the selected objects (one ⌘Z), close Cut and go back to Select">Apply</button></div>`;
  }

  bind(el) {
    for (const x of el.querySelectorAll('.sec-close[data-bool-close]')) x.addEventListener('click', (e) => e.stopPropagation()); // (not the fold)
    for (const b of el.querySelectorAll('[data-bool-set]')) b.onclick = () => {
      setSetting(b.dataset.boolSet, b.dataset.v);
      if (b.dataset.boolSet === 'cutShape') { this.hideCutter(); this.showCutter(); }
      this.app.renderSelection();
    };
    el.querySelector('[data-bool-keep]')?.addEventListener('change', (e) => setSetting('boolKeep', e.target.checked));
    for (const x of el.querySelectorAll('[data-bool-close]')) x.addEventListener('click', () => this.close());
    el.querySelector('[data-bool-do]')?.addEventListener('click', () => this.runBoolean());
    el.querySelector('[data-cut-do]')?.addEventListener('click', () => this.runCut());
    el.querySelector('[data-cut-flip]')?.addEventListener('click', () => { if (!this.helper) return; this.helper.rotateX(Math.PI); this.helper.updateMatrixWorld(true); this.app.gizmo.sync(); });
    el.querySelector('[data-cut-fit]')?.addEventListener('click', () => { this.fitCutter(); this.app.gizmo.sync(); });
  }

  /** The object the others are taken from: the primary selection, if it is one of the parts. */
  primary(parts) {
    const s = this.app.tree.selected;
    return parts.includes(s) ? s : parts[0];
  }

  // ------------------------------------------------------------------ Boolean

  runBoolean() {
    const app = this.app, parts = this.parts(), op = settings.boolOp || 'subtract', keep = !!settings.boolKeep;
    if (parts.length < 2) return;
    const A = this.primary(parts), Bs = parts.filter((o) => o !== A);
    const e = app.models.entryOf(A);
    // the others: from the same file by path; a shape added in another file by its parameters
    const refs = [], extra = [], par = A.parent;
    par.updateWorldMatrix(true, false);
    const parInv = par.matrixWorld.clone().invert();
    for (const b of Bs) {
      const eb = app.models.entryOf(b);
      if (eb === e) { refs.push({ p: app.layerPath(e, b), r: itemsOf(b, par).map((x) => arr(x.rel)) }); continue; }
      if (!b.isMesh || !b.userData.prim) { app.toast('Boolean works on objects of one file (or shapes added with Add)', 'warn', 2600); return; }
      b.updateWorldMatrix(true, false);
      refs.push({ prim: b.userData.prim, pp: primParams(b.userData.prim, b.userData.primParams || {}), name: b.name, m: arr(parInv.clone().multiply(b.matrixWorld)) });
      if (!keep) extra.push({ e: eb, op: app.layerPath(eb, b) });
    }
    A.updateMatrix();
    const rec = { op, am: arr(A.matrix), ra: itemsOf(A, par).map((x) => arr(x.rel)), b: refs };
    let m;
    try { m = boolStep(A, Bs, rec); } catch (err) { console.warn(err); app.toast('Couldn\'t combine these shapes (a Boolean needs closed shapes)', 'warn', 2600); return; }
    const opRec = { bool: app.layerPath(e, A), ...rec, ...(keep ? { keep: true } : {}), name: m?.name };
    const gone = [A, ...(keep ? [] : Bs)].map((o) => ({ o, par: o.parent, i: o.parent.children.indexOf(o) }));
    this.swapNodes(m, A, gone, [{ e, op: opRec }, ...extra], `${OP_LABEL[op]}`);
    this.close();
  }

  /** Put m in after A and take the gone ones out (and the session steps in) — one ⌘Z. */
  swapNodes(m, A, gone, ops, label) {
    const app = this.app, prevSel = app.tree.selection.slice(), par = A.parent, at = par.children.indexOf(A) + 1;
    const refresh = (sel) => { app.tree.setSelection(sel, sel[0] || null); app.onTransformed(true); };
    const doIt = () => {
      if (m) insert(par, m, at);
      for (const g of gone) g.par.remove(g.o);
      for (const { e, op } of ops) e.deleted.push(op);
      refresh(m ? [m] : []);
    };
    const undoIt = () => {
      if (m) par.remove(m);
      for (const g of [...gone].sort((a, b) => a.i - b.i)) insert(g.par, g.o, g.i);
      for (const { e, op } of [...ops].reverse()) { const i = e.deleted.lastIndexOf(op); if (i >= 0) e.deleted.splice(i, 1); }
      refresh(prevSel);
    };
    doIt();
    const undo = () => { undoIt(); app.toast(`Undone: ${label}`, '', 1000); return () => { doIt(); app.toast(`Redone: ${label}`, '', 1000); return undo; }; };
    app.pushUndo({ undo });
    app.toast(m ? `${label}: ${m.name} — ⌘Z to undo` : `${label}: nothing left — ⌘Z to undo`, '', 1800);
  }

  // ------------------------------------------------------------------ Cut

  showCutter() {
    if (this.helper) return;
    const shape = settings.cutShape || 'plane';
    const g = new THREE.Group();
    g.name = 'Cutter';
    g.userData.lookPart = true;
    g.userData.onCommit = () => {}; // placing the cutter is not an edit of the model (no ⌘Z step)
    const fillMat = new THREE.MeshBasicMaterial({ color: CUTTER, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
    const lineMat = new THREE.LineBasicMaterial({ color: CUTTER, transparent: true, opacity: 0.95, depthTest: false });
    if (shape === 'plane') {
      const pg = new THREE.PlaneGeometry(1, 1, 4, 4).rotateX(-Math.PI / 2);
      g.add(new THREE.Mesh(pg, fillMat), new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.PlaneGeometry(1, 1, 4, 4).rotateX(-Math.PI / 2)), lineMat));
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.35, CUTTER, 0.1, 0.06);
      arrow.traverse((x) => { if (x.material) { x.material.depthTest = false; x.material.transparent = true; } });
      g.add(arrow);
    } else {
      const geo = cutterGeometry(shape);
      g.add(new THREE.Mesh(geo, fillMat), new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), lineMat));
    }
    g.traverse((x) => { x.raycast = () => {}; x.renderOrder = 6; x.frustumCulled = false; });
    this.app.viewer.helpers.add(g);
    this.helper = g;
    this.shape = shape;
    this.fitCutter();
    this.app.gizmo.override = g;
    this.app.gizmo.sync();
  }

  hideCutter() {
    if (!this.helper) return;
    this.helper.removeFromParent();
    this.helper.traverse((x) => { x.geometry?.dispose(); if (x.material && !Array.isArray(x.material)) x.material.dispose(); });
    this.helper = null;
    if (this.app.gizmo.override) { this.app.gizmo.override = null; this.app.gizmo.sync(); }
  }

  /** The cutter around the selection: a plane through its middle (arrow up), a shape over its middle part. */
  fitCutter() {
    const h = this.helper;
    if (!h) return;
    const box = new THREE.Box3();
    for (const o of this.parts()) box.expandByObject(o);
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).max(new THREE.Vector3(0.01, 0.01, 0.01));
    h.position.copy(c);
    h.quaternion.identity();
    if (this.shape === 'plane') h.scale.set(s.x * 1.3, Math.max(s.x, s.z) * 1.3, s.z * 1.3); // the arrow scales with it
    else if (this.shape === 'sphere') h.scale.setScalar(Math.max(s.x, s.y, s.z) * 0.6);
    else if (this.shape === 'cyl') { const r = Math.max(s.x, s.z) * 0.5; h.scale.set(r, s.y * 1.2, r); }
    else h.scale.set(s.x * 0.5, s.y * 1.2, s.z * 0.5);
    h.updateMatrixWorld(true);
  }

  /** The cutter as a unit shape and its world matrix (a plane: a big box on its arrow side). */
  cutterNow(parts) {
    const h = this.helper;
    h.updateMatrixWorld(true);
    if (this.shape !== 'plane') return { shape: this.shape, W: h.matrixWorld.clone() };
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    h.matrixWorld.decompose(p, q, s);
    if (s.y < 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI)); // scaled through: turned over
    const box = new THREE.Box3();
    for (const o of parts) box.expandByObject(o);
    const L = 4 * (box.getSize(new THREE.Vector3()).length() + box.getCenter(new THREE.Vector3()).distanceTo(p) + 1);
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    return { shape: 'box', W: new THREE.Matrix4().compose(p.clone().addScaledVector(n, L / 2), q, new THREE.Vector3(L, L, L)) };
  }

  runCut() {
    const app = this.app, parts = this.parts(), mode = settings.cutMode || 'cut';
    if (!parts.length || !this.helper) return;
    const { shape, W } = this.cutterNow(parts);
    const steps = [];
    for (const T of parts) {
      T.parent.updateWorldMatrix(true, false); T.updateMatrix();
      const e = app.models.entryOf(T);
      const op = { cut: app.layerPath(e, T), shape, mode, am: arr(T.matrix), ra: itemsOf(T, T.parent).map((x) => arr(x.rel)), m: arr(T.parent.matrixWorld.clone().invert().multiply(W)) };
      let ms;
      try { ms = cutStep(T, op); } catch (err) { console.warn(err); app.toast(`Couldn't cut ${T.name || 'this object'} (a cut needs a closed shape)`, 'warn', 2600); return; }
      steps.push({ T, ms, e, op });
    }
    // one ⌘Z for all of them: each result goes right after its object, which goes
    const prevSel = app.tree.selection.slice(), label = mode === 'keep' ? 'Crop' : mode === 'split' ? 'Split' : 'Cut';
    const places = steps.map((s) => ({ ...s, par: s.T.parent, i: s.T.parent.children.indexOf(s.T) }));
    const refresh = (sel) => { app.tree.setSelection(sel, sel[0] || null); app.onTransformed(true); };
    const doIt = () => {
      for (const s of places) { s.ms.forEach((m, k) => insert(s.par, m, s.par.children.indexOf(s.T) + 1 + k)); s.par.remove(s.T); s.e.deleted.push(s.op); }
      refresh(places.flatMap((s) => s.ms));
    };
    const undoIt = () => {
      for (const s of [...places].reverse()) {
        for (const m of s.ms) s.par.remove(m);
        insert(s.par, s.T, s.i);
        const k = s.e.deleted.lastIndexOf(s.op); if (k >= 0) s.e.deleted.splice(k, 1);
      }
      refresh(prevSel);
    };
    this.hideCutter();
    this.open = null;
    doIt();
    const undo = () => { undoIt(); app.toast(`Undone: ${label}`, '', 1000); return () => { doIt(); app.toast(`Redone: ${label}`, '', 1000); return undo; }; };
    app.pushUndo({ undo });
    app.toast(`${label}: ${places.length} object${places.length > 1 ? 's' : ''} — ⌘Z to undo`, '', 1800);
  }

  /** Each frame: the sections close when their selection goes (or in mesh edit). */
  update() {
    if (!this.open) return;
    if (this.app.meshEdit || !this.app.tree.selection.length) { this.open = null; this.hideCutter(); }
  }
}
