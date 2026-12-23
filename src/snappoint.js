// Shift snaps Measure and Annotation to the model's own points: the corner (vertex) of the face under the mouse that
// is nearest on screen, within SNAP_PX. A ring marks the point while Shift is held. Measure's second point falls back
// to its axis / 15° snap when no corner is near.
import * as THREE from 'three';

const SNAP_PX = 40;

export class PointSnap {
  constructor(app) {
    this.app = app;
    this.mark = document.createElement('div');
    this.mark.className = 'snap-mark';
    this.mark.hidden = true;
    document.getElementById('stage').appendChild(this.mark);
    this._v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  }

  /** Screen position (client px) of a world point, or null behind the camera. */
  screen(p) {
    const el = this.app.viewer.renderer.domElement, r = el.getBoundingClientRect(), v = p.clone().project(this.app.viewer.camera);
    if (v.z > 1) return null;
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }

  /** A hit moved onto the nearest corner of its face (within SNAP_PX of `pos`, or of the hit itself): { ...hit, point, snapped: true }, else the hit. */
  apply(hit, pos) {
    const col = this.app.collider;
    if (!hit || !hit.face || !col) return hit;
    const pa = col.geometry.attributes.position, at = pos || this.screen(hit.point);
    if (!at) return hit;
    let best = null, bd = SNAP_PX;
    for (const [i, k] of [hit.face.a, hit.face.b, hit.face.c].entries()) {
      const w = this._v[i].fromBufferAttribute(pa, k).applyMatrix4(col.matrixWorld), s = this.screen(w);
      if (!s) continue;
      const d = Math.hypot(s.x - at.x, s.y - at.y);
      if (d < bd) { bd = d; best = w.clone(); }
    }
    return best ? { ...hit, point: best, snapped: true } : hit;
  }

  /** Each frame: the ring on the point a click would snap to (Measure / Annotation with Shift held, mouse in the 3D view). */
  update() {
    const a = this.app, k = a.input.keys, on = (a.tool === 'measure' || a.tool === 'annotate') && a.mode.orbit && a._mouse && (k.has('ShiftLeft') || k.has('ShiftRight'));
    const hit = on ? this.apply(a.pick(a._mouse), a._mouse) : null;
    if (!hit?.snapped) { this.mark.hidden = true; return; }
    const s = this.screen(hit.point), st = document.getElementById('stage').getBoundingClientRect();
    this.mark.hidden = !s;
    if (s) { this.mark.style.left = `${s.x - st.left}px`; this.mark.style.top = `${s.y - st.top}px`; }
  }
}
