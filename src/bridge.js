// Bridge (mesh edit): a tube between two sides. The sides are two selected faces (or two patches of faces — they
// are taken out and the tube joins their rims), or two holes (select points or edges on their rims). The tube follows
// a curve from one side's middle to the other's: Arc 0 runs straight, Arc 1 leaves each side square to its surface,
// so two faces on the same side of a shape make a handle. Settings (right panel): Segments (rings along the tube),
// Arc, Twist (turn one end by whole points), Bulge (thinner or fatter in the middle) and Smooth (shading). Loops of
// different lengths are joined with triangles at the ends. Changing a setting right after re-makes the same bridge
// (still one ⌘Z).
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { findHoles } from './holes.js';
import { faceMask } from './elemsel.js';
import { geomState, setGeomState } from './geomstate.js';

const V = (d, g) => new THREE.Vector3(d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2]);

/** Newell's normal of a loop of points (its direction follows the loop's turn). */
function newell(P) {
  const n = new THREE.Vector3();
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n;
}

/** The rims of the selected faces as loops (in the faces' winding), and those faces — or null. */
function faceSides(vs, d) {
  const el = vs.elements(d), fm = faceMask(vs, d);
  const faces = el.faces.filter((c, i) => fm[i]);
  if (faces.length < 2) return null;
  const cnt = new Map(), dir = new Map();
  const key = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
  for (const c of faces) for (let k = 0; k < c.length; k++) {
    const a = c[k], b = c[(k + 1) % c.length], kk = key(a, b);
    cnt.set(kk, (cnt.get(kk) || 0) + 1); dir.set(kk, [a, b]);
  }
  const next = new Map();
  for (const [kk, n] of cnt) if (n === 1) { const [a, b] = dir.get(kk); next.set(a, b); }
  const loops = [], used = new Set();
  for (const s of next.keys()) {
    if (used.has(s)) continue;
    const L = [];
    let g = s;
    for (let guard = 0; guard < 100000 && !used.has(g); guard++) { used.add(g); L.push(g); g = next.get(g); if (g == null) return null; }
    if (g !== s) return null;
    loops.push(L);
  }
  return loops.length === 2 ? { loops, faces } : null;
}

/** Two holes whose rims touch the selection — or null. */
function holeSides(vs, d) {
  const all = new Uint8Array(d.ng).fill(1);
  const loops = findHoles(d, d.geom, all, new Uint8Array(0)).filter((l) => l.some((g) => vs.sel[g]));
  return loops.length === 2 ? { loops, faces: [] } : null;
}

/** Arc-length parameters (0 … 1, from point 0) of a closed loop of positions. */
function params(P) {
  const L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + P[i].distanceTo(P[i - 1]));
  const tot = L[L.length - 1] + P[P.length - 1].distanceTo(P[0]) || 1;
  return L.map((x) => x / tot);
}

/** The point at parameter u on a closed loop (positions P, parameters U). */
function at(P, U, u) {
  u = ((u % 1) + 1) % 1;
  const n = P.length;
  for (let i = 0; i < n; i++) {
    const u0 = U[i], u1 = i + 1 < n ? U[i + 1] : 1;
    if (u >= u0 && u <= u1) { const t = u1 > u0 ? (u - u0) / (u1 - u0) : 0; return P[i].clone().lerp(P[(i + 1) % n], t); }
  }
  return P[0].clone();
}

/** Turn loop B (reverse and start) so it runs along with A best (offsets from their middles). */
function align(A, cA, B, cB) {
  const UA = params(A), m = Math.min(A.length, 64), us = Array.from({ length: m }, (_, k) => UA[Math.floor((k * A.length) / m)]);
  const offA = us.map((u) => at(A, UA, u).sub(cA));
  let best = null;
  for (const rev of [false, true]) {
    const B0 = rev ? [...B].reverse() : B;
    for (let o = 0; o < B0.length; o++) {
      const Bo = [...B0.slice(o), ...B0.slice(0, o)], UB = params(Bo);
      let cost = 0;
      for (let k = 0; k < m; k++) cost += at(Bo, UB, us[k]).sub(cB).distanceToSquared(offA[k]);
      if (!best || cost < best.cost) best = { cost, rev, o };
    }
  }
  return best;
}

/** Make the bridge on the edited mesh from the current selection (or from `src` when re-made). */
export function bridge(vs, src = null) {
  const app = vs.app, d = vs.data();
  if (!d || (!vs.sel && !src)) return null; // re-made: the sides are known
  const geom = d.geom;
  let sides = src?.sides;
  if (!sides) {
    sides = faceSides(vs, d) || holeSides(vs, d);
    if (!sides) { app.toast('Select two faces (or two patches of faces), or points / edges on the rims of two holes', 'warn', 2600); return null; }
  }
  const before = src?.before || geomState(geom);
  const segs = Math.max(1, Math.round(settings.bridgeSegs || 8)), arc = settings.bridgeArc ?? 0.5;
  const twist = Math.round(settings.bridgeTwist || 0), bulge = settings.bridgeBulge || 0;
  // the two loops as positions, their middles, the way their surface faces (out of the shape)
  let [LA, LB] = sides.loops;
  if (LB.length > LA.length) [LA, LB] = [LB, LA]; // A: the longer one (its points set the rings)
  const PA = LA.map((g) => V(d, g)), PB0 = LB.map((g) => V(d, g));
  const cA = PA.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(PA.length);
  const cB = PB0.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(PB0.length);
  const nA = newell(PA).normalize(), nB = newell(PB0).normalize();
  // the curve: Hermite from cA to cB, leaving A along its normal (Arc) and arriving into B against its normal
  const chord = cB.clone().sub(cA), L = chord.length() || 1, cd = chord.clone().divideScalar(L);
  const T0 = cd.clone().lerp(nA, arc).normalize().multiplyScalar(L * (1 + arc));
  const T1 = cd.clone().lerp(nB.clone().negate(), arc).normalize().multiplyScalar(L * (1 + arc));
  const curve = (t) => {
    const t2 = t * t, t3 = t2 * t;
    return cA.clone().multiplyScalar(2 * t3 - 3 * t2 + 1).addScaledVector(T0, t3 - 2 * t2 + t).addScaledVector(cB, -2 * t3 + 3 * t2).addScaledVector(T1, t3 - t2);
  };
  const tangent = (t) => {
    const t2 = t * t;
    return cA.clone().multiplyScalar(6 * t2 - 6 * t).addScaledVector(T0, 3 * t2 - 4 * t + 1).addScaledVector(cB, -6 * t2 + 6 * t).addScaledVector(T1, 3 * t2 - 2 * t).normalize();
  };
  // a frame carried along the curve with the least turn (Q[s]: from the start to ring s): one end's shape is brought
  // to the other's frame through it, so the two ends always meet without folding through each other
  const steps = segs * 24, Q = [new THREE.Quaternion()];
  {
    let q = new THREE.Quaternion(), prev = tangent(0);
    for (let k = 1; k <= steps; k++) {
      const tk = tangent(k / steps);
      q = new THREE.Quaternion().setFromUnitVectors(prev, tk).multiply(q);
      prev = tk;
      if (k % 24 === 0) Q.push(q.clone());
    }
  }
  const Qend = Q[segs], back = Qend.clone().invert();
  // each end's shape turned square to the curve where it leaves / arrives (it lies on its face), then B's brought
  // back to the start along the frame, turned (reverse / start point) to run along with A's
  const rA = new THREE.Quaternion().setFromUnitVectors(nA, tangent(0));
  const rB = back.clone().multiply(new THREE.Quaternion().setFromUnitVectors(nB.clone().negate(), tangent(1)));
  const offA = (p) => p.clone().sub(cA).applyQuaternion(rA);
  const offB = (p) => p.clone().sub(cB).applyQuaternion(rB);
  const al = align(PA.map((p) => offA(p).add(cA)), cA, PB0.map((p) => offB(p).add(cA)), cA);
  let gB = al.rev ? [...LB].reverse() : [...LB];
  const o = (((al.o + twist) % gB.length) + gB.length) % gB.length;
  gB = [...gB.slice(o), ...gB.slice(0, o)];
  const PB = gB.map((g) => V(d, g)), PBs = PB.map((p) => offB(p)); // B's offsets in the start frame
  const UA = params(PA), UB = params(PB);
  // the rings: A's points, then segs − 1 rings in between (as many points as A), then B's points
  const nv0 = geom.attributes.position.count, nIn = (segs - 1) * LA.length, nv = nv0 + nIn;
  const attrs = {};
  for (const [name, a] of Object.entries(geom.attributes)) {
    const arr = new a.array.constructor(nv * a.itemSize);
    arr.set(a.array.subarray(0, nv0 * a.itemSize));
    attrs[name] = new THREE.BufferAttribute(arr, a.itemSize, a.normalized);
  }
  const vertOf = (g) => d.gItems[d.gOff[g]];
  const rings = [LA.map(vertOf)];
  let v = nv0;
  for (let s = 1; s < segs; s++) {
    const t = s / segs, c = curve(t), dt = tangent(t);
    const q = Q[s], k = 1 + bulge * Math.sin(Math.PI * t), ring = [];
    for (let i = 0; i < LA.length; i++) {
      const a = offA(PA[i]), b = at(PBs, UB, UA[i]);
      const p = c.clone().add(a.lerp(b, t).applyQuaternion(q).multiplyScalar(k));
      const srcV = vertOf(t < 0.5 ? LA[i] : gB[Math.min(gB.length - 1, Math.round(UA[i] * gB.length) % gB.length)]);
      for (const [name, at2] of Object.entries(attrs)) { const w = at2.itemSize, sa = geom.attributes[name].array; for (let q = 0; q < w; q++) at2.array[v * w + q] = sa[srcV * w + q]; }
      attrs.position.setXYZ(v, p.x, p.y, p.z);
      if (attrs.uv) attrs.uv.setXY(v, UA[i], t);
      ring.push(v++);
    }
    rings.push(ring);
  }
  rings.push(gB.map(vertOf));
  // faces between the rings: quads where the counts match, a zip of triangles where they don't
  const tris = [], quads = [];
  const join = (R0, U0, R1, U1) => {
    if (R0.length === R1.length) {
      for (let i = 0; i < R0.length; i++) {
        const a = R0[i], b = R0[(i + 1) % R0.length], c = R1[(i + 1) % R1.length], e = R1[i];
        tris.push(a, b, c, a, c, e); quads.push(a, b, c, e);
      }
      return;
    }
    let i = 0, j = 0;
    const n0 = R0.length, n1 = R1.length;
    while (i < n0 || j < n1) {
      const ui = i < n0 ? (i + 1 < n0 ? U0[i + 1] : 1) : Infinity, uj = j < n1 ? (j + 1 < n1 ? U1[j + 1] : 1) : Infinity;
      if (ui <= uj) { tris.push(R0[i % n0], R0[(i + 1) % n0], R1[j % n1]); i++; } else { tris.push(R0[i % n0], R1[(j + 1) % n1], R1[j % n1]); j++; }
    }
  };
  for (let s = 0; s < rings.length - 1; s++) join(rings[s], UA, rings[s + 1], s + 1 === rings.length - 1 ? UB : UA);
  // the index: without the bridged faces, then the tube
  const I0 = geom.index, n0 = I0.count, gone = new Set();
  if (sides.faces.length) {
    const fOf = new Map();
    sides.faces.forEach((c, fi) => { for (const g of c) { let l = fOf.get(g); if (!l) fOf.set(g, (l = [])); l.push(fi); } });
    for (let i = 0; i + 2 < n0; i += 3) {
      const g0 = d.gid[I0.array[i]], g1 = d.gid[I0.array[i + 1]], g2 = d.gid[I0.array[i + 2]];
      if ((fOf.get(g0) || []).some((fi) => sides.faces[fi].includes(g1) && sides.faces[fi].includes(g2))) gone.add(i);
    }
  }
  const keepIdx = [];
  const groups = [];
  const ranges = geom.groups.length ? geom.groups : [{ start: 0, count: n0, materialIndex: 0 }];
  for (const r of ranges) {
    const st = keepIdx.length;
    for (let i = r.start; i + 2 < Math.min(n0, r.start + r.count); i += 3) if (!gone.has(i)) keepIdx.push(I0.array[i], I0.array[i + 1], I0.array[i + 2]);
    groups.push({ start: st, count: keepIdx.length - st, materialIndex: r.materialIndex ?? 0 });
  }
  // which way round: along the rim the tube runs against the faces next to it (so the surface stays one-sided)
  {
    const g0 = LA[0], g1 = LA[1];
    let same = 0;
    for (let i = 0; i + 2 < keepIdx.length && !same; i += 3) for (let k = 0; k < 3; k++) {
      const a = d.gid[keepIdx[i + k]], b = d.gid[keepIdx[i + ((k + 1) % 3)]];
      if (a === g0 && b === g1) { same = 1; break; }
      if (a === g1 && b === g0) { same = -1; break; }
    }
    if (same === 1) { // the tube's first face runs g0 → g1 too: turn it all over
      for (let i = 0; i < tris.length; i += 3) { const x = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = x; }
      for (let i = 0; i < quads.length; i += 4) { const x = quads[i + 1]; quads[i + 1] = quads[i + 3]; quads[i + 3] = x; }
    }
  }
  const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(keepIdx.length + tris.length);
  idx.set(keepIdx); idx.set(tris, keepIdx.length);
  if (geom.groups.length) groups.push({ start: keepIdx.length, count: tris.length, materialIndex: groups[groups.length - 1].materialIndex });
  const q0 = geom.userData.quads || [];
  const after = {
    attrs, index: new THREE.BufferAttribute(idx, 1), groups: geom.groups.length ? groups : [],
    quads: q0.length || quads.length ? [...q0, ...quads] : undefined, ngons: geom.userData.ngons,
  };
  setGeomState(geom, after);
  vs.changed(geom);
  // shading: smooth along the tube (or flat), new normals for the tube and its rims
  const tubeVerts = new Set(tris);
  if (attrs.normal) {
    if (settings.bridgeSmooth !== false) vs.smoothNormals(geom, tubeVerts);
    else {
      const N = geom.attributes.normal, P = geom.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      for (let i = 0; i < tris.length; i += 3) { a.fromBufferAttribute(P, tris[i]); b.fromBufferAttribute(P, tris[i + 1]); c.fromBufferAttribute(P, tris[i + 2]); const n = b.sub(a).cross(c.sub(a)).normalize(); for (const k of [tris[i + 1], tris[i + 2]]) N.setXYZ(k, n.x, n.y, n.z); }
      N.needsUpdate = true;
    }
  }
  return { before, after: geomState(geom), sides, verts: [...tubeVerts] };
}

/** The Bridge row and its settings (mesh edit panel). */
export function bridgeHtml(vs) {
  const s = settings, live = vs._bridge && vs.mesh?.geometry.index === vs._bridge.after.index;
  const pct = (v) => `${Math.round(v * 100)}%`;
  return `<div class="paint-row vsel-bridge">
      <button class="btn small${live ? ' active' : ''}" data-p="bridge" title="A tube between two selected faces (or patches of faces), or between the rims of two holes — select points or edges on both rims; then its settings show here">Bridge</button>
    </div>
    ${live ? `<div class="paint-row paint-sliders vsel-bridge">
      <label title="Rings of faces along the tube">Segments <input type="range" data-br="bridgeSegs" min="1" max="64" step="1" value="${s.bridgeSegs}"><output>${s.bridgeSegs}</output></label>
      <label title="Turn one end by whole points (when the tube comes out twisted)">Twist <input type="range" data-br="bridgeTwist" min="-32" max="32" step="1" value="${s.bridgeTwist}"><output>${s.bridgeTwist}</output></label>
      <label title="0: a straight tube · 100%: leaves each side square to its surface (faces on the same side make a handle)">Arc <input type="range" data-br="bridgeArc" min="0" max="1" step="0.01" value="${s.bridgeArc}"><output>${pct(s.bridgeArc)}</output></label>
      <label title="Thinner (left) or fatter (right) in the middle">Bulge <input type="range" data-br="bridgeBulge" min="-1" max="1" step="0.01" value="${s.bridgeBulge}"><output>${pct(s.bridgeBulge)}</output></label>
      <label class="simp-merge" title="Smooth shading along the tube (off: faceted)"><input type="checkbox" data-br="bridgeSmooth"${s.bridgeSmooth !== false ? ' checked' : ''}> Smooth</label>
    </div>` : ''}`;
}

/** Wire the Bridge row: the button makes a bridge (one ⌘Z); a setting changed right after re-makes it. */
export function bindBridge(vs, box) {
  const app = vs.app;
  const make = () => {
    const r = bridge(vs);
    if (!r) return;
    const geom = vs.mesh.geometry, rec = { ...r, geom };
    vs._bridge = rec;
    vs.selectVerts(r.verts); vs.recordSel?.();
    const undo = () => {
      setGeomState(rec.geom, rec.before); vs.changed(rec.geom);
      if (vs._bridge === rec) vs._bridge = null;
      app.toast('Bridge undone', '', 1000);
      return () => { setGeomState(rec.geom, rec.after); vs.changed(rec.geom); app.toast('Bridge redone', '', 1000); return undo; };
    };
    app.pushUndo({ undo });
    app.toast(`Bridge · ${settings.bridgeSegs} segments — change the settings to adjust it · ⌘Z undoes`, '', 2200);
    app.renderSelection?.();
    vs.render(); // its settings show
  };
  const remake = () => { // the last bridge again, with the new settings (the same ⌘Z)
    const rec = vs._bridge;
    if (!rec || vs.mesh?.geometry !== rec.geom || rec.geom.index !== rec.after.index) return;
    setGeomState(rec.geom, rec.before); vs.changed(rec.geom);
    const r = bridge(vs, { sides: rec.sides, before: rec.before });
    if (!r) return;
    rec.after = r.after; rec.verts = r.verts;
    vs.selectVerts(r.verts);
  };
  const b = box.querySelector('[data-p="bridge"]');
  if (b) b.onclick = make;
  for (const inp of box.querySelectorAll('[data-br]')) {
    const k = inp.dataset.br;
    const read = () => {
      let val = inp.type === 'checkbox' ? inp.checked : +inp.value;
      if (k === 'bridgeSegs') val = Math.max(1, Math.min(64, Math.round(val) || 1));
      if (k === 'bridgeTwist') val = Math.max(-64, Math.min(64, Math.round(val) || 0));
      setSetting(k, val);
      const out = inp.nextElementSibling;
      if (out?.tagName === 'OUTPUT') out.textContent = k === 'bridgeSegs' || k === 'bridgeTwist' ? `${val}` : `${Math.round(val * 100)}%`;
      if (inp.type !== 'range') { remake(); return; }
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; vs._quiet = true; try { remake(); } finally { vs._quiet = false; } }); // the canvas follows the drag
    };
    let raf = 0;
    inp.addEventListener(inp.type === 'range' ? 'input' : 'change', read);
    if (inp.type === 'number') inp.addEventListener('input', () => { if (inp.matches(':focus') && !document.body.classList.contains('num-dragging')) return; read(); });
  }
}
