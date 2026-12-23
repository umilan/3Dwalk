// Paint tool: spray a colour onto a model's texture, in the 3D view and while walking / flying.
// The brush is sized on screen (px) and becomes a sphere in the scene at the depth of the surface under it, so it
// feels the same near and far. A dab paints the triangles inside that sphere: each one is rasterised in texture
// space and every texel gets the colour by its 3D distance from the brush centre. So a stroke stays where it is in
// the scene even when the texture is an atlas of scattered pieces (scans), and it crosses texture seams and
// neighbouring meshes. Holding still keeps spraying (airbrush). Undo restores the 256 px tiles a stroke touched.
import { bindBrushKeys } from './brushkeys.js';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { settings, setSetting } from './settings.js';
import { icon } from './icons.js';
import { applyLooks, effectiveLook, copySource, copyKey } from './looks.js';
import { uvOverlap, unwrapGeometry, bakeInto } from './unwrap.js';
import { ensureLayer, layerOf, layerUv } from './paintlayer.js';
import { colorPicker } from './colorpicker.js';

const TILE = 256;
const MAX_TEX = 8192;

/**
 * The mesh's BVH for painting, up to date with its shape: built anew when its points or faces were replaced (an
 * undo, a remesh), refitted when its points moved in place (sculpt, the gizmo in mesh edit) — so the brush lands on
 * the surface as it is now. Its bounding sphere is renewed with it.
 */
export function paintBvhOf(geom) {
  const pos = geom.attributes.position, idx = geom.index, u = geom.userData;
  const st = u.paintBvhState, bvh = u.paintBvh;
  const same = bvh && st && st.pos === pos && st.idx === idx && st.n === pos.count && st.ni === (idx ? idx.count : 0);
  if (same && st.v === pos.version && st.iv === (idx ? idx.version : 0)) return bvh;
  if (same && st.iv === (idx ? idx.version : 0)) bvh.refit(); // only moved
  else u.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  u.paintBvhState = { pos, idx, n: pos.count, ni: idx ? idx.count : 0, v: pos.version, iv: idx ? idx.version : 0 };
  geom.computeBoundingSphere();
  return u.paintBvh;
}

export class Painter {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.box = document.getElementById('paint-box');
    this.ring = document.getElementById('paint-ring');
    // clone: the source spot (world point + mesh) and, from the first dab after it was set, the offset to it
    this.clone = null; // { world, mesh, offset }
    this.srcMark = document.createElement('div');
    this.srcMark.id = 'paint-src'; this.srcMark.hidden = true;
    this.srcMark.innerHTML = '<span></span>';
    document.body.appendChild(this.srcMark);
    this.stroke = null;      // { id, pos, tiles: Map, last, lastDab, center }
    this.dirty = new Set();  // textures to upload
    this.picking = false;    // next press picks a colour instead of painting
    this.recent = [];
    try { this.recent = JSON.parse(localStorage.getItem('3dwalk.paintRecent') || '[]'); } catch { /* private mode */ }
    this._tmp = document.createElement('canvas'); this._tmp.width = this._tmp.height = 1;
    this.bind();
    this.alt = false; // Alt held: the next click picks
    this.setAlt = bindBrushKeys(this, 'paintSize', 2, 200);
    // messages go below the paint box (desktop: it sits where they would)
    new ResizeObserver(() => { if (!this.box.hidden) document.documentElement.style.setProperty('--toolbox-h', `${this.box.classList.contains('docked') ? 0 : this.box.offsetHeight}px`); }).observe(this.box);
  }

  get color() { return settings.paintColor || '#6aa84f'; }
  get cloning() { return settings.paintMode === 'clone'; }

  setActive(on) {
    this.active = on;
    this.box.hidden = !on;
    this.picking = false;
    if (!on) this.setAlt?.(false);
    if (!on) { this.endStroke(); this.ring.hidden = true; this.srcMark.hidden = true; }
    else this.render();
    document.body.classList.toggle('tool-paint', on);
  }

  // ---------------------------------------------------------------- UI
  render() {
    const s = settings;
    const cur = this.color.toLowerCase(), list = [cur, ...this.recent.filter((c) => c.toLowerCase() !== cur)].slice(0, 8);
    const swatches = list.map((c) => `<button class="paint-swatch${c.toLowerCase() === cur ? ' on' : ''}" data-c="${c}" style="background:${c}" title="${c}" aria-label="Use ${c}"></button>`).join('');
    const clone = this.cloning;
    this.box.innerHTML = `
      <div class="paint-row">
        <div class="segmented paint-mode" role="group" aria-label="Paint mode">
          <button class="${clone ? '' : 'active'}" data-m="spray" title="Spray a colour">Spray</button>
          <button class="${clone ? 'active' : ''}" data-m="clone" title="Clone: copy the texture from a source spot (Alt+click sets it) to where you paint — for patching">Clone</button>
        </div>
        ${clone ? `
        <span class="paint-src-state">${this.clone ? 'Source set' : 'No source yet'}</span>
        <button class="btn small paint-pick${this.picking || this.alt ? ' on' : ''}" data-p="pick" title="Set the source: click the spot to copy from (or Alt+click)">${icon('eyedropper')}<span>Set source</span></button>` : `
        <label class="paint-color" title="Colour"><input type="color" value="${this.color}" aria-label="Paint colour"></label>
        <div class="paint-swatches">${swatches}</div>
        <button class="btn small paint-pick${this.picking || this.alt ? ' on' : ''}" data-p="pick" title="Pick a colour from the model (or Alt+click)">${icon('eyedropper')}<span>Pick</span></button>`}
      </div>
      ${clone ? '' : '<div class="paint-cpwrap"><div class="paint-cp-label">Colour</div><div class="paint-cp"></div></div>'}
      <div class="paint-row paint-sliders">
        <label>Size <input type="range" data-k="paintSize" min="2" max="200" step="1" value="${s.paintSize}"><output>${s.paintSize}</output></label>
        <label>Strength <input type="range" data-k="paintStrength" min="0.02" max="1" step="0.01" value="${s.paintStrength}"><output>${Math.round(s.paintStrength * 100)}%</output></label>
        <label>Softness <input type="range" data-k="paintSoft" min="0" max="1" step="0.01" value="${s.paintSoft}"><output>${Math.round(s.paintSoft * 100)}%</output></label>
      </div>
      <div class="paint-row paint-foot">
        <span class="paint-tip">${this.tip()}</span>
        <button class="btn small" data-p="undo" title="Undo the last stroke (⌘Z)">Undo</button>
        <button class="btn small" data-p="close" title="Paint stays on the model until a reload — ⌘S saves it into the file">Done</button>
      </div>`;
    for (const b of this.box.querySelectorAll('[data-m]')) b.onclick = () => { setSetting('paintMode', b.dataset.m); this.picking = false; this.render(); this.updateRing(); };
    const col = this.box.querySelector('input[type=color]');
    if (col) {
      col.oninput = () => setSetting('paintColor', col.value);
      col.onchange = () => this.remember(col.value);
    }
    const cp = this.box.querySelector('.paint-cp'); // (in the right panel: the app's colour picker; floating: the small tile)
    if (cp) colorPicker(cp, { value: this.color, label: 'Paint colour', onInput: (h) => setSetting('paintColor', h), onChange: (h) => { setSetting('paintColor', h); this.remember(h); this.render(); } });
    for (const b of this.box.querySelectorAll('.paint-swatch')) b.onclick = () => { setSetting('paintColor', b.dataset.c); this.remember(b.dataset.c); this.render(); };
    this.box.querySelector('[data-p="pick"]').onclick = () => { this.picking = !this.picking; this.render(); };
    this.box.querySelector('[data-p="undo"]').onclick = () => this.app.undoDelete();
    this.box.querySelector('[data-p="close"]').onclick = () => this.app.setTool(null);
    for (const r of this.box.querySelectorAll('input[type=range]')) {
      r.oninput = () => {
        setSetting(r.dataset.k, +r.value);
        r.nextElementSibling.textContent = r.dataset.k === 'paintSize' ? r.value : `${Math.round(r.value * 100)}%`;
        this.updateRing();
      };
    }
  }

  tip() {
    const tap = this.app.isTouch ? 'Tap' : 'Click';
    if (this.cloning) {
      if (this.picking || this.alt || !this.clone) return `${tap} the spot to copy from${this.app.isTouch ? '' : ' (Alt+click)'}, then paint where it should go`;
      return `Paint to copy from the source (it follows the brush) · ${this.app.isTouch ? 'Set source' : 'Alt+click'} picks a new source`;
    }
    if (this.picking || this.alt) return `${tap} the model to take its colour`;
    if (!this.app.mode.orbit && this.app.input.locked) return 'Hold the mouse button to spray at the crosshair';
    if (this.app.isTouch) return `Drag on the model to spray${this.app.mode.orbit ? ' · drag off the model to turn' : ''}`;
    return `Drag on the model to spray · Alt+click picks a colour${this.app.mode.orbit ? ' · right-drag orbits' : ''}`;
  }

  remember(c) {
    this.recent = [c, ...this.recent.filter((x) => x !== c)].slice(0, 8);
    try { localStorage.setItem('3dwalk.paintRecent', JSON.stringify(this.recent)); } catch { /* private mode */ }
  }

  updateRing(x, y) {
    const r = this.ring;
    if (!this.active) { r.hidden = true; return; }
    if (x != null) { this._rx = x; this._ry = y; }
    const center = !this.app.mode.orbit && this.app.input.locked;
    const st = this.app.viewer.renderer.domElement.getBoundingClientRect();
    const px = center ? st.left + st.width / 2 : this._rx, py = center ? st.top + st.height / 2 : this._ry;
    if (px == null) { r.hidden = true; return; }
    const d = settings.paintSize * 2;
    r.hidden = false;
    r.style.width = r.style.height = `${d}px`;
    r.style.left = `${px - d / 2}px`; r.style.top = `${py - d / 2}px`;
    r.style.borderColor = this.cloning ? '#ffffff' : this.color;
    this.updateSource();
  }

  /** The clone source on screen: a crosshair where the texture is copied from (follows the brush once aligned). */
  updateSource() {
    const m = this.srcMark, c = this.clone;
    if (!this.active || !this.cloning || !c) { m.hidden = true; return; }
    let w = c.world;
    if (c.offset && this._lastWorld) w = this._lastWorld.clone().sub(c.offset);
    const cam = this.app.viewer.camera, el = this.app.viewer.renderer.domElement, r = el.getBoundingClientRect();
    const n = w.clone().project(cam);
    if (n.z > 1 || n.z < -1) { m.hidden = true; return; }
    const d = Math.max(16, settings.paintSize * 2);
    m.hidden = false;
    m.style.width = m.style.height = `${d}px`;
    m.style.left = `${r.left + (n.x + 1) / 2 * r.width - d / 2}px`;
    m.style.top = `${r.top + (1 - n.y) / 2 * r.height - d / 2}px`;
  }

  // ---------------------------------------------------------------- input
  bind() {
    const app = this.app;
    const cv = app.viewer.renderer.domElement;
    // capture phase on the canvas: a stroke that starts on the model is ours (not orbit, not look-drag)
    cv.addEventListener('pointerdown', (e) => {
      if (!this.active || this.stroke) return;
      if (e.metaKey || e.ctrlKey) return; // ⌘/Ctrl+drag: orbit the view
      if (app.spacePan) return; // Space held: the drag pans the view (like Figma's hand tool)
      const locked = e.pointerType === 'mouse' && app.input.locked;
      if (e.pointerType === 'mouse' && e.button !== 0) return; // right / middle: orbit, pan as usual
      const pos = locked ? null : { x: e.clientX, y: e.clientY };
      const hit = this.picking || e.altKey || (this.cloning && !this.clone) ? this.hitTexel(pos, this.picking || e.altKey) : this.brushHit(pos); // (a stroke: the brush's edge counts too)
      // off the model (the sky, the ground): picking a colour or a clone source needs a hit, a stroke doesn't — it
      // starts there and sprays once the brush gets onto a surface (orbit: right-drag or ⌘-drag)
      if (!hit && (this.picking || e.altKey || (this.cloning && !this.clone))) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (this.cloning) {
        if (this.picking || e.altKey || !this.clone) {
          if (!this.picking && !e.altKey && !this.clone) this.app.toast(`Source set — now paint where it should go${this.app.isTouch ? '' : ' (Alt+click sets another)'}`, '', 2000);
          this.setSource(hit); return;
        }
      } else if (this.picking || e.altKey) { this.pickColor(hit); return; }
      if (!locked) { try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ } }
      this.stroke = { id: e.pointerId, pos, tiles: new Map(), last: pos, lastDab: 0, locked, targets: new Map(), meshes: null };
      if (hit) this.dab(hit);
      this.loop();
    }, true);
    window.addEventListener('pointermove', (e) => {
      if (this.active && e.target === cv && !(e.pointerType === 'mouse' && app.input.locked)) this.updateRing(e.clientX, e.clientY);
      const s = this.stroke;
      if (!s || e.pointerId !== s.id || s.locked) return;
      const to = { x: e.clientX, y: e.clientY };
      // dabs along the path, spaced by a third of the brush
      const from = s.last, step = Math.max(2, settings.paintSize * 0.33);
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      for (let t = step; t <= dist; t += step) {
        const p = { x: from.x + (to.x - from.x) * (t / dist), y: from.y + (to.y - from.y) * (t / dist) };
        const h = this.brushHit(p);
        if (h) this.dab(h);
        s.last = p;
      }
      s.pos = to;
    }, true);
    const end = (e) => { if (this.stroke && e.pointerId === this.stroke.id) { this.endStroke(); } }; // Paint stays on until another tool (or Select) is chosen
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    cv.addEventListener('pointerleave', () => { if (!this.stroke && !app.input.locked) this.ring.hidden = true; });
  }

  /** While the button is held: keep spraying where the brush rests (airbrush), and upload changed textures. */
  loop() {
    const tick = () => {
      this.putTiles(this.stroke);
      this.flush();
      const s = this.stroke;
      if (!s) return;
      const now = performance.now();
      if (now - s.lastDab > 70) { const h = this.brushHit(s.locked ? null : s.pos); if (h) this.dab(h); }
      if (s.locked) this.updateRing();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  endStroke() {
    const s = this.stroke;
    this.stroke = null;
    this.putTiles(s);
    this.flush(true);
    if (!s || !s.tiles.size) return;
    this.remember(this.color);
    const tiles = [...s.tiles.values()];
    // undo ↔ redo: the tiles as they were before the stroke (data) and after it (cur)
    const undo = () => {
      for (const t of tiles) { t.ctx.putImageData(t.data, t.x, t.y); this.dirty.add(t.tex); }
      this.flush(true);
      this.app.toast('Paint stroke undone', '', 1000);
      this.app.renderSelection?.();
      return () => {
        for (const t of tiles) { t.ctx.putImageData(t.cur, t.x, t.y); this.dirty.add(t.tex); }
        this.flush(true);
        this.app.toast('Paint stroke redone', '', 1000);
        return undo;
      };
    };
    this.app.pushUndo({ undo });
    const sw = this._switched; this._switched = null; // (the stroke switched a Solid / Shader look to Texture: said with it)
    if (sw) this.app.toast(`${sw} can't show paint — switched to Texture · ⌘Z undoes the stroke, then the switch`, '', 3500);
    else if (!this._told) { this._told = true; this.app.toast('Painted — ⌘Z undoes a stroke · ⌘S saves the model with its paint (not kept after a reload)', '', 3500); }
    if (this.box && !this.box.hidden) this.render();
    this.app.renderSelection?.(); // (Material's Paint row)
  }

  /** Flatten (Select points): repaint these triangles with the texture found at `offset` (world, destination −
   *  source) from them — a clone stamp over a whole patch, hard-edged. Returns an undo function, or null. */
  fillPatch(mesh, faces, offset, centre, R) {
    const geom = mesh.geometry, uvA = geom.attributes.uv;
    if (!uvA) return null;
    const s = { tiles: new Map(), targets: new Map(), meshes: null };
    const sample = this.sampler(s, { mesh, offset, world: centre }, R);
    if (!sample) return null;
    const idx = geom.index, pos = geom.attributes.position, mw = mesh.matrixWorld;
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    for (const f of faces) {
      const ia = idx ? idx.getX(3 * f) : 3 * f, ib = idx ? idx.getX(3 * f + 1) : 3 * f + 1, ic = idx ? idx.getX(3 * f + 2) : 3 * f + 2;
      va.fromBufferAttribute(pos, ia).applyMatrix4(mw); vb.fromBufferAttribute(pos, ib).applyMatrix4(mw); vc.fromBufferAttribute(pos, ic).applyMatrix4(mw);
      const t = this.target(s, mesh, this.materialIndex(geom, f));
      if (t) this.rasterTri(s, t, uvA, ia, ib, ic, va, vb, vc, centre, Infinity, 1, 1, 0, 0, 0, sample);
    }
    this.putTiles(s);
    this.flush(true);
    const tiles = [...s.tiles.values()];
    if (!tiles.length) return null;
    // undo (→ redo → undo …)
    const undo = () => {
      for (const t of tiles) { t.ctx.putImageData(t.data, t.x, t.y); this.dirty.add(t.tex); }
      this.flush(true);
      return () => { for (const t of tiles) { t.ctx.putImageData(t.cur, t.x, t.y); this.dirty.add(t.tex); } this.flush(true); return undo; };
    };
    return undo;
  }

  /** Upload painted textures; big ones less often (a whole 8k texture per frame would stall). */
  flush(force) {
    const now = performance.now();
    for (const tex of this.dirty) {
      const px = tex.image.width * tex.image.height;
      const every = Math.min(250, Math.max(0, (px / (2048 * 2048)) * 16));
      if (!force && now - (tex.userData.paintUp || 0) < every) continue;
      tex.userData.paintUp = now;
      tex.userData.painted = true; // (Material: leaving Texture says the paint is hidden)
      tex.needsUpdate = true;
      this.dirty.delete(tex);
    }
  }

  // ---------------------------------------------------------------- hit → texel
  /** The texel under a screen point (null = the crosshair): { mesh, tex, ctx, px, py, texR, world, worldR, normal } or null. */
  hitTexel(pos, pick = this.picking) {
    const app = this.app;
    const hit = app.pick(pos);
    let mesh = hit?.object, mirror = null;
    if (mesh?.userData?.boolPart) { if (!this._warnedBool) { this._warnedBool = true; app.toast('A live Boolean\'s result can\'t be painted — Apply it first, or paint its objects', 'warn', 2600); } return null; }
    if (app.meshEdit && mesh !== app.meshEdit) return null; // editing one mesh: only it
    if (!mesh?.isMesh || !mesh.geometry?.attributes?.uv) { if (hit && !this._warnedUV) { this._warnedUV = true; app.toast('This object has no texture coordinates — it can\'t be painted', 'warn', 2500); } return null; }
    if (this.cloning || pick) this.prepare(mesh.userData.symPart ? mesh.userData.src : mesh); // Clone / Pick use the model's own texture: overlapping coordinates get a layout of their own first (the paint layer has its own: layerUv)
    if (mesh.userData.symPart && mesh.userData.src?.geometry) mesh.geometry = mesh.userData.src.geometry;
    // exact face + uv: ray against the mesh itself (its own BVH, built once)
    const geom = mesh.geometry;
    paintBvhOf(geom);
    const cam = app.viewer.camera, el = app.viewer.renderer.domElement, r = el.getBoundingClientRect();
    const ndc = pos ? new THREE.Vector2(((pos.x - r.left) / r.width) * 2 - 1, -((pos.y - r.top) / r.height) * 2 + 1) : new THREE.Vector2(app.viewer.centerNdcX || 0, 0);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    if (app.viewer.ortho) { rc.ray.origin.set(ndc.x, ndc.y, -1).unproject(cam); rc.ray.direction.set(0, 0, -1).transformDirection(cam.matrixWorld); }
    mesh.updateWorldMatrix(true, false);
    const inv = mesh.matrixWorld.clone().invert();
    const ray = rc.ray.clone().applyMatrix4(inv);
    const h = geom.userData.paintBvh.raycastFirst(ray, THREE.DoubleSide);
    if (!h || !h.uv) return null;
    if (mesh.userData.symPart && mesh.userData.src?.isMesh) { // a mirrored copy: paint its original (they share the texture)
      const src = mesh.userData.src;
      src.updateWorldMatrix(true, false);
      mirror = src.matrixWorld.clone().multiply(inv); // copy's world → original's world
      mesh = src;
    }
    const matIndex = this.materialIndex(geom, h.faceIndex);
    const layerHit = () => this.uvAt(geom, layerUv(geom), h); // (where the hit is on the paint layer)
    if (pick) { // Pick: the paint where there is some, else the material's colour where it has no texture
      const L = layerOf(geom);
      if (L) {
        const W = L.ctx.canvas.width, Hh = L.ctx.canvas.height, fr = (v) => v - Math.floor(v);
        const lu = layerHit(), lx = Math.min(W - 1, Math.floor(fr(lu.x) * W)), ly = Math.min(Hh - 1, Math.floor((1 - fr(lu.y)) * Hh));
        if (L.ctx.getImageData(lx, ly, 1, 1).data[3] > 127) return { mesh, ctx: L.ctx, px: lx, py: ly, world: h.point.clone().applyMatrix4(mesh.matrixWorld) };
      }
      const base = mesh.userData.origMaterial ?? mesh.material, m = Array.isArray(base) ? base[matIndex] : base;
      if (m && !m.map && m.color) return { mesh, pickHex: `#${m.color.getHexString(THREE.SRGBColorSpace)}` };
    }
    // the paint layer (paintlayer.js) — Clone and Pick work on the model's own texture
    const target = this.cloning || pick ? this.ensureCanvas(mesh, matIndex) : this.layerFor(mesh);
    if (!target) return null;
    const { tex, ctx } = target;
    const onLayer = !(this.cloning || pick), uvAttr = onLayer ? layerUv(geom) : geom.attributes.uv;
    // uv → texel (texture transform, wrapping, flipY)
    const uv = onLayer ? layerHit() : h.uv.clone();
    if (tex.matrixAutoUpdate) tex.updateMatrix();
    uv.applyMatrix3(tex.matrix);
    const wrap = (v, mode) => (mode === THREE.ClampToEdgeWrapping ? Math.min(1, Math.max(0, v)) : mode === THREE.MirroredRepeatWrapping ? (Math.floor(v) % 2 ? 1 - (v - Math.floor(v)) : v - Math.floor(v)) : v - Math.floor(v));
    const u = wrap(uv.x, tex.wrapS), v = wrap(uv.y, tex.wrapT);
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const px = u * W, py = (tex.flipY ? 1 - v : v) * H;
    // brush radius: screen px → world → texels (local texel density of this face)
    const world = h.point.clone().applyMatrix4(mesh.matrixWorld);
    let normal = hit.normal;
    if (mirror) { // the brush's size is measured where it is seen (the copy), the paint goes to the original
      const seen = h.point.clone().applyMatrix4(mirror.clone().invert().multiply(mesh.matrixWorld));
      this.brushTexels(mesh, geom, h.faceIndex, tex, W, H, seen, uvAttr);
      if (h.face) normal = h.face.normal.clone().transformDirection(mesh.matrixWorld); // (the original's face: a mirror turns the copy's winding over)
    }
    const texR = mirror ? this._worldR : this.brushTexels(mesh, geom, h.faceIndex, tex, W, H, world, uvAttr);
    return { mesh, tex, ctx, px, py, texR, world, worldR: this._worldR, normal, mirrored: !!mirror };
  }

  /** Where the brush sprays (null = the crosshair): the surface under its centre or, when that misses, the nearest
   *  surface under its circle — the dab then sits on the centre's line at that depth, so it reaches in from the edge. */
  brushHit(pos) {
    const h = this.hitTexel(pos);
    if (h || !pos || this.app.input.locked) return h;
    const r = settings.paintSize || 24, cam = this.app.viewer.camera, el = this.app.viewer.renderer.domElement, rc = el.getBoundingClientRect();
    let best = null, bd = Infinity;
    for (const f of [0.35, 0.7, 0.98]) {
      const n = f < 0.5 ? 6 : 12;
      for (let k = 0; k < n; k++) {
        const a = (k / n + (f > 0.5 ? 0.5 / n : 0)) * Math.PI * 2, q = { x: pos.x + Math.cos(a) * r * f, y: pos.y + Math.sin(a) * r * f };
        const hh = this.hitTexel(q);
        if (hh) { const d = r * f; if (d < bd) { bd = d; best = hh; } }
      }
      if (best) break; // the nearest ring that touches the surface
    }
    if (!best) return null;
    if (best.mirrored) return best; // (its point is the original's: no line to put it on)
    // on the centre's ray, at the depth of the surface found
    const ndc = new THREE.Vector2(((pos.x - rc.left) / rc.width) * 2 - 1, -((pos.y - rc.top) / rc.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, cam);
    if (this.app.viewer.ortho) { ray.ray.origin.set(ndc.x, ndc.y, -1).unproject(cam); ray.ray.direction.set(0, 0, -1).transformDirection(cam.matrixWorld); }
    const c = new THREE.Vector3();
    ray.ray.closestPointToPoint(best.world, c);
    return { ...best, world: c };
  }

  materialIndex(geom, faceIndex) {
    if (!geom.groups?.length) return 0;
    const i = faceIndex * 3;
    for (const g of geom.groups) if (i >= g.start && i < g.start + g.count) return g.materialIndex ?? 0;
    return 0;
  }

  /** The texture coordinates (attribute uvA) at a hit on geom (its point in the mesh's own space). */
  uvAt(geom, uvA, h) {
    const idx = geom.index, pos = geom.attributes.position, f = h.faceIndex;
    const I = [0, 1, 2].map((k) => (idx ? idx.getX(3 * f + k) : 3 * f + k));
    const P = I.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i)), U = I.map((i) => new THREE.Vector2().fromBufferAttribute(uvA, i));
    return THREE.Triangle.getInterpolation(h.point, P[0], P[1], P[2], U[0], U[1], U[2], new THREE.Vector2());
  }

  brushTexels(mesh, geom, faceIndex, tex, W, H, world, uvA = geom.attributes.uv) {
    const idx = geom.index, pos = geom.attributes.position;
    const ia = idx ? idx.getX(faceIndex * 3) : faceIndex * 3, ib = idx ? idx.getX(faceIndex * 3 + 1) : faceIndex * 3 + 1, ic = idx ? idx.getX(faceIndex * 3 + 2) : faceIndex * 3 + 2;
    const P = (i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    const U = (i) => new THREE.Vector2().fromBufferAttribute(uvA, i);
    const a = P(ia), b = P(ib), c = P(ic);
    const areaW = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
    const ua = U(ia), ub = U(ib), uc = U(ic);
    const rep = Math.abs(tex.repeat.x * tex.repeat.y) || 1;
    const areaT = Math.abs((ub.x - ua.x) * (uc.y - ua.y) - (uc.x - ua.x) * (ub.y - ua.y)) / 2 * W * H * rep;
    const perMeter = areaW > 1e-12 && areaT > 0 ? Math.sqrt(areaT / areaW) : W;
    // world size of the brush at that depth: offset the projected point by the brush radius in px and unproject
    const cam = this.app.viewer.camera, el = this.app.viewer.renderer.domElement;
    const n = world.clone().project(cam);
    const m = new THREE.Vector3(n.x + (2 * settings.paintSize) / el.clientWidth, n.y, n.z).unproject(cam);
    const worldR = m.distanceTo(world);
    this._worldR = worldR;
    return Math.min(2048, Math.max(0.75, worldR * perMeter));
  }

  /** A canvas copy of the material's colour map (made once and shared by everything that used that texture). */
  ensureCanvas(mesh, matIndex) {
    const app = this.app;
    const em = app._editMat?.mesh === mesh ? app._editMat : null; // mesh edit lends a normals material
    let base = mesh.userData.origMaterial ?? (em ? em.orig : mesh.material);
    const look = em ? null : effectiveLook(mesh);
    if (look?.mode === 'copy') { // a material picked from another object: paint what it shows, as its own copy
      const pm = this.pickedOwn(mesh, look);
      if (pm) base = pm;
    } else if (look && look.mode !== 'original' && this.cloning) this.showTexture(mesh, look); // (Clone copies the model's own texture: it must show)
    let mat = Array.isArray(base) ? base[matIndex] : base;
    if (!mat || !('map' in mat)) return null;
    if (!mat.map && !mat.userData.paintOwn) {
      // no texture: this object gets its own copy of the material (others that shared it stay as they are)
      const own = mat.clone();
      own.userData = { ...mat.userData, paintOwn: true };
      let nb = own;
      if (Array.isArray(base)) { nb = base.slice(); nb[matIndex] = own; }
      app.setBaseMaterial(mesh, nb);
      mat = own;
    }
    let tex = mat.map;
    if (tex?.userData.paintCtx) return { tex, ctx: tex.userData.paintCtx };
    if (tex?.userData.paintedAs) { this.swapMap(tex, tex.userData.paintedAs); return { tex: tex.userData.paintedAs, ctx: tex.userData.paintedAs.userData.paintCtx }; }
    let canvas;
    if (tex) {
      const img = tex.image;
      if (tex.isCompressedTexture || tex.isDataTexture || !img || !(img.width > 0)) {
        if (!this._warnedTex) { this._warnedTex = true; app.toast('This texture is compressed and can\'t be painted', 'warn', 2500); }
        return null;
      }
      const s = Math.min(1, MAX_TEX / Math.max(img.width, img.height));
      canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * s); canvas.height = Math.round(img.height * s);
      canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, canvas.width, canvas.height);
    } else {
      // no texture yet: start one in the material's colour (the colour then moves into the texture)
      canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1024;
      const g = canvas.getContext('2d', { willReadFrequently: true });
      g.fillStyle = `#${(mat.color || new THREE.Color(1, 1, 1)).getHexString(THREE.SRGBColorSpace)}`;
      g.fillRect(0, 0, 1024, 1024);
    }
    const nt = new THREE.CanvasTexture(canvas);
    if (tex) {
      for (const k of ['flipY', 'wrapS', 'wrapT', 'rotation', 'channel', 'anisotropy', 'magFilter', 'minFilter', 'name', 'colorSpace']) nt[k] = tex[k];
      nt.repeat.copy(tex.repeat); nt.offset.copy(tex.offset); nt.center.copy(tex.center);
      tex.userData.paintedAs = nt;
    } else {
      nt.colorSpace = THREE.SRGBColorSpace; nt.flipY = true; nt.wrapS = nt.wrapT = THREE.RepeatWrapping;
      nt.anisotropy = app.viewer.renderer.capabilities.getMaxAnisotropy();
      nt.name = `${mat.name || 'paint'}-paint`;
    }
    nt.userData.paintCtx = canvas.getContext('2d', { willReadFrequently: true }); // (painting reads and writes its pixels: kept on the CPU)
    if (tex) this.swapMap(tex, nt);
    else {
      mat.map = nt; if (mat.color) mat.color.set(0xffffff); mat.needsUpdate = true;
      const e = app.models.entryOf(mesh);
      if (e) applyLooks(e); // what it shows (an adjusted copy of its material) gets the new texture too
    }
    return { tex: nt, ctx: nt.userData.paintCtx };
  }

  /**
   * Before the first stroke on a mesh whose texture coordinates overlap (a cube from Add: every face uses the whole
   * texture): a layout of its own where nothing overlaps, with its texture copied into it (unwrap.js) and its own
   * material — it looks the same, and a stroke shows only where it was made. Not an undo step (nothing visible
   * changes); saved with the model by ⌘S, like paint.
   */
  prepare(mesh) {
    const app = this.app, geom = mesh?.geometry;
    if (!mesh?.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || !geom?.attributes?.uv || geom.userData.paintLayout) return;
    if (app.meshEdit === mesh) return; // (mesh edit holds on to its shape)
    if (uvOverlap(geom) < 0.02) return;
    const em = app._editMat?.mesh === mesh ? app._editMat : null;
    let base = mesh.userData.origMaterial ?? (em ? em.orig : mesh.material);
    const look = em ? null : effectiveLook(mesh);
    if (look?.mode === 'copy') base = this.pickedOwn(mesh, look) || base;
    const mats = [base].flat();
    const ok = (t) => t && !t.isCompressedTexture && !t.isDataTexture && t.image?.width > 0;
    if (mats.some((m) => m?.map && (m.map.channel || 0) !== 0)) return; // (a texture on other coordinates)
    let S = 1024;
    for (const m of mats) if (ok(m?.map)) S = Math.max(S, Math.min(4096, 2 ** Math.ceil(Math.log2(Math.max(m.map.image.width, m.map.image.height)))));
    const r = unwrapGeometry(geom, S);
    if (!r) return;
    r.geom.userData.paintLayout = true;
    const own = mats.map((m) => {
      if (!m) return m;
      const c = m.clone();
      c.userData = { ...m.userData, paintOwn: true };
      const t = m.map;
      if (ok(t)) {
        const cv = bakeInto(r.geom, r.oldUv, t, S), nt = new THREE.CanvasTexture(cv);
        for (const k of ['anisotropy', 'magFilter', 'minFilter', 'name', 'colorSpace']) nt[k] = t[k];
        nt.flipY = true; nt.wrapS = nt.wrapT = THREE.ClampToEdgeWrapping;
        nt.userData.paintCtx = cv.getContext('2d', { willReadFrequently: true });
        c.map = nt;
      } else if (t) c.map = null; // (a texture it can't read: its colour stays)
      return c;
    });
    const nb = Array.isArray(base) ? own : own[0];
    mesh.geometry = r.geom;
    if (look?.mode === 'copy' && mesh.userData.paintMat) mesh.userData.paintMat.m = nb;
    else app.setBaseMaterial(mesh, nb);
    const e = app.models.entryOf(mesh);
    if (e) applyLooks(e);
    app.scheduleColliderRebuild?.();
    if (!this._toldLayout) { this._toldLayout = true; app.toast('Its faces shared one texture — it got a layout of its own, so paint shows only where you spray', '', 3000); }
  }

  /**
   * A mesh that shows a material picked from another object (a 'copy' look): its own copy of that material, with
   * its own copy of the texture, made at the first stroke — so painting it doesn't paint the object it came from.
   * Kept in userData.paintMat (for that look; picking another material drops it). Not kept after a reload, like paint.
   */
  pickedOwn(mesh, look) {
    const key = copyKey(look), ud = mesh.userData;
    if (ud.paintMat?.key === key) return ud.paintMat.m;
    const src = copySource(look);
    let sm = src ? (src.userData.origMaterial ?? src.material) : null;
    if (!sm) return null;
    if (Array.isArray(sm)) sm = sm.length === (mesh.geometry.groups?.length || 0) ? sm : sm[0]; // as the look shows it
    const own = (m) => {
      const c = m.clone();
      c.userData = { ...m.userData, paintOwn: true };
      const tex = m.map, img = tex?.image;
      if (tex && !tex.isCompressedTexture && !tex.isDataTexture && img?.width > 0) {
        const s = Math.min(1, MAX_TEX / Math.max(img.width, img.height)), cv = document.createElement('canvas');
        cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, cv.width, cv.height);
        const nt = new THREE.CanvasTexture(cv);
        for (const k of ['flipY', 'wrapS', 'wrapT', 'rotation', 'channel', 'anisotropy', 'magFilter', 'minFilter', 'name', 'colorSpace']) nt[k] = tex[k];
        nt.repeat.copy(tex.repeat); nt.offset.copy(tex.offset); nt.center.copy(tex.center);
        nt.userData.paintCtx = g;
        c.map = nt;
      }
      return c;
    };
    const m = Array.isArray(sm) ? sm.map(own) : own(sm);
    ud.paintMat = { key, m };
    const e = this.app.models.entryOf(mesh);
    if (e) applyLooks(e); // it shows its own copy now
    return m;
  }

  /**
   * The mesh shows a look that can't show paint (Solid, Shader, UV grid…): it goes back to its texture (Material →
   * Texture · Original) — on the layer that set the look — so the stroke shows. One ⌘Z of its own.
   */
  showTexture(mesh, look) {
    const app = this.app;
    let holder = null;
    for (let p = mesh; p; p = p.parent) if (p.userData.look) { holder = p; break; }
    if (!holder) return;
    const before = app.matState([holder]);
    let inherited = false;
    for (let p = holder.parent; p; p = p.parent) if (p.userData.look) { inherited = p.userData.look.mode !== 'original'; break; }
    if (inherited) holder.userData.look = { mode: 'original' }; else delete holder.userData.look;
    const e = app.models.entryOf(holder);
    if (e) applyLooks(e);
    app.recordMaterial([holder], before, 'Material: Texture (to paint)');
    app.session?.saveState();
    app.renderSelection?.();
    this._switched = look.mode === 'solid' || look.mode === 'unlit' || look.mode === 'clay' ? 'A solid colour' : 'This style'; // (told when the stroke ends)
  }

  /** Every material in the models that shows `old` now shows `nt`. */
  swapMap(old, nt) {
    for (const e of this.app.models.entries) e.inner.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [o.userData.origMaterial, o.material].flat()) if (m && m.map === old) { m.map = nt; m.needsUpdate = true; }
    });
  }

  // ---------------------------------------------------------------- dab / pick
  /** One dab: every texel of every triangle within the brush sphere, weighted by its 3D distance. */
  dab(h) {
    const s = this.stroke;
    if (!s) return;
    s.lastDab = performance.now();
    const R = h.worldR, c = h.world;
    if (!(R > 0)) return;
    const col = new THREE.Color(this.color).getRGB({}, THREE.SRGBColorSpace); // (the canvas holds sRGB pixels: the colour as picked, not its linear value)
    const cr = col.r * 255, cg = col.g * 255, cb = col.b * 255;
    this._lastWorld = c.clone();
    let sample = null;
    if (this.cloning && this.clone) {
      if (!this.clone.offset) this.clone.offset = c.clone().sub(this.clone.world); // aligned: kept for the next strokes
      sample = this.sampler(s, this.clone, R);
      if (!sample) return;
    }
    const strength = settings.paintStrength, inner = Math.max(0, Math.min(0.999, 1 - settings.paintSoft));
    const nrm = h.normal ? h.normal.clone().normalize() : null;
    const sphere = new THREE.Sphere(c, R);
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    s.dab = (s.dab || 0) + 1; // (each texel takes this dab once)
    for (const mesh of this.meshesNear(s, sphere)) {
      if (sample) this.prepare(mesh); // (Clone: the model's own texture; colour goes on the paint layer, on its own coordinates)
      const geom = mesh.geometry, pos = geom.attributes.position, uvA = sample ? geom.attributes.uv : layerUv(geom);
      paintBvhOf(geom);
      const mw = mesh.matrixWorld;
      const inv = mw.clone().invert();
      const minScale = Math.min(...new THREE.Vector3().setFromMatrixScale(mw).toArray().map(Math.abs)) || 1;
      const local = new THREE.Sphere(c.clone().applyMatrix4(inv), R / minScale);
      const idx = geom.index;
      const tris = [];
      geom.userData.paintBvh.shapecast({
        intersectsBounds: (box) => box.intersectsSphere(local),
        intersectsTriangle: (tri, i) => { if (tri.intersectsSphere(local)) tris.push(i); return false; },
      });
      for (const f of tris) {
        const ia = idx ? idx.getX(3 * f) : 3 * f, ib = idx ? idx.getX(3 * f + 1) : 3 * f + 1, ic = idx ? idx.getX(3 * f + 2) : 3 * f + 2;
        va.fromBufferAttribute(pos, ia).applyMatrix4(mw); vb.fromBufferAttribute(pos, ib).applyMatrix4(mw); vc.fromBufferAttribute(pos, ic).applyMatrix4(mw);
        // only the side facing the brush (not the back of a thin wall)
        if (nrm) { fn.crossVectors(e1.subVectors(vb, va), e2.subVectors(vc, va)); if (fn.lengthSq() > 0 && fn.normalize().dot(nrm) < -0.2) continue; }
        const target = this.target(s, mesh, this.materialIndex(geom, f), !sample); // colour: the paint layer
        if (!target) continue;
        this.rasterTri(s, target, uvA, ia, ib, ic, va, vb, vc, c, R, inner, strength, cr, cg, cb, sample);
      }
    }
  }

  /** Visible model meshes with texture coordinates whose bounds touch the sphere (the list is made once per stroke). */
  meshesNear(s, sphere) {
    if (!s.meshes) {
      s.meshes = [];
      for (const e of this.app.models.entries) e.inner.traverse((o) => {
        if (!o.isMesh || o.isInstancedMesh || o.userData.lookPart || o.userData.measure || o.userData.symPlane || o.userData.boolHidden || !o.geometry?.attributes?.uv) return; // (not a mirror plane, nor a live Boolean's hidden objects)
        if (this.app.meshEdit && o !== this.app.meshEdit) return;
        for (let p = o; p; p = p.parent) if (!p.visible) return;
        paintBvhOf(o.geometry); // (its shape as it is now, and its bounds)
        o.updateWorldMatrix(true, false);
        s.meshes.push({ o, bs: o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld) });
      });
    }
    return s.meshes.filter((m) => m.bs.intersectsSphere(sphere)).map((m) => m.o);
  }

  /** The mesh's paint layer (made at its first stroke): { tex, ctx } like ensureCanvas. */
  layerFor(mesh) {
    const em = this.app._editMat?.mesh === mesh ? this.app._editMat : null;
    const L = ensureLayer(mesh.geometry, mesh.userData.origMaterial ?? (em ? em.orig : mesh.material), this.app.viewer.renderer);
    return { tex: L.tex, ctx: L.ctx };
  }

  /** The canvas a stroke paints on (cached per stroke): the mesh's paint layer, or (layer false: Clone, Flatten) its
   *  material's own texture. */
  target(s, mesh, matIndex, layer = false) {
    const key = layer ? `${mesh.id}:L` : `${mesh.id}:${matIndex}`;
    if (s.targets.has(key)) return s.targets.get(key);
    const t = layer ? this.layerFor(mesh) : this.ensureCanvas(mesh, matIndex);
    let out = null;
    if (t) {
      const tex = t.tex;
      if (tex.matrixAutoUpdate) tex.updateMatrix();
      out = { tex, layer, ctx: t.ctx, W: t.ctx.canvas.width, H: t.ctx.canvas.height, m: tex.matrix.elements, clampS: tex.wrapS === THREE.ClampToEdgeWrapping, clampT: tex.wrapT === THREE.ClampToEdgeWrapping, flipY: tex.flipY };
    }
    s.targets.set(key, out);
    return out;
  }

  /** Paint the texels of one triangle (plus a texel of bleed at its uv edges, so seams don't show). */
  rasterTri(s, t, uvA, ia, ib, ic, A, B, C, c, R, inner, strength, cr, cg, cb, sample) {
    const { W, H, m } = t;
    const tx = (i) => {
      const u0 = uvA.getX(i), v0 = uvA.getY(i);
      const u = m[0] * u0 + m[3] * v0 + m[6], v = m[1] * u0 + m[4] * v0 + m[7];
      return [u * W, (t.flipY ? 1 - v : v) * H];
    };
    const [x0, y0] = tx(ia), [x1, y1] = tx(ib), [x2, y2] = tx(ic);
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (!(Math.abs(area) > 1e-9) || !isFinite(area)) return;
    let bx0 = Math.floor(Math.min(x0, x1, x2) - 1), bx1 = Math.ceil(Math.max(x0, x1, x2) + 1);
    let by0 = Math.floor(Math.min(y0, y1, y2) - 1), by1 = Math.ceil(Math.max(y0, y1, y2) + 1);
    if (isFinite(R)) { // only the texels the brush can reach: its sphere's centre on the triangle ± its radius in texels
      const ex = B.x - A.x, ey = B.y - A.y, ez = B.z - A.z, fx = C.x - A.x, fy = C.y - A.y, fz = C.z - A.z;
      const t1x = x1 - x0, t1y = y1 - y0, t2x = x2 - x0, t2y = y2 - y0, det = t1x * t2y - t2x * t1y;
      if (Math.abs(det) > 1e-12) {
        // texel → world (3×2): W = E · T⁻¹; its smallest stretch says how many texels a metre can be at most
        const i00 = t2y / det, i01 = -t2x / det, i10 = -t1y / det, i11 = t1x / det;
        const wx0 = ex * i00 + fx * i10, wy0 = ey * i00 + fy * i10, wz0 = ez * i00 + fz * i10;
        const wx1 = ex * i01 + fx * i11, wy1 = ey * i01 + fy * i11, wz1 = ez * i01 + fz * i11;
        const g00 = wx0 * wx0 + wy0 * wy0 + wz0 * wz0, g11 = wx1 * wx1 + wy1 * wy1 + wz1 * wz1, g01 = wx0 * wx1 + wy0 * wy1 + wz0 * wz1;
        const tr = (g00 + g11) / 2, lmin = tr - Math.sqrt(Math.max(0, tr * tr - (g00 * g11 - g01 * g01)));
        if (lmin > 1e-18) {
          const rT = R / Math.sqrt(lmin) + 2;
          // the sphere's centre in the triangle's (unclamped) barycentrics → texels
          const qx = c.x - A.x, qy = c.y - A.y, qz = c.z - A.z;
          const d00 = ex * ex + ey * ey + ez * ez, d01 = ex * fx + ey * fy + ez * fz, d11 = fx * fx + fy * fy + fz * fz;
          const d20 = qx * ex + qy * ey + qz * ez, d21 = qx * fx + qy * fy + qz * fz, den = d00 * d11 - d01 * d01;
          if (Math.abs(den) > 1e-24) {
            const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
            const pcx = x0 + v * t1x + w * t2x, pcy = y0 + v * t1y + w * t2y;
            bx0 = Math.max(bx0, Math.floor(pcx - rT)); bx1 = Math.min(bx1, Math.ceil(pcx + rT));
            by0 = Math.max(by0, Math.floor(pcy - rT)); by1 = Math.min(by1, Math.ceil(pcy + rT));
            if (bx1 < bx0 || by1 < by0) return;
          }
        }
      }
    }
    if ((bx1 - bx0) * (by1 - by0) > 4096 * 4096) return; // a huge triangle in texture space: skip rather than stall
    // edge lengths in texels: barycentric → distance from that edge, for the bleed
    const l0 = Math.hypot(x2 - x1, y2 - y1), l1 = Math.hypot(x0 - x2, y0 - y2), l2 = Math.hypot(x1 - x0, y1 - y0);
    const bleed = 1.0;
    const R2 = R * R, dab = s.dab || 0;
    let tile = null;
    // clone: map a barycentric grid of points (~4 texels apart) to the source. A grid cell whose corners land in one
    // piece of the source texture is interpolated per texel; a cell across a uv seam looks each texel up.
    let n = 0, grid = null, cellOk = null;
    if (sample) {
      const maxE = Math.max(l0, l1, l2);
      n = Math.max(1, Math.min(16, Math.ceil(maxE / 8)));
      const lim = 2 * maxE / n + 3;
      grid = new Array((n + 1) * (n + 1));
      for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
        const u = i / n, v = j / n, w = 1 - u - v;
        grid[i * (n + 1) + j] = sample.uvAt(u * A.x + v * B.x + w * C.x, u * A.y + v * B.y + w * C.y, u * A.z + v * B.z + w * C.z);
      }
      const ok = (p, q, r) => p && q && r && p.t === q.t && q.t === r.t
        && Math.abs(p.x - q.x) + Math.abs(p.y - q.y) < lim && Math.abs(q.x - r.x) + Math.abs(q.y - r.y) < lim && Math.abs(p.x - r.x) + Math.abs(p.y - r.y) < lim;
      cellOk = new Int8Array(2 * n * n); // per cell: 1 = interpolate, 0 = look up
      for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
        const g = (ii, jj) => grid[ii * (n + 1) + jj];
        cellOk[2 * (i * n + j)] = ok(g(i, j), g(i + 1, j), g(i, j + 1)) ? 1 : 0;
        if (i + j + 2 <= n) cellOk[2 * (i * n + j) + 1] = ok(g(i + 1, j + 1), g(i + 1, j), g(i, j + 1)) ? 1 : 0;
      }
    }
    const srcAt = (w0, w1, wx, wy, wz) => {
      let fi = Math.min(n, Math.max(0, w0 * n)), fj = Math.min(n - fi, Math.max(0, w1 * n));
      let i = Math.min(n - 1, Math.floor(fi)), j = Math.min(n - 1 - i, Math.floor(fj));
      let a = fi - i, b = fj - j;
      let P, Q, R3, k, wa, wb, wc;
      if (a + b <= 1 || i + j + 2 > n) { k = 2 * (i * n + j); P = grid[i * (n + 1) + j]; Q = grid[(i + 1) * (n + 1) + j]; R3 = grid[i * (n + 1) + j + 1]; wb = a; wc = b; wa = 1 - a - b; }
      else { k = 2 * (i * n + j) + 1; P = grid[(i + 1) * (n + 1) + j + 1]; Q = grid[(i + 1) * (n + 1) + j]; R3 = grid[i * (n + 1) + j + 1]; wa = a + b - 1; wb = 1 - b; wc = 1 - a; }
      if (!cellOk[k]) return sample.at(wx, wy, wz);
      return sample.read(P.t, wa * P.x + wb * Q.x + wc * R3.x, wa * P.y + wb * Q.y + wc * R3.y);
    };
    for (let py = by0; py <= by1; py++) {
      const cy = py + 0.5;
      for (let px = bx0; px <= bx1; px++) {
        const cx = px + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) / area;
        const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) / area;
        const w2 = 1 - w0 - w1;
        // inside, or within a texel of an edge
        if (w0 * Math.abs(area) / (l0 || 1) < -bleed || w1 * Math.abs(area) / (l1 || 1) < -bleed || w2 * Math.abs(area) / (l2 || 1) < -bleed) continue;
        const qx = w0 * A.x + w1 * B.x + w2 * C.x - c.x, qy = w0 * A.y + w1 * B.y + w2 * C.y - c.y, qz = w0 * A.z + w1 * B.z + w2 * C.z - c.z;
        const d2 = qx * qx + qy * qy + qz * qz;
        if (d2 >= R2) continue;
        const d = Math.sqrt(d2) / R;
        const a = strength * (d <= inner ? 1 : 1 - (d - inner) / (1 - inner));
        if (a <= 0) continue;
        // wrap into the texture
        let X = px, Y = py;
        if (X < 0 || X >= W) { if (t.clampS) continue; X = ((X % W) + W) % W; }
        if (Y < 0 || Y >= H) { if (t.clampT) continue; Y = ((Y % H) + H) % H; }
        if (sample) { // clone: the colour of the matching point at the source (as it was before this stroke)
          const sc = srcAt(w0, w1, qx + c.x, qy + c.y, qz + c.z);
          if (!sc) continue;
          cr = sc[0]; cg = sc[1]; cb = sc[2];
        }
        if (!tile || X < tile.x || Y < tile.y || X >= tile.x + tile.w || Y >= tile.y + tile.h) tile = this.tile(s, t, X, Y);
        const ti = (Y - tile.y) * tile.w + (X - tile.x), o = ti * 4, D = tile.cur.data;
        if (dab) { const st = (tile.stamp ||= new Int32Array(tile.w * tile.h)); if (st[ti] === dab) continue; st[ti] = dab; } // (a texel once per dab: where two triangles meet, both reach it)
        if (t.layer) { // the paint layer is see-through: the colour goes over what is there ("over", straight alpha)
          const A0 = D[o + 3] / 255, A = a + A0 * (1 - a), k = A > 0 ? A0 * (1 - a) / A : 0, j = A > 0 ? a / A : 0;
          D[o] = cr * j + D[o] * k; D[o + 1] = cg * j + D[o + 1] * k; D[o + 2] = cb * j + D[o + 2] * k; D[o + 3] = A * 255;
        } else {
          D[o] += (cr - D[o]) * a; D[o + 1] += (cg - D[o + 1]) * a; D[o + 2] += (cb - D[o + 2]) * a;
          if (D[o + 3] < 255) D[o + 3] += (255 - D[o + 3]) * a;
        }
        tile.dirty = true;
      }
    }
  }

  /** The 256 px tile holding a texel: its pixels while painting, and a copy of how it was (for undo). */
  tile(s, t, X, Y) {
    const tx = Math.floor(X / TILE), ty = Math.floor(Y / TILE);
    const key = `${t.tex.uuid}:${tx}:${ty}`;
    let tl = s.tiles.get(key);
    if (tl) return tl;
    const x = tx * TILE, y = ty * TILE, w = Math.min(TILE, t.W - x), h = Math.min(TILE, t.H - y);
    const cur = t.ctx.getImageData(x, y, w, h);
    tl = { tex: t.tex, ctx: t.ctx, x, y, w, h, cur, data: new ImageData(new Uint8ClampedArray(cur.data), w, h), dirty: false };
    s.tiles.set(key, tl);
    return tl;
  }

  /** Painted tiles back into their canvases. */
  putTiles(s) {
    if (!s) return;
    for (const tl of s.tiles.values()) if (tl.dirty) { tl.ctx.putImageData(tl.cur, tl.x, tl.y); tl.dirty = false; this.dirty.add(tl.tex); }
  }

  /** Clone: the spot to copy from. The offset to the brush is fixed at the next dab (aligned, like Photoshop). */
  setSource(h) {
    this.clone = { world: h.world.clone(), mesh: h.mesh, offset: null };
    this.picking = false;
    this.render();
    this.updateSource();
  }

  /** Clone: (x, y, z) in the scene → the colour at the matching point of the source (before this stroke), or null. */
  sampler(s, clone, R) {
    const mesh = clone.mesh;
    if (!mesh.parent) { this.clone = null; this.render(); return null; }
    const geom = mesh.geometry, pos = geom.attributes.position, uvA = geom.attributes.uv, idx = geom.index;
    if (!uvA) return null;
    paintBvhOf(geom);
    const bvh = geom.userData.paintBvh;
    mesh.updateWorldMatrix(true, false);
    const inv = mesh.matrixWorld.clone().invert();
    const scale = mesh.matrixWorld.getMaxScaleOnAxis() || 1;
    const maxD = (R * 1.5) / scale; // the source surface must be near the copied position (else: skip the texel)
    const off = clone.offset;
    const p = new THREE.Vector3(), hit = { point: new THREE.Vector3() }, tri = new THREE.Triangle(), bc = new THREE.Vector3();
    // the last face found: neighbouring texels nearly always map onto it, so it is tried before the bvh
    const pl = new THREE.Plane(), pp = new THREE.Vector3();
    let lf = -1, lt = null, lDist = 0, lExact = true;
    /** (x, y, z) → { t, x, y }: the source texture and texel position (not wrapped), or null. */
    const uvAt = (x, y, z) => {
      p.set(x - off.x, y - off.y, z - off.z).applyMatrix4(inv);
      let f = -1;
      if (lf >= 0) {
        const d = pl.distanceToPoint(p);
        if (Math.abs(d) <= lDist + 0.02 * maxD) {
          pp.copy(p).addScaledVector(pl.normal, -d);
          if (tri.getBarycoord(pp, bc) && bc.x >= -1e-4 && bc.y >= -1e-4 && bc.z >= -1e-4) { f = lf; lExact = true; }
        }
      }
      if (f < 0) {
        const r = bvh.closestPointToPoint(p, hit, 0, maxD);
        if (!r || !(r.distance <= maxD)) return null;
        f = r.faceIndex;
        const ia = idx ? idx.getX(3 * f) : 3 * f, ib = idx ? idx.getX(3 * f + 1) : 3 * f + 1, ic = idx ? idx.getX(3 * f + 2) : 3 * f + 2;
        tri.a.fromBufferAttribute(pos, ia); tri.b.fromBufferAttribute(pos, ib); tri.c.fromBufferAttribute(pos, ic);
        if (!tri.getBarycoord(r.point, bc)) { lf = -1; return null; }
        tri.getPlane(pl);
        // exact: the point lies over the triangle (not past an edge of the mesh, clamped onto it)
        const pd = pl.distanceToPoint(p);
        lExact = r.distance * r.distance - pd * pd <= (0.003 * maxD) ** 2;
        lf = f; lDist = r.distance; lt = this.target(s, mesh, this.materialIndex(geom, f));
      }
      const t = lt;
      if (!t) return null;
      const ia = idx ? idx.getX(3 * f) : 3 * f, ib = idx ? idx.getX(3 * f + 1) : 3 * f + 1, ic = idx ? idx.getX(3 * f + 2) : 3 * f + 2;
      const u0 = uvA.getX(ia) * bc.x + uvA.getX(ib) * bc.y + uvA.getX(ic) * bc.z;
      const v0 = uvA.getY(ia) * bc.x + uvA.getY(ib) * bc.y + uvA.getY(ic) * bc.z;
      const m = t.m;
      const u = m[0] * u0 + m[3] * v0 + m[6], v = m[1] * u0 + m[4] * v0 + m[7];
      return { t, x: u * t.W, y: (t.flipY ? 1 - v : v) * t.H };
    };
    /** The colour of a source texel as it was before this stroke. */
    let tl = null;
    const read = (t, fx, fy) => {
      let X = Math.floor(fx), Y = Math.floor(fy);
      if (X < 0 || X >= t.W) { if (t.clampS) X = Math.min(t.W - 1, Math.max(0, X)); else X = ((X % t.W) + t.W) % t.W; }
      if (Y < 0 || Y >= t.H) { if (t.clampT) Y = Math.min(t.H - 1, Math.max(0, Y)); else Y = ((Y % t.H) + t.H) % t.H; }
      if (!tl || tl.tex !== t.tex || X < tl.x || Y < tl.y || X >= tl.x + tl.w || Y >= tl.y + tl.h) tl = this.tile(s, t, X, Y);
      const o = ((Y - tl.y) * tl.w + (X - tl.x)) * 4, D = tl.data.data;
      return [D[o], D[o + 1], D[o + 2]];
    };
    const at = (x, y, z) => { const q = uvAt(x, y, z); return q ? read(q.t, q.x, q.y) : null; };
    return { uvAt, read, at, face: () => lf, exact: () => lExact }; // the last lookup: its triangle, and whether it lay over it
  }

  pickColor(h) {
    let hex = h.pickHex;
    if (!hex) {
      const d = h.ctx.getImageData(Math.min(h.ctx.canvas.width - 1, Math.floor(h.px)), Math.min(h.ctx.canvas.height - 1, Math.floor(h.py)), 1, 1).data;
      hex = `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }
    setSetting('paintColor', hex);
    this.remember(hex);
    this.picking = false;
    this.render(); this.updateRing();
    this.app.toast(`Colour ${hex}`, '', 1000);
  }
}
