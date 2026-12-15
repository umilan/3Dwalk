// Paint tool: spray a colour onto a model's texture, in the 3D view and while walking / flying.
// The brush is sized on screen (px) and converted to texels with the local texel density of the face under it,
// so it feels the same near and far. Dabs are soft discs (radial gradient) drawn into a canvas copy of the texture;
// holding still keeps spraying (airbrush). Undo restores the 256 px tiles a stroke touched.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { settings, setSetting } from './settings.js';
import { icon } from './icons.js';

const TILE = 256;
const MAX_TEX = 8192;

export class Painter {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.box = document.getElementById('paint-box');
    this.ring = document.getElementById('paint-ring');
    this.stroke = null;      // { id, pos, tiles: Map, last, lastDab, center }
    this.dirty = new Set();  // textures to upload
    this.picking = false;    // next press picks a colour instead of painting
    this.recent = [];
    try { this.recent = JSON.parse(localStorage.getItem('3dwalk.paintRecent') || '[]'); } catch { /* private mode */ }
    this._tmp = document.createElement('canvas'); this._tmp.width = this._tmp.height = 1;
    this.bind();
    // messages go below the paint box (desktop: it sits where they would)
    new ResizeObserver(() => { if (!this.box.hidden) document.documentElement.style.setProperty('--toolbox-h', `${this.box.offsetHeight}px`); }).observe(this.box);
  }

  get color() { return settings.paintColor || '#6aa84f'; }

  setActive(on) {
    this.active = on;
    this.box.hidden = !on;
    this.picking = false;
    if (!on) { this.endStroke(); this.ring.hidden = true; }
    else this.render();
    document.body.classList.toggle('tool-paint', on);
  }

  // ---------------------------------------------------------------- UI
  render() {
    const s = settings;
    const swatches = this.recent.map((c) => `<button class="paint-swatch" data-c="${c}" style="background:${c}" title="${c}" aria-label="Use ${c}"></button>`).join('');
    this.box.innerHTML = `
      <div class="paint-row">
        <label class="paint-color" title="Colour"><input type="color" value="${this.color}" aria-label="Paint colour"></label>
        <div class="paint-swatches">${swatches}</div>
        <button class="btn small paint-pick${this.picking ? ' on' : ''}" data-p="pick" title="Pick a colour from the model (or Alt+click)">${icon('eyedropper')}<span>Pick</span></button>
      </div>
      <div class="paint-row paint-sliders">
        <label>Size <input type="range" data-k="paintSize" min="2" max="200" step="1" value="${s.paintSize}"><output>${s.paintSize}</output></label>
        <label>Strength <input type="range" data-k="paintStrength" min="0.02" max="1" step="0.01" value="${s.paintStrength}"><output>${Math.round(s.paintStrength * 100)}%</output></label>
        <label>Softness <input type="range" data-k="paintSoft" min="0" max="1" step="0.01" value="${s.paintSoft}"><output>${Math.round(s.paintSoft * 100)}%</output></label>
      </div>
      <div class="paint-row">
        <span class="paint-tip">${this.tip()}</span>
        <button class="btn small" data-p="undo" title="Undo the last stroke (⌘Z)">Undo</button>
        <button class="btn small" data-p="close" title="Paint stays on the model until a reload — ⌘S saves it into the file">Done</button>
      </div>`;
    const col = this.box.querySelector('input[type=color]');
    col.oninput = () => setSetting('paintColor', col.value);
    col.onchange = () => this.remember(col.value);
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
    if (this.picking) return `${this.app.isTouch ? 'Tap' : 'Click'} the model to take its colour`;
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
    r.style.borderColor = this.color;
  }

  // ---------------------------------------------------------------- input
  bind() {
    const app = this.app;
    const cv = app.viewer.renderer.domElement;
    // capture phase on the canvas: a stroke that starts on the model is ours (not orbit, not look-drag)
    cv.addEventListener('pointerdown', (e) => {
      if (!this.active || this.stroke) return;
      const locked = e.pointerType === 'mouse' && app.input.locked;
      if (e.pointerType === 'mouse' && e.button !== 0) return; // right / middle: orbit, pan as usual
      const pos = locked ? null : { x: e.clientX, y: e.clientY };
      const hit = this.hitTexel(pos);
      if (!hit) return; // the sky / no texture: let the view orbit or look
      e.preventDefault(); e.stopImmediatePropagation();
      if (this.picking || e.altKey) { this.pickColor(hit); return; }
      if (!locked) { try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ } }
      this.stroke = { id: e.pointerId, pos, tiles: new Map(), last: pos, lastDab: 0, locked };
      this.dab(hit);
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
        const h = this.hitTexel(p);
        if (h) this.dab(h);
        s.last = p;
      }
      s.pos = to;
    }, true);
    const end = (e) => { if (this.stroke && e.pointerId === this.stroke.id) this.endStroke(); };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    cv.addEventListener('pointerleave', () => { if (!this.stroke && !app.input.locked) this.ring.hidden = true; });
  }

  /** While the button is held: keep spraying where the brush rests (airbrush), and upload changed textures. */
  loop() {
    const tick = () => {
      this.flush();
      const s = this.stroke;
      if (!s) return;
      const now = performance.now();
      if (now - s.lastDab > 70) { const h = this.hitTexel(s.locked ? null : s.pos); if (h) this.dab(h); }
      if (s.locked) this.updateRing();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  endStroke() {
    const s = this.stroke;
    this.stroke = null;
    this.flush(true);
    if (!s || !s.tiles.size) return;
    this.remember(this.color);
    const tiles = [...s.tiles.values()];
    const undo = () => {
      for (const t of tiles) { t.ctx.putImageData(t.data, t.x, t.y); this.dirty.add(t.tex); }
      this.flush(true);
      this.app.toast('Paint stroke undone', '', 1000);
    };
    (this.app.undoStack ||= []).push({ undo });
    if (this.app.undoStack.length > 50) this.app.undoStack.shift();
    if (!this._told) { this._told = true; this.app.toast('Painted — ⌘Z undoes a stroke · ⌘S saves the model with its paint (not kept after a reload)', '', 3500); }
    if (this.box && !this.box.hidden) this.render();
  }

  /** Upload painted textures; big ones less often (a whole 8k texture per frame would stall). */
  flush(force) {
    const now = performance.now();
    for (const tex of this.dirty) {
      const px = tex.image.width * tex.image.height;
      const every = Math.min(250, Math.max(0, (px / (2048 * 2048)) * 16));
      if (!force && now - (tex.userData.paintUp || 0) < every) continue;
      tex.userData.paintUp = now;
      tex.needsUpdate = true;
      this.dirty.delete(tex);
    }
  }

  // ---------------------------------------------------------------- hit → texel
  /** The texel under a screen point (null = the crosshair): { mesh, material, uv, px, py, tex, ctx, texR } or null. */
  hitTexel(pos) {
    const app = this.app;
    const hit = app.pick(pos);
    const mesh = hit?.object;
    if (!mesh?.isMesh || !mesh.geometry?.attributes?.uv) { if (hit && !this._warnedUV) { this._warnedUV = true; app.toast('This object has no texture coordinates — it can\'t be painted', 'warn', 2500); } return null; }
    // exact face + uv: ray against the mesh itself (its own BVH, built once)
    const geom = mesh.geometry;
    if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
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
    const matIndex = this.materialIndex(geom, h.faceIndex);
    const target = this.ensureCanvas(mesh, matIndex);
    if (!target) return null;
    const { tex, ctx } = target;
    // uv → texel (texture transform, wrapping, flipY)
    const uv = h.uv.clone();
    if (tex.matrixAutoUpdate) tex.updateMatrix();
    uv.applyMatrix3(tex.matrix);
    const wrap = (v, mode) => (mode === THREE.ClampToEdgeWrapping ? Math.min(1, Math.max(0, v)) : mode === THREE.MirroredRepeatWrapping ? (Math.floor(v) % 2 ? 1 - (v - Math.floor(v)) : v - Math.floor(v)) : v - Math.floor(v));
    const u = wrap(uv.x, tex.wrapS), v = wrap(uv.y, tex.wrapT);
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const px = u * W, py = (tex.flipY ? 1 - v : v) * H;
    // brush radius: screen px → world → texels (local texel density of this face)
    const world = h.point.clone().applyMatrix4(mesh.matrixWorld);
    const texR = this.brushTexels(mesh, geom, h.faceIndex, tex, W, H, world);
    return { mesh, tex, ctx, px, py, texR, world };
  }

  materialIndex(geom, faceIndex) {
    if (!geom.groups?.length) return 0;
    const i = faceIndex * 3;
    for (const g of geom.groups) if (i >= g.start && i < g.start + g.count) return g.materialIndex ?? 0;
    return 0;
  }

  brushTexels(mesh, geom, faceIndex, tex, W, H, world) {
    const idx = geom.index, pos = geom.attributes.position, uvA = geom.attributes.uv;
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
    return Math.min(2048, Math.max(0.75, worldR * perMeter));
  }

  /** A canvas copy of the material's colour map (made once and shared by everything that used that texture). */
  ensureCanvas(mesh, matIndex) {
    const app = this.app;
    const base = mesh.userData.origMaterial ?? mesh.material;
    let mat = Array.isArray(base) ? base[matIndex] : base;
    if (!mat || !('map' in mat)) return null;
    if (!mat.map && !mat.userData.paintOwn) {
      // no texture: this object gets its own copy of the material (others that shared it stay as they are)
      const own = mat.clone();
      own.userData = { ...mat.userData, paintOwn: true };
      const showsBase = mesh.material === base;
      let nb = own;
      if (Array.isArray(base)) { nb = base.slice(); nb[matIndex] = own; }
      if ('origMaterial' in mesh.userData) mesh.userData.origMaterial = nb;
      if (showsBase || !('origMaterial' in mesh.userData)) mesh.material = nb;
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
      canvas.getContext('2d', { willReadFrequently: false }).drawImage(img, 0, 0, canvas.width, canvas.height);
    } else {
      // no texture yet: start one in the material's colour (the colour then moves into the texture)
      canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1024;
      const g = canvas.getContext('2d');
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
    nt.userData.paintCtx = canvas.getContext('2d');
    if (tex) this.swapMap(tex, nt);
    else {
      mat.map = nt; if (mat.color) mat.color.set(0xffffff); mat.needsUpdate = true;
    }
    return { tex: nt, ctx: nt.userData.paintCtx };
  }

  /** Every material in the models that shows `old` now shows `nt`. */
  swapMap(old, nt) {
    for (const e of this.app.models.entries) e.inner.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [o.userData.origMaterial, o.material].flat()) if (m && m.map === old) { m.map = nt; m.needsUpdate = true; }
    });
  }

  // ---------------------------------------------------------------- dab / pick
  dab(h) {
    const s = this.stroke;
    const { ctx, tex, px, py, texR } = h;
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const offs = [[0, 0]];
    // repeating textures: a dab over the edge continues on the other side
    if (tex.wrapS !== THREE.ClampToEdgeWrapping) { if (px - texR < 0) offs.push([W, 0]); if (px + texR > W) offs.push([-W, 0]); }
    if (tex.wrapT !== THREE.ClampToEdgeWrapping) { if (py - texR < 0) offs.push([0, H]); if (py + texR > H) offs.push([0, -H]); }
    const soft = settings.paintSoft, col = new THREE.Color(this.color);
    const rgb = `${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)}`;
    for (const [ox, oy] of offs) {
      const x = px + ox, y = py + oy;
      if (s) this.saveTiles(s, tex, ctx, x - texR, y - texR, x + texR, y + texR);
      const g = ctx.createRadialGradient(x, y, 0, x, y, texR);
      g.addColorStop(0, `rgba(${rgb},1)`);
      g.addColorStop(Math.max(0, Math.min(0.99, 1 - soft)), `rgba(${rgb},1)`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.save();
      ctx.globalAlpha = settings.paintStrength;
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, texR, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    if (s) s.lastDab = performance.now();
    this.dirty.add(tex);
  }

  saveTiles(s, tex, ctx, x0, y0, x1, y1) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const tx0 = Math.max(0, Math.floor(x0 / TILE)), ty0 = Math.max(0, Math.floor(y0 / TILE));
    const tx1 = Math.min(Math.ceil(W / TILE) - 1, Math.floor(x1 / TILE)), ty1 = Math.min(Math.ceil(H / TILE) - 1, Math.floor(y1 / TILE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const key = `${tex.uuid}:${tx}:${ty}`;
      if (s.tiles.has(key)) continue;
      const x = tx * TILE, y = ty * TILE, w = Math.min(TILE, W - x), h = Math.min(TILE, H - y);
      s.tiles.set(key, { tex, ctx, x, y, data: ctx.getImageData(x, y, w, h) });
    }
  }

  pickColor(h) {
    const d = h.ctx.getImageData(Math.min(h.ctx.canvas.width - 1, Math.floor(h.px)), Math.min(h.ctx.canvas.height - 1, Math.floor(h.py)), 1, 1).data;
    const hex = `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    setSetting('paintColor', hex);
    this.remember(hex);
    this.picking = false;
    this.render(); this.updateRing();
    this.app.toast(`Colour ${hex}`, '', 1000);
  }
}
