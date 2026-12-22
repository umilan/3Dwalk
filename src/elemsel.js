// Faces and edges as a selection of their own (mesh edit). In Faces / Edges mode the selection is the set of picked
// faces / edges; the selected points (vs.sel, what most tools read) are their corners. So two opposite edges of a
// quad stay two edges, and taking a face away (Alt) leaves its neighbours alone. Anything that changes the points
// some other way (grow, loop, a tool's result) is read back as the faces / edges whose corners are all selected.
import { quadInfo, quadOfTriangle } from './primitives.js';

/** A face's key: its welded points, sorted. */
export const fkey = (c) => [...c].sort((a, b) => a - b).join(',');
/** An edge's key. */
export const ekey = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
const ends = (k) => [Math.floor(k / 4194304), k % 4194304];

const same = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** The selected faces / edges by key ({ t, fk, ek }), or null in Points / any mode. Read from the points when they
 *  were changed some other way. */
export function elemState(vs, d) {
  const t = vs.selType;
  if ((t !== 'face' && t !== 'edge') || !vs.sel || vs.sel.length !== d.ng) return null;
  let s = vs._es;
  if (!s || s.t !== t || !same(s.sel, vs.sel)) {
    const el = vs.elements(d), sel = vs.sel, fk = new Set(), ek = new Set();
    if (t === 'face') { for (const c of el.faces) if (c.every((g) => sel[g])) fk.add(fkey(c)); }
    else { const E = el.edges; for (let i = 0; i < E.length; i += 2) if (sel[E[i]] && sel[E[i + 1]]) ek.add(ekey(E[i], E[i + 1])); }
    s = vs._es = { t, fk, ek, sel: sel.slice() };
  }
  return s;
}

/** Make keys the selection: the points follow. */
function setKeys(vs, t, keys) {
  const sel = vs.sel;
  sel.fill(0);
  if (t === 'face') { for (const k of keys) for (const g of k.split(',')) sel[+g] = 1; }
  else for (const k of keys) { const [a, b] = ends(k); sel[a] = sel[b] = 1; }
  vs._es = { t, fk: t === 'face' ? keys : new Set(), ek: t === 'edge' ? keys : new Set(), sel: sel.slice() };
}

/** The faces / edges a set of points stands for: the ones it covers whole (those with a point in only, if given). */
function covered(vs, d, set, only) {
  const el = vs.elements(d), out = [];
  if (vs.selType === 'face') {
    for (const c of el.faces) if (c.every((g) => set.has(g)) && (!only || c.some((g) => only.has(g)))) out.push(fkey(c));
  } else {
    const E = el.edges;
    for (let i = 0; i < E.length; i += 2) {
      const a = E[i], b = E[i + 1];
      if (set.has(a) && set.has(b) && (!only || only.has(a) || only.has(b))) out.push(ekey(a, b));
    }
  }
  return out;
}

/**
 * Faces / Edges mode: change the selection (set · add · sub). set: points, perhaps with .faceKeys / .edgeKeys (what an
 * area took exactly); orig: the set before Symmetry added mirror twins (their faces / edges are added too).
 */
export function applyElems(vs, d, set, op, orig = set) {
  const t = vs.selType, s = elemState(vs, d);
  const given = t === 'face' ? orig.faceKeys : orig.edgeKeys;
  let inc = given ? [...given] : covered(vs, d, orig);
  if (set.size > orig.size) { const extra = new Set([...set].filter((g) => !orig.has(g))); inc = inc.concat(covered(vs, d, set, extra)); }
  const keys = op === 'set' ? new Set() : new Set(t === 'face' ? s.fk : s.ek);
  for (const k of inc) { if (op === 'sub') keys.delete(k); else keys.add(k); }
  setKeys(vs, t, keys);
}

/** Faces / Edges mode: everything else of the mesh. */
export function invertElems(vs, d) {
  const t = vs.selType, s = elemState(vs, d), el = vs.elements(d), keys = new Set();
  if (t === 'face') { for (const c of el.faces) { const k = fkey(c); if (!s.fk.has(k)) keys.add(k); } }
  else { const E = el.edges; for (let i = 0; i < E.length; i += 2) { const k = ekey(E[i], E[i + 1]); if (!s.ek.has(k)) keys.add(k); } }
  setKeys(vs, t, keys);
}

/** Which faces of vs.elements(d) are selected (by index). */
export function faceMask(vs, d) {
  const el = vs.elements(d), s = elemState(vs, d), sel = vs.sel, m = new Uint8Array(el.faces.length);
  if (!sel || sel.length !== d.ng) return m;
  if (s?.t === 'face') el.faces.forEach((c, i) => { if (s.fk.has(fkey(c))) m[i] = 1; });
  else if (s?.t === 'edge') el.faces.forEach((c, i) => { if (c.every((g, k) => s.ek.has(ekey(g, c[(k + 1) % c.length])))) m[i] = 1; }); // all its sides picked
  else el.faces.forEach((c, i) => { if (c.every((g) => sel[g])) m[i] = 1; });
  return m;
}

/** A test "is edge a–b selected": the picked edges, the sides of the picked faces, or both ends selected. */
export function edgeTest(vs, d) {
  const s = elemState(vs, d), sel = vs.sel;
  if (!sel || sel.length !== d.ng) return () => false;
  if (s?.t === 'edge') return (a, b) => s.ek.has(ekey(a, b));
  if (s?.t === 'face') {
    const el = vs.elements(d), m = faceMask(vs, d), on = new Set();
    el.faces.forEach((c, i) => { if (m[i]) for (let k = 0; k < c.length; k++) on.add(ekey(c[k], c[(k + 1) % c.length])); });
    return (a, b) => on.has(ekey(a, b));
  }
  return (a, b) => !!(sel[a] && sel[b]);
}

/** The selection's state for ⌘Z (null when it is plain points). */
export function elemSnapshot(vs, d) {
  const s = d && elemState(vs, d);
  return s ? { t: s.t, fk: new Set(s.fk), ek: new Set(s.ek) } : null;
}

/** Put a state from elemSnapshot back (after vs.sel was restored). */
export function elemRestore(vs, r) {
  vs._es = r && vs.sel ? { t: r.t, fk: new Set(r.fk), ek: new Set(r.ek), sel: vs.sel.slice() } : null;
}

/** Are two elemSnapshot states the same? */
export function elemSame(a, b) {
  if (!a || !b) return !a && !b;
  if (a.t !== b.t || a.fk.size !== b.fk.size || a.ek.size !== b.ek.size) return false;
  for (const k of a.fk) if (!b.fk.has(k)) return false;
  for (const k of a.ek) if (!b.ek.has(k)) return false;
  return true;
}

/**
 * Faces / Edges mode, Delete: a keep(a, b, c) test for vs.compact — the selected faces go (Edges: the faces along
 * the selected edges), their points stay where other faces still use them. null in Points mode.
 */
export function elemDeleteTest(vs, d) {
  const s = elemState(vs, d);
  if (!s) return null;
  const el = vs.elements(d), gone = new Set();
  if (s.t === 'face') { const m = faceMask(vs, d); el.faces.forEach((c, i) => { if (m[i]) gone.add(fkey(c)); }); }
  else for (const c of el.faces) for (let k = 0; k < c.length; k++) if (s.ek.has(ekey(c[k], c[(k + 1) % c.length]))) { gone.add(fkey(c)); break; }
  const qi = quadInfo(d.geom), gid = d.gid;
  return {
    faces: gone.size,
    keep: (a, b, c) => {
      const qn = quadOfTriangle(qi, a, b, c);
      const key = qn >= 0 ? fkey(qi.p[qn].map((v) => gid[v])) : fkey([gid[a], gid[b], gid[c]]);
      return !gone.has(key);
    },
  };
}
