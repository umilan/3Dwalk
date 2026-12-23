// Select area (object mode): pick layers with a marquee, a lasso or a brush — like Select points in mesh edit,
// but for whole objects. Visible: what you can see in the region (a grid of rays); Through walls: every object
// with a part in it. A drag replaces the selection, Shift adds, Alt removes; the brush paints objects in as it
// goes (outlined live). The level is the one a click picks (the group), or the objects themselves (Deepest).
// Shares the marquee / lasso / ring overlays with mesh edit's Select points.
import { polyTip, isDoubleClick } from './polytip.js';
import { isLocked } from './tree.js';
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { bindBrushKeys } from './brushkeys.js';

export const MODES = [['lasso', 'Lasso', 'Draw around objects (L)'], ['poly', 'Polyline lasso', 'Click corners around objects; click the first one, double-click or Enter to finish (Shift+L)'],
  ['marquee', 'Marquee', 'Drag a rectangle (M)'], ['brush', 'Brush', 'Paint over objects (P)']];
const _v = new THREE.Vector3();

export class ObjectSelect {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.drag = null;
    this.box = document.getElementById('osel-box');
    this.ring = document.getElementById('vsel-ring');
    this.rect = document.getElementById('vsel-rect');
    this.lasso = document.getElementById('vsel-lasso');
    this.bind();
    bindBrushKeys(this, 'oselSize', 4, 200, { alt: false }); // [ and ]: brush size
    new ResizeObserver(() => { if (!this.box.hidden) document.documentElement.style.setProperty('--toolbox-h', `${this.box.classList.contains('docked') ? 0 : this.box.offsetHeight}px`); }).observe(this.box);
  }

  get mode() { return MODES.some(([m]) => m === settings.oselMode) ? settings.oselMode : 'marquee'; }

  setActive(on) {
    if (this.active === on) { if (on) this.render(); return; }
    this.active = on;
    if (!on) this.cancel();
    this.box.hidden = !on;
    document.body.classList.toggle('tool-osel', on);
    if (on) this.render(); else this.ring.hidden = true;
  }

  setMode(m) {
    this.cancel();
    setSetting('oselMode', m);
    this.render();
    this.updateRing();
    this.app.syncOselButton?.();
  }

  setThrough(on) {
    setSetting('oselThrough', !!on);
    this.app.toast(on ? 'Selecting through walls — every object with a part in the area (X: only visible ones)' : 'Selecting visible objects only (X: through walls)', '', 1600);
    this.render();
  }

  render() {
    if (!this.active) return;
    const s = settings, mode = this.mode;
    const seg = (on, attr, val, label, title) => `<button class="${on ? 'active' : ''}" ${attr}="${val}" title="${title}">${label}</button>`;
    const n = this.app.tree.selection.length;
    this.box.innerHTML = `
      <div class="row sel-mod"><label for="os-through" title="Every object with a part in the area, also hidden ones — off: only the objects you can see there">Through walls <kbd>X</kbd></label><input id="os-through" type="checkbox" class="switch" role="switch" data-through${s.oselThrough ? ' checked' : ''}></div>
      <div class="paint-row">
        <div class="segmented paint-mode" role="group" aria-label="Level">
          ${seg(!s.oselDeep, 'data-d', '0', 'Groups', 'The level a click picks (the group, like Figma)')}${seg(!!s.oselDeep, 'data-d', '1', 'Objects', 'The objects themselves (the deepest layers), like ⌘+click')}
        </div>
        ${mode === 'brush' ? `<span class="paint-sliders vsel-size"><label title="Brush size on screen ([ and ])">Size <input type="range" data-k="oselSize" min="4" max="200" step="1" value="${s.oselSize}"><output>${s.oselSize}</output></label></span>` : ''}
      </div>
      <div class="paint-row">
        <span class="paint-tip">${n ? `<b>${n.toLocaleString()}</b> selected · ` : ''}${this.tip()}</span>
        <button class="btn small" data-p="done" title="Back to Select (Esc)">Done</button>
      </div>`;
    const thr = this.box.querySelector('[data-through]');
    if (thr) thr.onchange = () => this.setThrough(thr.checked);
    for (const b of this.box.querySelectorAll('[data-d]')) b.onclick = () => { setSetting('oselDeep', b.dataset.d === '1'); this.render(); };
    this.box.querySelector('[data-p="done"]').onclick = () => this.app.setTool(null);
    const r = this.box.querySelector('input[type=range]');
    if (r) r.oninput = () => { setSetting('oselSize', +r.value); r.nextElementSibling.textContent = r.value; this.updateRing(); };
  }

  tip() {
    const m = this.mode, how = m === 'marquee' ? 'Drag a rectangle over objects' : m === 'lasso' ? 'Draw around objects' : m === 'poly' ? 'Click corners around objects — click the first corner, double-click or Enter to finish; Backspace takes the last one back' : 'Paint over objects';
    if (this.app.isTouch) return `${how} (draw anywhere · two fingers pan and zoom · ⌘ (Keys) + drag turns)`;
    return `${how} · Shift adds, Alt removes · L ⇧L M P · X through walls · ⌘/Ctrl+drag orbits`;
  }

  updateRing(x, y) {
    const r = this.ring;
    if (!this.active || this.mode !== 'brush') { r.hidden = true; return; }
    if (x != null) { this._rx = x; this._ry = y; }
    if (this._rx == null) { r.hidden = true; return; }
    const d = settings.oselSize * 2;
    r.hidden = false;
    r.style.width = r.style.height = `${d}px`;
    r.style.left = `${this._rx - d / 2}px`; r.style.top = `${this._ry - d / 2}px`;
  }

  // ---------------------------------------------------------------- finding objects
  /** The layer a found mesh stands for: itself (Objects), or the level a click picks (Groups). */
  target(o) { return settings.oselDeep ? o : this.app.tree.pickTarget(o, false); }

  ok(o) { return o && !isLocked(o) && !o.userData.lookPart && !o.userData.measurePart && !o.userData.measure && this.app.models.entryOf(o); }

  /** Visible objects in the region: a grid of rays over its box (bx0..by1) that pass test. */
  visibleIn(bx0, by0, bx1, by1, test, out) {
    const area = Math.max(1, (bx1 - bx0) * (by1 - by0)), step = Math.max(3, Math.sqrt(area / 5000));
    for (let y = by0 + step / 2; y <= by1; y += step) for (let x = bx0 + step / 2; x <= bx1; x += step) {
      if (!test(x, y)) continue;
      const h = this.app.pick({ x, y }, { select: true });
      if (this.ok(h?.object)) out.add(h.object);
    }
    return out;
  }

  /** Every object (visible layers) on screen, as sampled screen points: [{ o, xs, ys }] — for Through walls. */
  projectAll() {
    const app = this.app, cam = app.viewer.camera, el = app.viewer.renderer.domElement, r = el.getBoundingClientRect();
    cam.updateMatrixWorld();
    const list = [];
    const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
    for (const e of app.models.entries) e.inner.traverse((o) => {
      if (!(o.isMesh || o.isPoints) || !this.ok(o) || !shown(o)) return;
      const pos = o.geometry?.attributes?.position;
      if (!pos) return;
      o.updateWorldMatrix(true, false);
      const n = pos.count, stride = Math.max(1, Math.floor(n / 600)), xs = [], ys = [];
      const put = (v) => {
        v.applyMatrix4(o.matrixWorld).project(cam);
        if (v.z < -1 || v.z > 1) return;
        xs.push(r.left + (v.x + 1) / 2 * r.width); ys.push(r.top + (1 - v.y) / 2 * r.height);
      };
      for (let i = 0; i < n; i += stride) put(_v.fromBufferAttribute(pos, i));
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      o.geometry.boundingBox.getCenter(_v); put(_v);
      if (xs.length) list.push({ o, xs, ys });
    });
    return list;
  }

  throughIn(proj, test, out) {
    for (const { o, xs, ys } of proj) {
      if (out.has(o)) continue;
      for (let i = 0; i < xs.length; i++) if (test(xs[i], ys[i])) { out.add(o); break; }
    }
    return out;
  }

  /** Objects in a region (test, with its box) — visible ones or, through walls, all. */
  objectsIn(g, bx0, by0, bx1, by1, test) {
    const out = new Set();
    return settings.oselThrough ? this.throughIn(g.proj || (g.proj = this.projectAll()), test, out) : this.visibleIn(bx0, by0, bx1, by1, test, out);
  }

  // ---------------------------------------------------------------- applying
  /** Change the layer selection with the found objects: set, add or sub (one ⌘Z step, like a click). */
  apply(found, op) {
    const tree = this.app.tree, targets = [...new Set([...found].map((o) => this.target(o)).filter(Boolean))];
    // a group that holds a target and is selected stays as it is; a target inside a selected layer is in already
    const inside = (o, list) => list.some((p) => p !== o && p.getObjectById?.(o.id));
    let list;
    if (op === 'sub') list = tree.selection.filter((s) => !targets.includes(s) && !targets.some((t) => t.getObjectById?.(s.id)));
    else if (op === 'add') { const cur = tree.selection.slice(); list = [...cur, ...targets.filter((t) => !cur.includes(t) && !inside(t, cur))]; }
    else list = targets.filter((t) => !inside(t, targets));
    tree.setSelection(list, list.includes(tree.selected) ? tree.selected : list[0] || null, true);
    if (list.length) this.app.setLeft(true, 'layers');
    const n = list.length;
    this.app.toast(n ? `${n.toLocaleString()} selected` : 'Nothing selected', '', 900);
    this.render();
  }

  preview(set) { const ol = this.app.viewer.outliner; if (ol) ol.set(ol.sel, set ? [...set] : []); }

  brushAt(x, y) {
    const g = this.drag, r = settings.oselSize;
    const test = (px, py) => (px - x) ** 2 + (py - y) ** 2 <= r * r;
    if (settings.oselThrough) this.throughIn(g.proj || (g.proj = this.projectAll()), test, g.found);
    else { // rays across the brush: its centre and rings
      const pts = [[x, y]];
      for (const [rr, k] of [[r * 0.5, 6], [r * 0.95, 12]]) for (let i = 0; i < k; i++) pts.push([x + rr * Math.cos(2 * Math.PI * i / k), y + rr * Math.sin(2 * Math.PI * i / k)]);
      for (const [px, py] of pts) { const h = this.app.pick({ x: px, y: py }, { select: true }); if (this.ok(h?.object)) g.found.add(h.object); }
    }
    this.preview(g.found);
  }

  cancel() {
    if (this.poly) { this.poly = null; this.lasso.toggleAttribute('hidden', true); this.lasso.classList.remove('snap'); polyTip(false); }
    if (!this.drag) return;
    this.drag = null;
    this.rect.hidden = true; this.lasso.toggleAttribute('hidden', true);
    this.preview(null);
  }

  // ---------------------------------------------------------------- polyline lasso: click corners, close to select
  /** Draw the polyline lasso: its corners and a rubber line to the pointer (x, y). */
  drawPoly(x, y) {
    const g = this.poly;
    if (!g) return;
    const pts = [...g.pts, ...(x != null ? [[x, y]] : [])];
    this.lasso.toggleAttribute('hidden', false);
    this.lasso.classList.toggle('sub', g.op === 'sub');
    const str = pts.map((p) => p.join(',')).join(' ');
    for (const el of this.lasso.querySelectorAll('polygon, polyline')) el.setAttribute('points', str);
    const c = this.lasso.querySelector('.close'), l = pts[pts.length - 1];
    c.setAttribute('x1', l[0]); c.setAttribute('y1', l[1]); c.setAttribute('x2', g.pts[0][0]); c.setAttribute('y2', g.pts[0][1]);
    const snap = x != null && g.pts.length > 2 && Math.hypot(x - g.pts[0][0], y - g.pts[0][1]) <= 10;
    this.lasso.classList.toggle('snap', snap);
    const st = this.lasso.querySelector('.start');
    if (st) { st.setAttribute('cx', g.pts[0][0]); st.setAttribute('cy', g.pts[0][1]); }
    polyTip(snap, g.pts[0][0], g.pts[0][1]);
  }

  /** Close the polyline lasso: select what is inside it (one ⌘Z, like a drag). */
  finishPoly() {
    const g = this.poly;
    this.poly = null;
    polyTip(false);
    this.lasso.toggleAttribute('hidden', true); this.lasso.classList.remove('snap');
    if (!g || g.pts.length < 3) return;
    const poly = g.pts;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const [x, y] of poly) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    const found = this.objectsIn(g, bx0, by0, bx1, by1, (x, y) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1 && inPoly(poly, x, y));
    this.apply(found, g.op);
    this.app.toolDone();
  }

  /** A click with the polyline lasso: the first corner, the next one, or (on the first corner / a double-click) the end. */
  polyClick(e) {
    const x = e.clientX, y = e.clientY, g = this.poly;
    if (!g) { this.poly = { pts: [[x, y]], op: e.altKey ? 'sub' : e.shiftKey ? 'add' : 'set' }; this.drawPoly(x, y); return; }
    const first = g.pts[0], last = g.pts[g.pts.length - 1];
    const dbl = isDoubleClick(g, x, y); // the first click of it already put the last corner there
    if (g.pts.length > 2 && (Math.hypot(x - first[0], y - first[1]) <= 10 || dbl)) { this.finishPoly(); return; }
    if (Math.hypot(x - last[0], y - last[1]) > 3) g.pts.push([x, y]);
    this.drawPoly(x, y);
  }

  bind() {
    const app = this.app, cv = app.viewer.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => {
      if (this.active && this.drag && e.pointerType !== 'mouse') { e.preventDefault(); e.stopImmediatePropagation(); return; } // touch: another finger while drawing does not turn the view
      if (!this.active || this.drag || app.spacePan || app.meshEdit) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return; // right / middle: orbit, pan as usual
      if (e.metaKey || e.ctrlKey) return; // ⌘/Ctrl+drag: orbit the view
      if (this.mode === 'poly') { e.preventDefault(); e.stopImmediatePropagation(); this.polyClick(e); return; }
      // (touch and pen draw from anywhere too — one finger does not turn the view while an area tool is on; ⌘ on the keyboard button + drag does)
      e.preventDefault(); e.stopImmediatePropagation();
      try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      const op = e.altKey ? 'sub' : e.shiftKey ? 'add' : 'set';
      this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pts: [[e.clientX, e.clientY]], op, moved: false, last: [e.clientX, e.clientY], found: new Set() };
      if (this.mode === 'brush') this.brushAt(e.clientX, e.clientY);
    }, true);
    window.addEventListener('pointermove', (e) => {
      if (this.active && e.target === cv) this.updateRing(e.clientX, e.clientY);
      if (this.poly) this.drawPoly(e.clientX, e.clientY);
      const g = this.drag;
      if (!g || e.pointerId !== g.id) return;
      const x = e.clientX, y = e.clientY;
      if (Math.hypot(x - g.x0, y - g.y0) > 4) g.moved = true;
      const mode = this.mode;
      if (mode === 'marquee') {
        const r = this.rect;
        r.hidden = !g.moved;
        r.style.left = `${Math.min(x, g.x0)}px`; r.style.top = `${Math.min(y, g.y0)}px`;
        r.style.width = `${Math.abs(x - g.x0)}px`; r.style.height = `${Math.abs(y - g.y0)}px`;
        r.classList.toggle('sub', g.op === 'sub');
      } else if (mode === 'lasso') {
        const l = g.pts[g.pts.length - 1];
        if (Math.hypot(x - l[0], y - l[1]) > 3) g.pts.push([x, y]);
        this.lasso.toggleAttribute('hidden', !g.moved);
        this.lasso.classList.toggle('sub', g.op === 'sub');
        const pts = [...g.pts, [x, y]].map((p) => p.join(',')).join(' ');
        for (const el of this.lasso.querySelectorAll('polygon, polyline')) el.setAttribute('points', pts);
        const c = this.lasso.querySelector('.close');
        c.setAttribute('x1', x); c.setAttribute('y1', y); c.setAttribute('x2', g.pts[0][0]); c.setAttribute('y2', g.pts[0][1]);
      } else { // brush: along the path, every half radius
        const step = Math.max(2, settings.oselSize * 0.5), [lx, ly] = g.last, dist = Math.hypot(x - lx, y - ly);
        for (let t = step; t <= dist; t += step) this.brushAt(lx + (x - lx) * t / dist, ly + (y - ly) * t / dist);
        if (dist >= step) g.last = [x, y];
      }
    }, true);
    const end = (e) => {
      const g = this.drag;
      if (!g || e.pointerId !== g.id) return;
      this.drag = null;
      this.rect.hidden = true; this.lasso.toggleAttribute('hidden', true);
      this.preview(null);
      if (e.type !== 'pointerup') return;
      const mode = this.mode;
      let found = null;
      if (!g.moved && mode !== 'brush') { // a click: the object under it
        const h = app.pick({ x: g.x0, y: g.y0 }, { select: true });
        found = new Set(this.ok(h?.object) ? [h.object] : []);
      } else if (mode === 'marquee') {
        const x0 = Math.min(g.x0, e.clientX), x1 = Math.max(g.x0, e.clientX), y0 = Math.min(g.y0, e.clientY), y1 = Math.max(g.y0, e.clientY);
        found = this.objectsIn(g, x0, y0, x1, y1, (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
      } else if (mode === 'lasso' && g.pts.length > 2) {
        const poly = g.pts;
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const [x, y] of poly) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
        found = this.objectsIn(g, bx0, by0, bx1, by1, (x, y) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1 && inPoly(poly, x, y));
      } else if (mode === 'brush') found = g.found;
      if (found) this.apply(found, mode === 'brush' && g.op === 'set' ? 'set' : g.op);
      app.toolDone();
    };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    cv.addEventListener('pointerleave', () => { if (this.active && !this.drag) this.ring.hidden = true; });
    // Alt removes from the selection: keep the browser (Windows) from taking the key for its menu bar
    window.addEventListener('keydown', (e) => { if (this.active && e.key === 'Alt') e.preventDefault(); });
    // polyline lasso: Enter closes it, Esc drops it, Backspace takes the last corner back
    window.addEventListener('keydown', (e) => {
      if (!this.poly || !this.active) return;
      if (e.key === 'Enter') this.finishPoly();
      else if (e.key === 'Escape') this.cancel();
      else if (e.key === 'Backspace' || e.key === 'Delete') { this.poly.pts.pop(); if (!this.poly.pts.length) this.cancel(); else this.drawPoly(); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
  }
}

function inPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
