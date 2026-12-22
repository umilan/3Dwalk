// Moving notes and dimension lines: drag a note's pin, or an end of a dimension line (its round handle, shown when
// the line is selected and all through mesh edit), onto the model. They snap to the geometry: within a few pixels of
// a point (vertex) of the mesh under the cursor they land exactly on it (a ring shows it); otherwise on the surface.
// Hold Alt to place freely on the surface. A note moves to the layer it is dropped on; a dimension line stays with
// its layer. One ⌘Z per drag; kept with the session.
import * as THREE from 'three';

const SNAP_PX = 14, DRAG_PX = 4;

export class MarkDrag {
  constructor(app) {
    this.app = app;
    this.stage = document.getElementById('stage');
    this.handles = new Map(); // measurement item → [el, el]
    this.ring = document.createElement('div');
    this.ring.className = 'snap-ring';
    this.ring.hidden = true;
    this.stage.appendChild(this.ring);
    app.viewer.onUpdate(() => this.update());
    // a note's pin: press and drag (a press without a drag is still a click)
    this.stage.addEventListener('pointerdown', (e) => {
      const pin = e.target.closest?.('.note-pin');
      if (!pin || e.button !== 0) return;
      const note = app.annotate.notes.find((n) => n.pin === pin);
      if (note) this.track(e, pin, { note });
    }, true);
  }

  /** Follow a press on el; past a few pixels it becomes a drag of target ({note} or {item, end}). */
  track(e, el, target) {
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
    let on = false, last = null;
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      if (!on) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_PX) return;
        on = true;
        try { el.setPointerCapture(id); } catch { /* ignore */ }
        document.body.classList.add('mark-dragging');
        this.before = this.stateOf(target);
      }
      last = this.spot(ev, target);
      if (last) this.put(target, last.object, last.point);
      this.showRing(last?.vertex ? last.point : null);
    };
    const up = (ev) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      this.showRing(null);
      if (!on) return;
      document.body.classList.remove('mark-dragging');
      // the click that ends a drag is not a click
      const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
      this.commit(target, this.before, this.stateOf(target));
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  }

  /** Where the cursor is on the model, snapped to the nearest point of the hit mesh: {point, object, vertex}. */
  spot(ev, target) {
    const app = this.app;
    const edited = app.meshEdit;
    let hit = app.pick({ x: ev.clientX, y: ev.clientY });
    // mesh edit: the edited mesh's own (possibly just moved) points count even where the collider is stale
    const cand = new Set([hit?.object, edited].filter((o) => o?.isMesh && o.geometry?.attributes?.position));
    if (!hit && !cand.size) return null;
    if (ev.altKey) return hit && { ...hit, vertex: false };
    const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
    let best = null, bd = SNAP_PX * SNAP_PX;
    const v = new THREE.Vector3(), s = new THREE.Vector3();
    for (const o of cand) {
      const P = o.geometry.attributes.position;
      if (P.count > 300000) continue;
      o.updateWorldMatrix(true, false);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
        s.copy(v).project(cam);
        if (s.z > 1) continue;
        const dx = (s.x * 0.5 + 0.5) * r.width + r.left - ev.clientX, dy = (-s.y * 0.5 + 0.5) * r.height + r.top - ev.clientY;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = { point: v.clone(), object: o, vertex: true }; }
      }
    }
    if (best) return best;
    return hit ? { ...hit, vertex: false } : null;
  }

  stateOf(t) {
    if (t.note) return { anchor: t.note.anchor, local: t.note.local.clone() };
    return { p: new THREE.Vector3().fromBufferAttribute(this.lineOf(t.item).geometry.attributes.position, t.end) };
  }

  lineOf(item) { return item.children.find((c) => c.isLine); }

  /** Move the target to world point p (on object o). */
  put(t, o, p) {
    if (t.note) {
      const anchor = o?.isMesh || o?.isPoints ? o : t.note.anchor;
      anchor.updateWorldMatrix(true, false);
      this.setNote(t.note, { anchor, local: anchor.worldToLocal(p.clone()) });
    } else {
      const line = this.lineOf(t.item);
      line.updateWorldMatrix(true, false);
      this.setEnd(t.item, t.end, line.worldToLocal(p.clone()));
    }
  }

  setNote(n, s) {
    if (n.anchor !== s.anchor) { s.anchor.add(n.item); n.anchor = s.anchor; }
    n.local = s.local.clone();
    n.item.position.copy(s.local);
  }

  setEnd(item, end, p) {
    const pos = this.lineOf(item).geometry.attributes.position;
    pos.setXYZ(end, p.x, p.y, p.z);
    pos.needsUpdate = true;
    this.lineOf(item).geometry.computeBoundingSphere();
  }

  /** One ⌘Z for a drag. */
  commit(t, before, after) {
    const app = this.app;
    const set = (s) => {
      if (t.note) this.setNote(t.note, s); else this.setEnd(t.item, t.end, s.p);
      app.tree?.render?.();
      app.session.saveState();
    };
    if (t.note ? before.anchor === after.anchor && before.local.equals(after.local) : before.p.equals(after.p)) return;
    const what = t.note ? 'note move' : 'dimension line move';
    const undo = () => { set(before); app.toast(`Undo ${what}`, '', 900); return () => { set(after); return undo; }; };
    app.pushUndo({ undo });
    set(after);
  }

  showRing(p) {
    if (!p) { this.ring.hidden = true; return; }
    const el = this.app.viewer.renderer.domElement, s = p.clone().project(this.app.viewer.camera);
    this.ring.hidden = false;
    this.ring.style.left = `${(s.x * 0.5 + 0.5) * el.clientWidth - (this.app.viewer.underL || 0)}px`;
    this.ring.style.top = `${(-s.y * 0.5 + 0.5) * el.clientHeight}px`;
  }

  /** Each frame: the end handles of the selected dimension lines (all of them in mesh edit) follow their ends. */
  update() {
    const app = this.app, m = app.measure, sel = app.tree?.selection || [];
    const el = app.viewer.renderer.domElement, cam = app.viewer.camera;
    const want = new Set(m.items.filter((it) => (sel.includes(it) || app.meshEdit) && !it.userData.label.hidden));
    for (const [it, hs] of this.handles) if (!want.has(it)) { hs.forEach((h) => h.remove()); this.handles.delete(it); }
    for (const it of want) {
      let hs = this.handles.get(it);
      if (!hs) {
        hs = [0, 1].map((end) => {
          const h = document.createElement('div');
          h.className = 'measure-end';
          h.title = 'Drag to move this end — it snaps to points (Alt: anywhere on the surface)';
          h.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); this.track(e, h, { item: it, end }); });
          this.stage.appendChild(h);
          return h;
        });
        this.handles.set(it, hs);
      }
      const grey = !!app.meshEdit && !sel.includes(it);
      hs.forEach((h) => h.classList.toggle('grey', grey));
      m.endsOf(it).forEach((p, i) => {
        const s = p.project(cam), h = hs[i];
        h.hidden = s.z > 1;
        h.style.left = `${(s.x * 0.5 + 0.5) * el.clientWidth - (app.viewer.underL || 0)}px`;
        h.style.top = `${(-s.y * 0.5 + 0.5) * el.clientHeight}px`;
      });
    }
  }
}
