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
    this.label = document.createElement('div');
    this.label.className = 'measure-label';
    this.label.style.position = 'absolute';
    this.label.hidden = true;
    document.getElementById('stage').appendChild(this.label);
    this.markerMat = new THREE.MeshBasicMaterial({ color: 0xffcc33, depthTest: false });
    this.lineMat = new THREE.LineBasicMaterial({ color: 0xffcc33, depthTest: false });
  }

  setActive(on) {
    this.active = on;
    this.box.hidden = !on;
    if (!on) this.clear();
    else this.renderBox();
  }

  clear() {
    this.points = [];
    this.group.clear();
    this.label.hidden = true;
    if (this.active) this.renderBox();
  }

  add(hit) {
    if (this.points.length >= 2) this.clear();
    this.points.push(hit);
    this.rebuild();
    this.renderBox();
  }

  rebuild() {
    this.group.clear();
    const cam = this.app.viewer.camera;
    for (const p of this.points) {
      const d = cam.position.distanceTo(p.point);
      const m = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.01, d * 0.006), 12, 8), this.markerMat);
      m.position.copy(p.point); m.renderOrder = 998;
      this.group.add(m);
    }
    if (this.points.length === 2) {
      const g = new THREE.BufferGeometry().setFromPoints(this.points.map((p) => p.point));
      const l = new THREE.Line(g, this.lineMat); l.renderOrder = 998;
      this.group.add(l);
    }
  }

  distance() { return this.points.length === 2 ? this.points[0].point.distanceTo(this.points[1].point) : null; }

  renderBox() {
    const d = this.distance();
    const isTouch = this.app.isTouch;
    if (d == null) {
      const n = this.points.length;
      const how = this.app.input.locked ? 'Click to place a point at the crosshair' : isTouch ? 'Tap' : 'Click';
      this.box.innerHTML = `<span>${n === 0 ? `${how} on the model to set the first point` : `${how} to set the second point`}</span>
        <button class="btn small" data-m="close">Done</button>`;
    } else {
      this.box.innerHTML = `<span>Distance <span class="dist">${formatLen(d)}</span></span>
        <label>Real length <input type="number" step="any" min="0" placeholder="${d.toFixed(3)}" aria-label="Real length in metres"> m</label>
        <button class="btn small primary" data-m="apply">Rescale model</button>
        <button class="btn small" data-m="clear">Clear</button>
        <button class="btn small" data-m="close">Done</button>`;
    }
    this.box.querySelector('[data-m="close"]').onclick = () => this.app.setTool(null);
    const clr = this.box.querySelector('[data-m="clear"]');
    if (clr) clr.onclick = () => this.clear();
    const apply = this.box.querySelector('[data-m="apply"]');
    if (apply) {
      const input = this.box.querySelector('input');
      const go = () => {
        const real = parseFloat(input.value);
        if (!(real > 0)) { this.app.toast('Enter the real length in metres', 'warn'); return; }
        const entry = this.app.models.entryOf(this.points[0].object) || this.app.models.entries[0];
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
    if (this.points.length !== 2) { this.label.hidden = true; return; }
    const mid = this.points[0].point.clone().add(this.points[1].point).multiplyScalar(0.5);
    const cam = this.app.viewer.camera;
    const v = mid.clone().project(cam);
    if (v.z > 1) { this.label.hidden = true; return; }
    const el = this.app.viewer.renderer.domElement;
    this.label.hidden = false;
    this.label.textContent = formatLen(this.distance());
    this.label.style.left = `${(v.x * 0.5 + 0.5) * el.clientWidth - (this.app.viewer.underL || 0)}px`;
    this.label.style.top = `${(-v.y * 0.5 + 0.5) * el.clientHeight - 24}px`;
    this.label.style.transform = 'translateX(-50%)';
  }
}
