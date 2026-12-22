// Mesh edit → Sculpt (S): a brush that shapes the surface under it.
// Modes: Draw (push out / pull in along the surface), Smooth (evens out bumps), Flatten (towards the surface's
// plane) and Grab (drag the surface along with the pointer). Radius on screen ([ and ]), Sharpness (soft edge … a
// narrow peak), Impact (how much each dab moves), Direction (+ out / − in; Shift: +, Alt: − while held, like the
// selection's add / remove). Apple Pencil (and any pen): its pressure scales the impact.
// Works on the welded points, so a point shared by several faces stays one point. One stroke: one ⌘Z.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { settings } from './settings.js';
import { bindBrushKeys } from './brushkeys.js';
import { symPlane, mirrorPoint, mirrorDir, SymmetryView } from './symmetry.js';

export const SCULPT_MODES = [
  ['draw', 'Draw', 'Push the surface out (+) or in (−) under the brush'],
  ['smooth', 'Smooth', 'Even out bumps and dents under the brush'],
  ['flatten', 'Flatten', 'Pull the surface towards its plane under the brush'],
  ['grab', 'Grab', 'Drag the surface along with the pointer'],
];

const ray = new THREE.Raycaster();

/** The ring that shows the brush; shared by the whole session. */
class Ring {
  constructor(app) {
    this.app = app;
    this.el = document.createElement('div');
    this.el.id = 'sculpt-ring';
    this.el.hidden = true;
    this.el.innerHTML = '<span></span>';
    document.body.appendChild(this.el);
    this.mirror = document.createElement('div'); // Symmetry: the brush's twin across the plane
    this.mirror.id = 'sculpt-ring-mirror';
    this.mirror.hidden = true;
    document.body.appendChild(this.mirror);
    this.alt = false;
    bindBrushKeys(this, 'sculptSize', 4, 400, { alt: false });
  }
  get active() { return this.app.meshEdit && this.app.tool === 'meshop' && settings.meshOp === 'sculpt'; }
  render() { this.app.vsel?.render(); }
  updateRing(x, y, sign) {
    if (x != null) { this.x = x; this.y = y; }
    if (sign != null) this.sign = sign;
    if (!this.active || this.x == null) { this.el.hidden = true; this.mirror.hidden = true; return; }
    const d = settings.sculptSize * 2;
    this.placeMirror(d);
    this.el.hidden = false;
    Object.assign(this.el.style, { width: `${d}px`, height: `${d}px`, left: `${this.x - d / 2}px`, top: `${this.y - d / 2}px` });
    const mode = settings.sculptMode || 'draw';
    this.el.dataset.sign = mode === 'draw' ? (this.sign < 0 ? '−' : '+') : '';
    this.el.classList.toggle('sub', mode === 'draw' && this.sign < 0);
    // the inner ring: where the brush is at full strength (Sharpness)
    const inner = Math.round(d * (1 - (settings.sculptSharp ?? 0.5)) * 0.8);
    Object.assign(this.el.firstChild.style, { width: `${inner}px`, height: `${inner}px` });
  }
}

/** Symmetry on: a dashed twin of the ring where the mirrored dab lands (hidden off the mesh). */
Ring.prototype.placeMirror = function (d) {
  const app = this.app, vs = app.vsel, ax = settings.sculptSym;
  const mesh = vs?.mesh, g = mesh?.geometry;
  if (!ax || !mesh || !g?.attributes?.position) { this.mirror.hidden = true; return; }
  g.userData.paintBvh ||= new MeshBVH(g, { maxLeafSize: 16 }); // dropped after each stroke: build it again
  const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((this.x - r.left) / r.width) * 2 - 1, -((this.y - r.top) / r.height) * 2 + 1), cam);
  mesh.updateWorldMatrix(true, false);
  const h = g.userData.paintBvh.raycastFirst(ray.ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert()), THREE.DoubleSide);
  const sp = h && symPlane(mesh, ax, settings.sculptSymOffset || 0);
  if (!sp) { this.mirror.hidden = true; return; }
  const q = mirrorPoint(h.point.clone(), sp).applyMatrix4(mesh.matrixWorld).project(cam);
  if (q.z > 1) { this.mirror.hidden = true; return; }
  const x = r.left + (q.x * 0.5 + 0.5) * r.width, y = r.top + (-q.y * 0.5 + 0.5) * r.height;
  this.mirror.hidden = false;
  Object.assign(this.mirror.style, { width: `${d}px`, height: `${d}px`, left: `${x - d / 2}px`, top: `${y - d / 2}px` });
};

let symView = null;
/** The symmetry sheet while Sculpt is on with Symmetry (called every frame from bindMeshTools). */
export function updateSculptSymmetry(app) {
  symView ||= new SymmetryView(app);
  const vs = app.vsel, ax = settings.sculptSym;
  if (app.meshEdit && app.tool === 'meshop' && settings.meshOp === 'sculpt' && ax && vs?.mesh) symView.showPlane(vs.mesh, ax, settings.sculptSymOffset || 0);
  else symView.hide();
}

let ring = null;
export function sculptRing(app) { if (!ring) ring = new Ring(app); return ring; }

/** Which way Draw goes now: Shift +, Alt −, else the panel's Direction. */
export function sculptSign(e) {
  if (e?.shiftKey) return 1;
  if (e?.altKey) return -1;
  return settings.sculptDir === 'sub' ? -1 : 1;
}

/** Brush weight at t = distance / radius (0 … 1): soft (Sharpness 0) to a narrow peak (1). */
function falloff(t, sharp) {
  if (t >= 1) return 0;
  const s = 1 - t * t;
  return Math.pow(s * s, 0.35 + sharp * 3.5);
}

/** A press in the view with Sculpt on: one stroke until the pointer is released. */
export function sculptPress(app, e0) {
  const vs = app.vsel;
  vs.syncMesh();
  const d = vs.data();
  if (!d) return;
  const geom = d.geom, mesh = vs.mesh, cam = app.viewer.camera, cv = app.viewer.renderer.domElement;
  mesh.updateWorldMatrix(true, false);
  const M = mesh.matrixWorld.clone(), Minv = M.clone().invert(), scale = M.getMaxScaleOnAxis() || 1;
  if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  const bvh = geom.userData.paintBvh;
  const P = geom.attributes.position, N = geom.attributes.normal;
  const before = { pos: P.array.slice(), nrm: N ? N.array.slice() : null };
  const gp = d.gp, ng = d.ng;
  // the points' neighbours (Smooth)
  let nbr = null;
  const neighbours = () => {
    if (nbr) return nbr;
    const I = geom.index.array, cnt = new Uint32Array(ng + 1), list = [];
    const sets = Array.from({ length: ng }, () => new Set());
    for (let i = 0; i + 2 < geom.index.count; i += 3) {
      const a = d.gid[I[i]], b = d.gid[I[i + 1]], c = d.gid[I[i + 2]];
      if (a !== b) { sets[a].add(b); sets[b].add(a); }
      if (b !== c) { sets[b].add(c); sets[c].add(b); }
      if (a !== c) { sets[a].add(c); sets[c].add(a); }
    }
    for (let g = 0; g < ng; g++) { cnt[g + 1] = cnt[g] + sets[g].size; for (const x of sets[g]) list.push(x); }
    return (nbr = { off: cnt, list: Uint32Array.from(list) });
  };
  const rect = () => cv.getBoundingClientRect();
  const rayAt = (x, y) => {
    const r = rect();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), cam);
    return ray.ray.clone();
  };
  const hitAt = (x, y) => bvh.raycastFirst(rayAt(x, y).applyMatrix4(Minv), THREE.DoubleSide);
  /** Scene metres per screen pixel at a point (scene). */
  const perPx = (pw) => {
    const r = rect();
    if (cam.isOrthographicCamera) return (cam.top - cam.bottom) / cam.zoom / r.height;
    const dist = pw.clone().applyMatrix4(cam.matrixWorldInverse).z;
    return (2 * Math.abs(dist) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / r.height;
  };
  const write = (gs) => { // the welded points → every copy of them
    for (const g of gs) {
      const x = gp[3 * g], y = gp[3 * g + 1], z = gp[3 * g + 2];
      for (let k = d.gOff[g]; k < d.gOff[g + 1]; k++) P.setXYZ(d.gItems[k], x, y, z);
    }
    P.needsUpdate = true;
  };
  const inRadius = (c, R) => { // welded points within R of c (mesh space): [g, weight]
    const out = [], R2 = R * R, sharp = settings.sculptSharp ?? 0.5;
    for (let g = 0; g < ng; g++) {
      const dx = gp[3 * g] - c.x, dy = gp[3 * g + 1] - c.y, dz = gp[3 * g + 2] - c.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < R2) { const w = falloff(Math.sqrt(d2) / R, sharp); if (w > 1e-4) out.push(g, w); }
    }
    return out;
  };
  const areaPlane = (pts) => { // the brushed area's mean point and normal (from the faces' normals there)
    const c = new THREE.Vector3(), n = new THREE.Vector3();
    let W = 0;
    for (let k = 0; k < pts.length; k += 2) {
      const g = pts[k], w = pts[k + 1];
      c.x += gp[3 * g] * w; c.y += gp[3 * g + 1] * w; c.z += gp[3 * g + 2] * w;
      if (N) for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) { const vi = d.gItems[j]; n.x += N.getX(vi) * w; n.y += N.getY(vi) * w; n.z += N.getZ(vi) * w; }
      W += w;
    }
    if (W > 0) c.multiplyScalar(1 / W);
    return { c, n: n.lengthSq() > 1e-12 ? n.normalize() : null };
  };
  const sym = settings.sculptSym ? symPlane(mesh, settings.sculptSym, settings.sculptSymOffset || 0) : null; // Symmetry: the mirror plane (mesh space)
  const pressure = (e) => (e.pointerType === 'pen' && settings.sculptPressure !== false && e.pressure > 0 ? e.pressure : 1);
  let dirty = false, last = null, moved = 0;
  const changedGs = new Set();
  const dab = (e) => {
    const h = hitAt(e.clientX, e.clientY);
    if (!h) return;
    const pw = h.point.clone().applyMatrix4(M);
    const R = (settings.sculptSize * perPx(pw)) / scale; // the brush radius in mesh space
    // spacing: a dab every ~R/6 of travel, so slow and fast strokes build up alike
    if (last) { moved += h.point.distanceTo(last); if (moved < R / 6) return; moved = 0; }
    last = h.point.clone();
    const done = dabAt(h.point, h.face.normal, R, e, null);
    if (sym && done) dabAt(mirrorPoint(h.point.clone(), sym), mirrorDir(h.face.normal.clone(), sym), R, e, done);
  };
  /** One dab around c (mesh space); skip: points the other half's dab already moved. Returns the points moved. */
  const dabAt = (c, faceN, R, e, skip) => {
    let pts = inRadius(c, R);
    if (skip) { const keep = []; for (let k = 0; k < pts.length; k += 2) if (!skip.has(pts[k])) keep.push(pts[k], pts[k + 1]); pts = keep; }
    if (!pts.length) return null;
    const mode = settings.sculptMode || 'draw', imp = (settings.sculptImpact ?? 0.3) * pressure(e);
    if (mode === 'draw') {
      const { n } = areaPlane(pts);
      const nn = n || faceN.clone();
      const amt = sculptSign(e) * imp * R * 0.12;
      for (let k = 0; k < pts.length; k += 2) { const g = pts[k], w = pts[k + 1] * amt; gp[3 * g] += nn.x * w; gp[3 * g + 1] += nn.y * w; gp[3 * g + 2] += nn.z * w; }
    } else if (mode === 'flatten') {
      const { c, n } = areaPlane(pts);
      if (!n) return null;
      for (let k = 0; k < pts.length; k += 2) {
        const g = pts[k], w = Math.min(1, pts[k + 1] * imp * 0.6);
        const dd = (gp[3 * g] - c.x) * n.x + (gp[3 * g + 1] - c.y) * n.y + (gp[3 * g + 2] - c.z) * n.z;
        gp[3 * g] -= n.x * dd * w; gp[3 * g + 1] -= n.y * dd * w; gp[3 * g + 2] -= n.z * dd * w;
      }
    } else if (mode === 'smooth') {
      const { off, list } = neighbours(), tgt = new Float32Array(pts.length / 2 * 3);
      for (let k = 0, j = 0; k < pts.length; k += 2, j += 3) {
        const g = pts[k], a = off[g], b = off[g + 1];
        if (b === a) { tgt[j] = gp[3 * g]; tgt[j + 1] = gp[3 * g + 1]; tgt[j + 2] = gp[3 * g + 2]; continue; }
        let x = 0, y = 0, z = 0;
        for (let i = a; i < b; i++) { const q = list[i]; x += gp[3 * q]; y += gp[3 * q + 1]; z += gp[3 * q + 2]; }
        tgt[j] = x / (b - a); tgt[j + 1] = y / (b - a); tgt[j + 2] = z / (b - a);
      }
      for (let k = 0, j = 0; k < pts.length; k += 2, j += 3) {
        const g = pts[k], w = Math.min(1, pts[k + 1] * imp * 1.2);
        gp[3 * g] += (tgt[j] - gp[3 * g]) * w; gp[3 * g + 1] += (tgt[j + 1] - gp[3 * g + 1]) * w; gp[3 * g + 2] += (tgt[j + 2] - gp[3 * g + 2]) * w;
      }
    }
    const gs = [];
    for (let k = 0; k < pts.length; k += 2) { gs.push(pts[k]); changedGs.add(pts[k]); }
    write(gs);
    dirty = true;
    return new Set(gs);
  };
  // Grab: the points under the brush at the press follow the pointer in the plane facing the camera
  let grab = null;
  if ((settings.sculptMode || 'draw') === 'grab') {
    const h = hitAt(e0.clientX, e0.clientY);
    if (!h) return;
    const pw = h.point.clone().applyMatrix4(M);
    const R = (settings.sculptSize * perPx(pw)) / scale;
    const pts = inRadius(h.point, R);
    const camDir = new THREE.Vector3(); cam.getWorldDirection(camDir);
    const startOf = (list) => Float32Array.from(list.filter((_, i) => i % 2 === 0).flatMap((g) => [gp[3 * g], gp[3 * g + 1], gp[3 * g + 2]]));
    grab = { pts, start: startOf(pts), plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, pw), p0: pw };
    if (sym) { // the twin: the points around the mirrored spot (not already grabbed) follow the mirrored move
      const mine = new Set(pts.filter((_, i) => i % 2 === 0)), all = inRadius(mirrorPoint(h.point.clone(), sym), R), m = [];
      for (let k = 0; k < all.length; k += 2) if (!mine.has(all[k])) m.push(all[k], all[k + 1]);
      grab.mpts = m; grab.mstart = startOf(m);
    }
  }
  const grabTo = (e) => {
    const r = rayAt(e.clientX, e.clientY), p = r.intersectPlane(grab.plane, new THREE.Vector3());
    if (!p) return;
    const dl = p.sub(grab.p0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(Minv)); // scene → mesh space
    const s = (e.pointerType === 'pen' && settings.sculptPressure !== false && e.pressure > 0 ? 0.5 + e.pressure * 0.5 : 1) * Math.min(1, (settings.sculptImpact ?? 0.3) * 2.5);
    const gs = [];
    for (let k = 0, j = 0; k < grab.pts.length; k += 2, j += 3) {
      const g = grab.pts[k], w = grab.pts[k + 1] * s;
      gp[3 * g] = grab.start[j] + dl.x * w; gp[3 * g + 1] = grab.start[j + 1] + dl.y * w; gp[3 * g + 2] = grab.start[j + 2] + dl.z * w;
      gs.push(g); changedGs.add(g);
    }
    if (grab.mpts?.length) {
      const ml = mirrorDir(dl.clone(), sym);
      for (let k = 0, j = 0; k < grab.mpts.length; k += 2, j += 3) {
        const g = grab.mpts[k], w = grab.mpts[k + 1] * s;
        gp[3 * g] = grab.mstart[j] + ml.x * w; gp[3 * g + 1] = grab.mstart[j + 1] + ml.y * w; gp[3 * g + 2] = grab.mstart[j + 2] + ml.z * w;
        gs.push(g); changedGs.add(g);
      }
    }
    write(gs);
    dirty = true;
  };
  let raf = 0;
  const refresh = () => { // shading and picking follow the new shape (at most once a frame)
    raf = 0;
    if (!dirty) return;
    dirty = false;
    geom.computeVertexNormals();
    bvh.refit();
    geom.computeBoundingSphere();
    vs.render?.();
  };
  const move = (e) => {
    if (e.pointerId !== e0.pointerId) return;
    const evs = e.getCoalescedEvents?.() || [e];
    if (grab) grabTo(evs[evs.length - 1] || e); else for (const ev of (evs.length ? evs : [e])) dab(ev);
    sculptRing(app).updateRing(e.clientX, e.clientY, sculptSign(e));
    if (!raf) raf = requestAnimationFrame(refresh);
  };
  const end = (e) => {
    if (e && e.pointerId !== e0.pointerId) return;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    cancelAnimationFrame(raf); dirty = true; refresh();
    vs._sculpt = null;
    if (!changedGs.size) return;
    const after = { pos: P.array.slice(), nrm: N ? N.array.slice() : null };
    vs.changed(geom);
    const put = (st) => {
      const PA = geom.attributes.position;
      if (PA.array.length !== st.pos.length) return; // the mesh changed since: leave it
      PA.array.set(st.pos); PA.needsUpdate = true;
      const NA = geom.attributes.normal;
      if (NA && st.nrm && NA.array.length === st.nrm.length) { NA.array.set(st.nrm); NA.needsUpdate = true; }
      const dd = vs.data();
      if (dd && dd.geom === geom) for (let g = 0; g < dd.ng; g++) { const v = dd.gItems[dd.gOff[g]]; dd.gp[3 * g] = PA.getX(v); dd.gp[3 * g + 1] = PA.getY(v); dd.gp[3 * g + 2] = PA.getZ(v); }
      geom.userData.paintBvh?.refit();
      vs.changed(geom);
      vs.render?.();
    };
    const undo = () => { put(before); app.toast('Sculpt undone', '', 900); return () => { put(after); app.toast('Sculpt redone', '', 900); return undo; }; };
    app.pushUndo({ undo });
    app.renderSelection?.();
  };
  vs._sculpt = { cancel: () => end(null) };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  if (!grab) { dab(e0); if (!raf) raf = requestAnimationFrame(refresh); }
}
