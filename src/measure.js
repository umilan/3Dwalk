// Two-point measuring tool with "set real length" rescaling.
import * as THREE from 'three';
import { formatLen } from './scale.js';

export class MeasureTool {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.points = [];   // {point: Vector3, object}
    this.group = new THREE.Group();
    this.group.renderOrder = 998;
    app.viewer.helpers.add(this.group);
    this.box = document.getElementById('measure-box');
    this.segments = []; // finished dimension lines: [a, b]
    this.labels = [];
    this.markerMat = new THREE.MeshBasicMaterial({ color: 0xffcc33, depthTest: false });
    this.lineMat = new THREE.LineBasicMaterial({ color: 0xffcc33, depthTest: false });
  }

  setActive(on) {
    this.active = on;
    this.box.hidden = !on;
    if (!on) this.clear();
    else this.renderBox();
  }

  /** Remove every dimension line (and a half-placed first point). */
  clear() {
    this.points = [];
    this.segments = [];
    this.group.clear();
    for (const l of this.labels) l.remove();
    this.labels = [];
    if (this.active) this.renderBox();
  }

  /** Every two clicks make a dimension line; earlier lines stay until Clear. */
  add(hit) {
    this.points.push(hit);
    if (this.points.length === 2) { this.segments.push(this.points); this.points = []; }
    this.rebuild();
    this.renderBox();
  }

  /** Remove the last line (or the half-placed point). */
  undo() {
    if (this.points.length) this.points = [];
    else this.segments.pop();
    this.rebuild();
    this.renderBox();
  }

  rebuild() {
    this.group.clear();
    const cam = this.app.viewer.camera;
    const dot = (p) => {
      const d = cam.position.distanceTo(p.point);
      const m = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.01, d * 0.006), 12, 8), this.markerMat);
      m.position.copy(p.point); m.renderOrder = 998;
      this.group.add(m);
    };
    for (const seg of this.segments) {
      seg.forEach(dot);
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(seg.map((p) => p.point)), this.lineMat);
      l.renderOrder = 998;
      this.group.add(l);
    }
    this.points.forEach(dot);
    // one floating length label per line
    while (this.labels.length < this.segments.length) {
      const el = document.createElement('div');
      el.className = 'measure-label';
      el.style.position = 'absolute';
      document.getElementById('stage').appendChild(el);
      this.labels.push(el);
    }
    while (this.labels.length > this.segments.length) this.labels.pop().remove();
  }

  /** Length of the latest line (used for rescaling). */
  distance() {
    const s = this.segments[this.segments.length - 1];
    return s ? s[0].point.distanceTo(s[1].point) : null;
  }

  renderBox() {
    const d = this.distance();
    const isTouch = this.app.isTouch;
    const how = this.app.input.locked ? 'Click to place a point at the crosshair' : isTouch ? 'Tap' : 'Click';
    const n = this.segments.length;
    const step = this.points.length ? `${how} to set the second point` : n ? `${how} to start another line` : `${how} on the model to set the first point`;
    if (d == null) {
      this.box.innerHTML = `<span>${step}</span>
        ${this.points.length ? '<button class="btn small" data-m="undo">Undo</button>' : ''}
        <button class="btn small" data-m="close">Done</button>`;
    } else {
      this.box.innerHTML = `<span>${n > 1 ? `${n} lines · last` : 'Distance'} <span class="dist">${formatLen(d)}</span></span>
        <label>Real length <input type="number" step="any" min="0" placeholder="${d.toFixed(3)}" aria-label="Real length of the last line in metres"> m</label>
        <button class="btn small primary" data-m="apply" title="Rescale so the last line has the real length">Rescale model</button>
        <button class="btn small" data-m="undo" title="Remove the last point or line (Backspace)">Undo</button>
        <button class="btn small" data-m="clear" title="Remove all lines">Clear</button>
        <button class="btn small" data-m="close">Done</button>`;
    }
    const undo = this.box.querySelector('[data-m="undo"]');
    if (undo) undo.onclick = () => this.undo();
    this.box.querySelector('[data-m="close"]').onclick = () => this.app.setTool(null);
    const clr = this.box.querySelector('[data-m="clear"]');
    if (clr) clr.onclick = () => this.clear();
    const apply = this.box.querySelector('[data-m="apply"]');
    if (apply) {
      const input = this.box.querySelector('input');
      const go = () => {
        const real = parseFloat(input.value);
        if (!(real > 0)) { this.app.toast('Enter the real length in metres', 'warn'); return; }
        const entry = this.app.models.entryOf(this.segments[this.segments.length - 1][0].object) || this.app.models.entries[0];
        if (!entry) return;
        const factor = real / d;
        this.app.models.rescaleByFactor(entry, factor);
        this.app.toast(`Rescaled "${entry.name}" ×${factor.toPrecision(4)}`);
        this.clear();
        this.app.respawn();
      };
      apply.onclick = go;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); e.stopPropagation(); });
    }
  }

  update() {
    const cam = this.app.viewer.camera;
    const el = this.app.viewer.renderer.domElement;
    this.segments.forEach((seg, i) => {
      const lab = this.labels[i];
      const v = seg[0].point.clone().add(seg[1].point).multiplyScalar(0.5).project(cam);
      if (v.z > 1) { lab.hidden = true; return; }
      lab.hidden = false;
      lab.textContent = formatLen(seg[0].point.distanceTo(seg[1].point));
      lab.style.left = `${(v.x * 0.5 + 0.5) * el.clientWidth - (this.app.viewer.underL || 0)}px`;
      lab.style.top = `${(-v.y * 0.5 + 0.5) * el.clientHeight - 24}px`;
      lab.style.transform = 'translateX(-50%)';
    });
  }
}
