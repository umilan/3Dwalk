// Mesh edit → Draw (D): two modes.
// - Free: click points on a plane facing the camera (through the first point on the mesh, else the mesh's middle);
//   the first point again closes it into a new face, a double-click / Enter keeps it an open line (edges only).
// - On mesh (knife): drag across the mesh; every face the stroke crosses is cut by a straight line from where the
//   stroke enters it to where it leaves it (edge to edge), through as many faces as it goes.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { quadInfo, quadOfTriangle, setPolygons } from './primitives.js';
import { settings } from './settings.js';
import { formatLen } from './scale.js';
import { geomState, setGeomState } from './geomstate.js';

const ek = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
const YELLOW = 0xffd84d;

/** The mesh's faces as loops (a parametric shape's quads as one) with their vertices, points and material, and
 *  which face each triangle belongs to. */
function meshFaces(geom, gid) {
  const I = geom.index.array, nI = geom.index.count, qi = quadInfo(geom);
  const triMat = new Int32Array(nI / 3);
  for (const g of geom.groups) for (let t = g.start / 3; t < Math.min(nI, g.start + g.count) / 3; t++) triMat[t] = g.materialIndex;
  const faces = [], quadFace = new Map(), triFace = new Int32Array(nI / 3).fill(-1);
  for (let t = 0; t < nI / 3; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const qn = quadOfTriangle(qi, a, b, c);
    if (qn >= 0) {
      if (!quadFace.has(qn)) { quadFace.set(qn, faces.length); faces.push({ v: [...qi.p[qn]], mat: triMat[t] }); }
      triFace[t] = quadFace.get(qn);
      continue;
    }
    triFace[t] = faces.length;
    faces.push({ v: c === b ? [a, b] : [a, b, c], mat: triMat[t] }); // [a, b, b]: a drawn line (edges only)
  }
  for (const f of faces) f.g = f.v.map((v) => gid[v]);
  return { faces, triFace };
}

/**
 * Rebuild the geometry from loops of corners: { v } an existing vertex, { va, vb, t, key } a new one between two
 * (all attributes interpolated; the same key: one vertex), { p, n } a new one at p (mesh space) facing n.
 * Loops of 2 become lines ([a, b, b]), of 4 quads, larger ones are triangulated in their plane.
 * Returns the new vertices' indices by key / order.
 */
function rebuild(geom, loops) {
  const n0 = geom.attributes.position.count, made = [], byKey = new Map();
  const idxOf = (c) => {
    if (c.v != null) return c.v;
    if (c.key != null && byKey.has(c.key)) return byKey.get(c.key);
    made.push(c);
    const i = n0 + made.length - 1;
    if (c.key != null) byKey.set(c.key, i);
    return i;
  };
  const L = loops.map((l) => {
    const one = l.c.filter((c) => c.va != null);
    return { idx: l.c.map(idxOf), mat: l.mat, fan: l.c.length > 4 && one.length === 1 ? l.c.indexOf(one[0]) : -1 };
  });
  const nv = n0 + made.length;
  for (const [name, a] of Object.entries(geom.attributes)) {
    const sz = a.itemSize, Arr = a.isInterleavedBufferAttribute ? Float32Array : a.array.constructor;
    const arr = new Arr(nv * sz);
    if (!a.isInterleavedBufferAttribute) arr.set(a.array.subarray(0, n0 * sz));
    else for (let v = 0; v < n0; v++) for (let c = 0; c < sz; c++) arr[v * sz + c] = a.getComponent(v, c);
    made.forEach((m, k) => {
      const o = (n0 + k) * sz;
      if (m.p) {
        if (name === 'position') { arr[o] = m.p.x; arr[o + 1] = m.p.y; arr[o + 2] = m.p.z; }
        else if (name === 'normal') { arr[o] = m.n.x; arr[o + 1] = m.n.y; arr[o + 2] = m.n.z; }
        return;
      }
      for (let c = 0; c < sz; c++) arr[o + c] = a.getComponent(m.va, c) * (1 - m.t) + a.getComponent(m.vb, c) * m.t;
      if (name === 'normal') { const l = Math.hypot(arr[o], arr[o + 1], arr[o + 2]) || 1; arr[o] /= l; arr[o + 1] /= l; arr[o + 2] /= l; }
    });
    geom.setAttribute(name, new THREE.BufferAttribute(arr, sz, a.normalized));
  }
  const P = geom.attributes.position, va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const loopNormal = (ix) => {
    const n = new THREE.Vector3();
    for (let k = 0; k < ix.length; k++) { va.fromBufferAttribute(P, ix[k]); vb.fromBufferAttribute(P, ix[(k + 1) % ix.length]); n.x += (va.y - vb.y) * (va.z + vb.z); n.y += (va.z - vb.z) * (va.x + vb.x); n.z += (va.x - vb.x) * (va.y + vb.y); }
    return n.normalize();
  };
  const order = L.map((_, i) => i);
  if (geom.groups.length) order.sort((x, y) => L[x].mat - L[y].mat);
  const tris = [], quads = [], groups = [];
  for (const i of order) {
    const ix = L[i].idx, start = tris.length;
    if (ix.length === 2) tris.push(ix[0], ix[1], ix[1]);
    else if (ix.length === 3) tris.push(ix[0], ix[1], ix[2]);
    else if (ix.length === 4) { tris.push(ix[0], ix[1], ix[3], ix[1], ix[2], ix[3]); quads.push(...ix); }
    else if (L[i].fan >= 0) { // a face with one cut point on a side (where a cut ended beside it): fan from that point
      const k0 = L[i].fan, n = ix.length;
      for (let k = 1; k + 1 < n; k++) tris.push(ix[k0], ix[(k0 + k) % n], ix[(k0 + k + 1) % n]);
    } else if (ix.length > 4) {
      const n = loopNormal(ix), u = new THREE.Vector3(), w = new THREE.Vector3();
      u.set(1, 0, 0); if (Math.abs(n.x) > 0.9) u.set(0, 1, 0);
      u.cross(n).normalize(); w.crossVectors(n, u);
      const pts = ix.map((v) => { va.fromBufferAttribute(P, v); return new THREE.Vector2(va.dot(u), va.dot(w)); });
      for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) {
        let [a, b, c] = t.map((k) => ix[k]);
        va.fromBufferAttribute(P, a); vb.fromBufferAttribute(P, b).sub(va); vc.fromBufferAttribute(P, c).sub(va);
        if (vb.cross(vc).dot(n) < 0) [b, c] = [c, b]; // keep the loop's side out
        tris.push(a, b, c);
      }
    }
    if (geom.groups.length) { const last = groups[groups.length - 1]; if (last && last.m === L[i].mat) last.count += tris.length - start; else groups.push({ start, count: tris.length - start, m: L[i].mat }); }
  }
  geom.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(tris) : new Uint16Array(tris), 1));
  if (geom.groups.length) { geom.clearGroups(); for (const g of groups) geom.addGroup(g.start, g.count, g.m); }
  setPolygons(geom, L.map((l) => l.idx).filter((ix) => ix.length >= 4));
  return { byKey, first: n0, count: made.length };
}

const selNow = (vs) => (vs.sel && vs.count ? vs.selectedVerts(vs.data()) : []);
const stateOf = geomState;

/** One undo step for a geometry change (before → after), selecting sel afterwards. */
function commit(app, geom, before, label, selVerts, selType) {
  const vs = app.vsel, after = stateOf(geom);
  const swap = (s) => {
    setGeomState(geom, s);
    vs.changed(geom);
  };
  vs.changed(geom);
  const selBefore = before.sel;
  vs.selectVerts(selVerts);
  if (selType) { vs.selType = selType; app.updateToolbarState(); }
  vs.recordSel();
  const undo = () => {
    swap(before);
    if (vs.mesh?.geometry === geom) vs.selectVerts(selBefore);
    app.toast(`${label} undone`, '', 1000);
    return () => { swap(after); if (vs.mesh?.geometry === geom) vs.selectVerts(selVerts); app.toast(`${label} redone`, '', 1000); return undo; };
  };
  app.pushUndo({ undo });
  app.renderSelection();
}

/** The pointer's ray in the scene. */
function rayAt(app, x, y) {
  const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
  const nx = ((x - r.left) / r.width) * 2 - 1, ny = -((y - r.top) / r.height) * 2 + 1;
  const rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2(nx, ny), cam);
  if (app.viewer.ortho) { rc.ray.origin.set(nx, ny, -1).unproject(cam); rc.ray.direction.set(0, 0, -1).transformDirection(cam.matrixWorld); }
  return rc.ray;
}

/** A preview line (and dots) over everything, in the scene. */
function preview(app) {
  const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: YELLOW, depthTest: false, transparent: true }));
  const dots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: YELLOW, size: 7, sizeAttenuation: false, depthTest: false, transparent: true }));
  for (const o of [line, dots]) { o.renderOrder = 8; o.frustumCulled = false; o.raycast = () => {}; app.viewer.helpers.add(o); }
  return {
    set(pts, dotPts = pts) {
      line.geometry.dispose(); line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      dots.geometry.dispose(); dots.geometry = new THREE.BufferGeometry().setFromPoints(dotPts);
    },
    color(c) { line.material.color.set(c); dots.material.color.set(c); },
    remove() { for (const o of [line, dots]) { app.viewer.helpers.remove(o); o.geometry.dispose(); o.material.dispose(); } },
  };
}

function tipEl() {
  const t = document.createElement('div');
  t.className = 'gizmo-tip';
  document.body.appendChild(t);
  return t;
}

// ------------------------------------------------------------------ Free: a polyline on a plane facing the camera

function freeDraw(app, e0) {
  const vs = app.vsel, mesh = vs.mesh, d = vs.data();
  if (!d) return;
  const cam = app.viewer.camera;
  mesh.updateWorldMatrix(true, false);
  const M = mesh.matrixWorld.clone(), Minv = M.clone().invert();
  // the plane: square to the view, through the point on the mesh under the first click (else the mesh's middle)
  const n = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld).negate(); // towards the camera
  let o = null;
  const geom = d.geom;
  if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  const ray0 = rayAt(app, e0.clientX, e0.clientY);
  const hit = geom.userData.paintBvh.raycastFirst(ray0.clone().applyMatrix4(Minv), THREE.DoubleSide);
  if (hit) o = hit.point.clone().applyMatrix4(M);
  else { if (!geom.boundingSphere) geom.computeBoundingSphere(); o = geom.boundingSphere.center.clone().applyMatrix4(M); }
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, o);
  const onPlane = (x, y) => rayAt(app, x, y).intersectPlane(plane, new THREE.Vector3());
  const pts = [];
  const pv = preview(app), tip = tipEl();
  const st = vs._draw = { pts, last: null, closing: false };
  const scr = (p) => { const q = p.clone().project(cam), r = app.viewer.renderer.domElement.getBoundingClientRect(); return [(q.x + 1) / 2 * r.width + r.left, (1 - q.y) / 2 * r.height + r.top]; };
  const nearFirst = (x, y) => pts.length >= 3 && Math.hypot(x - scr(pts[0])[0], y - scr(pts[0])[1]) < 12;
  const snap = (p, shift) => { // Shift: the side at a multiple of 15° from the previous one
    if (!shift || !pts.length) return p;
    const a = pts[pts.length - 1], v = p.clone().sub(a), len = v.length();
    if (len < 1e-9) return p;
    const u = new THREE.Vector3(1, 0, 0).transformDirection(cam.matrixWorld), w = new THREE.Vector3().crossVectors(n, u);
    const ang = Math.round(Math.atan2(v.dot(w), v.dot(u)) / (Math.PI / 12)) * (Math.PI / 12);
    return a.clone().addScaledVector(u, Math.cos(ang) * len).addScaledVector(w, Math.sin(ang) * len);
  };
  const show = (x, y, shift) => {
    let cur = onPlane(x, y);
    st.closing = nearFirst(x, y);
    if (cur) cur = st.closing ? pts[0].clone() : snap(cur, shift);
    pv.set(cur ? [...pts, cur] : pts, pts);
    pv.color(st.closing ? 0x6fe08a : YELLOW);
    const seg = cur && pts.length ? formatLen(cur.distanceTo(pts[pts.length - 1])) : '';
    tip.innerHTML = `<span class="gt-note">Draw</span>${seg ? `<span class="gt-item">${seg}</span>` : ''}<span class="gt-note">${st.closing ? 'click: close into a face' : pts.length ? 'click: next point · double-click / Enter: finish · first point: close · Backspace · Esc' : 'click the first point'}</span>`;
    tip.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 20)}px)`;
    st.last = { x, y, shift };
  };
  const end = (ok, closed = false) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('keydown', key, true);
    tip.remove(); pv.remove();
    vs._draw = null;
    if (!ok || pts.length < 2 || (closed && pts.length < 3)) { if (ok) app.toast('Draw: at least two points (three for a face)', '', 1400); return; }
    const before = { ...stateOf(geom), sel: selNow(vs) };
    const { faces } = meshFaces(geom, d.gid);
    const loops = faces.map((f) => ({ c: f.v.map((v) => ({ v })), mat: f.mat }));
    const nl = n.clone().transformDirection(Minv);
    const corner = (p, i) => ({ p: p.clone().applyMatrix4(Minv), n: nl, key: `p${i}` });
    const mat = geom.groups.length ? geom.groups[0].materialIndex : 0;
    if (closed) loops.push({ c: pts.map(corner), mat });
    else for (let i = 0; i + 1 < pts.length; i++) loops.push({ c: [corner(pts[i], i), corner(pts[i + 1], i + 1)], mat });
    const r = rebuild(geom, loops);
    const sel = [];
    for (let k = 0; k < r.count; k++) sel.push(r.first + k);
    commit(app, geom, before, closed ? 'Draw face' : 'Draw line', sel, closed ? 'face' : 'edge');
    app.toast(closed ? `New face · ${pts.length} corners — E extrudes it · ⌘Z undoes` : `New line · ${pts.length} points (edges only) — E pulls it into a wall · ⌘Z undoes`, '', 2200);
  };
  const move = (e) => show(e.clientX, e.clientY, e.shiftKey);
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(false); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); end(true); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopImmediatePropagation(); pts.pop(); if (!pts.length) end(false); else if (st.last) show(st.last.x, st.last.y, st.last.shift); }
  };
  st.press = (e) => {
    if (st.closing) { end(true, true); return; }
    const now = performance.now();
    if (st.at && now - st.at < 350 && Math.hypot(e.clientX - st.ax, e.clientY - st.ay) < 6) { end(true); return; } // double-click: finish open
    st.at = now; st.ax = e.clientX; st.ay = e.clientY;
    const p = onPlane(e.clientX, e.clientY);
    if (!p) return;
    pts.push(snap(p, e.shiftKey));
    show(e.clientX, e.clientY, e.shiftKey);
  };
  st.cancel = () => end(false);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('keydown', key, true);
  st.press(e0);
}

// ------------------------------------------------------------------ On mesh: cut the faces along the stroke

function knife(app, e0) {
  const vs = app.vsel, mesh = vs.mesh, d = vs.data();
  if (!d) return;
  const geom = d.geom, gid = d.gid, gp = d.gp, cam = app.viewer.camera, cv = app.viewer.renderer.domElement;
  mesh.updateWorldMatrix(true, false);
  const M = mesh.matrixWorld.clone(), Minv = M.clone().invert();
  if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  const bvh = geom.userData.paintBvh;
  const { faces, triFace } = meshFaces(geom, gid);
  const samples = []; // { f, x, y, p (scene) } — null: the stroke left the mesh
  const pv = preview(app), tip = tipEl();
  const add = (x, y) => {
    const h = bvh.raycastFirst(rayAt(app, x, y).applyMatrix4(Minv), THREE.DoubleSide);
    const f = h ? triFace[h.faceIndex] : -1;
    if (!h || f < 0 || faces[f].g.length < 3) { if (samples.length && samples[samples.length - 1]) samples.push(null); return; }
    samples.push({ f, x, y, p: h.point.clone().applyMatrix4(M) });
    pv.set(samples.filter(Boolean).map((s) => s.p));
  };
  const st = vs._draw = { knife: true };
  const showTip = (x, y) => { tip.innerHTML = '<span class="gt-note">Cut along the stroke · release · Esc</span>'; tip.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 20)}px)`; };
  const move = (e) => { add(e.clientX, e.clientY); showTip(e.clientX, e.clientY); };
  const finish = (ok) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('keydown', key, true);
    tip.remove(); pv.remove();
    vs._draw = null;
    if (ok) cut();
  };
  const up = (e) => { if (e.pointerId === e0.pointerId) { e.preventDefault(); e.stopImmediatePropagation(); finish(true); } };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); } };
  st.cancel = () => finish(false);

  const cut = () => {
    // ---- where the stroke crosses edges: walk from face to face between the samples
    const r = cv.getBoundingClientRect(), sCache = new Map(), pv3 = new THREE.Vector3();
    const S = (g) => { let s = sCache.get(g); if (!s) { pv3.fromArray(gp, 3 * g).applyMatrix4(M).project(cam); s = [(pv3.x + 1) / 2 * r.width + r.left, (1 - pv3.y) / 2 * r.height + r.top]; sCache.set(g, s); } return s; };
    const edgeFaces = new Map();
    faces.forEach((f, fi) => { const n = f.g.length; if (n < 3) return; for (let k = 0; k < n; k++) { const key = ek(f.g[k], f.g[(k + 1) % n]); if (!edgeFaces.has(key)) edgeFaces.set(key, []); edgeFaces.get(key).push(fi); } });
    const A = new THREE.Vector3(), B = new THREE.Vector3(), u = new THREE.Vector3(), w0 = new THREE.Vector3();
    const tOnEdge = (a, b, x, y) => { // the 3D place on edge a → b under screen x, y (0…1)
      const ray = rayAt(app, x, y).applyMatrix4(Minv);
      A.fromArray(gp, 3 * a); B.fromArray(gp, 3 * b); u.subVectors(B, A); w0.subVectors(A, ray.origin);
      const dd = ray.direction, aa = u.dot(u), bb = u.dot(dd), dw = u.dot(w0), ew = dd.dot(w0), den = aa - bb * bb;
      return Math.max(0, Math.min(1, den > 1e-12 ? (bb * ew - dw) / den : 0.5));
    };
    const cross = []; // { a, b, key, t, from, to } or 'break'
    // a stroke's end inside a face (or where it came onto the mesh from outside) runs on to that face's side
    // along the stroke, so the faces it starts and ends in are cut through too, not only those it crosses
    const sideOf = (fi, x, y, dx, dy) => {
      const g = faces[fi].g, n = g.length;
      let best = null;
      for (let k = 0; k < n; k++) {
        const a = g[k], b = g[(k + 1) % n];
        if (a === b) continue;
        const pa = S(a), pb = S(b), sx = pb[0] - pa[0], sy = pb[1] - pa[1];
        const den = dx * sy - dy * sx;
        if (Math.abs(den) < 1e-9) continue;
        const qx = pa[0] - x, qy = pa[1] - y;
        const tt = (qx * sy - qy * sx) / den, uu = (qx * dy - qy * dx) / den;
        if (uu < -1e-6 || uu > 1 + 1e-6 || tt < 0) continue;
        if (!best || tt < best.tt) best = { a, b, key: ek(a, b), tt };
      }
      if (!best) return null;
      const nb = (edgeFaces.get(best.key) || []).find((f) => f !== fi);
      return { a: best.a, b: best.b, key: best.key, t: tOnEdge(best.a, best.b, x + dx * best.tt, y + dy * best.tt), nb: nb ?? -1 };
    };
    const dirFrom = (i, step) => { // the stroke's screen direction leaving sample i (step +1 forward, -1 backward), over a few px
      const s0 = samples[i];
      for (let j = i + step; j >= 0 && j < samples.length && samples[j]; j += step) {
        const dx = samples[j].x - s0.x, dy = samples[j].y - s0.y, l = Math.hypot(dx, dy);
        if (l > 3) return [dx / l, dy / l];
      }
      return null;
    };
    for (let i = 0; i < samples.length; i++) {
      const s0 = samples[i], s1 = samples[i + 1];
      if (s0 && !samples[i - 1]) { // a run starts: back to the side it came in by
        const d = dirFrom(i, 1), c = d && sideOf(s0.f, s0.x, s0.y, -d[0], -d[1]);
        cross.push('break');
        if (c) cross.push({ a: c.a, b: c.b, key: c.key, t: c.t, from: c.nb, to: s0.f });
      }
      if (s0 && !s1) { // a run ends: on to the side it would leave by
        const d = dirFrom(i, -1), c = d && sideOf(s0.f, s0.x, s0.y, -d[0], -d[1]);
        if (c) cross.push({ a: c.a, b: c.b, key: c.key, t: c.t, from: s0.f, to: c.nb });
        cross.push('break');
        continue;
      }
      if (!s0 || !s1) continue;
      if (s0.f === s1.f) continue;
      let cur = s0.f, prevKey = -1, sPrev = -1e-6, ok = false;
      const rx = s1.x - s0.x, ry = s1.y - s0.y;
      for (let guard = 0; guard < 64; guard++) {
        const g = faces[cur].g, n = g.length;
        let best = null;
        for (let k = 0; k < n; k++) {
          const a = g[k], b = g[(k + 1) % n];
          if (a === b) continue;
          const key = ek(a, b);
          if (key === prevKey) continue;
          const pa = S(a), pb = S(b), sx = pb[0] - pa[0], sy = pb[1] - pa[1];
          const den = rx * sy - ry * sx;
          if (Math.abs(den) < 1e-9) continue;
          const qx = pa[0] - s0.x, qy = pa[1] - s0.y;
          const tt = (qx * sy - qy * sx) / den, uu = (qx * ry - qy * rx) / den;
          if (uu < -1e-6 || uu > 1 + 1e-6 || tt < sPrev - 1e-6 || tt > 1.5) continue;
          if (!best || tt < best.tt) best = { a, b, key, tt };
        }
        if (!best) break;
        const x = s0.x + rx * best.tt, y = s0.y + ry * best.tt;
        const nb = (edgeFaces.get(best.key) || []).find((f) => f !== cur);
        cross.push({ a: best.a, b: best.b, key: best.key, t: tOnEdge(best.a, best.b, x, y), from: cur, to: nb ?? -1 });
        if (nb == null) break;
        cur = nb; prevKey = best.key; sPrev = best.tt;
        if (cur === s1.f) { ok = true; break; }
      }
      if (!ok) cross.push('break');
    }
    // ---- the cut points: on an edge (shared by the faces either side), or a corner when it is that close
    const EPS = 0.02, pts = [], onEdge = new Map(); // key → [point]
    const pointOf = (c) => {
      const lo = Math.min(c.a, c.b), t = c.a === lo ? c.t : 1 - c.t; // from the edge's lower point
      if (t < EPS) return { g: lo };
      if (t > 1 - EPS) return { g: Math.max(c.a, c.b) };
      const list = onEdge.get(c.key) || [];
      let p = list.find((q) => Math.abs(q.t - t) < 1e-3);
      if (!p) { p = { id: pts.length, key: c.key, lo, t }; pts.push(p); list.push(p); onEdge.set(c.key, list); }
      return p;
    };
    const idOf = (p) => (p.g != null ? `g${p.g}` : `n${p.id}`);
    const chords = new Map(); // face → [[id, id]]
    for (let k = 0; k + 1 < cross.length; k++) {
      const c0 = cross[k], c1 = cross[k + 1];
      if (c0 === 'break' || c1 === 'break' || c0.to !== c1.from) continue;
      const p = idOf(pointOf(c0)), q = idOf(pointOf(c1));
      if (p === q) continue;
      if (!chords.has(c1.from)) chords.set(c1.from, []);
      chords.get(c1.from).push([p, q]);
    }
    for (const c of cross) if (c !== 'break') pointOf(c); // also the ends of the cut
    if (!chords.size) { app.toast('Draw on mesh: drag across at least one face, from one of its edges to another', '', 2000); return; }
    // ---- every face: its corners with the cut points on its sides, then split by its chords
    const before = { ...stateOf(geom), sel: selNow(vs) };
    const loops = [], cutCorners = new Set();
    faces.forEach((f, fi) => {
      const n = f.g.length;
      if (n < 3) { loops.push({ c: f.v.map((v) => ({ v })), mat: f.mat }); return; }
      const ring = [];
      for (let k = 0; k < n; k++) {
        const a = f.g[k], b = f.g[(k + 1) % n];
        ring.push({ id: `g${a}`, c: { v: f.v[k] } });
        const on = onEdge.get(ek(a, b));
        if (!on) continue;
        const list = on.map((p) => ({ p, t: p.lo === a ? p.t : 1 - p.t })).sort((x, y) => x.t - y.t);
        for (const { p, t } of list) ring.push({ id: `n${p.id}`, c: { va: f.v[k], vb: f.v[(k + 1) % n], t, key: `f${fi}:${p.id}` }, cut: true });
      }
      let parts = [ring];
      for (const [p, q] of chords.get(fi) || []) {
        for (let li = 0; li < parts.length; li++) {
          const L = parts[li];
          let i = L.findIndex((x) => x.id === p), j = L.findIndex((x) => x.id === q);
          if (i < 0 || j < 0) continue;
          if (i > j) [i, j] = [j, i];
          if (j - i < 2 || (i === 0 && j === L.length - 1)) break; // neighbours already
          parts.splice(li, 1, L.slice(i, j + 1), [...L.slice(j), ...L.slice(0, i + 1)]);
          cutCorners.add(p); cutCorners.add(q);
          break;
        }
      }
      for (const L of parts) loops.push({ c: L.map((x) => x.c), mat: f.mat, ids: L.map((x) => x.id) });
    });
    const res = rebuild(geom, loops);
    // the cut's points selected (as edges): the new ones and the corners it ran through
    const sel = [];
    for (const [k, i] of res.byKey) if (cutCorners.has(`n${k.split(':')[1]}`)) sel.push(i);
    for (const id of cutCorners) if (id[0] === 'g') { const g = +id.slice(1); const v = gid.indexOf(g); if (v >= 0) sel.push(v); }
    commit(app, geom, before, 'Cut', sel, 'edge');
    const nf = chords.size;
    app.toast(`Cut ${nf} face${nf > 1 ? 's' : ''} along the stroke · ⌘Z undoes`, '', 1800);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('keydown', key, true);
  add(e0.clientX, e0.clientY);
  showTip(e0.clientX, e0.clientY);
}

/** A press in the view with Draw on: the next point (Free) or a new cut stroke (On mesh). */
export function drawPress(app, e) {
  const vs = app.vsel;
  vs.syncMesh();
  if (!vs.data()) return;
  if (vs._draw?.press) { vs._draw.press(e); return; }
  if (vs._draw) return;
  if ((settings.drawMode || 'free') === 'mesh') knife(app, e); else freeDraw(app, e);
}

/** Leaving the tool (or mesh edit) mid-drawing: drop it. */
export function drawCancel(app) { app.vsel?._draw?.cancel?.(); }
