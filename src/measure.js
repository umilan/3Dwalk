// Measure tool: every two clicks make a dimension line. Lines stay in the scene as layers
// (placed under the object the first point was on), can be selected, hidden and deleted,
// and the last one can rescale the model to a typed real length.
import * as THREE from 'three';
import { formatLen, lenUnit, LEN_UNITS } from './scale.js';
import { settings } from './settings.js';
import { FAINT } from './behind.js';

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
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A shown name for an object a line or note is on (a nameless mesh: its parent's). */
export function objName(o) {
  for (let p = o; p; p = p.parent) if (p.name) return p.userData.entry ? p.userData.entry.name : p.name;
  return o ? o.type : '—';
}

/** The Measure | Annotation switch at the top of both tools' boxes. */
export function toolSwitchHtml(cur) {
  return `<div class="paint-row tb-switch"><div class="segmented paint-mode" role="group" aria-label="Tool">
    <button class="${cur === 'measure' ? 'active' : ''}" data-tool="measure" title="Measure: two clicks make a dimension line">Measure</button>
    <button class="${cur === 'annotate' ? 'active' : ''}" data-tool="annotate" title="Annotation: click the model to pin a note">Annotation</button></div></div>`;
}

/** Its clicks switch the tool. */
export function bindToolSwitch(box, app) {
  for (const b of box.querySelectorAll('[data-tool]')) b.onclick = () => { if (app.tool !== b.dataset.tool) app.setTool(b.dataset.tool); };
}
const AXIS_COLORS = { x: 0xe06a5f, y: 0x6fbf5f, z: 0x5f8fe0 }; // same as the ground axes (y: green)
const STEP = THREE.MathUtils.degToRad(15);

/**
 * Shift: snap the direction a→p to 15° steps of azimuth (around the up axis) and elevation, which includes
 * the X, Y and Z axes exactly. Returns { point, axis } — the point on that direction, axis 'x' / 'y' / 'z' or null.
 */
function snapDirection(a, p) {
  const d = p.clone().sub(a);
  const len = d.length();
  if (len < 1e-9) return { point: p.clone(), axis: null };
  const az = Math.round(Math.atan2(d.z, d.x) / STEP) * STEP;
  const el = Math.round(Math.asin(THREE.MathUtils.clamp(d.y / len, -1, 1)) / STEP) * STEP;
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  for (const k of ['x', 'y', 'z']) if (Math.abs(dir[k]) < 1e-9) dir[k] = 0;
  const t = d.dot(dir); // keep the length along the snapped direction (where the mouse is, projected)
  const axis = Math.abs(Math.abs(dir.y) - 1) < 1e-6 ? 'y' : dir.y !== 0 ? null : Math.abs(dir.z) < 1e-6 ? 'x' : Math.abs(dir.x) < 1e-6 ? 'z' : null;
  return { point: a.clone().addScaledVector(dir, t), axis };
}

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
    // live preview from the first point to where you aim, with its length
    const pg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.previewLine = new THREE.Line(pg, new THREE.LineDashedMaterial({ color: COLOR, depthTest: false, transparent: true, opacity: 0.9, dashSize: 0.1, gapSize: 0.06 }));
    this.previewDot = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]), new THREE.PointsMaterial({ color: COLOR, size: 10, sizeAttenuation: false, map: this.dot, transparent: true, alphaTest: 0.3, depthTest: false, opacity: 0.85 }));
    this.previewG = new THREE.Group();
    this.previewG.add(this.previewLine, this.previewDot);
    for (const o of [this.previewLine, this.previewDot]) { o.renderOrder = 999; o.frustumCulled = false; }
    this.previewG.visible = false;
    app.viewer.helpers.add(this.previewG);
    this.previewLabel = document.createElement('div');
    this.previewLabel.className = 'measure-label preview';
    this.previewLabel.style.position = 'absolute';
    this.previewLabel.hidden = true;
    document.getElementById('stage').appendChild(this.previewLabel);
    this.preview = null; // { point, object, axis }
  }

  /** Shift held (snap to axes / 15° steps)? */
  get snapping() { const k = this.app.input.keys; return k.has('ShiftLeft') || k.has('ShiftRight'); }

  /** Where the second point would go for a hit (snapped while Shift is held). */
  secondPoint(hit) {
    if (!this.points.length || !hit || !this.snapping || hit.snapped) return hit && { ...hit, axis: null }; // (on a model point: that point)
    const s = snapDirection(this.points[0].point, hit.point);
    return { ...hit, point: s.point, axis: s.axis };
  }

  /** Each frame while the first point is placed: line + length to the point under the mouse / crosshair. */
  updatePreview() {
    const app = this.app;
    let hit = null;
    if (this.active && this.points.length === 1) {
      const walking = !app.mode.orbit;
      const pos = walking ? (app.input.locked || app.isTouch ? null : undefined) : app._mouse || undefined;
      if (pos !== undefined) hit = app.pick(pos);
      if (hit && this.snapping) hit = app.pointSnap.apply(hit, pos); // Shift: onto a model point, else the axis snap below
    }
    this.preview = hit ? this.secondPoint(hit) : null;
    const lab = this.previewLabel;
    if (!this.preview) { this.previewG.visible = false; lab.hidden = true; return; }
    const a = this.points[0].point, b = this.preview.point;
    const pos = this.previewLine.geometry.attributes.position;
    pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x, b.y, b.z); pos.needsUpdate = true;
    this.previewLine.computeLineDistances();
    const len = a.distanceTo(b);
    Object.assign(this.previewLine.material, { dashSize: Math.max(len / 30, 1e-4), gapSize: Math.max(len / 50, 1e-4) });
    const dp = this.previewDot.geometry.attributes.position;
    dp.setXYZ(0, b.x, b.y, b.z); dp.needsUpdate = true;
    const col = this.preview.axis ? AXIS_COLORS[this.preview.axis] : COLOR;
    this.previewLine.material.color.setHex(col);
    this.previewDot.material.color.setHex(col);
    this.previewG.visible = true;
    const cam = app.viewer.camera, el = app.viewer.renderer.domElement;
    const v = a.clone().add(b).multiplyScalar(0.5).project(cam);
    if (v.z > 1) { lab.hidden = true; return; }
    lab.hidden = false;
    lab.textContent = `${formatLen(len)}${this.preview.axis ? ` · ${this.preview.axis.toUpperCase()}` : this.snapping ? ' · 15°' : ''}`;
    lab.dataset.axis = this.preview.axis || '';
    lab.style.left = `${(v.x * 0.5 + 0.5) * el.clientWidth - (app.viewer.underL || 0)}px`;
    lab.style.top = `${(-v.y * 0.5 + 0.5) * el.clientHeight - 24}px`;
    lab.style.transform = 'translateX(-50%)';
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
      const item = this.create(this.points[0], this.secondPoint(hit)); // Shift: snapped to an axis / 15° step
      this.points = [];
      this.recent.push(item);
      this.app.tree?.render();
      this.app.toolDone?.();
    }
    this.rebuildPending();
    this.renderBox();
  }

  /** A dimension line as a layer: a child of the object under its first point (so it moves / hides with it). */
  create(a, b) {
    const anchor = a.object;
    anchor.updateMatrixWorld(true);
    const item = this.build(anchor, [a.point, b.point].map((p) => anchor.worldToLocal(p.clone())), `Measure ${++this.count}`);
    item.userData.ends = [a.object, b.object]; // what each end is on (the panel's list)
    this.app.tree?.revealAdded(item);
    this.app.session?.saveState();
    // one ⌘Z: the line goes (⌘⇧Z: back)
    const undo = () => { this.detach([item]); return () => { this.attach([{ item, parent: anchor }]); return undo; }; };
    this.app.pushUndo?.({ undo, measure: item });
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
      const pb = [];
      const eb = item.userData.ends?.[1];
      if (eb && this.app.models.entryOf(eb) === entry) for (let o = eb; o && o !== entry.inner; o = o.parent) pb.unshift(o.parent?.children.indexOf(o));
      out.push({ path: path.join('/'), ...(eb && this.app.models.entryOf(eb) === entry ? { pathB: pb.join('/') } : {}), name: item.name, visible: item.visible, a: [pos.getX(0), pos.getY(0), pos.getZ(0)], b: [pos.getX(1), pos.getY(1), pos.getZ(1)] });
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
      let eb = m.pathB == null ? null : entry.inner;
      if (m.pathB) for (const i of m.pathB.split('/')) { eb = eb?.children[+i]; if (!eb) break; }
      item.userData.ends = [anchor, eb || null];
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

  /**
   * Take dimension lines out of the scene, kept for ⌘Z: returns the undo that puts them back (which returns
   * the redo that takes them out again).
   */
  detach(list) {
    const tree = this.app.tree;
    if (list.some((i) => tree?.selection.includes(i))) tree.setSelection(tree.selection.filter((o) => !list.includes(o)), null);
    const was = list.filter((item) => item.parent).map((item) => ({ item, parent: item.parent }));
    for (const { item } of was) { item.parent.remove(item); item.userData.label.hidden = true; }
    this.recent = this.recent.filter((i) => !list.includes(i));
    tree?.render();
    this.app.session?.saveState();
    return () => { this.attach(was); return () => this.detach(was.map((w) => w.item)); };
  }

  /** Put detached dimension lines back under the objects they were on. */
  attach(was) {
    for (const { item, parent } of was) if (!item.parent) parent.add(item);
    this.app.tree?.render();
    this.app.session?.saveState();
  }

  /** Remove the half-placed point, or else the last line made with the tool (the same as ⌘Z for it). */
  undo() {
    if (this.points.length) this.points = [];
    else if (this.recent.length) {
      const item = this.recent[this.recent.length - 1];
      const stack = this.app.undoStack || [];
      if (stack[stack.length - 1]?.measure === item) this.app.undoDelete();
      else { this.recent.pop(); this.detach([item]); }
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
    const step = this.points.length ? `${how} to set the second point${isTouch ? '' : ' · <kbd>Shift</kbd> snaps to a point of the model (or X / Y / Z, 15° steps)'}` : n ? `${how} to start another line` : `${how} on the model to set the first point${isTouch ? '' : ' · <kbd>Shift</kbd> snaps to its points'}`;
    this.box.innerHTML = `${toolSwitchHtml('measure')}
      <span class="tb-step">${step}</span>
      <div class="tb-list ms-list"></div>
      ${d == null ? '' : `<span class="tb-dist">${n > 1 ? `${n} lines · last` : 'Distance'} <span class="dist">${formatLen(d)}</span></span>
        <div class="tb-rescale"><label>Real length <input type="number" step="any" min="0" placeholder="${+(d / LEN_UNITS[lenUnit()]).toFixed(lenUnit() === 'm' ? 3 : 1)}" aria-label="Real length of the last line in ${lenUnit()}"> ${lenUnit()}</label>
        <button class="btn small primary" data-m="apply" title="Rescale so the last line has the real length">Rescale model</button></div>`}
      <div class="tool-foot">
        ${this.points.length || d != null ? '<button class="btn small" data-m="undo" title="Remove the last point or line (Backspace)">Undo</button>' : ''}
        <button class="btn small" data-m="close" title="Lines stay in the scene, under Layers">Done</button>
      </div>`;
    bindToolSwitch(this.box, this.app);
    this._listSig = null;
    this.renderList();
    this.box.querySelector('[data-m="close"]').onclick = () => this.app.setTool(null);
    const undo = this.box.querySelector('[data-m="undo"]');
    if (undo) undo.onclick = () => this.undo();
    const apply = this.box.querySelector('[data-m="apply"]');
    if (apply) {
      const input = this.box.querySelector('input');
      const go = () => {
        const real = parseFloat(input.value) * LEN_UNITS[lenUnit()]; // typed in the app's unit
        if (!(real > 0)) { this.app.toast(`Enter the real length in ${lenUnit()}`, 'warn'); return; }
        const last = this.recent[this.recent.length - 1];
        const entry = this.app.models.entryOf(last.parent) || this.app.models.entries[0];
        if (!entry) return;
        const factor = real / d;
        const before = this.app.modelState(entry);
        this.app.models.rescaleByFactor(entry, factor);
        this.app.recordModelState(entry, before, 'Rescale');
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

  /** The panel's list: every dimension line in the scene (newest first) — length and the objects its ends are on; a click selects it. */
  renderList() {
    const el = this.box.querySelector('.ms-list');
    if (!el || this.box.hidden) return;
    const root = this.app.viewer.scene, sel = this.app.tree?.selection || [];
    const live = this.items.filter((it) => { for (let p = it; p; p = p.parent) if (p === root) return true; return false; }).reverse();
    const rows = live.map((it) => {
      const [ea, eb] = it.userData.ends || [it.parent, null];
      return { it, len: formatLen(this.lengthOf(it)), a: objName(ea), b: eb ? objName(eb) : '' };
    });
    const sig = rows.map((r) => `${r.it.id}:${r.len}:${r.a}:${r.b}:${r.it.name}:${sel.includes(r.it)}`).join('|');
    if (sig === this._listSig) return;
    this._listSig = sig;
    el.innerHTML = rows.length ? rows.map((r, i) => `<button type="button" class="tb-item${sel.includes(r.it) ? ' sel' : ''}" data-i="${i}" title="Select ${esc(r.it.name)}">
        <span class="tb-item-top"><span class="tb-item-name">${esc(r.it.name)}</span><span class="tb-item-val">${r.len}</span></span>
        <span class="tb-item-sub">${esc(r.a)}${r.b && r.b !== r.a ? ` → ${esc(r.b)}` : r.b ? ' (both ends)' : ''}</span></button>`).join('')
      : '<p class="muted tb-empty">No measurements yet</p>';
    for (const b of el.querySelectorAll('.tb-item')) b.onclick = () => this.app.tree.select(rows[+b.dataset.i].it, true);
  }

  /** Is every one of these world points hidden from the camera by the scene (the walk collider)? */
  behind(points) {
    const col = this.app.collider, bvh = col?.geometry?.boundsTree;
    if (!bvh) return false;
    const cam = this.app.viewer.camera, rc = (this._rc ||= new THREE.Raycaster()), ndc = new THREE.Vector2();
    const inv = (this._inv ||= new THREE.Matrix4()).copy(col.matrixWorld).invert();
    for (const p of points) {
      const v = p.clone().project(cam);
      if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) continue; // off screen: does not count
      rc.setFromCamera(ndc.set(v.x, v.y), cam);
      if (cam.isOrthographicCamera) rc.ray.origin.copy(p).addScaledVector(rc.ray.direction, -1e4);
      const d = rc.ray.origin.distanceTo(p);
      const ray = rc.ray.clone().applyMatrix4(inv), scale = col.matrixWorld.getMaxScaleOnAxis() || 1;
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, (d - Math.max(0.03, d * 0.01)) / scale);
      if (!hit) return false; // nothing in front of this one
    }
    return true;
  }

  /** Each frame: place the length labels; drop lines whose model was removed. */
  update() {
    this.updatePreview();
    if (this.active && (this._lt = (this._lt || 0) + 1) % 10 === 0) this.renderList(); // (lengths change in mesh edit, lines are deleted in Layers)
    const cam = this.app.viewer.camera;
    const el = this.app.viewer.renderer.domElement;
    const root = this.app.viewer.scene;
    const gone = [];
    const sel = this.app.tree?.selection || [];
    for (const item of this.items) {
      const lab = item.userData.label;
      let inScene = false, visible = true;
      for (let p = item; p; p = p.parent) { if (!p.visible) visible = false; if (p === root) inScene = true; }
      if (!inScene) { lab.hidden = true; continue; } // taken out (deleted, or its layer / model): ⌘Z may bring it back
      if (!visible) { lab.hidden = true; continue; }
      const [a, b] = this.endsOf(item);
      // behind a wall: hidden (line and label) unless one of its ends or its middle can be seen; selected ones stay
      const mode = this.app.meshEdit && settings.behindMeasure !== 'show' ? 'faint' : settings.behindMeasure || 'hide'; // mesh edit: always seen (to move them onto points)
      const back = mode !== 'show' && !sel.includes(item) && this.behind([a, b, a.clone().add(b).multiplyScalar(0.5)]);
      const hide = back && mode === 'hide', faint = back && mode === 'faint';
      const grey = !!this.app.meshEdit && !sel.includes(item); // mesh edit: grey until selected (the mesh's selection is yellow)
      lab.classList.toggle('grey', grey);
      for (const c of item.children) if (c.userData.measurePart) {
        c.visible = !hide;
        c.material.color.setHex(grey ? 0x9aa0a8 : COLOR);
        if (c.material.userData.baseOpacity == null) c.material.userData.baseOpacity = c.material.opacity;
        c.material.opacity = c.material.userData.baseOpacity * (faint ? FAINT : 1);
      }
      lab.classList.toggle('faint', faint);
      if (hide) { lab.hidden = true; continue; }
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
