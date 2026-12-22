// Live sliders for the mesh edit tools: one kind of control for every amount (a slider and its value, never a
// slider plus a typed field), and the canvas follows while it is dragged. An amount that belongs to an action
// already done (Extrude, Inset, Bevel typed amounts) redoes that action at the new value — the last one taken back,
// made again, still one ⌘Z — so you see the result and know where to stop.
import * as THREE from 'three';
import { formatLen } from './scale.js';

/** A slider row: label, range input (data-ls=key) and its shown value. */
export function sliderRow(key, label, title, min, max, step, value, shown, cls = '') {
  const v = Math.min(max, Math.max(min, +value));
  return `<div class="paint-row paint-sliders${cls ? ` ${cls}` : ''}"><label title="${title}">${label} <input type="range" data-ls="${key}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${shown}</output></label></div>`;
}

/** The size of the edited mesh in the scene (its box's diagonal, metres): the range of length sliders. */
export function meshSize(vs) {
  const m = vs.mesh;
  if (!m?.geometry) return 1;
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
  m.updateWorldMatrix(true, false);
  const b = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
  return b.getSize(new THREE.Vector3()).length() || 1;
}

/** A length slider's range for the mesh: 0 … about half its size, in 500 steps (a nice rounded top). */
export function lenRange(vs, frac = 0.5, cur = 0) {
  let max = meshSize(vs) * frac;
  const p = 10 ** Math.floor(Math.log10(max)), n = max / p;
  max = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  if (cur > max) max = cur;
  return { min: 0, max, step: max / 500 };
}

export const lenShown = (v) => formatLen(+v);

/**
 * Run fn on every input of the slider, once a frame at most (a drag sends many). fn(value, done): done is true on
 * the change at the end (let go).
 */
export function bindLive(input, fn) {
  let raf = 0, last = null;
  const flush = (done) => { raf = 0; if (last != null) fn(last, done); };
  input.addEventListener('input', () => { last = +input.value; if (!raf) raf = requestAnimationFrame(() => flush(false)); });
  input.addEventListener('change', () => { last = +input.value; if (raf) cancelAnimationFrame(raf); flush(true); });
}

/**
 * Do an action that the slider can redo: run() makes it (pushing its ⌘Z). Called again while it is still the last
 * thing done (same key, same mesh), the last one is taken back first — geometry and selection — so the slider
 * moves one result instead of piling them up. Quiet: no toasts, the panel isn't rebuilt mid-drag.
 */
export function liveRedo(vs, key, run) {
  const app = vs.app, st = (app.undoStack ||= []), L = vs._live;
  const live = L && L.key === key && vs.mesh?.geometry === L.geom && st[st.length - 1] === L.top;
  vs._quiet = true; app._muteToast = true;
  try {
    if (live) {
      st.pop().undo(true);
      st.length = L.n0; // the selection steps it made go too
      vs._rec = L.prevRec;
      vs.selectVerts(L.selVerts);
    }
    const d = vs.data();
    if (!d || !vs.count) { vs._live = null; return; }
    const n0 = st.length, prevRec = vs._rec, selVerts = vs.selectedVerts(d), geom = d.geom;
    run();
    vs._live = st.length > n0 ? { key, n0, prevRec, selVerts, geom, top: st[st.length - 1] } : null;
  } finally { vs._quiet = false; app._muteToast = false; }
}
