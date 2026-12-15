// Measure tool: every two clicks make a dimension line. Lines stay in the scene as layers
// (placed under the object the first point was on), can be selected, hidden and deleted,
// and the last one can rescale the model to a typed real length.
import * as THREE from 'three';
import { formatLen } from './scale.js';

/** Round dot texture for the end points (drawn at a fixed size on screen). */
function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fill();
  g.lineWidth = 8; g.strokeStyle = '#1b1f26'; g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const COLOR = 0xffcc33;

export class MeasureTool {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.points = [];   // the first point of a line being placed: {point: Vector3, object}
    this.items = [];    // every dimension line in the scene (THREE.Group with userData.measure)
    this.recent = [];   // lines made since the tool was switched on (Undo, Rescale)
    this.count = 0;
    this.group = new THREE.Group(); // the pending first point
    this.group.renderOrder = 998;
    app.viewer.helpers.add(this.group);
    this.box = document.getElementById('measure-box');
    this.dot = dotTexture();
    this.pendingMat = new THREE.PointsMaterial({ color: COLOR, size: 12, sizeAttenuation: false, map: this.dot, transparent: true, alphaTest: 0.3, depthTest: false });
  }

  setActive(on) {
    this.active = on;
    this.box.hidden = !on;
    this.points = [];
    this.recent = [];
    this.rebuildPending();
    if (on) this.renderBox();
  }

  /** Every two clicks make a dimension line. */
  add(hit) {
    if (!this.points.length) {
      this.points = [hit];
    } else {
      const item = this.create(this.points[0], hit);
      this.points = [];
      this.recent.push(item);
      this.app.tree?.render();
    }
    this.rebuildPending();
    this.renderBox();
  }

  /** A dimension line as a layer: a child of the object under its first point (so it moves / hides with it). */
  create(a, b) {
    const anchor = a.object;
    anchor.updateMatrixWorld(true);
    const item = this.build(anchor, [a.point, b.point].map((p) => anchor.worldToLocal(p.clone())), `Measure ${++this.count}`);
    this.app.tree?.revealAdded(item);
    this.app.session?.saveState();
    return item;
  }

  /** Make the line object under `anchor` from two points in the anchor's own coordinates. */
  build(anchor, local, name) {
    const item = new THREE.Group();
    item.name = name;
    item.userData.measure = true;
    const geo = new THREE.BufferGeometry().setFromPoints(local);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: COLOR, depthTest: false, transparent: true }));
    const dots = new THREE.Points(geo, new THREE.PointsMaterial({ color: COLOR, size: 10, sizeAttenuation: false, map: this.dot, transparent: true, alphaTest: 0.3, depthTest: false }));
    for (const o of [line, dots]) { o.renderOrder = 998; o.userData.measurePart = true; o.raycast = () => {}; item.add(o); }
    anchor.add(item);
    const label = document.createElement('div');
    label.className = 'measure-label';
    label.style.position = 'absolute';
    label.title = `${item.name} — click to select`;
    label.addEventListener('click', (e) => { e.stopPropagation(); this.app.tree.select(item, true); });
    document.getElementById('stage').appendChild(label);
    item.userData.label = label;
    this.items.push(item);
    return item;
  }

  /** Saved form of a model's measurements: anchor as a child-index path from the model root, points in anchor space. */
  serialize(entry) {
    const out = [];
    for (const item of this.items) {
      if (this.app.models.entryOf(item) !== entry) continue;
      const path = [];
      for (let o = item.parent; o && o !== entry.inner; o = o.parent) path.unshift(o.parent?.children.indexOf(o));
      const pos = item.children.find((c) => c.isLine).geometry.attributes.position;
      out.push({ path: path.join('/'), name: item.name, visible: item.visible, a: [pos.getX(0), pos.getY(0), pos.getZ(0)], b: [pos.getX(1), pos.getY(1), pos.getZ(1)] });
    }
    return out;
  }

  /** Re-create a model's saved measurements. */
  restore(entry, list = []) {
    for (const m of list) {
      let anchor = entry.inner;
      if (m.path !== '') for (const i of m.path.split('/')) { anchor = anchor?.children[+i]; if (!anchor) break; }
      if (!anchor) continue;
      const item = this.build(anchor, [new THREE.Vector3(...m.a), new THREE.Vector3(...m.b)], m.name);
      item.visible = m.visible !== false;
      this.app.tree?.revealAdded(item, false);
      const n = +(/\d+$/.exec(m.name) || [0])[0];
      if (n > this.count) this.count = n;
    }
  }

  /** World-space end points of a dimension line. */
  endsOf(item) {
    const line = item.children.find((c) => c.isLine);
    const pos = line.geometry.attributes.position;
    item.updateMatrixWorld(true);
    return [0, 1].map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(line.matrixWorld));
  }

  lengthOf(item) { const [a, b] = this.endsOf(item); return a.distanceTo(b); }

  /** Delete dimension lines (removes them from the scene and the layers). */
  remove(list) {
    for (const item of list) {
      item.parent?.remove(item);
      item.userData.label?.remove();
      for (const c of item.children) { c.material.dispose(); }
      item.children[0]?.geometry.dispose();
    }
    this.items = this.items.filter((i) => !list.includes(i));
    this.recent = this.recent.filter((i) => !list.includes(i));
    this.app.session?.saveState();
  }

  /** Remove the half-placed point, or else the last line made with the tool. */
  undo() {
    if (this.points.length) this.points = [];
    else if (this.recent.length) {
      const item = this.recent.pop();
      const tree = this.app.tree;
      if (tree.selection.includes(item)) tree.select(null);
      this.remove([item]);
      tree.render();
    }
    this.rebuildPending();
    this.renderBox();
  }

  rebuildPending() {
    this.group.clear();
    if (!this.points.length) return;
    const p = new THREE.Points(new THREE.BufferGeometry().setFromPoints([this.points[0].point]), this.pendingMat);
    p.renderOrder = 999;
    this.group.add(p);
  }

  /** Length of the latest line made with the tool (used for rescaling). */
  distance() {
    const it = this.recent[this.recent.length - 1];
    return it ? this.lengthOf(it) : null;
  }

  renderBox() {
    if (!this.active) return;
    const d = this.distance();
    const isTouch = this.app.isTouch;
    const how = this.app.input.locked ? 'Click to place a point at the crosshair' : isTouch ? 'Tap' : 'Click';
    const n = this.recent.length;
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
        <button class="btn small" data-m="close" title="Lines stay in the scene, under Layers">Done</button>`;
    }
    this.box.querySelector('[data-m="close"]').onclick = () => this.app.setTool(null);
    const undo = this.box.querySelector('[data-m="undo"]');
    if (undo) undo.onclick = () => this.undo();
    const apply = this.box.querySelector('[data-m="apply"]');
    if (apply) {
      const input = this.box.querySelector('input');
      const go = () => {
        const real = parseFloat(input.value);
        if (!(real > 0)) { this.app.toast('Enter the real length in metres', 'warn'); return; }
        const last = this.recent[this.recent.length - 1];
        const entry = this.app.models.entryOf(last.parent) || this.app.models.entries[0];
        if (!entry) return;
        const factor = real / d;
        this.app.models.rescaleByFactor(entry, factor);
        this.app.toast(`Rescaled "${entry.name}" ×${factor.toPrecision(4)}`);
        this.points = [];
        this.rebuildPending();
        this.renderBox();
        this.app.respawn();
      };
      apply.onclick = go;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); e.stopPropagation(); });
    }
  }

  /** Each frame: place the length labels; drop lines whose model was removed. */
  update() {
    const cam = this.app.viewer.camera;
    const el = this.app.viewer.renderer.domElement;
    const root = this.app.viewer.scene;
    const gone = [];
    const sel = this.app.tree?.selection || [];
    for (const item of this.items) {
      const lab = item.userData.label;
      let inScene = false, visible = true;
      for (let p = item; p; p = p.parent) { if (!p.visible) visible = false; if (p === root) inScene = true; }
      if (!inScene) { gone.push(item); continue; }
      if (!visible) { lab.hidden = true; continue; }
      const [a, b] = this.endsOf(item);
      const v = a.clone().add(b).multiplyScalar(0.5).project(cam);
      if (v.z > 1) { lab.hidden = true; continue; }
      lab.hidden = false;
      lab.textContent = formatLen(a.distanceTo(b));
      lab.classList.toggle('selected', sel.includes(item));
      lab.style.left = `${(v.x * 0.5 + 0.5) * el.clientWidth - (this.app.viewer.underL || 0)}px`;
      lab.style.top = `${(-v.y * 0.5 + 0.5) * el.clientHeight - 24}px`;
      lab.style.transform = 'translateX(-50%)';
    }
    if (gone.length) this.remove(gone);
  }
}
