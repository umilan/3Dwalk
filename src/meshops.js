// Mesh edit operations on the selected points / edges / faces: Extrude, and the helpers the gizmo uses to move
// and scale a selection "along its normals" (Local axes): each point's own direction out of the surface, and the
// selection's separate pieces (islands), each turned and scaled around its own centre.
import * as THREE from 'three';
import { quadInfo, quadOfTriangle } from './primitives.js';
import { settings, setSetting } from './settings.js';
import { formatLen } from './scale.js';

const ek = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);

/** A face's normal (Newell; its length is twice the area) from its welded points' positions gp. */
function loopNormal(gp, c, out) {
  out.set(0, 0, 0);
  for (let k = 0; k < c.length; k++) {
    const a = 3 * c[k], b = 3 * c[(k + 1) % c.length];
    out.x += (gp[a + 1] - gp[b + 1]) * (gp[a + 2] + gp[b + 2]);
    out.y += (gp[a + 2] - gp[b + 2]) * (gp[a] + gp[b]);
    out.z += (gp[a] - gp[b]) * (gp[a + 1] + gp[b + 1]);
  }
  return out;
}

/**
 * Each wanted point's direction out of the surface, in the scene (Float32Array, 3 per point): the mean of the
 * normals of the selected faces it is a corner of (else of all its faces), lengthened so that it moves the same
 * distance away from each of those faces ("even thickness": a cube corner moves by n1 + n2 + n3).
 */
export function pointDirs(vs, d, M, want) {
  const el = vs.elements(d), sel = vs.sel, ng = d.ng;
  const nm = new THREE.Matrix3().getNormalMatrix(M), n = new THREE.Vector3();
  const normals = el.faces.map((c) => loopNormal(d.gp, c, new THREE.Vector3()).applyMatrix3(nm).normalize());
  const whole = el.faces.map((c) => c.every((g) => sel?.[g]));
  const hasSel = new Uint8Array(ng);
  el.faces.forEach((c, f) => { if (whole[f]) for (const g of c) hasSel[g] = 1; });
  const use = (f, g) => want[g] && (whole[f] || !hasSel[g]);
  const sum = new Float64Array(ng * 3), dot = new Float64Array(ng), cnt = new Uint32Array(ng);
  el.faces.forEach((c, f) => { n.copy(normals[f]); if (n.lengthSq() < 0.5) return; for (const g of c) if (use(f, g)) { sum[3 * g] += n.x; sum[3 * g + 1] += n.y; sum[3 * g + 2] += n.z; } });
  const out = new Float32Array(ng * 3);
  for (let g = 0; g < ng; g++) {
    const l = Math.hypot(sum[3 * g], sum[3 * g + 1], sum[3 * g + 2]);
    if (l > 1e-12) for (let i = 0; i < 3; i++) out[3 * g + i] = sum[3 * g + i] / l;
  }
  el.faces.forEach((c, f) => { n.copy(normals[f]); if (n.lengthSq() < 0.5) return; for (const g of c) if (use(f, g)) { dot[g] += out[3 * g] * n.x + out[3 * g + 1] * n.y + out[3 * g + 2] * n.z; cnt[g]++; } });
  for (let g = 0; g < ng; g++) if (cnt[g]) { const k = 1 / Math.max(0.3, dot[g] / cnt[g]); out[3 * g] *= k; out[3 * g + 1] *= k; out[3 * g + 2] *= k; }
  return out;
}

/** The selection's separate pieces: selected points joined by edges with both ends selected (lists of points). */
export function islands(vs, d) {
  const el = vs.elements(d), sel = vs.sel, parent = new Int32Array(d.ng);
  for (let i = 0; i < d.ng; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const E = el.edges;
  for (let i = 0; i < E.length; i += 2) if (sel[E[i]] && sel[E[i + 1]]) { const a = find(E[i]), b = find(E[i + 1]); if (a !== b) parent[a] = b; }
  const m = new Map();
  for (let g = 0; g < d.ng; g++) if (sel[g]) { const r = find(g); if (!m.has(r)) m.set(r, []); m.get(r).push(g); }
  return [...m.values()];
}

// ------------------------------------------------------------------ extrude, inset

/**
 * Inset: each point of the region's border goes inwards in its face's plane, so that it ends the same distance
 * from both border sides it is on (a square corner moves √2 as far); points inside the region stay.
 */
function insetDirs(d, M, el, sides, sideFace) {
  const nm = new THREE.Matrix3().getNormalMatrix(M), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const sum = new Float64Array(d.ng * 3), lists = new Map(), out = new Float32Array(d.ng * 3);
  for (let i = 0; i < sides.length; i += 2) {
    const ga = sides[i], gb = sides[i + 1];
    loopNormal(d.gp, el.faces[sideFace[i / 2]], n).applyMatrix3(nm).normalize();
    a.fromArray(d.gp, 3 * ga).applyMatrix4(M); b.fromArray(d.gp, 3 * gb).applyMatrix4(M);
    const inw = n.clone().cross(b.sub(a)).normalize(); // the face's inside is on the left of a → b
    for (const g of [ga, gb]) { sum[3 * g] += inw.x; sum[3 * g + 1] += inw.y; sum[3 * g + 2] += inw.z; if (!lists.has(g)) lists.set(g, []); lists.get(g).push(inw); }
  }
  for (const [g, list] of lists) {
    const m = new THREE.Vector3(sum[3 * g], sum[3 * g + 1], sum[3 * g + 2]);
    if (m.lengthSq() < 1e-12) continue;
    m.normalize();
    const dot = list.reduce((s, v) => s + m.dot(v), 0) / list.length;
    m.multiplyScalar(1 / Math.max(0.3, dot));
    out[3 * g] = m.x; out[3 * g + 1] = m.y; out[3 * g + 2] = m.z;
  }
  return out;
}

/**
 * Extrude the selection of the edited mesh: whole faces (walls along their open sides), else whole edges (a wall
 * along each). New points, then the distance follows the pointer until a click (Enter); Esc takes it back.
 * Every point goes along its own normal (whatever the gizmo's axes): separate faces each out of their own side.
 */
export function extrude(app, kind = 'extrude', drag = null, opts = {}) {
  const inset = kind === 'inset';
  const vs = app.vsel;
  vs.syncMesh();
  const d = vs.data();
  if (!d || !vs.count) { app.toast(inset ? 'Select faces to inset' : 'Select faces or edges to extrude', '', 1400); return; }
  if (app.gizmo?.drag || vs._extrude) return;
  const geom = d.geom, mesh = vs.mesh, sel = vs.sel, el = vs.elements(d), gid = d.gid;
  const I = geom.index.array, nI = geom.index.count, qi = quadInfo(geom);
  const wholeF = el.faces.map((c) => c.every((g) => sel[g]));
  const useFaces = vs.selType !== 'edge' && wholeF.some(Boolean); // whole faces pull as faces (also picked as points)
  const E = el.edges, selE = [];
  for (let i = 0; i < E.length; i += 2) if (sel[E[i]] && sel[E[i + 1]]) selE.push(E[i], E[i + 1]);
  if (inset && !useFaces) { app.toast('Select whole faces to inset', '', 1600); return; }
  if (!useFaces && !selE.length) { app.toast(vs.selType === 'face' ? 'Select whole faces to extrude' : 'Select an edge or a face to extrude (single points have nothing to pull)', '', 1800); return; }

  mesh.updateWorldMatrix(true, false);
  const M = mesh.matrixWorld.clone(), Minv = M.clone().invert();
  // ---- which triangles move (faces) and the walls' sides: [a, b] in the winding of the face they continue
  const moveTri = new Uint8Array(nI / 3);
  const sides = [], sideFace = [];
  let faceMat = 0;
  if (useFaces) {
    const quadSel = (qn) => [0, 1, 2, 3].every((k) => sel[gid[qi.q[4 * qn + k]]]);
    for (let t = 0; t < nI / 3; t++) {
      const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
      if (!(sel[gid[a]] && sel[gid[b]] && sel[gid[c]])) continue;
      const qn = quadOfTriangle(qi, a, b, c);
      if (qn >= 0 && !quadSel(qn)) continue;
      moveTri[t] = 1;
    }
    const cnt = new Map();
    el.faces.forEach((c, f) => { if (wholeF[f]) for (let k = 0; k < c.length; k++) { const key = ek(c[k], c[(k + 1) % c.length]); cnt.set(key, (cnt.get(key) || 0) + 1); } });
    el.faces.forEach((c, f) => { if (wholeF[f]) for (let k = 0; k < c.length; k++) { const a = c[k], b = c[(k + 1) % c.length]; if (cnt.get(ek(a, b)) === 1) { sides.push(a, b); sideFace.push(f); } } });
  } else {
    // an edge's wall continues the face beside it: that face has a → b, so the wall takes b → a
    const dir = new Map();
    el.faces.forEach((c) => { for (let k = 0; k < c.length; k++) { const a = c[k], b = c[(k + 1) % c.length], key = ek(a, b); if (!dir.has(key)) dir.set(key, [a, b]); } });
    for (let i = 0; i < selE.length; i += 2) { const ab = dir.get(ek(selE[i], selE[i + 1])) || [selE[i], selE[i + 1]]; sides.push(ab[1], ab[0]); }
  }
  // material: the group of the first moved / bordering triangle
  if (geom.groups.length) {
    let t0 = moveTri.indexOf(1);
    if (t0 < 0) { const w = new Set(selE); for (let t = 0; t < nI / 3 && t0 < 0; t++) if (w.has(gid[I[3 * t]]) && w.has(gid[I[3 * t + 1]])) t0 = t; }
    const gr = geom.groups.find((g) => 3 * Math.max(0, t0) >= g.start && 3 * Math.max(0, t0) < g.start + g.count);
    faceMat = gr ? gr.materialIndex : 0;
  }

  // ---- the moving points and their directions (in the scene)
  const movG = new Uint8Array(d.ng);
  if (useFaces) { for (let t = 0; t < nI / 3; t++) if (moveTri[t]) { movG[gid[I[3 * t]]] = movG[gid[I[3 * t + 1]]] = movG[gid[I[3 * t + 2]]] = 1; } }
  else for (const g of selE) movG[g] = 1;
  const dirs = inset ? insetDirs(d, M, el, sides, sideFace) : pointDirs(vs, d, M, movG);
  // Global (W while extruding): all one way, the points' mean direction; Extrude starts in Local (each its own normal)
  const dirsG = new Float32Array(dirs.length);
  if (!inset) {
    const m = new THREE.Vector3();
    for (let g = 0; g < d.ng; g++) if (movG[g]) { m.x += dirs[3 * g]; m.y += dirs[3 * g + 1]; m.z += dirs[3 * g + 2]; }
    if (m.lengthSq() < 1e-12) m.set(0, 1, 0); else m.normalize();
    for (let g = 0; g < d.ng; g++) if (movG[g]) { dirsG[3 * g] = m.x; dirsG[3 * g + 1] = m.y; dirsG[3 * g + 2] = m.z; }
    if (settings.gizmoSpace !== 'local') { setSetting('gizmoSpace', 'local'); app.gizmo?.sync(); }
  }
  const oneWay = () => !inset && settings.gizmoSpace !== 'local';

  // ---- the new vertices: copies of the moved triangles' vertices (faces) and 4 per wall
  const pos = geom.attributes.position, n0 = pos.count;
  const src = [];             // new vertex → the vertex it copies
  const newOf = new Map();    // old vertex → its moving copy (faces)
  const moving = [];          // [new vertex, point] that follow the distance
  const newIdx = [];
  if (useFaces) {
    for (let t = 0; t < nI / 3; t++) if (moveTri[t]) for (let k = 0; k < 3; k++) {
      const v = I[3 * t + k];
      if (!newOf.has(v)) { newOf.set(v, n0 + src.length); moving.push(n0 + src.length, gid[v]); src.push(v); }
    }
  }
  const anyVert = (g) => d.gItems[d.gOff[g]];
  const walls = []; // [a0, b0, b1, a1] new vertex numbers per wall (0: where the points were, 1: moving)
  for (let i = 0; i < sides.length; i += 2) {
    const a = sides[i], b = sides[i + 1], base = n0 + src.length;
    src.push(anyVert(a), anyVert(b), anyVert(b), anyVert(a));
    moving.push(base + 2, b, base + 3, a);
    walls.push(base, base + 1, base + 2, base + 3);
  }
  const added = src.length, nv = n0 + added;

  // ---- grow the attributes and the index (the old ones are kept for undo)
  const before = { attrs: { ...geom.attributes }, index: geom.index, groups: geom.groups.map((g) => ({ ...g })), quads: geom.userData.quads };
  for (const [name, a] of Object.entries(geom.attributes)) {
    const s = a.itemSize, Arr = a.isInterleavedBufferAttribute ? Float32Array : a.array.constructor;
    const arr = new Arr(nv * s);
    if (!a.isInterleavedBufferAttribute) arr.set(a.array.subarray(0, n0 * s));
    else for (let v = 0; v < n0; v++) for (let c = 0; c < s; c++) arr[v * s + c] = a.getComponent(v, c);
    for (let k = 0; k < added; k++) for (let c = 0; c < s; c++) arr[(n0 + k) * s + c] = a.getComponent(src[k], c);
    geom.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  const uv = geom.attributes.uv;
  const tris = [];
  for (let t = 0; t < nI / 3; t++) for (let k = 0; k < 3; k++) { const v = I[3 * t + k]; tris.push(moveTri[t] ? newOf.get(v) : v); }
  const wallStart = tris.length;
  const quads = geom.userData.quads ? geom.userData.quads.map((v) => newOf.get(v) ?? v) : [];
  // a quad whose triangles all moved now uses the copies (above); one partly moved stays on the old vertices
  if (geom.userData.quads) {
    const q0 = geom.userData.quads;
    for (let i = 0; i < q0.length; i += 4) if (![0, 1, 2, 3].every((k) => newOf.has(q0[i + k]))) for (let k = 0; k < 4; k++) quads[i + k] = q0[i + k];
  }
  for (let w = 0; w < walls.length; w += 4) {
    const [a0, b0, b1, a1] = walls.slice(w, w + 4);
    tris.push(a0, b0, a1, b0, b1, a1);
    quads.push(a0, b0, b1, a1);
    if (uv) { uv.setXY(a0, 0, 0); uv.setXY(b0, 1, 0); uv.setXY(b1, 1, 1); uv.setXY(a1, 0, 1); }
  }
  const big = nv > 65535;
  geom.setIndex(new THREE.BufferAttribute(big ? new Uint32Array(tris) : new Uint16Array(tris), 1));
  if (geom.groups.length && tris.length > wallStart) geom.addGroup(wallStart, tris.length - wallStart, faceMat);
  geom.userData.quads = quads.length ? quads : undefined;
  if (!geom.userData.quads) delete geom.userData.quads;
  const after = { attrs: { ...geom.attributes }, index: geom.index, groups: geom.groups.map((g) => ({ ...g })), quads: geom.userData.quads };

  // ---- the distance: follows the pointer
  const P = geom.attributes.position, nrm = geom.attributes.normal;
  const base = new Float32Array(moving.length / 2 * 3), dlN = new Float32Array(moving.length / 2 * 3), dlG = new Float32Array(moving.length / 2 * 3);
  const L3 = new THREE.Matrix3().setFromMatrix4(Minv), tmp = new THREE.Vector3();
  for (let k = 0; k < moving.length; k += 2) {
    const v = moving[k], g = moving[k + 1], j = 3 * (k / 2);
    base[j] = P.getX(v); base[j + 1] = P.getY(v); base[j + 2] = P.getZ(v);
    tmp.set(dirs[3 * g], dirs[3 * g + 1], dirs[3 * g + 2]).applyMatrix3(L3); // a scene direction in the mesh's space
    dlN[j] = tmp.x; dlN[j + 1] = tmp.y; dlN[j + 2] = tmp.z;
    tmp.set(dirsG[3 * g], dirsG[3 * g + 1], dirsG[3 * g + 2]).applyMatrix3(L3);
    dlG[j] = tmp.x; dlG[j + 1] = tmp.y; dlG[j + 2] = tmp.z;
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const place = (dist) => {
    const dl = oneWay() ? dlG : dlN;
    for (let k = 0; k < moving.length; k += 2) { const j = 3 * (k / 2); P.setXYZ(moving[k], base[j] + dl[j] * dist, base[j + 1] + dl[j + 1] * dist, base[j + 2] + dl[j + 2] * dist); }
    P.needsUpdate = true;
    if (nrm) { // the walls: flat
      for (let w = 0; w < walls.length; w += 4) {
        a.fromBufferAttribute(P, walls[w]); b.fromBufferAttribute(P, walls[w + 1]); c.fromBufferAttribute(P, walls[w + 3]);
        b.sub(a); c.sub(a); b.cross(c).normalize();
        for (let k = 0; k < 4; k++) nrm.setXYZ(walls[w + k], b.x, b.y, b.z);
      }
      nrm.needsUpdate = true;
    }
    geom.computeBoundingSphere();
  };
  // the mean direction on screen: how many scene metres a pixel along it is
  const cam = app.viewer.camera, cv = app.viewer.renderer.domElement, r = cv.getBoundingClientRect();
  const ctr = new THREE.Vector3(), md = new THREE.Vector3();
  let nm = 0;
  for (let g = 0; g < d.ng; g++) if (movG[g]) { nm++; ctr.add(a.fromArray(d.gp, 3 * g).applyMatrix4(M)); md.x += dirs[3 * g]; md.y += dirs[3 * g + 1]; md.z += dirs[3 * g + 2]; }
  ctr.multiplyScalar(1 / Math.max(1, nm));
  if (md.lengthSq() < 1e-12) md.set(0, 1, 0); else md.normalize();
  const scr = (p) => { const s = p.clone().project(cam); return new THREE.Vector2((s.x + 1) / 2 * r.width, (1 - s.y) / 2 * r.height); };
  const s0 = scr(ctr), unit = Math.max(1e-3, d.edge * M.getMaxScaleOnAxis());
  let sv = scr(ctr.clone().addScaledVector(md, unit)).sub(s0);
  if (inset) sv = scr(ctr.clone().addScaledVector(new THREE.Vector3(1, 0, 0).transformDirection(cam.matrixWorld), unit)).sub(s0); // a pixel near the centre
  if (sv.length() < 4) sv = new THREE.Vector2(0, -40); // looking along it: up on screen is out
  const perPx = unit / sv.length(), dir2 = sv.normalize();
  const rad = (e) => Math.hypot(e.clientX - r.left - s0.x, e.clientY - r.top - s0.y);
  const what = useFaces ? 'faces' : 'edges', Verb = inset ? 'Inset' : 'Extrude';
  const st = vs._extrude = { x0: null, y0: null, dist: 0 };
  const tipEl = document.createElement('div');
  tipEl.className = 'gizmo-tip';
  document.body.appendChild(tipEl);
  const showTip = (x, y) => {
    tipEl.innerHTML = `<span class="gt-note">${Verb} ${what}</span><span class="gt-item">${formatLen(st.dist)}</span><span class="gt-note">${inset ? 'towards the middle: deeper' : oneWay() ? 'one direction · W: each along its normal' : 'each along its normal · W: one direction'} · ${drag ? 'release' : 'click / Enter'} · Esc</span>`;
    tipEl.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 20)}px)`;
  };
  const move = (e) => {
    if (st.x0 == null) { st.x0 = e.clientX; st.y0 = e.clientY; st.r0 = rad(e); }
    let dist = inset ? Math.max(0, (st.start || 0) - (rad(e) - st.r0) * perPx) // towards the middle: deeper
      : opts.axis ? axisAt(app, opts.axis, e.clientX, e.clientY) - st.t0 // the arrow: exactly along it, under the pointer
      : ((e.clientX - st.x0) * dir2.x + (e.clientY - st.y0) * dir2.y) * perPx + (st.start || 0);
    if (e.shiftKey) { const step = 0.01 * (settings.shiftMult || 10); dist = Math.round(dist / step) * step; }
    st.dist = dist;
    place(dist);
    opts.onDist?.(dist);
    st.last = { x: e.clientX, y: e.clientY };
    showTip(e.clientX, e.clientY);
  };
  st.start = drag ? 0 : unit * (inset ? 0.2 : 0.5); // a key / button: starts out a little, so the new faces show at once
  place(st.start); st.dist = st.start;
  if (drag) { st.x0 = drag.clientX; st.y0 = drag.clientY; st.r0 = rad(drag); }
  if (opts.axis && drag) st.t0 = axisAt(app, opts.axis, drag.clientX, drag.clientY);
  const pt = drag ? { x: drag.clientX, y: drag.clientY } : app.lastPointer || { x: r.left + s0.x, y: r.top + s0.y };
  showTip(pt.x, pt.y);
  st.last = pt;
  const swap = (s) => {
    for (const name of Object.keys(geom.attributes)) if (!(name in s.attrs)) geom.deleteAttribute(name);
    for (const [name, at] of Object.entries(s.attrs)) geom.setAttribute(name, at);
    geom.setIndex(s.index);
    geom.clearGroups(); for (const g of s.groups) geom.addGroup(g.start, g.count, g.materialIndex);
    if (s.quads) geom.userData.quads = s.quads; else delete geom.userData.quads;
    vs.changed(geom);
  };
  const finish = (ok) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('keydown', key, true);
    tipEl.remove();
    vs._extrude = null;
    opts.onEnd?.();
    if (!ok || Math.abs(st.dist) < 1e-6) { // back as it was
      swap(before); vs.selectVerts(selVertsBefore); app.toast(`${Verb} cancelled`, '', 900); return;
    }
    vs.changed(geom);
    const newVerts = moving.filter((_, k) => k % 2 === 0);
    vs.selectVerts(newVerts);
    vs.recordSel();
    const label = `${Verb} ${what}`;
    const undo = () => {
      const selNow = vs.mesh?.geometry === geom && vs.sel ? vs.selectedVerts(vs.data()) : newVerts;
      swap(before);
      if (vs.mesh?.geometry === geom) vs.selectVerts(selVertsBefore);
      app.toast(`${label} undone`, '', 1000);
      return () => { swap(after); if (vs.mesh?.geometry === geom) vs.selectVerts(selNow); app.toast(`${label} redone`, '', 1000); return undo; };
    };
    app.pushUndo({ undo });
    app.renderSelection();
    app.toast(inset ? `${label} · ${formatLen(st.dist)} — E extrudes the inner faces · ⌘Z undoes` : `${label} · ${formatLen(st.dist)} — move them further with the gizmo (Local: along their normals) · ⌘Z undoes`, '', 2200);
  };
  const down = (e) => { if (e.button !== 0 && e.pointerType === 'mouse') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); return; } e.preventDefault(); e.stopImmediatePropagation(); finish(true); };
  const up = (e) => { if (drag && e.pointerId === drag.pointerId) { e.preventDefault(); e.stopImmediatePropagation(); finish(true); } };
  const key = (e) => {
    if (e.code === 'KeyW' && !inset && !e.metaKey && !e.ctrlKey) { setTimeout(() => { place(st.dist); showTip(st.last.x, st.last.y); }, 0); return; } // Local ↔ Global: the gizmo's W
    if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); }
  };
  const selVertsBefore = vs.selectedVerts(d);
  vs.changed(geom);
  window.addEventListener('pointermove', move, true);
  if (drag) window.addEventListener('pointerup', up, true); else window.addEventListener('pointerdown', down, true);
  window.addEventListener('keydown', key, true);
}

// ------------------------------------------------------------------ the mesh-edit tools (Modeling menu)

export const MESH_OPS = [
  ['extrude', 'Extrude', 'extrude', 'E', 'Drag a selected face (or edge) to pull it out — each along its own normal; W: one direction'],
  ['inset', 'Inset', 'inset', 'I', 'Drag a selected face towards its middle to make it smaller inside its border'],
  ['bevel', 'Bevel', 'bevel', '⌘B', 'Drag on the selected edges away from them: they are cut off into a slanted face, wider the further you go'],
  ['weld', 'Weld', 'weld', '', 'Drag on the selected points to the right: they merge, more the further you go'],
];

/** With a Modeling tool on: a press on the selection runs it (the drag sets how much); elsewhere a click selects as usual. */
export function bindMeshTools(app) {
  const cv = app.viewer.renderer.domElement;
  const handle = new ExtrudeHandle(app);
  cv.addEventListener('pointerdown', (e) => {
    const vs = app.vsel;
    if (!app.meshEdit || app.tool !== 'meshop' || vs._extrude || vs._weldDrag || app.spacePan) return;
    if ((e.pointerType === 'mouse' && e.button !== 0) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (app.gizmo?.root?.visible && app.gizmo.hit?.(e)) return; // the gizmo's handles stay the gizmo's
    vs.syncMesh();
    if (handle.hit(e.clientX, e.clientY)) { // the Extrude arrow
      e.preventDefault(); e.stopImmediatePropagation();
      try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      handle.drag(e);
      return;
    }
    const h = vs.count ? vs.elementAt(e.clientX, e.clientY) : null;
    if (!h || !h.groups.every((g) => vs.sel[g])) return; // not on the selection: select / orbit as usual
    e.preventDefault(); e.stopImmediatePropagation();
    try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    const op = settings.meshOp || 'extrude';
    if (op === 'weld') weldDrag(app, e); else if (op === 'bevel') bevel(app, e); else extrude(app, op, e);
  }, true);
}

/** Weld by dragging: to the right merges the selected points that are closer than a growing distance (one undo step). */
function weldDrag(app, e0) {
  const vs = app.vsel, d = vs.data();
  if (!d || vs.count < 2) { app.toast('Select at least two points to weld', '', 1400); return; }
  const t0 = 0;
  setSetting('vselWeld', t0);
  vs.lastWeld = { entry: null, verts: vs.selectedVerts(d) };
  const tip = document.createElement('div');
  tip.className = 'gizmo-tip';
  document.body.appendChild(tip);
  const show = (x, y) => { tip.innerHTML = `<span class="gt-note">Weld</span><span class="gt-item">${vs.weldInfo().label}</span><span class="gt-note">right: more · release ends · Esc</span>`; tip.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 20)}px)`; };
  vs._weldDrag = true;
  show(e0.clientX, e0.clientY);
  const move = (e) => {
    const t = Math.min(1, Math.max(0, (e.clientX - e0.clientX) / 320));
    setSetting('vselWeld', t);
    vs.reweld();
    show(e.clientX, e.clientY);
    requestAnimationFrame(() => show(e.clientX, e.clientY)); // the label after the weld
  };
  const end = (ok) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('keydown', key, true);
    tip.remove();
    vs._weldDrag = false;
    requestAnimationFrame(() => {
      const st = app.undoStack || [];
      if (!ok && vs.lastWeld?.entry && st[st.length - 1] === vs.lastWeld.entry) { st.pop(); vs.lastWeld.entry.undo(true); vs.lastWeld = null; app.toast('Weld cancelled', '', 900); }
      else if (vs.lastWeld?.entry) app.toast(`Welded (${vs.weldInfo().label}) · ⌘Z undoes`, '', 1500);
      vs.render();
    });
  };
  const up = (e) => { if (e.pointerId === e0.pointerId) { e.preventDefault(); e.stopImmediatePropagation(); end(true); } };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(false); } };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('keydown', key, true);
}

// ------------------------------------------------------------------ bevel

/**
 * Bevel the selected edges (both ends selected, two faces beside them): each becomes a slanted face as wide as the
 * pointer says. The faces beside it give up a strip, their corners slide along their other sides (or, where two
 * beveled edges meet in a face, move in from both); where beveled edges end or meet, the gap is closed with a face.
 * One segment (a chamfer). A press or a key starts it; release / a click or Enter ends it, Esc takes it back.
 */
export function bevel(app, drag = null) {
  const vs = app.vsel;
  vs.syncMesh();
  const d = vs.data();
  if (!d || !vs.count) { app.toast('Select edges to bevel', '', 1400); return; }
  if (app.gizmo?.drag || vs._extrude) return;
  const geom = d.geom, mesh = vs.mesh, sel = vs.sel, gid = d.gid, gp = d.gp;
  const I = geom.index.array, nI = geom.index.count, qi = quadInfo(geom);
  // ---- faces as loops of vertices (a parametric shape's quads as one), with their material
  const triMat = new Int32Array(nI / 3);
  for (const g of geom.groups) for (let t = g.start / 3; t < Math.min(nI, g.start + g.count) / 3; t++) triMat[t] = g.materialIndex;
  const faces = [], quadSeen = new Set();
  for (let t = 0; t < nI / 3; t++) {
    const a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    const qn = quadOfTriangle(qi, a, b, c);
    if (qn >= 0) { if (!quadSeen.has(qn)) { quadSeen.add(qn); faces.push({ v: [...qi.q.slice(4 * qn, 4 * qn + 4)], mat: triMat[t] }); } continue; }
    faces.push({ v: [a, b, c], mat: triMat[t] });
  }
  for (const f of faces) f.g = f.v.map((v) => gid[v]);
  // ---- the beveled edges: both ends selected, exactly two faces
  const uses = new Map();
  for (const f of faces) for (let k = 0; k < f.g.length; k++) { const key = ek(f.g[k], f.g[(k + 1) % f.g.length]); uses.set(key, (uses.get(key) || 0) + 1); }
  const bev = new Set();
  for (const [key, n] of uses) { const a = Math.floor(key / 4194304), b = key % 4194304; if (n === 2 && sel[a] && sel[b] && a !== b) bev.add(key); }
  if (!bev.size) { app.toast('Select an edge between two faces to bevel', '', 1600); return; }
  const isB = (a, b) => bev.has(ek(a, b));
  const bvx = new Uint8Array(d.ng);
  for (const key of bev) { bvx[Math.floor(key / 4194304)] = 1; bvx[key % 4194304] = 1; }

  mesh.updateWorldMatrix(true, false);
  const M = mesh.matrixWorld.clone(), scale = M.getMaxScaleOnAxis() || 1;
  const P = (g) => new THREE.Vector3(gp[3 * g], gp[3 * g + 1], gp[3 * g + 2]);
  // ---- new points: base + dir × width (mesh space, width in mesh units)
  const pts = [], ptKey = new Map();
  let wMax = Infinity;
  const slide = (p, o) => { // on the side p → o, w from p
    const key = `E${p}:${o}`;
    if (ptKey.has(key)) return ptKey.get(key);
    const dir = P(o).sub(P(p)), len = dir.length();
    wMax = Math.min(wMax, len * (bvx[o] ? 0.49 : 0.98));
    pts.push({ base: P(p), dir: len > 1e-12 ? dir.multiplyScalar(1 / len) : dir, at: p });
    ptKey.set(key, pts.length - 1);
    return pts.length - 1;
  };
  const inner = (f, k) => { // a corner with both sides beveled: in from both
    const n = f.g.length, p = f.g[k], a = P(f.g[(k + n - 1) % n]).sub(P(p)), b = P(f.g[(k + 1) % n]).sub(P(p));
    const la = a.length(), lb = b.length();
    a.normalize(); b.normalize();
    const sin = a.clone().cross(b).length();
    if (sin < 1e-6) return slide(p, f.g[(k + 1) % n]);
    wMax = Math.min(wMax, Math.min(la, lb) * 0.49 * sin);
    pts.push({ base: P(p), dir: a.add(b).multiplyScalar(1 / sin), at: p });
    return pts.length - 1;
  };
  // ---- every face: its corners at bevel points replaced; R[face][corner] = the new points there, in loop order
  const out = []; // { c: [{ g } | { n }], src: [vertex], mat, flat }
  const R = new Map();
  faces.forEach((f, fi) => {
    const n = f.g.length, c = [], src = [];
    f.g.forEach((p, k) => {
      const prev = f.g[(k + n - 1) % n], next = f.g[(k + 1) % n];
      let list;
      if (!bvx[p]) { c.push({ g: p }); src.push(f.v[k]); return; }
      const bi = isB(prev, p), bo = isB(p, next);
      if (bi && bo) list = [inner(f, k)];
      else if (bi) list = [slide(p, next)];
      else if (bo) list = [slide(p, prev)];
      else list = [slide(p, prev), slide(p, next)];
      R.set(`${fi}:${k}`, list);
      for (const q of list) { c.push({ n: q }); src.push(f.v[k]); }
    });
    out.push({ c, src, mat: f.mat });
  });
  // ---- the bevel faces: between the two faces of each beveled edge
  const faceOf = new Map(); // directed a → b → [face, corner of a]
  faces.forEach((f, fi) => f.g.forEach((p, k) => faceOf.set(`${p}>${f.g[(k + 1) % f.g.length]}`, [fi, k])));
  const bevelFaces = [];
  for (const key of bev) {
    const a = Math.floor(key / 4194304), b = key % 4194304;
    const f1 = faceOf.get(`${a}>${b}`), f2 = faceOf.get(`${b}>${a}`);
    if (!f1 || !f2) continue;
    const n1 = faces[f1[0]].g.length, n2 = faces[f2[0]].g.length;
    const R1a = R.get(`${f1[0]}:${f1[1]}`), R1b = R.get(`${f1[0]}:${(f1[1] + 1) % n1}`);
    const R2b = R.get(`${f2[0]}:${f2[1]}`), R2a = R.get(`${f2[0]}:${(f2[1] + 1) % n2}`);
    const loop = [R1b[0], R1a[R1a.length - 1], R2a[0], R2b[R2b.length - 1]];
    const srcV = [faces[f1[0]].v[(f1[1] + 1) % n1], faces[f1[0]].v[f1[1]], faces[f2[0]].v[(f2[1] + 1) % n2], faces[f2[0]].v[f2[1]]];
    out.push({ c: loop.map((q) => ({ n: q })), src: srcV, mat: faces[f1[0]].mat, flat: true, uvq: true });
    bevelFaces.push(out.length - 1);
  }
  // ---- gaps where beveled edges end or meet: the new points' open sides, closed with a face each
  const id = (x) => (x.n != null ? `n${x.n}` : `g${x.g}`);
  const dirE = new Set();
  for (const f of out) for (let k = 0; k < f.c.length; k++) dirE.add(`${id(f.c[k])}>${id(f.c[(k + 1) % f.c.length])}`);
  const nextOf = new Map(), srcOfPt = new Map();
  for (const f of out) for (let k = 0; k < f.c.length; k++) {
    const u = f.c[k], v = f.c[(k + 1) % f.c.length];
    if (u.n != null) srcOfPt.set(u.n, f.src[k]);
    if (u.n == null || v.n == null || u.n === v.n || dirE.has(`${id(v)}>${id(u)}`)) continue;
    nextOf.set(v.n, u.n); // the gap goes the other way round
  }
  const done = new Set();
  for (const start of nextOf.keys()) {
    if (done.has(start)) continue;
    const loop = [];
    let cur = start, ok = false;
    for (let guard = 0; guard < 64; guard++) {
      if (done.has(cur)) break;
      loop.push(cur); done.add(cur);
      cur = nextOf.get(cur);
      if (cur === undefined) break;
      if (cur === start) { ok = true; break; }
    }
    if (ok && loop.length >= 3) out.push({ c: loop.map((q) => ({ n: q })), src: loop.map((q) => srcOfPt.get(q)), mat: out[bevelFaces[0]]?.mat ?? 0, flat: true });
  }

  // ---- the new geometry: every corner at a new point gets its own vertex (faces keep their own normals / uv)
  const pos = geom.attributes.position, n0 = pos.count;
  const src = [], vPt = []; // per new vertex: the vertex it copies, its point
  const loops = out.map((f) => f.c.map((x, k) => { if (x.g != null) return f.src[k]; src.push(f.src[k]); vPt.push(x.n); return n0 + src.length - 1; }));
  const added = src.length, nv = n0 + added;
  const before = { attrs: { ...geom.attributes }, index: geom.index, groups: geom.groups.map((g) => ({ ...g })), quads: geom.userData.quads };
  for (const [name, a] of Object.entries(geom.attributes)) {
    const sz = a.itemSize, Arr = a.isInterleavedBufferAttribute ? Float32Array : a.array.constructor;
    const arr = new Arr(nv * sz);
    if (!a.isInterleavedBufferAttribute) arr.set(a.array.subarray(0, n0 * sz));
    else for (let v = 0; v < n0; v++) for (let c = 0; c < sz; c++) arr[v * sz + c] = a.getComponent(v, c);
    for (let k = 0; k < added; k++) for (let c = 0; c < sz; c++) arr[(n0 + k) * sz + c] = a.getComponent(src[k], c);
    geom.setAttribute(name, new THREE.BufferAttribute(arr, sz, a.normalized));
  }
  const uv = geom.attributes.uv;
  out.forEach((f, i) => { if (f.uvq && uv && loops[i].length === 4) [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, w], k) => uv.setXY(loops[i][k], u, w)); });
  // triangles by material (groups), quads kept as quads
  const order = out.map((_, i) => i);
  if (geom.groups.length) order.sort((x, y) => out[x].mat - out[y].mat);
  const tris = [], quads = [], groups = [];
  for (const i of order) {
    const L = loops[i], start = tris.length;
    if (L.length === 4) { tris.push(L[0], L[1], L[3], L[1], L[2], L[3]); quads.push(...L); }
    else for (let k = 1; k + 1 < L.length; k++) tris.push(L[0], L[k], L[k + 1]);
    if (geom.groups.length) { const last = groups[groups.length - 1]; if (last && last.m === out[i].mat) last.count += tris.length - start; else groups.push({ start, count: tris.length - start, m: out[i].mat }); }
  }
  geom.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(tris) : new Uint16Array(tris), 1));
  if (geom.groups.length) { geom.clearGroups(); for (const g of groups) geom.addGroup(g.start, g.count, g.m); }
  geom.userData.quads = quads;
  const after = { attrs: { ...geom.attributes }, index: geom.index, groups: geom.groups.map((g) => ({ ...g })), quads };

  // ---- the width: follows the pointer
  const Pa = geom.attributes.position, nrm = geom.attributes.normal;
  const flatFaces = out.map((f, i) => (f.flat ? loops[i] : null)).filter(Boolean);
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const place = (w) => {
    const wl = Math.min(w / scale, wMax);
    for (let k = 0; k < added; k++) { const q = pts[vPt[k]]; Pa.setXYZ(n0 + k, q.base.x + q.dir.x * wl, q.base.y + q.dir.y * wl, q.base.z + q.dir.z * wl); }
    Pa.needsUpdate = true;
    if (nrm) {
      for (const L of flatFaces) {
        va.set(0, 0, 0);
        for (let k = 0; k < L.length; k++) { vb.fromBufferAttribute(Pa, L[k]); vc.fromBufferAttribute(Pa, L[(k + 1) % L.length]); va.x += (vb.y - vc.y) * (vb.z + vc.z); va.y += (vb.z - vc.z) * (vb.x + vc.x); va.z += (vb.x - vc.x) * (vb.y + vc.y); }
        va.normalize();
        for (const v of L) nrm.setXYZ(v, va.x, va.y, va.z);
      }
      nrm.needsUpdate = true;
    }
    geom.computeBoundingSphere();
    return wl * scale;
  };
  const swap = (st) => {
    for (const name of Object.keys(geom.attributes)) if (!(name in st.attrs)) geom.deleteAttribute(name);
    for (const [name, at] of Object.entries(st.attrs)) geom.setAttribute(name, at);
    geom.setIndex(st.index);
    geom.clearGroups(); for (const g of st.groups) geom.addGroup(g.start, g.count, g.materialIndex);
    if (st.quads) geom.userData.quads = st.quads; else delete geom.userData.quads;
    vs.changed(geom);
  };
  // pointer: away from the beveled edges' middle on screen = wider
  const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
  const ctr = new THREE.Vector3();
  let nc = 0;
  for (let g = 0; g < d.ng; g++) if (bvx[g]) { ctr.add(P(g)); nc++; }
  ctr.multiplyScalar(1 / Math.max(1, nc)).applyMatrix4(M);
  const scr = (p) => { const q = p.clone().project(cam); return new THREE.Vector2((q.x + 1) / 2 * r.width + r.left, (1 - q.y) / 2 * r.height + r.top); };
  const s0 = scr(ctr), unit = Math.max(1e-3, d.edge * scale);
  const px = scr(ctr.clone().addScaledVector(new THREE.Vector3(1, 0, 0).transformDirection(cam.matrixWorld), unit)).distanceTo(s0);
  const perPx = unit / Math.max(4, px);
  const rad = (x, y) => Math.hypot(x - s0.x, y - s0.y);
  const selBefore = vs.selectedVerts(d);
  const st = vs._extrude = { w: 0 };
  const start = drag ? { x: drag.clientX, y: drag.clientY } : app.lastPointer || { x: s0.x + 40, y: s0.y };
  const r0 = rad(start.x, start.y), w0 = drag ? 0 : unit * 0.15;
  const tip = document.createElement('div');
  tip.className = 'gizmo-tip';
  document.body.appendChild(tip);
  const show = (x, y) => { tip.innerHTML = `<span class="gt-note">Bevel ${bev.size} edge${bev.size > 1 ? 's' : ''}</span><span class="gt-item">${formatLen(st.w)}</span><span class="gt-note">away: wider · ${drag ? 'release' : 'click / Enter'} · Esc</span>`; tip.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 20)}px)`; };
  st.w = place(w0);
  vs.changed(geom);
  show(start.x, start.y);
  const move = (e) => {
    let w = Math.max(0, w0 + (rad(e.clientX, e.clientY) - r0) * perPx);
    if (e.shiftKey) { const step = 0.01 * (settings.shiftMult || 10); w = Math.round(w / step) * step; }
    st.w = place(w);
    show(e.clientX, e.clientY);
  };
  const finish = (ok) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('keydown', key, true);
    tip.remove();
    vs._extrude = null;
    if (!ok || st.w < 1e-6) { swap(before); vs.selectVerts(selBefore); app.toast('Bevel cancelled', '', 900); return; }
    vs.changed(geom);
    const newSel = bevelFaces.flatMap((i) => loops[i]);
    vs.selectVerts(newSel);
    if (app.meshEdit) { vs.selType = 'face'; app.updateToolbarState(); }
    vs.recordSel();
    const undo = () => {
      const selNow = vs.mesh?.geometry === geom && vs.sel ? vs.selectedVerts(vs.data()) : newSel;
      swap(before);
      if (vs.mesh?.geometry === geom) vs.selectVerts(selBefore);
      app.toast('Bevel undone', '', 1000);
      return () => { swap(after); if (vs.mesh?.geometry === geom) vs.selectVerts(selNow); app.toast('Bevel redone', '', 1000); return undo; };
    };
    app.pushUndo({ undo });
    app.renderSelection();
    app.toast(`Bevel · ${formatLen(st.w)} · ${bevelFaces.length} new face${bevelFaces.length > 1 ? 's' : ''} selected · ⌘Z undoes`, '', 2000);
  };
  const down = (e) => { e.preventDefault(); e.stopImmediatePropagation(); finish(!(e.pointerType === 'mouse' && e.button !== 0)); };
  const up = (e) => { if (drag && e.pointerId === drag.pointerId) { e.preventDefault(); e.stopImmediatePropagation(); finish(true); } };
  const key = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false); }
  };
  window.addEventListener('pointermove', move, true);
  if (drag) window.addEventListener('pointerup', up, true); else window.addEventListener('pointerdown', down, true);
  window.addEventListener('keydown', key, true);
}

/** Where along the axis {o, n} (the scene) the pointer at x, y is: the nearest point of the line to the pointer's ray. */
function axisAt(app, axis, x, y) {
  const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
  const rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), cam);
  const rd = rc.ray.direction, w0 = axis.o.clone().sub(rc.ray.origin);
  const b = axis.n.dot(rd), d = axis.n.dot(w0), e = rd.dot(w0), den = 1 - b * b;
  return den < 1e-9 ? 0 : (b * e - d) / den;
}

/**
 * The Extrude tool's arrow: on the selected faces' middle, pointing along their normal, always the same size on
 * screen. Drag it: the faces come out by exactly how far along it the pointer is (Shift: in steps).
 */
class ExtrudeHandle {
  constructor(app) {
    this.app = app;
    const mat = new THREE.MeshBasicMaterial({ color: 0x3d9bff, depthTest: false, transparent: true });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 10).translate(0, 0.4, 0), mat);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.2, 18).translate(0, 0.9, 0), mat);
    this.obj = new THREE.Group();
    this.obj.add(shaft, cone);
    this.obj.renderOrder = 6; shaft.renderOrder = cone.renderOrder = 6;
    this.obj.visible = false;
    for (const m of [shaft, cone]) { m.raycast = () => {}; m.frustumCulled = false; }
    this.mat = mat;
    app.viewer.helpers.add(this.obj);
    this.axis = null; this.key = null; this.off = 0; this.hover = false;
    app.viewer.onUpdate(() => this.update());
    window.addEventListener('pointermove', (e) => {
      const h = !this.dragging && this.hit(e.clientX, e.clientY);
      if (h !== this.hover) { this.hover = h; this.paint(); app.viewer.renderer.domElement.style.cursor = h ? 'grab' : ''; }
    });
  }

  get wanted() {
    const a = this.app, vs = a.vsel;
    return !!(a.meshEdit && a.tool === 'meshop' && (settings.meshOp || 'extrude') === 'extrude' && vs.count && a.mode.orbit);
  }

  paint() { this.mat.color.set(this.dragging ? 0x8cc4ff : this.hover ? 0x6fb4ff : 0x3d9bff); }

  /** The selection's middle and its mean normal (kept while the points and the selection stay). */
  frame() {
    const vs = this.app.vsel, d = vs.data();
    if (!d || !vs.sel || vs.sel.length !== d.ng) return null;
    const key = `${d.sig}:${vs.count}`;
    if (this.key === key && this.recRef === vs._rec && this.axis) return this.axis;
    const mesh = vs.mesh;
    mesh.updateWorldMatrix(true, false);
    const M = mesh.matrixWorld, dirs = pointDirs(vs, d, M, vs.sel), o = new THREE.Vector3(), n = new THREE.Vector3(), p = new THREE.Vector3();
    let k = 0;
    for (let g = 0; g < d.ng; g++) if (vs.sel[g]) { o.add(p.fromArray(d.gp, 3 * g).applyMatrix4(M)); n.x += dirs[3 * g]; n.y += dirs[3 * g + 1]; n.z += dirs[3 * g + 2]; k++; }
    if (!k) return null;
    o.multiplyScalar(1 / k);
    if (n.lengthSq() < 1e-12) n.set(0, 1, 0); else n.normalize();
    this.key = key; this.recRef = vs._rec;
    return (this.axis = { o, n });
  }

  /** Pixels → scene metres at p. */
  perPx(p) {
    const cam = this.app.viewer.camera, h = this.app.viewer.renderer.domElement.clientHeight || 800;
    if (cam.isOrthographicCamera) return (cam.top - cam.bottom) / cam.zoom / h;
    return 2 * p.distanceTo(cam.position) * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / h;
  }

  update() {
    const on = this.dragging || (this.wanted && !this.app.vsel._extrude);
    const ax = on ? (this.dragging ? this.dragAxis : this.frame()) : null;
    this.obj.visible = !!ax;
    if (!ax) { if (this.hover) { this.hover = false; this.app.viewer.renderer.domElement.style.cursor = ''; } return; }
    const p = ax.o.clone().addScaledVector(ax.n, this.dragging ? this.off : 0);
    this.obj.position.copy(p);
    this.obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ax.n);
    this.obj.scale.setScalar(this.perPx(p) * 90); // about 90 px long
    this.obj.updateMatrixWorld(true);
  }

  /** Is the pointer on the arrow (within 10 px of it on screen)? */
  hit(x, y) {
    if (!this.obj.visible || this.dragging) return false;
    const cam = this.app.viewer.camera, r = this.app.viewer.renderer.domElement.getBoundingClientRect();
    const scr = (v) => { const q = v.clone().project(cam); return [(q.x + 1) / 2 * r.width + r.left, (1 - q.y) / 2 * r.height + r.top, q.z]; };
    const a = scr(this.obj.position), b = scr(new THREE.Vector3(0, 1, 0).applyMatrix4(this.obj.matrixWorld));
    if (a[2] > 1 || b[2] > 1) return false;
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0.15, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)); // not the very foot (the face is for selecting)
    return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) < 10;
  }

  drag(e) {
    const ax = this.frame();
    if (!ax) return;
    this.dragging = true; this.dragAxis = { o: ax.o.clone(), n: ax.n.clone() }; this.off = 0;
    this.paint();
    this.app.viewer.renderer.domElement.style.cursor = 'grabbing';
    extrude(this.app, 'extrude', e, {
      axis: this.dragAxis,
      onDist: (dist) => { this.off = dist; },
      onEnd: () => { this.dragging = false; this.key = null; this.paint(); this.app.viewer.renderer.domElement.style.cursor = ''; },
    });
    if (!this.app.vsel._extrude) { this.dragging = false; this.paint(); this.app.viewer.renderer.domElement.style.cursor = ''; } // it did not start
  }
}
