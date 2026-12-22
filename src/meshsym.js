// Mesh edit → Symmetry: one mirror plane for the whole of mesh edit (the same setting Sculpt uses). While it is on:
// - selecting points, edges or faces also takes their mirror twins (the point at the mirrored place);
// - moving, turning or scaling the selected points with the gizmo (or the Transform fields) mirrors: the points on
//   the plane's + side follow the gizmo and their twins on the − side go the mirrored way; points on the plane
//   stay on it;
// - Sculpt and the Simplify brush mirror every dab; Extrude, Inset, Bevel, Weld, Delete, Flatten and Grow work on the mirrored selection,
//   so their result is mirrored too.
// The plane shows in the view (symmetry.js) all through mesh edit while Symmetry is on.
import { settings, setSetting } from './settings.js';
import { SYM_AXES, symPlane, symCentre } from './symmetry.js';
import { formatLen } from './scale.js';

const maps = new WeakMap(); // the points' data (vertsel.data) → { key, twin }

/** The mirror plane for the mesh being edited, or null with Symmetry off. */
export function meshSymPlane(vs) {
  const ax = settings.sculptSym;
  return ax && vs?.mesh ? symPlane(vs.mesh, ax, settings.sculptSymOffset || 0) : null;
}

/** For every point (welded group) its mirror twin, -1 without one; on the plane a point is its own twin. */
export function twins(d, sp) {
  const key = `${d.sig}|${sp.a}|${sp.c}`;
  const m = maps.get(d);
  if (m && m.key === key) return m.twin;
  const tol = Math.max(d.edge * 1e-3, 1e-6), q = (v) => Math.round(v / tol);
  const cell = new Map(), gp = d.gp, a = sp.a;
  for (let g = 0; g < d.ng; g++) {
    if (!d.used[g]) continue;
    const k = `${q(gp[3 * g])},${q(gp[3 * g + 1])},${q(gp[3 * g + 2])}`;
    if (!cell.has(k)) cell.set(k, g);
  }
  const twin = new Int32Array(d.ng).fill(-1), p = [0, 0, 0];
  for (let g = 0; g < d.ng; g++) {
    if (!d.used[g]) continue;
    p[0] = gp[3 * g]; p[1] = gp[3 * g + 1]; p[2] = gp[3 * g + 2];
    p[a] = 2 * sp.c - p[a];
    // the nearest cell, and its neighbours (rounding can fall either way)
    const b = [q(p[0]), q(p[1]), q(p[2])];
    let hit = cell.get(`${b[0]},${b[1]},${b[2]}`);
    for (let dx = -1; hit === undefined && dx <= 1; dx++) for (let dy = -1; hit === undefined && dy <= 1; dy++) for (let dz = -1; hit === undefined && dz <= 1; dz++) hit = cell.get(`${b[0] + dx},${b[1] + dy},${b[2] + dz}`);
    if (hit !== undefined) twin[g] = hit;
  }
  maps.set(d, { key, twin });
  return twin;
}

/** The set of points (welded groups) with their mirror twins added (Symmetry on). */
export function withTwins(vs, d, set) {
  const sp = meshSymPlane(vs);
  if (!sp || !d) return set;
  const t = twins(d, sp), out = new Set(set);
  for (const g of set) if (t[g] >= 0) out.add(t[g]);
  return out;
}

/**
 * Moving points (gizmo): q holds each moving point's new place (mesh space, 3 per entry, for groups[k]); gp0 where
 * they started. With Symmetry on, the − side's points whose twin moves too go to the twin's mirrored place, and the
 * points on the plane stay on it.
 */
export function mirrorMove(vs, d, groups, gp0, q) {
  const sp = meshSymPlane(vs);
  if (!sp) return;
  const t = twins(d, sp), a = sp.a, k = new Map(groups.map((g, i) => [g, i])), eps = Math.max(d.edge * 1e-3, 1e-6);
  groups.forEach((g, i) => {
    const side = (gp0[3 * i + a] - sp.c) * sp.s;
    if (Math.abs(side) <= eps) { q[3 * i + a] = sp.c; return; } // on the plane: stays on it
    if (side > 0) return; // the + side follows the gizmo
    const j = k.get(t[g]);
    if (j === undefined) return; // no twin moving: as it is
    q[3 * i] = q[3 * j]; q[3 * i + 1] = q[3 * j + 1]; q[3 * i + 2] = q[3 * j + 2];
    q[3 * i + a] = 2 * sp.c - q[3 * j + a];
  });
}

/** The Symmetry rows (points box and Sculpt's settings). */
export function symHtml(title = 'Mirror selections, moves and sculpting across a plane: pick the axis it stands square to (the mesh\'s own axis closest to it)', vs = null, check = true) {
  const s = settings;
  if (!check) { // the panel: the bottom bar's Symmetry button turns it on/off; on, its own section with the axis and offset
    if (!s.sculptSym) return '';
    return `<div class="divider"></div><div class="section-title">Symmetry</div>${symHtml(title, vs).replace(/^<div class="row sel-mod">.*?<\/div>/, '')}`;
  }
  // a selection modifier, like Through walls: a checkbox; on, its axis and where the plane stands
  const chk = `<div class="row sel-mod"><label for="vs-sym" title="${title}">Symmetry</label><input id="vs-sym" type="checkbox" data-symchk${s.sculptSym ? ' checked' : ''}></div>`;
  if (!s.sculptSym) return chk;
  return `${chk}<div class="paint-row sym-row">
    <div class="segmented paint-mode sym-axes" role="radiogroup" aria-label="Symmetry axis">${[...SYM_AXES.map(([a, l]) => [a, l, `Mirror across the plane square to ${l}${a === 'z' ? ' (up)' : a === 'y' ? ' (depth)' : ''}`])].map(([a, l, t]) => `<button role="radio" aria-checked="${(s.sculptSym || '') === a}" class="${(s.sculptSym || '') === a ? 'active' : ''}${a ? ` ax-${a}` : ''}" data-sym="${a}" title="${t}">${l}</button>`).join('')}</div></div>
    ${s.sculptSym ? `<div class="paint-row paint-sliders sym-off"><label title="Where the plane stands: its distance from the world's 0,0,0 along ${s.sculptSym.toUpperCase()} — drag: the plane follows">Offset <input type="range" data-symoff min="${offRange(vs).min}" max="${offRange(vs).max}" step="${offRange(vs).step}" value="${s.sculptSymOffset || 0}"><output>${formatLen(s.sculptSymOffset || 0)}</output></label></div>
      <div class="paint-row sym-off">
      <button class="btn small" data-p="symcentre" title="Put the plane through the middle of the mesh">Centre</button>
      <button class="btn small" data-p="symzero" title="Through the world's 0,0,0">Origin</button></div>` : ''}`;
}

/** The Offset slider's range: the mesh's extent along the axis in the scene (and 0), a little wider. */
function offRange(vs) {
  const ax = settings.sculptSym, m = vs?.mesh, cur = settings.sculptSymOffset || 0;
  let lo = Math.min(0, cur), hi = Math.max(0, cur);
  if (m?.geometry) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    m.updateWorldMatrix(true, false);
    const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld), k = { x: 'x', y: 'z', z: 'y' }[ax] || 'x'; // shown axis → scene
    lo = Math.min(lo, b.min[k]); hi = Math.max(hi, b.max[k]);
  }
  const pad = (hi - lo) * 0.1 || 1;
  lo -= pad; hi += pad;
  return { min: +lo.toFixed(5), max: +hi.toFixed(5), step: +((hi - lo) / 500).toPrecision(3) };
}

/** Symmetry on (its last axis) or off — the bottom bar's button. */
export function toggleSym() {
  if (settings.sculptSym) { setSetting('symLast', settings.sculptSym); setSetting('sculptSym', ''); } else setSetting('sculptSym', settings.symLast || 'x');
}

/** Wire the Symmetry rows in the points box. Turning it on mirrors the current selection too. */
export function bindSym(vs) {
  const box = vs.box, s = settings;
  const changed = () => { vs.mirrorSelection?.(); vs.render(); };
  for (const b of box.querySelectorAll('[data-sym]')) b.onclick = () => { if (s.sculptSym) setSetting('symLast', s.sculptSym); setSetting('sculptSym', b.dataset.sym); changed(); };
  const chk = box.querySelector('[data-symchk]');
  if (chk) chk.onchange = () => { if (chk.checked) setSetting('sculptSym', s.symLast || 'x'); else { if (s.sculptSym) setSetting('symLast', s.sculptSym); setSetting('sculptSym', ''); } changed(); };
  const so = box.querySelector('[data-symoff]');
  if (so) { // the plane follows the drag; let go: the selection is mirrored across it
    so.oninput = () => { const v = +(+so.value).toFixed(5); setSetting('sculptSymOffset', v); so.nextElementSibling.textContent = formatLen(v); };
    so.onchange = () => { so.oninput(); vs.mirrorSelection?.(); };
  }
  const on = (k, fn) => { const b = box.querySelector(`[data-p="${k}"]`); if (b) b.onclick = fn; };
  on('symcentre', () => { if (vs.mesh) { setSetting('sculptSymOffset', +symCentre(vs.mesh, s.sculptSym).toFixed(4)); changed(); } });
  on('symzero', () => { setSetting('sculptSymOffset', 0); changed(); });
}
