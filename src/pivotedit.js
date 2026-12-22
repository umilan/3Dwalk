// Gizmo → moving the pivot itself (not the selection): right-drag the centre dot to put the pivot somewhere else —
// it snaps to the nearest point of the selection's geometry (in mesh edit: of the edited mesh) near the pointer, else
// lies on the surface under it. Right-drag an arc to turn the gizmo's axes (Shift: 15° steps). The selection does
// not move; moves, turns and scales then happen around the new pivot and along the turned axes. The custom pivot is
// kept while the selection stays the same and moves with it; a new selection, a Pivot choice or Global / Local
// brings the usual pivot back. Not in the undo history (like the camera).
import * as THREE from 'three';
import { settings } from './settings.js';

const SNAP_PX = 18;   // a point this close on screen catches the pivot
const MAX_PTS = 60000; // points looked at for snapping (bigger meshes are sampled)
const ROT_SNAP = 15;

/** What the custom pivot belongs to: the selected layers, or the selected points of the edited mesh. */
export function selKey(gz) {
  if (gz.pts) { // which points: a cheap fingerprint of the selected indices
    const v = gz.pts.v, s = v.sel;
    let h = 0;
    for (let i = 0; i < s.length; i++) if (s[i]) h = (h * 31 + i + 1) | 0;
    return `pts:${gz.pts.mesh.uuid}:${v.count}:${h}`;
  }
  return `obj:${gz.objs.map((o) => o.uuid).join(',')}`;
}

/** place(): the custom pivot over the computed one, if it still belongs to this selection. */
export function applyCustom(gz) {
  const c = gz.custom;
  if (!c) return;
  if (c.key !== selKey(gz) || c.pv !== (settings.gizmoPivot || 'bottom') || c.sp !== gz.space) { gz.custom = null; return; }
  gz.proxy.position.copy(c.p);
  gz.proxy.quaternion.copy(c.q);
}

/** After a move / turn / scale of the selection: the custom pivot goes along (it is where the gizmo ended). */
export function followCustom(gz) {
  if (!gz.custom) return;
  gz.custom.p.copy(gz.proxy.position);
  gz.custom.q.copy(gz.proxy.quaternion);
}

/** Right-press on the dot or an arc: start editing the pivot. Returns true if it took the press. */
export function startPivotEdit(gz, e, h) {
  if (h.kind !== 'free' && h.kind !== 'rotate') return false;
  const d = gz.drag = { h, id: e.pointerId, pivot: true, P0: gz.proxy.position.clone(), q0: gz.proxy.quaternion.clone(), moved: false, x0: e.clientX, y0: e.clientY, start: [] };
  if (h.kind === 'free') d.cands = snapPoints(gz);
  else {
    d.K = gz.axis(h.axis);
    d.ps = gz.screen(d.P0);
    d.a = Math.atan2(e.clientY - d.ps.y, e.clientX - d.ps.x); d.angle = 0;
    d.sgn = d.K.dot(gz.toCam()) >= 0 ? 1 : -1;
  }
  gz._noMenu = performance.now(); // the right button's context menu stays shut
  return true;
}

/** Right-drag: the pivot follows the pointer (snapping to points), or the axes turn. */
export function pivotDragMove(gz, e) {
  const d = gz.drag;
  if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 3) d.moved = true;
  if (d.h.kind === 'rotate') {
    const a = Math.atan2(e.clientY - d.ps.y, e.clientX - d.ps.x);
    let da = a - d.a; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    d.a = a; d.angle += da;
    let th = -d.angle * d.sgn;
    if (e.shiftKey) { const st = ROT_SNAP * Math.PI / 180; th = Math.round(th / st) * st; } // Shift: 15° steps
    gz.proxy.quaternion.setFromAxisAngle(d.K, th).multiply(d.q0);
    gz.showTip?.(e, [['Pivot axes', `${th >= 0 ? '+' : '−'}${Math.abs(th * 180 / Math.PI).toFixed(1)}°`]]);
  } else {
    const hit = nearest(gz, d.cands, e);
    let p = hit, what = 'On a point';
    if (!p) { const s = gz.surfaceAt(e); if (s) { p = s.p; what = 'On the surface'; } }
    if (!p) { what = 'Free'; p = gz.onPlane(e, gz.toCam()); }
    if (!p) return;
    gz.proxy.position.copy(p);
    gz.showTip?.(e, [['Pivot', what]]);
  }
  gz.proxy.updateMatrixWorld(true);
}

/** Let go: the custom pivot is kept for this selection. */
export function endPivotEdit(gz, d, cancel) {
  gz.hideTip?.();
  if (cancel) { gz.proxy.position.copy(d.P0); gz.proxy.quaternion.copy(d.q0); gz.proxy.updateMatrixWorld(true); return; }
  if (!d.moved) { gz.custom = null; gz.sync(); gz.app.toast('Pivot back where it was — right-drag the dot (or an arc) to move (or turn) it', '', 2200); return; } // a right-click: the usual pivot again
  gz.custom = { key: selKey(gz), pv: settings.gizmoPivot || 'bottom', sp: gz.space, p: gz.proxy.position.clone(), q: gz.proxy.quaternion.clone() };
  gz.app.renderSelection?.();
}

/** World positions to snap to: the edited mesh's points, or the selected layers' vertices (sampled). */
function snapPoints(gz) {
  const out = [];
  const add = (mesh) => {
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) return;
    mesh.updateWorldMatrix(true, false);
    const step = Math.max(1, Math.ceil(pos.count / MAX_PTS));
    for (let i = 0; i < pos.count; i += step) out.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  };
  if (gz.pts) add(gz.pts.mesh);
  else for (const o of gz.objs) o.traverse((x) => { if ((x.isMesh || x.isPoints) && !x.userData.lookPart && !x.userData.measurePart) add(x); });
  return out;
}

/** The candidate nearest the pointer on screen (within SNAP_PX), nearer the camera when two overlap. */
function nearest(gz, cands, e) {
  const r = gz.el.getBoundingClientRect(), cam = gz.app.viewer.camera, v = new THREE.Vector3();
  let best = null, bd = SNAP_PX * SNAP_PX, bz = Infinity;
  for (const p of cands) {
    v.copy(p).project(cam);
    if (v.z > 1 || v.z < -1) continue;
    const x = r.left + (v.x + 1) / 2 * r.width - e.clientX, y = r.top + (1 - v.y) / 2 * r.height - e.clientY, d2 = x * x + y * y;
    if (d2 < bd - 4 || (d2 < bd + 4 && v.z < bz)) { best = p; bd = Math.min(bd, d2); bz = v.z; }
  }
  return best ? best.clone() : null;
}
