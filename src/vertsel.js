// Select points (mesh edit): pick vertices of the edited mesh with a marquee, a lasso or a brush, then delete them
// or weld them together (from "close ones merge" up to "all into one point").
//
// Vertices are handled by position: a scan splits every vertex on a texture seam into copies, and they move and
// go together. By default only points you can see are picked (a ray from the eye must reach them); "Through" also
// picks the hidden ones. Edits rewrite the same index buffer (like Simplify) and go onto the ⌘Z stack.
import { polyTip, isDoubleClick } from './polytip.js';
import { quadInfo, quadOfTriangle, isDiagonal } from './primitives.js';
import * as THREE from 'three';
import { fatLines, setFatSegments } from './fatlines.js';
import { followBehind } from './behind.js';
import { MeshBVH } from 'three-mesh-bvh';
import { settings, setSetting } from './settings.js';
import { icon } from './icons.js';
import { bindBrushKeys } from './brushkeys.js';
import { SCULPT_MODES, sculptRing } from './sculpt.js';
import { geometryEdited, fmtLen } from './simplify.js';
import { flatten, autoMark, flattenLive, reflatten } from './flatten.js';
import { extrude, bevel, MESH_OPS, growOnce } from './meshops.js';
import { growLive, regrow } from './grow.js';
import { sliderRow, lenRange, bindLive, liveRedo } from './liveslider.js';
import { symHtml, bindSym, withTwins, toggleSym } from './meshsym.js';
import { formatLen } from './scale.js';
import { fillHoles, holeOutline } from './holes.js';
import { capHoles } from './caps.js';
import { loopButton, loopHtml, bindLoop } from './loopsel.js';
import { bridgeHtml, bindBridge, makeBridge } from './bridge.js';
import { areaSelect, visTest } from './areasel.js';
import { applyElems, invertElems, faceMask, edgeTest, elemSnapshot, elemRestore, elemSame, elemDeleteTest } from './elemsel.js';

/** A square dot with a black border (drawn white: the material's colour fills it). */
function squareDot() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#1b1f26'; g.fillRect(2, 2, 28, 28);
  g.fillStyle = '#ffffff'; g.fillRect(8, 8, 16, 16);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const cache = new WeakMap(); // geometry → welded points (see data)

export class VertexSelect {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.alt = false;
    this.box = document.getElementById('vsel-box');
    this.ring = document.getElementById('vsel-ring');
    this.rect = document.getElementById('vsel-rect');
    this.lasso = document.getElementById('vsel-lasso');
    this.mesh = null;   // the mesh the selection belongs to
    this.sel = null;    // Uint8Array per welded point
    this.count = 0;
    this.selType = null; // what a click takes: 'point' | 'edge' | 'face', or null (any — the first pick decides)
    this.drag = null;
    this.lastWeld = null; // { entry, verts } — moving the slider right after Weld redoes it
    // selected points: square yellow dots with a black border (like the ends of a dimension line, but square)
    this.points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffd84d, size: 10, sizeAttenuation: false, depthTest: false, transparent: true, map: squareDot(), alphaTest: 0.3 }));
    this.points.matrixAutoUpdate = false; this.points.matrixWorldAutoUpdate = false;
    this.points.renderOrder = 3; this.points.raycast = () => {}; this.points.visible = false;
    app.viewer.helpers.add(this.points);
    // the selection's edges (both ends selected) and faces (all three corners) light up too
    this.selFaces = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.selEdges = fatLines(0xffd84d, 3); // thick, over a thin black outline
    this.selEdgesBg = fatLines(0x000000, 4.5);
    for (const o of [this.selFaces, this.selEdges, this.selEdgesBg]) {
      o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; o.raycast = () => {}; o.visible = false; o.frustumCulled = false;
      app.viewer.helpers.add(o);
    }
    this.selFaces.renderOrder = 2; this.selEdgesBg.renderOrder = 3; this.selEdges.renderOrder = 3.5; this.points.renderOrder = 4;
    // the outline of holes an edit left
    this.holes = null;
    this.holeLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff4d4d, depthTest: false, transparent: true }));
    this.holeLines.matrixAutoUpdate = false; this.holeLines.matrixWorldAutoUpdate = false;
    this.holeLines.renderOrder = 4; this.holeLines.raycast = () => {}; this.holeLines.visible = false;
    followBehind(this.holeLines);
    app.viewer.helpers.add(this.holeLines);
    // the point a click would take (Select in mesh edit, or the Select points marquee / lasso): a ringed dot
    this.hover = null;
    this.hoverDot = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
      new THREE.ShaderMaterial({
        uniforms: { color: { value: new THREE.Color(0x4da3ff) }, size: { value: 14 * (window.devicePixelRatio || 1) } },
        vertexShader: 'uniform float size; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size; }',
        fragmentShader: `uniform vec3 color; void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          gl_FragColor = r > 0.62 ? vec4(1.0) : vec4(color, 1.0); // a coloured dot in a white ring
        }`,
        depthTest: false, transparent: true,
      }));
    Object.assign(this.hoverDot, { renderOrder: 5, visible: false, frustumCulled: false });
    this.hoverDot.matrixAutoUpdate = false; this.hoverDot.matrixWorldAutoUpdate = false; this.hoverDot.raycast = () => {};
    app.viewer.helpers.add(this.hoverDot);
    // …or the edge / face a click would take: a band along the edge, a tinted triangle
    const hovMat = () => new THREE.MeshBasicMaterial({ color: 0x4da3ff, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.hoverEdge = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(18).fill(0), 3)), hovMat());
    this.hoverFace = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(18).fill(0), 3)), hovMat()); // a triangle, or a quad as two
    this.hoverFace.material.opacity = 0.35;
    for (const o of [this.hoverEdge, this.hoverFace]) {
      Object.assign(o, { renderOrder: 4, visible: false, frustumCulled: false });
      o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; o.raycast = () => {};
      app.viewer.helpers.add(o);
    }
    this.bind();
    bindBrushKeys(this, 'vselSize', 4, 200, { alt: false });
    // Shift adds to the selection, Alt takes away — the cursor shows it, and it can change during a drag
    this.mod = '';
    const mods = (e) => this.setMods(e.shiftKey, e.altKey);
    window.addEventListener('keydown', (e) => { if (e.key === 'Shift' || e.key === 'Alt') { if (e.key === 'Alt' && this.active) e.preventDefault(); mods(e); } });
    window.addEventListener('keyup', (e) => { if (e.key === 'Shift' || e.key === 'Alt') mods(e); });
    window.addEventListener('blur', () => this.setMods(false, false));
    window.addEventListener('pointermove', mods, true);
    new ResizeObserver(() => { if (!this.box.hidden) document.documentElement.style.setProperty('--toolbox-h', `${this.docked ? 0 : this.box.offsetHeight}px`); }).observe(this.box);
    // mesh edit: the box lives in the right panel (Design); with the panel closed it floats over the view
    this.boxHome = this.box.parentNode;
    const rp = document.getElementById('right-panel');
    if (rp) new MutationObserver(() => this.dock()).observe(rp, { attributes: true, attributeFilter: ['hidden'] });
  }

  get docked() { return this.box.classList.contains('docked'); }

  /** Into the right panel's slot (mesh edit, panel open), else back over the view. */
  dock() {
    const slot = document.getElementById('me-points-slot'), rp = document.getElementById('right-panel');
    const want = slot && rp && !rp.hidden ? slot : this.boxHome;
    if (this.box.parentNode !== want) want.appendChild(this.box);
    const docked = want !== this.boxHome;
    if (docked !== this.docked) {
      this.box.classList.toggle('docked', docked); this.box.classList.toggle('tool-box', !docked);
      if (docked) document.documentElement.style.setProperty('--toolbox-h', '0px');
      if (!this.box.hidden) this.render();
    }
  }

  /** Before the panel is rebuilt: out of it, so it survives. */
  undock() { if (this.box.parentNode !== this.boxHome) this.boxHome.appendChild(this.box); }

  /** The box shows all through mesh edit (in the panel), and while the tool is on. */
  get boxOn() { return this.shown || !!this.app.meshEdit; }

  /** Shift / Alt held: + or − cursor, and the drag under way adds / takes away (let go: as it started). */
  setMods(shift, alt) {
    const m = this.active ? (alt ? 'sub' : shift ? 'add' : '') : '';
    if (m === this.mod) return;
    this.mod = m;
    document.body.classList.toggle('vsel-add', m === 'add');
    document.body.classList.toggle('vsel-sub', m === 'sub');
    const g = this.drag;
    if (g) {
      g.op = m || g.op0;
      this.rect.classList.toggle('sub', g.op === 'sub');
      this.lasso.classList.toggle('sub', g.op === 'sub');
    }
  }

  /** Select only what you can see, or through walls (the mesh then turns see-through). */
  setThrough(on) {
    setSetting('vselThrough', !!on);
    this.app.syncEditXray();
    this.app.toast(on ? 'Selecting through walls — hidden points too (X: only visible ones)' : 'Selecting visible points only (X: through walls)', '', 1600);
    if (!this.box.hidden) this.render();
  }

  setActive(on) {
    this.active = on;
    if (!on) this.setMods(false, false);
    if (!on) { this.cancelDrag(); this.ring.hidden = true; }
    this.syncMesh();
    document.body.classList.toggle('tool-vsel', on);
    this.syncBox();
  }

  /** The box (and the dots) show while the tool is on — and after it, while points stay selected in mesh edit,
   *  so Delete / Weld / Flatten are at hand when the tool has gone back to Select. */
  get shown() { return this.active || !!(this.app.meshEdit && this.mesh === this.app.meshEdit && (this.count || this.holes)); }

  syncBox() {
    const show = this.boxOn;
    if (show && (this.box.hidden || !this.drag)) { this.box.hidden = false; if (!this._quiet) this.render(); }
    else if (!show) this.box.hidden = true;
    this.showPoints();
  }

  /** The selection belongs to the edited mesh: another mesh (or none) clears it. */
  syncMesh() {
    const m = this.app.meshEdit || null;
    if (m !== this.mesh) { this.mesh = m; this.sel = null; this.count = 0; this.lastWeld = null; this.holes = null; this.holeLines.visible = false; }
  }

  /**
   * The action just done whose settings still adjust it (nothing else happened since): Grow / Shrink, Loop, Bridge,
   * Flatten (from the Selection menu) or Weld — { id, title, body } for its panel section, or null.
   */
  adjustPart() {
    const s = settings, st = this.app.undoStack || [], top = st[st.length - 1];
    const gl = growLive(this);
    if (gl) {
      const r = lenRange(this, 0.5, s.growDist);
      return { id: 'grow', title: `Selection – ${gl.sign > 0 ? 'Grow' : 'Shrink'}`, body: `<div class="paint-row vsel-grow">
        <span class="vsel-grow-l" title="Grow by rows of neighbours or by a distance along the surface">${gl.sign > 0 ? 'Grow' : 'Shrink'}</span>
        <div class="segmented paint-mode" role="radiogroup" aria-label="Grow by">
          <button role="radio" aria-checked="${s.growMode !== 'dist'}" class="${s.growMode !== 'dist' ? 'active' : ''}" data-gm="rings" title="Rows of neighbours along the edges">Rings</button>
          <button role="radio" aria-checked="${s.growMode === 'dist'}" class="${s.growMode === 'dist' ? 'active' : ''}" data-gm="dist" title="How far along the surface">Distance</button>
        </div></div>
        ${s.growMode === 'dist' ? sliderRow('growDist', 'Distance', 'How far along the surface — drag: the selection follows', r.min, r.max, r.step, s.growDist, formatLen(s.growDist))
          : sliderRow('growRings', 'Rings', 'Rows of neighbours — drag: the selection follows', 1, 20, 1, s.growRings, s.growRings)}
        ${sliderRow('growRandom', 'Randomize', 'Break the new border up at random — more the further out (0%: a clean edge)', 0, 1, 0.01, s.growRandom || 0, `${Math.round((s.growRandom || 0) * 100)}%`)}` };
    }
    const lp = loopHtml(this);
    if (lp) return { id: 'loop', title: 'Selection – Loop', body: lp };
    if (this.lastWeld && (this.lastWeld.entry ? top === this.lastWeld.entry : true)) {
      return { id: 'weld', title: 'Weld', body: `<div class="paint-row paint-sliders"><label title="How far apart points may be and still merge — at the right end everything becomes one point">Distance <input type="range" data-k="vselWeld" min="0" max="1" step="0.01" value="${s.vselWeld}"><output class="vsel-weld-out">${this.weldInfo().label}</output></label></div>` };
    }
    if (flattenLive(this)) return { id: 'flatten', title: 'Selection – Flatten', body: `<div class="paint-row paint-sliders vsel-flat vsel-flat-set">
        <label title="How many rings of points outside the selection ease into the flat patch — drag: it flattens again">Blend <input type="range" data-ls="vselBlend" min="0" max="6" step="1" value="${s.vselBlend}"><output>${s.vselBlend}</output></label>
        <label class="simp-merge" title="Merge the crowded points of the flattened patch to the spacing around it"><input type="checkbox" data-c="vselThin"${s.vselThin ? ' checked' : ''}> Thin</label>
        <label class="simp-merge" title="Repaint the patch with the texture of the ground beside it"><input type="checkbox" data-c="vselTex"${s.vselTex ? ' checked' : ''}> Texture</label>
      </div>` };
    const br = bridgeHtml(this);
    if (br) return { id: 'bridge', title: 'Selection – Bridge', body: br };
    return null;
  }

  /** Apply (Esc): keep the adjusted action as it is and close its settings. True if there was one. */
  applyAdjust() {
    if (!this.adjustPart()) return false;
    this.lastGrow = null; this._loopCycle = null; this._bridge = null; this._flat = null; this.lastWeld = null;
    this.render();
    return true;
  }

  /** The bottom bar's Symmetry: on (mirrors the selection too) or off. */
  toggleSym() {
    toggleSym();
    this.mirrorSelection?.();
    this.render();
    this.app.updateToolbarState();
  }

  /** Docked in the panel: the adjust and actions parts go to their own sections (around Transform). */
  placeSections() {
    const pairs = [['.vs-adjust', 'me-adjust-slot'], ['.vs-sym', 'me-sym-slot']];
    for (const [cls, id] of pairs) {
      const slot = document.getElementById(id), part = this.box.querySelector(cls);
      if (!slot) continue;
      if (!this.docked || this.box.hidden) { slot.replaceChildren(); continue; }
      slot.replaceChildren(...(part ? [part] : []));
      slot.hidden = !part || !part.childElementCount;
    }
  }

  // ---------------------------------------------------------------- UI
  render() {
    if (this.app.tool === 'meshop' && this.app.meshEdit) { this.renderOp(); return; }
    this.syncHead();
    const s = settings, mode = s.vselMode;
    const SIC = { lasso: 'oselLasso', poly: 'oselPoly', marquee: 'osel', brush: 'oselBrush' }; // as in the bar's Select menu
    const seg = (id, label, title) => `<button class="vsel-pick ${this.active && mode === id ? 'active' : ''}" data-m="${id}" title="${label} — ${title}" aria-label="${label}">${icon(SIC[id])}</button>`;
    const adj = this.adjustPart(); // the selection action (or Weld) just done, whose settings still adjust it
    this.box.innerHTML = `
      <div class="paint-row">
        <div class="segmented paint-mode vsel-shapes" role="group" aria-label="Selection shape">
          <button class="vsel-pick ${!this.app.tool ? 'active' : ''}" data-m="select" title="Select (V) — click points, edges or faces; drag to orbit" aria-label="Select">${icon('pick')}</button>${seg('lasso', 'Lasso', 'Draw around the points (L)')}${seg('poly', 'Polyline', 'Click corners around the points; click the first one, double-click or Enter to finish (Shift+L)')}${seg('marquee', 'Marquee', 'Drag a rectangle (M): left to right takes what is wholly inside, right to left (dashed) whatever it touches')}${seg('brush', 'Brush', 'Paint (P): takes every point, edge or face the brush touches')}
        </div>
        ${mode === 'brush' && this.active && this.app.tool === 'vsel' ? `<span class="paint-sliders vsel-size"><label title="Brush size on screen ([ and ])">Size <input type="range" data-k="vselSize" min="4" max="200" step="1" value="${s.vselSize}"><output>${s.vselSize}</output></label></span>` : ''}
      </div>
      <div class="row sel-mod"><label for="vs-through" title="Also take points behind walls and the surface — off: only the points you can see">Through walls</label><input id="vs-through" type="checkbox" class="switch" role="switch" data-through${s.vselThrough ? ' checked' : ''}></div>
      <div class="vs-sec vs-sym">${symHtml(undefined, this, false)}</div>
      ${this.docked ? '' : `<div class="paint-row"><span class="vsel-count">${this.countLabel()}</span></div>`}
      <div class="vs-sec vs-adjust">${adj || this.holesLive ? `<div class="divider"></div><div class="section-title">${adj ? adj.title : 'Selection – Flatten'}</div>
      ${this.holesLive ? `<div class="paint-row vsel-holes">
        <span class="vsel-holes-q">${icon('warn')}<span>Flatten left <b>${this.holes.loops.length}</b> hole${this.holes.loops.length > 1 ? 's' : ''} (outlined in red) — fill them?</span></span>
        <button class="btn small primary" data-p="fillholes" title="Close them with triangles as dense as the mesh around, textured like the ground beside them">Fill holes</button>
        <button class="btn small" data-p="leaveholes" title="Keep the holes">Leave</button>
      </div>` : ''}` : ''}${adj ? `
      ${adj.body}
      <div class="paint-row vs-apply"><button class="btn primary" data-p="applyadj" title="Keep it as it is and close these settings (Esc)">Apply <kbd>Esc</kbd></button></div>` : ''}</div>
      ${this.docked ? '' : `<div class="paint-row">
        <span class="paint-tip">${this.tip()}</span>
        <button class="btn small" data-p="undo" title="Undo (⌘Z)">Undo</button>
        <button class="btn small" data-p="close" title="Back to looking around the mesh">Done</button>
      </div>`}`;
    for (const b of this.box.querySelectorAll('[data-m]')) b.onclick = () => (b.dataset.m === 'select' ? this.app.setTool(null) : this.app.vselMode(b.dataset.m));
    const thr = this.box.querySelector('[data-through]');
    if (thr) thr.onchange = () => this.setThrough(thr.checked);
    for (const c of this.box.querySelectorAll('[data-c]')) c.onchange = (e) => { setSetting(c.dataset.c, e.target.checked); if (c.dataset.c === 'vselThin' || c.dataset.c === 'vselTex') reflatten(this); };
    const on = (k, fn) => { const b = this.box.querySelector(`[data-p="${k}"]`); if (b) b.onclick = fn; };
    on('weld', () => this.weld());
    on('delete', () => this.deletePoints());
    on('applyadj', () => this.applyAdjust());
    bindSym(this);
    for (const b of this.box.querySelectorAll('[data-gm]')) b.onclick = () => { setSetting('growMode', b.dataset.gm); regrow(this.app); this.render(); };
    // live sliders: the canvas follows the drag (the grow / flatten is redone, the panel stays until let go)
    const live = (key, shown, fn) => { const r = this.box.querySelector(`[data-ls="${key}"]`); if (r) bindLive(r, (v, done) => { setSetting(key, v); r.nextElementSibling.textContent = shown(v); fn(v, done); }); };
    const regrowLive = (v, done) => regrow(this.app, !done);
    live('growDist', (v) => formatLen(v), regrowLive);
    live('growRings', (v) => `${v}`, regrowLive);
    live('growRandom', (v) => `${Math.round(v * 100)}%`, regrowLive);
    live('vselBlend', (v) => `${v}`, (v, done) => reflatten(this, !done));
    on('extrude', () => extrude(this.app));
    on('inset', () => extrude(this.app, 'inset'));
    on('bevel', () => bevel(this.app));
    bindLoop(this);
    bindBridge(this, this.box);
    on('undo', () => this.app.undoDelete());
    on('fillholes', () => { this.fillHoles(); this.app.toolDone(); });
    on('leaveholes', () => this.setHoles(null));
    on('close', () => this.app.setTool(null));
    for (const r of this.box.querySelectorAll('input[type=range][data-k]')) {
      r.oninput = () => {
        const k = r.dataset.k;
        setSetting(k, +r.value);
        if (k === 'vselSize') { r.nextElementSibling.textContent = r.value; this.updateRing(); return; }
        document.querySelector('.vsel-weld-out').textContent = this.weldInfo().label;
        this.reweld();
      };
    }
    this.placeSections();
    this.app.updateToolbarState?.(); // the bar lights the action whose section now shows (Weld · Selection menu)
  }

  /** A Modeling tool is on: its own settings instead of the selection tools. */
  renderOp() {
    const s = settings, op = s.meshOp || 'extrude', O = MESH_OPS.find((o) => o[0] === op) || MESH_OPS[0];
    const step = settings.shiftSmart ? 'by the zoom' : formatLen(0.01 * (settings.shiftMult || 10)); // (the gizmo's Shift step)
    const amt = (key, label, title) => { const r = lenRange(this, key === 'bevelWidth' ? 0.25 : 0.5, s[key]); return sliderRow(key, label, `${title} — drag with something selected: it is done to the selection and follows the slider (one ⌘Z)`, r.min, r.max, r.step, s[key], formatLen(s[key]), 'vsel-amt'); };
    let body = '';
    if (op === 'extrude') body = `<div class="segmented paint-mode" role="radiogroup" aria-label="Direction">
        <button role="radio" aria-checked="${!s.extrudeOneWay}" class="${s.extrudeOneWay ? '' : 'active'}" data-dir="0" title="Every face goes out along its own normal (W toggles)">Along normals</button>
        <button role="radio" aria-checked="${!!s.extrudeOneWay}" class="${s.extrudeOneWay ? 'active' : ''}" data-dir="1" title="Everything goes one way: the selection's mean normal (W toggles)">One direction</button>
      </div>${amt('extrudeDist', 'Distance', 'How far the faces come out')}`;
    else if (op === 'inset') body = amt('insetDist', 'Distance', 'How far the border moves in from the sides');
    else if (op === 'draw') body = `<div class="segmented paint-mode" role="radiogroup" aria-label="Draw">
        <button role="radio" aria-checked="${s.drawMode !== 'mesh'}" class="${s.drawMode !== 'mesh' ? 'active' : ''}" data-draw="free" title="Click points on a plane facing you: a new line, or a face when you close it">Free</button>
        <button role="radio" aria-checked="${s.drawMode === 'mesh'}" class="${s.drawMode === 'mesh' ? 'active' : ''}" data-draw="mesh" title="Drag across the mesh: the faces are cut along the stroke, edge to edge">On mesh</button>
      </div>`;
    else if (op === 'sculpt') {
      const segS = (val, cur, key, label, title) => `<button role="radio" aria-checked="${cur === val}" class="${cur === val ? 'active' : ''}" data-sc="${key}" data-v="${val}" title="${title}">${label}</button>`;
      const sl = (key, label, title, min, max, step, val, out) => `<div class="paint-row paint-sliders"><label title="${title}">${label} <input type="range" data-sk="${key}" min="${min}" max="${max}" step="${step}" value="${val}"><output>${out}</output></label></div>`;
      body = `<div class="segmented paint-mode sc-modes" role="radiogroup" aria-label="Sculpt">${SCULPT_MODES.map(([id, l, t]) => segS(id, s.sculptMode || 'draw', 'sculptMode', l, t)).join('')}</div>
        ${(s.sculptMode || 'draw') === 'draw' ? `<div class="segmented paint-mode" role="radiogroup" aria-label="Direction">${segS('add', s.sculptDir || 'add', 'sculptDir', '+ Out', 'Push the surface out (hold Shift)')}${segS('sub', s.sculptDir || 'add', 'sculptDir', '− In', 'Push the surface in (hold Alt)')}</div>` : ''}
        ${sl('sculptSize', 'Radius', 'The brush radius on screen ([ and ])', 4, 400, 1, s.sculptSize, `${s.sculptSize} px`)}
        ${sl('sculptSharp', 'Sharpness', 'Soft edge (0 %) … a narrow peak (100 %)', 0, 1, 0.01, s.sculptSharp, `${Math.round(s.sculptSharp * 100)} %`)}
        ${sl('sculptImpact', 'Impact', 'How much each dab moves the surface', 0.01, 1, 0.01, s.sculptImpact, `${Math.round(s.sculptImpact * 100)} %`)}
        <div class="paint-row"><label class="simp-merge" title="Apple Pencil / a pen: pressing harder sculpts more"><input type="checkbox" data-c="sculptPressure"${s.sculptPressure !== false ? ' checked' : ''}> Pen pressure</label></div>
`;
    } else if (op === 'bevel') body = amt('bevelWidth', 'Width', 'How far the cut goes along the sides — points: their corner is cut off; edges: a slanted face along them');
    this.box.innerHTML = `
      <div class="paint-row vsel-op-head">
        <span class="vsel-op-name">${icon(O[2])}<b>${O[1]}</b>${O[3] ? `<kbd>${O[3]}</kbd>` : ''}</span>
      </div>
      <div class="vsel-op-hint">${O[4]}${op === 'draw' ? ' · Shift: sides at 15° steps (Free)' : op !== 'sculpt' ? ` · Shift: steps of ${step}` : ''}</div>
      ${op === 'sculpt' || this.docked ? '' : `<div class="paint-row"><span class="vsel-count">${this.countLabel()}</span></div>`}
      ${body}
      <div class="vs-sec vs-sym">${symHtml(undefined, this, false)}</div>`; // Symmetry (the bar's button): its axis and offset while on
    const on = (k, fn) => { const b = this.box.querySelector(`[data-p="${k}"]`); if (b) b.onclick = fn; };
    on('weld', () => this.weld());
    bindSym(this);
    for (const b of this.box.querySelectorAll('[data-sc]')) b.onclick = () => { setSetting(b.dataset.sc, b.dataset.v); this.render(); sculptRing(this.app).updateRing(); };
    for (const c of this.box.querySelectorAll('input[data-c]')) c.onchange = () => setSetting(c.dataset.c, c.checked);
    for (const r of this.box.querySelectorAll('input[data-sk]')) r.oninput = () => {
      const k = r.dataset.sk, v = +r.value;
      setSetting(k, v);
      r.nextElementSibling.textContent = k === 'sculptSize' ? `${v} px` : `${Math.round(v * 100)} %`;
      sculptRing(this.app).updateRing();
    };
    for (const b of this.box.querySelectorAll('[data-draw]')) b.onclick = () => { this.app.cancelDraw?.(); setSetting('drawMode', b.dataset.draw); this.render(); };
    for (const b of this.box.querySelectorAll('[data-dir]')) b.onclick = () => { setSetting('extrudeOneWay', b.dataset.dir === '1'); this.render(); };
    const inp = this.box.querySelector('input[data-ls]');
    if (inp) { // drag: the op is done to the selection at this amount, and redone as the slider moves (one ⌘Z)
      const key = inp.dataset.ls;
      bindLive(inp, (v, done) => {
        inp.nextElementSibling.textContent = formatLen(v);
        if (this.count || this._live?.key === op) liveRedo(this, op, () => { if (v > 0) { if (op === 'bevel') bevel(this.app, null, { value: v }); else extrude(this.app, op, null, { value: v }); } });
        setSetting(key, v); // (after: the op writes the amount it used)
        if (done) this.render();
      });
    }
    this.placeSections(); // (no adjust part here: its section empties; Symmetry's shows while it is on)
    this.syncHead();
  }

  /** A tool on (Draw, Extrude, Sculpt…): its section's header gets an X that closes it (back to Select) in place
   *  of the fold chevron. The header is wrapped a moment after render (initCollapsibleSections), so again then. */
  syncHead() {
    const run = () => {
      const head = this.box.closest('.section-body')?.previousElementSibling;
      if (!head?.classList.contains('section-title')) return;
      const on = !!(this.app.meshEdit && this.app.tool === 'meshop');
      head.classList.toggle('tool-close', on);
      let x = head.querySelector('.sec-close');
      if (on && !x) {
        x = document.createElement('button');
        x.className = 'icon-btn sm sec-close'; x.type = 'button';
        x.title = 'Close the tool — back to Select (V)'; x.setAttribute('aria-label', 'Close the tool');
        x.innerHTML = icon('close');
        x.onclick = (e) => { e.stopPropagation(); this.app.setTool(null); };
        head.append(x);
      }
    };
    run(); requestAnimationFrame(run);
  }

  tip() {
    const t = this.app.isTouch;
    if (!this.active) return t ? 'Pick Lasso, Polyline, Marquee or Brush to select more' : 'L lasso · ⇧L polyline · M marquee · P brush to select more · Esc clears';
    const m = settings.vselMode;
    const how = m === 'marquee' ? 'Drag a rectangle — left to right: wholly inside · right to left: touching' : m === 'lasso' ? 'Draw around — faces and edges whose middle is inside' : m === 'poly' ? 'Click corners around points — click the first corner, double-click or Enter to finish; Backspace takes the last one back' : 'Paint over points';
    if (t) return `${how} (draw anywhere · two fingers pan and zoom · ⌘ (Keys) + drag turns)`;
    return `${how} · Shift adds, Alt removes · click a point · ⌘/Ctrl+drag orbits · Space/right-drag pans`;
  }

  updateRing(x, y) {
    const r = this.ring;
    if (!this.active || settings.vselMode !== 'brush') { r.hidden = true; return; }
    if (x != null) { this._rx = x; this._ry = y; }
    if (this._rx == null) { r.hidden = true; return; }
    const d = settings.vselSize * 2;
    r.hidden = false;
    r.style.width = r.style.height = `${d}px`;
    r.style.left = `${this._rx - d / 2}px`; r.style.top = `${this._ry - d / 2}px`;
  }

  // ---------------------------------------------------------------- data
  /** The edited mesh's points, welded by position: gid[vertex] → point; gOff/gItems list a point's copies. */
  data() {
    const mesh = this.mesh;
    if (!mesh?.geometry?.attributes?.position) return null;
    let geom = mesh.geometry;
    if (!geom.index) { this.app.simplifier.prepare(mesh); geom = mesh.geometry; if (!geom.index) return null; }
    const pos = geom.attributes.position, idx = geom.index;
    const sig = `${geom.userData.editVer || 0}:${pos.version}:${idx.count}:${pos.count}`;
    let d = cache.get(geom);
    if (d && d.sig === sig) return d;
    const n = pos.count, P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { P[3 * i] = pos.getX(i); P[3 * i + 1] = pos.getY(i); P[3 * i + 2] = pos.getZ(i); }
    const bits = new Uint32Array(P.buffer);
    const map = new Map(), gid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const k = `${bits[3 * i]},${bits[3 * i + 1]},${bits[3 * i + 2]}`;
      let g = map.get(k);
      if (g === undefined) { g = map.size; map.set(k, g); }
      gid[i] = g;
    }
    const ng = map.size, gOff = new Uint32Array(ng + 1);
    for (let i = 0; i < n; i++) gOff[gid[i] + 1]++;
    for (let g = 0; g < ng; g++) gOff[g + 1] += gOff[g];
    const gItems = new Uint32Array(n), fill = gOff.slice(0, ng);
    for (let i = 0; i < n; i++) gItems[fill[gid[i]]++] = i;
    const gp = new Float32Array(ng * 3);
    for (let g = 0; g < ng; g++) { const v = gItems[gOff[g]]; gp[3 * g] = P[3 * v]; gp[3 * g + 1] = P[3 * v + 1]; gp[3 * g + 2] = P[3 * v + 2]; }
    // points still in a triangle (Simplify leaves unused vertices behind)
    const used = new Uint8Array(ng), I = idx.array, nI = idx.count;
    for (let i = 0; i < nI; i++) used[gid[I[i]]] = 1;
    // typical edge (sampled)
    const lens = [], nf = Math.floor(nI / 3);
    for (let f = 0; f < nf; f += Math.max(1, Math.floor(nf / 4000))) {
      const a = I[3 * f], b = I[3 * f + 1];
      lens.push(Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]));
    }
    lens.sort((x, y) => x - y);
    const prev = d;
    d = { geom, sig, P, gid, gOff, gItems, ng, gp, used, edge: lens[lens.length >> 1] || 1e-3 };
    cache.set(geom, d);
    // the selection was made on other points: keep it only if the points are the same ones
    if (this.sel && (!prev || prev.ng !== ng || this.sel.length !== ng)) { this.sel = null; this.count = 0; }
    return d;
  }

  /** Screen positions of all points for the current view (once per drag). */
  project(d) {
    const cam = this.app.viewer.camera, el = this.app.viewer.renderer.domElement, rect = el.getBoundingClientRect();
    this.mesh.updateWorldMatrix(true, false);
    const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(this.mesh.matrixWorld).elements;
    const sx = new Float32Array(d.ng), sy = new Float32Array(d.ng), gp = d.gp;
    for (let g = 0; g < d.ng; g++) {
      if (!d.used[g]) { sx[g] = NaN; continue; }
      const x = gp[3 * g], y = gp[3 * g + 1], z = gp[3 * g + 2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      const cz = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
      if (w <= 0 || cz < -1 || cz > 1) { sx[g] = NaN; continue; }
      sx[g] = rect.left + ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2 * rect.width;
      sy[g] = rect.top + (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2 * rect.height;
    }
    return { sx, sy };
  }

  /** A test "can the eye see point g" (always true with Through). */
  visibility(d) {
    const t = visTest(this, d);
    if (!t) return () => true;
    const gp = d.gp;
    return (g) => t(gp[3 * g], gp[3 * g + 1], gp[3 * g + 2]);
  }

  // ---------------------------------------------------------------- polyline lasso: click corners, close to select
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

  /** Close the polyline lasso: the visible (or all, through walls) points inside it; one ⌘Z. */
  finishPoly() {
    const g = this.poly;
    this.poly = null;
    polyTip(false);
    this.lasso.toggleAttribute('hidden', true); this.lasso.classList.remove('snap');
    if (!g || g.pts.length < 3) return;
    this.syncMesh();
    if (!this.sel || this.sel.length !== g.d.ng) { this.sel = new Uint8Array(g.d.ng); this.count = 0; }
    this.apply(areaSelect(this, g, { kind: 'poly', pts: g.pts }, 'center'), g.op, false, this.selType || 'point'); // faces / edges: their middle inside
    this.render();
    this.recordSel();
    this.app.toolDone();
  }

  /** A click with the polyline lasso: the first corner, the next, or (on the first corner / a double-click) the end. */
  polyClick(e) {
    const x = e.clientX, y = e.clientY, g = this.poly;
    if (!g) {
      const d = this.data();
      if (!d) return;
      this.poly = { pts: [[x, y]], op: e.altKey ? 'sub' : e.shiftKey ? 'add' : 'set', d, scr: this.project(d), vis: this.visibility(d) };
      this.drawPoly(x, y);
      return;
    }
    const first = g.pts[0], last = g.pts[g.pts.length - 1];
    const dbl = isDoubleClick(g, x, y); // the first click of it already put the last corner there
    if (g.pts.length > 2 && (Math.hypot(x - first[0], y - first[1]) <= 10 || dbl)) { this.finishPoly(); return; }
    if (Math.hypot(x - last[0], y - last[1]) > 3) g.pts.push([x, y]);
    this.drawPoly(x, y);
  }

  // ---------------------------------------------------------------- input
  bind() {
    const app = this.app, cv = app.viewer.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => {
      if (this.active && this.drag && e.pointerType !== 'mouse') { e.preventDefault(); e.stopImmediatePropagation(); return; } // touch: another finger while drawing does not turn the view
      if (!this.active || this.drag || app.spacePan) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return; // right / middle: orbit, pan as usual
      if (e.metaKey || e.ctrlKey) return; // ⌘/Ctrl+drag: orbit the view
      this.syncMesh();
      if (settings.vselMode === 'poly') { e.preventDefault(); e.stopImmediatePropagation(); this.polyClick(e); return; }
      const d = this.data();
      if (!d) return;
      // (touch and pen draw from anywhere too — one finger does not turn the view while an area tool is on; ⌘ on the keyboard button + drag does)
      e.preventDefault(); e.stopImmediatePropagation();
      try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      const op = e.altKey ? 'sub' : e.shiftKey ? 'add' : settings.vselMode === 'brush' ? 'add' : 'set';
      const scr = this.project(d);
      this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pts: [[e.clientX, e.clientY]], op, op0: e.altKey || e.shiftKey ? (settings.vselMode === 'brush' ? 'add' : 'set') : op, d, scr, vis: this.visibility(d), moved: false, last: [e.clientX, e.clientY] };
      if (!this.sel || this.sel.length !== d.ng) { this.sel = new Uint8Array(d.ng); this.count = 0; }
      if (settings.vselMode === 'brush') { this.drag.before = this.sel.slice(); if (op === 'set') this.apply(new Set(), 'set'); this.brushAt(e.clientX, e.clientY); }
    }, true);
    window.addEventListener('pointermove', (e) => {
      if (this.active && e.target === cv) this.updateRing(e.clientX, e.clientY);
      if (this.poly) this.drawPoly(e.clientX, e.clientY);
      const g = this.drag;
      if (!g || e.pointerId !== g.id) return;
      const x = e.clientX, y = e.clientY;
      if (Math.hypot(x - g.x0, y - g.y0) > 4) g.moved = true;
      const mode = settings.vselMode;
      if (mode === 'marquee') {
        const r = this.rect;
        r.hidden = !g.moved;
        r.style.left = `${Math.min(x, g.x0)}px`; r.style.top = `${Math.min(y, g.y0)}px`;
        r.style.width = `${Math.abs(x - g.x0)}px`; r.style.height = `${Math.abs(y - g.y0)}px`;
        r.classList.toggle('sub', g.op === 'sub');
        r.classList.toggle('cross', x < g.x0); // right to left: whatever it touches (dashed); left to right: what is wholly inside
      } else if (mode === 'lasso') {
        const l = g.pts[g.pts.length - 1];
        if (Math.hypot(x - l[0], y - l[1]) > 3) g.pts.push([x, y]);
        // (an <svg> has no .hidden property: the attribute itself)
        this.lasso.toggleAttribute('hidden', !g.moved);
        this.lasso.classList.toggle('sub', g.op === 'sub');
        const pts = [...g.pts, [x, y]].map((p) => p.join(',')).join(' ');
        for (const el of this.lasso.querySelectorAll('polygon, polyline')) el.setAttribute('points', pts);
        // the loop closes with a straight line from the pointer back to the start
        const c = this.lasso.querySelector('.close');
        c.setAttribute('x1', x); c.setAttribute('y1', y); c.setAttribute('x2', g.pts[0][0]); c.setAttribute('y2', g.pts[0][1]);
      } else {
        // brush: along the path, every half radius
        const step = Math.max(2, settings.vselSize * 0.5), [lx, ly] = g.last, dist = Math.hypot(x - lx, y - ly);
        for (let t = step; t <= dist; t += step) this.brushAt(lx + (x - lx) * t / dist, ly + (y - ly) * t / dist);
        if (dist >= step) g.last = [x, y];
      }
    }, true);
    const end = (e) => {
      const g = this.drag;
      if (!g || e.pointerId !== g.id) return;
      const mode = settings.vselMode;
      if (e.type === 'pointerup') {
        app.toolDone();
        if (!g.moved && mode !== 'brush') { const h = this.elementAt(g.x0, g.y0); this.apply(new Set(h ? h.groups : []), g.op, false, h?.kind); }
        else if (mode === 'marquee') {
          const x0 = Math.min(g.x0, e.clientX), x1 = Math.max(g.x0, e.clientX), y0 = Math.min(g.y0, e.clientY), y1 = Math.max(g.y0, e.clientY);
          const how = e.clientX < g.x0 ? 'cross' : 'window'; // dragged right to left: touched; left to right: wholly inside
          this.apply(areaSelect(this, g, { kind: 'rect', x0, y0, x1, y1 }, how), g.op, false, this.selType || 'point');
        } else if (mode === 'lasso' && g.pts.length > 2) {
          this.apply(areaSelect(this, g, { kind: 'poly', pts: g.pts }, 'center'), g.op, false, this.selType || 'point'); // faces / edges: their middle inside
        } else if (mode === 'brush') this.finishBrush();
      } else if (g.before) { this.sel = g.before; this.recount(); } // cancelled brush: back as it was
      this.drag = null;
      this.rect.hidden = true; this.lasso.toggleAttribute('hidden', true);
      this.render();
      if (e.type === 'pointerup') this.recordSel();
    };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    cv.addEventListener('pointerleave', () => { if (!this.drag) this.ring.hidden = true; this.setHover(-1); this._hoverEv = null; });
    // hover: the point a click would take, at most once a frame
    window.addEventListener('pointermove', (e) => {
      this._hoverEv = e.target === cv && !e.buttons ? { x: e.clientX, y: e.clientY, shift: e.shiftKey, alt: e.altKey } : null;
      if (!this._hoverEv) { this.setHover(-1); return; }
      if (!this._hoverRaf) this._hoverRaf = requestAnimationFrame(() => { this._hoverRaf = 0; this.updateHover(); });
    }, true);
    const modKey = (e) => { if ((e.key === 'Shift' || e.key === 'Alt') && this._hoverEv) { this._hoverEv.shift = e.shiftKey; this._hoverEv.alt = e.altKey; this.updateHover(); } };
    window.addEventListener('keydown', modKey); window.addEventListener('keyup', modKey);
    // Alt removes from the selection: keep the browser (Windows) from taking the key for its menu bar
    window.addEventListener('keydown', (e) => { if (this.active && e.key === 'Alt') e.preventDefault(); });
    // polyline lasso: Enter closes it, Esc drops it, Backspace takes the last corner back
    window.addEventListener('keydown', (e) => {
      if (!this.poly || !this.active) return;
      if (e.key === 'Enter') this.finishPoly();
      else if (e.key === 'Escape') this.cancelDrag();
      else if (e.key === 'Backspace' || e.key === 'Delete') { this.poly.pts.pop(); if (!this.poly.pts.length) this.cancelDrag(); else this.drawPoly(); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
  }

  /** Can a click take one point now? (mesh edit, Select or Select points with marquee / lasso, no drag) */
  get clickable() {
    const app = this.app;
    if (!app.meshEdit || this.drag || this._extrude || app.brushTool || app.spacePan || !app.mode.orbit || app.gizmo?.drag) return false;
    return !app.tool || app.tool === 'meshop' || (app.tool === 'vsel' && settings.vselMode !== 'brush' && settings.vselMode !== 'poly');
  }

  /** The visible point nearest to screen x, y (within 12 px), or -1. The points' screen places are kept while the view stays. */
  pointAt(x, y) {
    const pc = this.projCtx();
    if (!pc) return -1;
    const hit = this.nearest(pc, x, y);
    return hit.size ? hit.values().next().value : -1;
  }

  /** Screen places and the visibility test of the points, kept while the view and the mesh stay. */
  projCtx() {
    if (!this.clickable) return null;
    this.syncMesh();
    const d = this.data();
    if (!d) return null;
    const cam = this.app.viewer.camera, el = this.app.viewer.renderer.domElement, r = el.getBoundingClientRect();
    this.mesh.updateWorldMatrix(true, false);
    const key = [...cam.matrixWorld.elements, ...cam.projectionMatrix.elements, ...this.mesh.matrixWorld.elements, r.left, r.top, r.width, r.height, settings.vselThrough].join(',');
    let pc = this._proj;
    if (!pc || pc.d !== d || pc.key !== key) pc = this._proj = { d, key, scr: this.project(d), vis: this.visibility(d) };
    return pc;
  }

  /**
   * What a click at x, y would take: a point (within 12 px), else an edge of the triangle under the pointer
   * (within 8 px of it), else that triangle — {kind, groups} or null.
   */
  elementAt(x, y) {
    const pc = this.projCtx();
    if (!pc) return null;
    const type = this.selType;
    const p = type === 'edge' || type === 'face' ? -1 : this.pointAt(x, y);
    if (p >= 0) return { kind: 'point', groups: [p] };
    if (type === 'point') return null;
    const tri = this.faceAt(x, y, pc);
    if (!tri) return null;
    const { sx, sy } = pc.scr;
    if (type === 'face') return { kind: 'face', groups: [...new Set(tri)], corners: tri };
    let best = null, bestD = type === 'edge' ? Infinity : 8; // Edges: the face's side nearest the pointer
    for (let k = 0; k < tri.length; k++) {
      const a = tri[k], b = tri[(k + 1) % tri.length];
      if (a === b || sx[a] !== sx[a] || sx[b] !== sx[b]) continue;
      const dd = segDist(x, y, sx[a], sy[a], sx[b], sy[b]);
      if (dd < bestD) { bestD = dd; best = [a, b]; }
    }
    if (best) return { kind: 'edge', groups: best };
    return { kind: 'face', groups: [...new Set(tri)], corners: tri };
  }

  /** The face under screen x, y: its corners as welded points in loop order (a quad as one), or null. */
  faceAt(x, y, pc = this.projCtx()) {
    if (!pc) return null;
    const d = pc.d, geom = d.geom, app = this.app;
    if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
    const el = app.viewer.renderer.domElement, r = el.getBoundingClientRect(), cam = app.viewer.camera;
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), cam);
    if (app.viewer.ortho) {
      const nx = ((x - r.left) / r.width) * 2 - 1, ny = -((y - r.top) / r.height) * 2 + 1;
      rc.ray.origin.set(nx, ny, -1).unproject(cam); rc.ray.direction.set(0, 0, -1).transformDirection(cam.matrixWorld);
    }
    const ray = rc.ray.clone().applyMatrix4(this.mesh.matrixWorld.clone().invert());
    const hit = geom.userData.paintBvh.raycastFirst(ray, THREE.DoubleSide);
    if (!hit?.face) return null;
    // a parametric shape's quad counts as one face: its four sides are the edges (not the diagonal)
    const qi = quadInfo(geom), qn = quadOfTriangle(qi, hit.face.a, hit.face.b, hit.face.c);
    const corners = qn >= 0 ? qi.p[qn] : [hit.face.a, hit.face.b, hit.face.c];
    return [...corners].map((v) => d.gid[v]);
  }

  updateHover() {
    const e = this._hoverEv;
    this.setHover(e ? this.elementAt(e.x, e.y) : null, e);
  }

  /** Show what a click would take (null: nothing): blue, or red when Alt would take it away. */
  setHover(h, e = null) {
    if (typeof h === 'number') h = h >= 0 ? { kind: 'point', groups: [h] } : null;
    const d = h ? this.data() : null;
    const off = () => { this.hoverDot.visible = this.hoverEdge.visible = this.hoverFace.visible = false; this.hover = null; };
    if (!d || h.groups.some((g) => g >= d.ng)) { off(); return; }
    this.hover = h;
    const removing = !!(e?.alt && this.sel && h.groups.every((g) => this.sel[g]));
    const col = removing ? 0xff5c6c : 0x4da3ff;
    const M = this.mesh.matrixWorld, at = (g, v = new THREE.Vector3()) => v.fromArray(d.gp, 3 * g);
    this.hoverDot.visible = h.kind === 'point';
    this.hoverEdge.visible = h.kind === 'edge';
    this.hoverFace.visible = h.kind === 'face';
    if (h.kind === 'point') {
      const pos = this.hoverDot.geometry.attributes.position;
      const v = at(h.groups[0]); pos.setXYZ(0, v.x, v.y, v.z); pos.needsUpdate = true;
      this.hoverDot.matrix.copy(M); this.hoverDot.matrixWorld.copy(M);
      this.hoverDot.material.uniforms.color.value.set(col);
    } else if (h.kind === 'edge') {
      // a band 3 px wide on screen, facing the eye (in world space; the mesh may be scaled)
      const a = at(h.groups[0]).applyMatrix4(M), b = at(h.groups[1]).applyMatrix4(M);
      const cam = this.app.viewer.camera, mid = a.clone().add(b).multiplyScalar(0.5);
      const h0 = this.app.viewer.renderer.domElement.clientHeight || 800;
      const dist = this.app.viewer.ortho ? cam.position.distanceTo(mid) : mid.distanceTo(cam.position);
      const w = 2 * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / h0 * 1.5;
      const view = mid.clone().sub(cam.position).normalize();
      const side = b.clone().sub(a).cross(view).normalize().multiplyScalar(w);
      const q = [a.clone().add(side), b.clone().add(side), b.clone().sub(side), a.clone().sub(side)];
      const pos = this.hoverEdge.geometry.attributes.position;
      [q[0], q[1], q[2], q[0], q[2], q[3]].forEach((v, i) => pos.setXYZ(i, v.x, v.y, v.z));
      pos.needsUpdate = true; this.hoverEdge.geometry.computeBoundingSphere();
      this.hoverEdge.matrix.identity(); this.hoverEdge.matrixWorld.identity();
      this.hoverEdge.material.color.set(col);
    } else {
      const c = h.corners || h.groups, gs = [];
      for (let k = 1; k + 1 < c.length; k++) gs.push(c[0], c[k], c[k + 1]); // a fan: triangles, quads and larger faces
      while (gs.length < 6) gs.push(c[c.length - 1]);
      let pos = this.hoverFace.geometry.attributes.position;
      if (pos.count !== gs.length) { this.hoverFace.geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(gs.length * 3), 3)); pos = this.hoverFace.geometry.attributes.position; }
      gs.forEach((g, i) => { const v = at(g); pos.setXYZ(i, v.x, v.y, v.z); });
      pos.needsUpdate = true; this.hoverFace.geometry.computeBoundingSphere();
      this.hoverFace.matrix.copy(M); this.hoverFace.matrixWorld.copy(M);
      this.hoverFace.material.color.set(col);
    }
  }

  /** A click on a point, edge or face: take its points alone (set), add them (Shift) or take them away (Alt). */
  clickPoint(g, op) { this.clickElement({ kind: 'point', groups: [g] }, op); }
  /** The bottom bar's Selection menu (scan-box): what changes the selection. */
  selActions() {
    const has = this.count > 0;
    return [
      { id: 'all', label: 'All', ic: 'scanBox', key: '⌘A', title: 'Select all points' },
      { id: 'none', label: 'None', ic: 'close', key: 'Esc', off: !has, title: 'Clear the selection' },
      { id: 'invert', label: 'Invert', ic: 'reset', key: '⌘I', title: 'Select the others' },
      { sep: true },
      { id: 'loop', label: 'Loop', ic: 'selEdge', off: !has, title: 'The selected edges grow into their whole loops; with points selected, the loop through each point — again: the next direction' },
      { id: 'grow', label: 'Grow', ic: 'grow', key: '⌘+', off: !has, title: 'Take in more around the selection (Rings / Distance in the panel)' },
      { id: 'shrink', label: 'Shrink', ic: 'minus', key: '⌘−', off: !has, title: 'Give some back' },
      { id: 'automark', label: 'Auto-mark', ic: 'oselLasso', off: !has, title: 'Lasso roughly around a bump, then keep only what sticks out of the surface around it (and what lies under it)' },
      { sep: true },
      { id: 'bridge', label: 'Bridge', ic: 'link', off: !has, title: 'A tube between two selected faces (or patches of faces), or between the rims of two holes — its settings then show in the panel' },
      { id: 'flatten', label: 'Flatten', ic: 'primPlane', off: !has, title: 'Rebuild the selection as the surface around it — removes bumps and blobs; its settings then show in the panel' },
      { id: 'cap', label: 'Cap holes', ic: 'square', title: has ? 'Close the holes that touch the selection with a flat face each' : 'Close every hole of the mesh (not the border of an open sheet such as a plane)' },
      { id: 'subdiv', label: 'Subdivide', ic: 'selFace', title: 'Split every face of the mesh into quads (a quad into 4) — the shape stays as it is' },
      { id: 'subsmooth', label: 'Subdivide smooth', ic: 'primSphere', title: 'Split every face into quads and round the mesh (Catmull-Clark) — a cube becomes a rounded box' },
    ];
  }

  selAction(id) {
    if (id === 'all') this.selectAll();
    else if (id === 'none') this.clear();
    else if (id === 'invert') this.invert();
    else if (id === 'loop') { if (!loopButton(this)) this.app.toast('Select points or edges to take their loops', '', 1800); }
    else if (id === 'grow' || id === 'shrink') growOnce(this.app, id === 'grow' ? 1 : -1);
    else if (id === 'automark') autoMark(this);
    else if (id === 'bridge') makeBridge(this);
    else if (id === 'flatten') { flatten(this); this.app.toolDone(); this.render(); } // its settings show
    else if (id === 'cap') capHoles(this);
    else if (id === 'subdiv' || id === 'subsmooth') this.app.subdivide([this.mesh], id === 'subsmooth');
  }

  clickElement(h, op) {
    const d = this.data();
    if (!d || !h) return;
    if (!this.sel || this.sel.length !== d.ng) { this.sel = new Uint8Array(d.ng); this.count = 0; }
    this.apply(new Set(h.groups), op, false, h.kind);
    this.recordSel();
    this.render();
    this.updateHover();
  }

  cancelDrag() {
    if (this.poly) { this.poly = null; this.lasso.toggleAttribute('hidden', true); this.lasso.classList.remove('snap'); polyTip(false); }
    if (!this.drag) return;
    if (this.drag.before) { this.sel = this.drag.before; this.recount(); }
    this.drag = null;
    this.rect.hidden = true; this.lasso.toggleAttribute('hidden', true);
  }

  /** The visible point nearest to a click (within 12 px). */
  nearest(g, x, y) {
    const { sx, sy } = g.scr, cand = [];
    for (let i = 0; i < sx.length; i++) {
      const dd = (sx[i] - x) ** 2 + (sy[i] - y) ** 2;
      if (dd <= 144) cand.push([dd, i]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    for (const [, i] of cand) if (g.vis(i)) return new Set([i]);
    return new Set();
  }

  brushAt(x, y) {
    const g = this.drag, r = settings.vselSize;
    const set = areaSelect(this, g, { kind: 'circle', x, y, r }, 'cross'); // every point / edge / face it enters
    this.apply(set, g.op === 'sub' ? 'sub' : 'add', true);
  }

  finishBrush() {
    this.lastWeld = null;
    if (this.count && this.selType !== 'edge' && this.selType !== 'face') this.lockType('point');
  }

  /** Change the selection: set (replace), add or sub. */
  apply(set, op, quiet = false, kind = 'point') {
    const sel = this.sel, d = this.data(), orig = set;
    set = withTwins(this, d, set); // Symmetry: the mirror twins too
    if (d && sel?.length === d.ng && (this.selType === 'edge' || this.selType === 'face')) applyElems(this, d, set, op, orig); // the faces / edges themselves (elemsel.js)
    else {
      if (op === 'set') sel.fill(0);
      for (const i of set) sel[i] = op === 'sub' ? 0 : 1;
    }
    if (op !== 'sub' && set.size && !quiet) this.lockType(kind);
    this.recount();
    if (!quiet) this.lastWeld = null;
  }

  /** Symmetry turned on (or its plane moved): the selection takes its mirror twins too (one ⌘Z, as a selection). */
  mirrorSelection() {
    if (!this.sel || !this.count) return;
    const d = this.data(); if (!d) return;
    const cur = new Set(); for (let i = 0; i < this.sel.length; i++) if (this.sel[i]) cur.add(i);
    const all = withTwins(this, d, cur);
    if (all.size === cur.size) return;
    for (const g of all) this.sel[g] = 1;
    this.recount();
    this.recordSel();
  }

  /** The first pick decides what clicks take from then on (the bottom bar's switch changes it). */
  lockType(kind) {
    if (this.selType || !this.app.meshEdit) return;
    this.selType = kind;
    this.app.updateToolbarState();
  }

  /** Points / Edges / Faces (the bottom bar, 1 / 2 / 3). Clicking the lit one again: any. Edges / Faces keep
   *  only the whole edges / faces of the selection. */
  setSelType(type, fromUi = false) {
    if (!this.app.meshEdit) return;
    this.selType = fromUi && this.selType === type ? null : type;
    if ((type === 'edge' || type === 'face') && this.selType && this.sel && this.count) {
      const d = this.data();
      if (d && this.sel.length === d.ng) { this.sel = this.whole(d, this.sel); this.lastWeld = null; this.recount(); this.recordSel(); }
    }
    this.app.updateToolbarState();
    if (!this.box.hidden) this.render();
    this.showPoints(); // points / edges / faces: what is lit follows the mode
    this.setHover(-1); this.updateHover();
    if (fromUi) this.app.toast(this.selType ? `Select ${this.selType}s` : 'Select points, edges or faces', '', 900);
  }

  /** The mesh's faces (a parametric shape's quads as one) and edges (no quad diagonals), by welded point. */
  elements(d) {
    const qi = quadInfo(d.geom);
    if (d.elems?.qi === qi && d.elems.idx === d.geom.index.count) return d.elems;
    const I = d.geom.index.array, nI = d.geom.index.count, gid = d.gid;
    const faces = [], edges = [], seenE = new Set(), inQuad = new Set();
    const edge = (a, b) => { if (a === b) return; const k = a < b ? a * 4194304 + b : b * 4194304 + a; if (!seenE.has(k)) { seenE.add(k); edges.push(a, b); } };
    const face = (c) => { if (new Set(c).size < 3) { edge(c[0], c[1]); return; } faces.push(c); for (let k = 0; k < c.length; k++) edge(c[k], c[(k + 1) % c.length]); };
    if (qi) for (const P of qi.p) face(P.map((v) => gid[v]));
    for (let i = 0; i + 2 < nI; i += 3) {
      if (qi && quadOfTriangle(qi, I[i], I[i + 1], I[i + 2]) >= 0) continue;
      face([gid[I[i]], gid[I[i + 1]], gid[I[i + 2]]]);
    }
    return (d.elems = { qi, idx: nI, faces, edges });
  }

  /** The points of the whole edges / faces (by this.selType) that lie in m (a Uint8Array per point). */
  whole(d, m) {
    const out = new Uint8Array(d.ng), el = this.elements(d);
    if (this.selType === 'face') {
      for (const c of el.faces) if (c.every((g) => m[g])) for (const g of c) out[g] = 1;
    } else {
      const E = el.edges;
      for (let i = 0; i < E.length; i += 2) if (m[E[i]] && m[E[i + 1]]) out[E[i]] = out[E[i + 1]] = 1;
    }
    return out;
  }

  /** Whole faces, edges and points of the selection, and the mesh's totals (the Selection panel in mesh edit). */
  stats() {
    const d = this.mesh && this.data();
    if (!d) return null;
    const el = this.elements(d), sel = this.sel && this.sel.length === d.ng ? this.sel : null;
    let faces = 0, edges = 0, points = 0, area = 0;
    let pts = 0; for (let g = 0; g < d.ng; g++) pts += d.used[g] ? 1 : 0;
    const box = new THREE.Box3(), v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    if (sel) {
      this.mesh.updateWorldMatrix(true, false);
      const M = this.mesh.matrixWorld, at = (g, o) => o.fromArray(d.gp, 3 * g).applyMatrix4(M);
      for (let g = 0; g < d.ng; g++) if (sel[g]) { points++; box.expandByPoint(at(g, v)); }
      const fm = faceMask(this, d), et = edgeTest(this, d);
      for (let fi = 0; fi < el.faces.length; fi++) {
        const f = el.faces[fi];
        if (!fm[fi]) continue;
        faces++;
        for (let k = 1; k + 1 < f.length; k++) { at(f[0], a); at(f[k], b); at(f[k + 1], c); area += b.sub(a).cross(c.sub(a)).length() / 2; }
      }
      for (let i = 0; i < el.edges.length; i += 2) if (et(el.edges[i], el.edges[i + 1])) edges++;
    }
    return { faces, edges, points, area, size: box.isEmpty() ? null : box.getSize(new THREE.Vector3()),
      total: { faces: el.faces.length, edges: el.edges.length / 2, points: pts } };
  }

  /** The selection's words: points, or with Edges / Faces how many whole ones. */
  countLabel() {
    const n = this.count;
    if (!n) return `No ${this.selType || 'point'}s selected`;
    const d = (this.selType === 'edge' || this.selType === 'face') && this.data();
    if (d && this.sel?.length === d.ng) {
      const el = this.elements(d);
      let k = 0;
      if (this.selType === 'face') { for (const x of faceMask(this, d)) k += x; }
      else { const et = edgeTest(this, d); for (let i = 0; i < el.edges.length; i += 2) if (et(el.edges[i], el.edges[i + 1])) k++; }
      return `<b>${k.toLocaleString()}</b> ${this.selType}${k === 1 ? '' : 's'} selected <span class="vsel-sub">(${n.toLocaleString()} point${n > 1 ? 's' : ''})</span>`;
    }
    return `<b>${n.toLocaleString()}</b> point${n > 1 ? 's' : ''} selected`;
  }

  recount() {
    let n = 0;
    if (this.sel) for (let i = 0; i < this.sel.length; i++) n += this.sel[i];
    const had = this.count;
    this.count = n;
    // everything deselected: back to any (the next pick decides again what clicks take)
    if (had && !n && this.selType && this.app.meshEdit) { this.selType = null; this.app.updateToolbarState(); this.setHover(-1); }
    // the gizmo follows the points; the Transform section appears / goes with them
    const gz = this.app.gizmo;
    if (gz) {
      gz.sync();
      const has = !!document.querySelector('#design-selection .xf-row [data-k="pos"]');
      if (has !== n > 0) this.app.renderSelection(); else if (n) gz.syncInputs();
    }
    this.app.updateEditInfo?.();
    const wasShown = !this.box.hidden;
    if (this.boxOn !== wasShown) { this.syncBox(); return; }
    this.showPoints();
    if (wasShown && !this.drag && !this._quiet) this.render();
    else if (wasShown) { const c = this.box.querySelector('.vsel-count'); if (c) c.innerHTML = this.countLabel(); }
  }

  /**
   * ⌘A: with some points selected, every point of the pieces (connected sheets) they lie on — pieces with no
   * selected point stay out; pressed again (or with none selected), every point of the mesh.
   */
  selectAll() {
    this.syncMesh(); const d = this.data(); if (!d) return;
    const sel = this.sel && this.sel.length === d.ng && this.count ? this.sel : null;
    let next = d.used.slice();
    if (sel) {
      const comp = this.pieces(d), hit = new Uint8Array(comp.n);
      for (let g = 0; g < d.ng; g++) if (sel[g]) hit[comp.of[g]] = 1;
      const grown = new Uint8Array(d.ng);
      let same = true;
      for (let g = 0; g < d.ng; g++) if (d.used[g] && hit[comp.of[g]]) { grown[g] = 1; if (!sel[g]) same = false; }
      if (!same) next = grown; // else: the pieces are full already → the whole mesh
      const real = new Uint8Array(comp.n);
      for (let g = 0; g < d.ng; g++) if (d.used[g]) real[comp.of[g]] = 1;
      const total = real.reduce((a, b) => a + b, 0), pieces = hit.reduce((a, b) => a + b, 0);
      if (!same && total > 1) this.app.toast(`Selected ${pieces} of ${total} pieces · ⌘A again: all`, '', 1400);
    }
    this.sel = next; this.lastWeld = null; this.recount(); this.recordSel();
  }

  /** The mesh's connected pieces (points joined by triangles): {n, of: piece per welded point}; cached per mesh data. */
  pieces(d) {
    if (d.pieces) return d.pieces;
    const parent = new Int32Array(d.ng);
    for (let i = 0; i < d.ng; i++) parent[i] = i;
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
    const geom = d.geom, gid = d.gid;
    const I = geom.index ? geom.index.array : null, n = geom.index ? geom.index.count : geom.attributes.position.count;
    for (let i = 0; i + 2 < n; i += 3) {
      const a = gid[I ? I[i] : i], b = gid[I ? I[i + 1] : i + 1], c = gid[I ? I[i + 2] : i + 2];
      join(a, b); join(b, c);
    }
    const of = new Int32Array(d.ng), ids = new Map();
    for (let g = 0; g < d.ng; g++) { const r = find(g); let k = ids.get(r); if (k == null) { k = ids.size; ids.set(r, k); } of[g] = k; }
    return (d.pieces = { n: ids.size, of });
  }
  invert() {
    this.syncMesh(); const d = this.data(); if (!d) return;
    if ((this.selType === 'edge' || this.selType === 'face') && this.sel?.length === d.ng) { invertElems(this, d); this.lastWeld = null; this.recount(); this.recordSel(); return; } // the other faces / edges
    const s = this.sel || new Uint8Array(d.ng); for (let i = 0; i < d.ng; i++) s[i] = d.used[i] && !s[i] ? 1 : 0; this.sel = s; this.lastWeld = null; this.recount(); this.recordSel(); }
  clear() { if (this.sel) this.sel.fill(0); this.lastWeld = null; this.recount(); this.recordSel(); }

  /** A change of the point selection is a step of ⌘Z / ⌘⇧Z (on the same mesh, while its points are unchanged). */
  recordSel() {
    const g = this.mesh?.geometry;
    if (!g) { this._rec = null; return; }
    const d = this.data(); if (!d) return;
    const idx = [];
    if (this.sel && this.sel.length === d.ng) for (let i = 0; i < d.ng; i++) if (this.sel[i]) idx.push(i);
    const cur = { g, ng: d.ng, idx: Uint32Array.from(idx), es: elemSnapshot(this, d) };
    let prev = this._rec;
    this._rec = cur;
    if (this.app._replaying) return;
    if (!prev || prev.g !== g || prev.ng !== d.ng) prev = { g, ng: d.ng, idx: new Uint32Array(0) }; // another mesh or edited points: from none
    if (prev.idx.length === cur.idx.length && prev.idx.every((v, i) => v === cur.idx[i]) && elemSame(prev.es, cur.es)) return;
    const ok = (r) => this.mesh?.geometry === r.g && this.data()?.ng === r.ng;
    const go = (r) => {
      if (!ok(r)) return;
      this.sel = new Uint8Array(r.ng);
      for (const i of r.idx) this.sel[i] = 1;
      elemRestore(this, r.es); // the faces / edges that were picked
      this.lastWeld = null; this._rec = r;
      this.recount(); this.render();
    };
    const undo = () => { go(prev); return () => { go(cur); return undo; }; };
    this.app.pushUndo({ undo, noop: () => !ok(prev), kind: 'points' });
  }

  /** The orange dots on the selected points (they follow the mesh, see update). */
  showPoints() {
    const pts = this.points;
    const d = this.mesh && this.sel && this.count ? cache.get(this.mesh.geometry) : null;
    const on = !!(this.shown && d), t = this.selType; // what is lit shows the selection mode: points · edges · faces (+ their sides)
    pts.visible = on && (t !== 'edge' && t !== 'face');
    this.selEdges.visible = this.selEdgesBg.visible = on && (t === 'edge' || !t); // faces mode: the fill alone (thick lines say edges)
    this.selFaces.visible = on && (t === 'face' || !t);
    if (!on) return;
    this.showEdgesFaces(d);
    if (!pts.visible) { this.update(); return; } // edges / faces only: still placed on the mesh
    const arr = new Float32Array(this.count * 3);
    let k = 0;
    for (let g = 0; g < this.sel.length; g++) if (this.sel[g]) { arr[k++] = d.gp[3 * g]; arr[k++] = d.gp[3 * g + 1]; arr[k++] = d.gp[3 * g + 2]; }
    pts.geometry.dispose();
    pts.geometry = new THREE.BufferGeometry();
    pts.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    pts.material.size = this.count < 2000 ? 10 : this.count < 20000 ? 7 : 5; // many points: smaller dots, the mesh still shows
    this.update();
  }

  /** The whole faces (a quad as one: no half quads lit along a diagonal) and edges of the selection, lit up.
   *  Faces mode: only the edges of the selected faces. */
  showEdgesFaces(d) {
    const el = this.elements(d), F = [], E = [], fm = faceMask(this, d), et = edgeTest(this, d); // elemsel.js
    el.faces.forEach((c, i) => { if (fm[i]) for (let k = 1; k + 1 < c.length; k++) F.push(c[0], c[k], c[k + 1]); });
    const X = el.edges;
    for (let i = 0; i < X.length; i += 2) if (et(X[i], X[i + 1])) E.push(X[i], X[i + 1]);
    const pos = new THREE.BufferAttribute(d.gp, 3);
    const big = d.ng > 65535;
    for (const o of [this.selEdges, this.selEdgesBg]) setFatSegments(o, d.gp, E);
    for (const [o, list] of [[this.selFaces, F]]) {
      o.geometry.dispose();
      o.geometry = new THREE.BufferGeometry();
      o.geometry.setAttribute('position', pos);
      o.geometry.setIndex(new THREE.BufferAttribute(big ? new Uint32Array(list) : new Uint16Array(list), 1));
    }
    this.selEdges.material.uniforms.opacity.value = this.selEdgesBg.material.uniforms.opacity.value = E.length > 60000 ? 0.5 : 1; // many edges: lighter, the mesh still shows
  }

  update() {
    if ((this.points.visible || this.holeLines.visible || this.selFaces.visible || this.selEdges.visible) && this.mesh) { // faces / edges mode: no dots, but the lit faces still follow the mesh
      this.mesh.updateWorldMatrix(true, false);
      for (const o of [this.points, this.holeLines, this.selFaces, this.selEdges, this.selEdgesBg]) o.matrixWorld.copy(this.mesh.matrixWorld);
    }
  }

  /** Selected vertices (all copies) — to find the same points again after an edit or an undo. */
  selectedVerts(d) {
    const out = [];
    for (let g = 0; g < d.ng; g++) if (this.sel[g]) for (let i = d.gOff[g]; i < d.gOff[g + 1]; i++) out.push(d.gItems[i]);
    return out;
  }

  selectVerts(verts) {
    const d = this.data();
    if (!d) return;
    this.sel = new Uint8Array(d.ng);
    for (const v of verts) if (d.used[d.gid[v]]) this.sel[d.gid[v]] = 1;
    this.recount();
  }

  // ---------------------------------------------------------------- edits
  /** Index, groups and the given vertices' positions / normals as they are now (for undo). */
  snapshot(geom, verts) {
    const idx = geom.index, pos = geom.attributes.position, nrm = geom.attributes.normal;
    const pv = new Float32Array(verts.length * 3), nv = nrm ? new Float32Array(verts.length * 3) : null;
    verts.forEach((v, i) => {
      pv[3 * i] = pos.getX(v); pv[3 * i + 1] = pos.getY(v); pv[3 * i + 2] = pos.getZ(v);
      if (nv) { nv[3 * i] = nrm.getX(v); nv[3 * i + 1] = nrm.getY(v); nv[3 * i + 2] = nrm.getZ(v); }
    });
    return { index: idx.array.slice(), count: idx.count, groups: geom.groups.map((g) => ({ ...g })), verts: verts.slice(), pv, nv };
  }

  restore(geom, snap) {
    const idx = geom.index, pos = geom.attributes.position, nrm = geom.attributes.normal;
    idx.array.set(snap.index); idx.count = snap.count; idx.needsUpdate = true;
    geom.clearGroups(); for (const g of snap.groups) geom.addGroup(g.start, g.count, g.materialIndex);
    snap.verts.forEach((v, i) => {
      pos.setXYZ(v, snap.pv[3 * i], snap.pv[3 * i + 1], snap.pv[3 * i + 2]);
      if (nrm && snap.nv) nrm.setXYZ(v, snap.nv[3 * i], snap.nv[3 * i + 1], snap.nv[3 * i + 2]);
    });
    pos.needsUpdate = true; if (nrm) nrm.needsUpdate = true;
    this.changed(geom);
  }

  changed(geom) {
    geometryEdited(geom);
    this.app.session?.saveState(); // the edited mesh is kept with the session (meshsave.js)
    geom.computeBoundingSphere(); geom.computeBoundingBox();
    this.app.scheduleColliderRebuild();
  }

  /** Keep the triangles for which keep(f, a, b, c) is true (the same buffer: a count and a degenerate tail). */
  compact(geom, keep) {
    const idx = geom.index, arr = idx.array, n = idx.count, src = arr.slice(0, n);
    const ranges = geom.groups.length ? geom.groups.map((g) => ({ s: g.start, e: Math.min(n, g.start + g.count), m: g.materialIndex })) : [{ s: 0, e: n, m: 0 }];
    let k = 0, removed = 0;
    const groups = [];
    for (const r of ranges) {
      const start = k;
      for (let i = r.s; i + 2 < r.e; i += 3) {
        const a = src[i], b = src[i + 1], c = src[i + 2];
        if (keep(a, b, c)) { arr[k++] = a; arr[k++] = b; arr[k++] = c; } else removed++;
      }
      groups.push({ start, count: k - start, materialIndex: r.m });
    }
    arr.fill(k ? arr[0] : 0, k);
    idx.count = k; idx.needsUpdate = true;
    if (geom.groups.length) { geom.clearGroups(); for (const g of groups) geom.addGroup(g.start, g.count, g.materialIndex); }
    return removed;
  }

  pushUndo(geom, snap, verts, label) {
    const app = this.app;
    // undo ↔ redo: the state after the edit is read back when undoing
    const undo = (quiet) => {
      const after = this.snapshot(geom, snap.verts);
      const selAfter = this.mesh?.geometry === geom && this.sel ? this.selectedVerts(this.data()) : [];
      this.restore(geom, snap);
      if (this.mesh?.geometry === geom) this.selectVerts(verts);
      if (!quiet) app.toast(`${label} undone`, '', 1000);
      return () => {
        this.restore(geom, after);
        if (this.mesh?.geometry === geom) this.selectVerts(selAfter);
        app.toast(`${label} redone`, '', 1000);
        return undo;
      };
    };
    const entry = { undo };
    app.pushUndo(entry);
    return entry;
  }

  deletePoints() {
    this.syncMesh();
    const d = this.data();
    if (!d || !this.count) { this.app.toast('Select points first', '', 1200); return; }
    const geom = d.geom, sel = this.sel, gid = d.gid;
    const verts = this.selectedVerts(d);
    const ed = elemDeleteTest(this, d); // Faces / Edges: only the selected faces (along the edges), not their neighbours
    const snap = this.snapshot(geom, []);
    const removed = this.compact(geom, ed ? ed.keep : (a, b, c) => !sel[gid[a]] && !sel[gid[b]] && !sel[gid[c]]);
    const n = this.count;
    if (ed) {
      this.changed(geom);
      this.pushUndo(geom, snap, verts, 'Delete faces');
      this.lastWeld = null; this.sel = null; this.count = 0; this._es = null;
      this.data(); this.recount();
      this.app.toast(`Removed ${ed.faces.toLocaleString()} face${ed.faces === 1 ? '' : 's'} · −${removed.toLocaleString()} triangles · ⌘Z undoes`, '', 2000);
      return;
    }
    this.changed(geom);
    this.pushUndo(geom, snap, verts, 'Delete points');
    this.lastWeld = null;
    this.sel = null; this.count = 0;
    this.data();
    this.recount();
    this.app.toast(`Removed ${n.toLocaleString()} point${n > 1 ? 's' : ''} · −${removed.toLocaleString()} triangles · ⌘Z undoes`, '', 2000);
  }

  /** Weld radius (mesh units) for the slider, and its label. t = 1: all into one point. */
  weldInfo() {
    const d = this.mesh && this.sel && this.count > 1 ? cache.get(this.mesh.geometry) : null;
    const t = +settings.vselWeld;
    if (t >= 1) return { r: Infinity, label: '1 point' };
    if (!d) return { r: 0, label: `${Math.round(t * 100)}%` };
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let g = 0; g < d.ng; g++) if (this.sel[g]) {
      const x = d.gp[3 * g], y = d.gp[3 * g + 1], z = d.gp[3 * g + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const span = Math.max(1e-9, Math.hypot(x1 - x0, y1 - y0, z1 - z0)), lo = Math.min(span, d.edge * 0.5);
    const r = lo * Math.pow(span / lo, t);
    const scale = this.mesh.matrixWorld.getMaxScaleOnAxis() || 1;
    return { r, label: `≤ ${fmtLen(r * scale)}` };
  }

  /** Clusters of the selected points: each point joins the first cluster seed within r (seeds in a grid). */
  clusters(d, r) {
    const list = [];
    for (let g = 0; g < d.ng; g++) if (this.sel[g]) list.push(g);
    if (!(r < Infinity)) return [list];
    const grid = new Map(), out = [], gp = d.gp, r2 = r * r;
    const key = (x, y, z) => `${x},${y},${z}`;
    for (const g of list) {
      const x = gp[3 * g], y = gp[3 * g + 1], z = gp[3 * g + 2];
      const cx = Math.floor(x / r), cy = Math.floor(y / r), cz = Math.floor(z / r);
      let found = null;
      for (let i = -1; i <= 1 && !found; i++) for (let j = -1; j <= 1 && !found; j++) for (let k = -1; k <= 1 && !found; k++) {
        const cell = grid.get(key(cx + i, cy + j, cz + k));
        if (cell) for (const c of cell) { const s = c.seed; if ((gp[3 * s] - x) ** 2 + (gp[3 * s + 1] - y) ** 2 + (gp[3 * s + 2] - z) ** 2 <= r2) { found = c; break; } }
      }
      if (found) { found.items.push(g); continue; }
      const c = { seed: g, items: [g] };
      out.push(c);
      const kk = key(cx, cy, cz);
      if (!grid.has(kk)) grid.set(kk, []);
      grid.get(kk).push(c);
    }
    return out.map((c) => c.items);
  }

  weld(again = false) {
    this.syncMesh();
    const d = this.data();
    if (!d || this.count < 2) { this.app.toast('Select at least two points to weld', '', 1500); return; }
    const geom = d.geom, pos = geom.attributes.position;
    const verts = this.selectedVerts(d);
    const groups = this.clusters(d, this.weldInfo().r).filter((c) => c.length > 1);
    if (!groups.length) {
      if (!again) { this.lastWeld = { entry: null, verts }; this.render(); this.app.toast('No selected points are that close — move the Weld slider right', '', 2000); } // its slider shows
      return;
    }
    // vertices whose normals change: every copy of the moved points and of their neighbours
    const moved = new Uint8Array(d.ng);
    for (const c of groups) for (const g of c) moved[g] = 1;
    const I = geom.index.array, nI = geom.index.count, touch = new Set();
    for (let i = 0; i + 2 < nI; i += 3) {
      if (moved[d.gid[I[i]]] || moved[d.gid[I[i + 1]]] || moved[d.gid[I[i + 2]]]) for (let k = 0; k < 3; k++) { const g = d.gid[I[i + k]]; for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) touch.add(d.gItems[j]); }
    }
    const snap = this.snapshot(geom, [...touch]);
    // each cluster to its middle (all copies of its points)
    let merged = 0;
    for (const c of groups) {
      let x = 0, y = 0, z = 0;
      for (const g of c) { x += d.gp[3 * g]; y += d.gp[3 * g + 1]; z += d.gp[3 * g + 2]; }
      x /= c.length; y /= c.length; z /= c.length;
      for (const g of c) for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) pos.setXYZ(d.gItems[j], x, y, z);
      merged += c.length - 1;
    }
    pos.needsUpdate = true;
    // triangles with two corners now in one place are gone
    const same = (a, b) => pos.getX(a) === pos.getX(b) && pos.getY(a) === pos.getY(b) && pos.getZ(a) === pos.getZ(b);
    const removed = this.compact(geom, (a, b, c) => !(same(a, b) || same(b, c) || same(a, c)));
    this.changed(geom);
    this.smoothNormals(geom, touch);
    const entry = this.pushUndo(geom, snap, verts, 'Weld');
    this.lastWeld = { entry, verts };
    this.selectVerts(verts);
    if (!again) this.app.toast(`Welded ${merged.toLocaleString()} point${merged > 1 ? 's' : ''} away · −${removed.toLocaleString()} triangles · the slider adjusts it · ⌘Z undoes`, '', 2500);
  }

  /** Moving the Weld slider right after Weld: redo it at the new strength (one undo step). */
  reweld() {
    const lw = this.lastWeld, st = this.app.undoStack || [];
    if (!lw || (lw.entry && st[st.length - 1] !== lw.entry)) { this.lastWeld = null; return; }
    if (this._rw) return;
    this._rw = requestAnimationFrame(() => {
      this._rw = 0;
      const cur = this.lastWeld;
      if (!cur) return;
      this._quiet = true; // the box stays (its slider is being dragged)
      try {
        if (cur.entry) {
          if (st[st.length - 1] !== cur.entry) { this.lastWeld = null; return; }
          st.pop();
          cur.entry.undo(true);
        }
        this.selectVerts(cur.verts);
        this.lastWeld = null;
        this.weld(true);
        if (!this.lastWeld) this.lastWeld = { entry: null, verts: cur.verts }; // nothing that close now: keep following the slider
      } finally { this._quiet = false; }
      const out = document.querySelector('.vsel-weld-out');
      if (out) out.textContent = this.weldInfo().label;
    });
  }

  /** One normal per point (smooth across texture seams) for the given vertices, from the triangles around them. */
  /** Holes an edit left (Flatten): { loops, F, ver } — asked about in the box and outlined in the view. */
  setHoles(h) {
    this.holes = h;
    const geo = this.holeLines.geometry;
    if (h && this.mesh) {
      geo.setAttribute('position', new THREE.BufferAttribute(holeOutline(this.data(), h.loops), 3));
      geo.computeBoundingSphere();
    }
    this.holeLines.visible = !!h;
    this.syncBox();
  }

  /** The holes are still the ones found (nothing edited the mesh since). */
  get holesLive() {
    const h = this.holes;
    if (h && (!this.mesh || this.mesh.geometry.userData.editVer !== h.ver)) { this.holes = null; this.holeLines.visible = false; }
    return !!this.holes;
  }

  fillHoles() {
    if (!this.holesLive) return;
    const t0 = performance.now(), h = this.holes;
    this.setHoles(null);
    const r = fillHoles(this, h.loops, h.F);
    this.syncBox();
    if (!r) { this.app.toast('Couldn\'t fill these holes', 'warn', 2000); return; }
    this.app.toast(`Filled ${r.holes} hole${r.holes > 1 ? 's' : ''} with ${r.tris.toLocaleString()} triangles${r.textured ? ' · texture from around' : ''} · ⌘Z undoes`, '', 2500);
    return { ...r, ms: performance.now() - t0 };
  }

  /** New normals for the vertices around moved points: each vertex from its own triangles, then the copies of a
   *  point that face about the same way (within 45°: a texture seam, a smooth surface) share one — hard edges stay hard. */
  smoothNormals(geom, verts) {
    const nrm = geom.attributes.normal;
    if (!nrm || !verts.size) return;
    const d = this.data();
    const want = new Uint8Array(d.ng);
    for (const v of verts) want[d.gid[v]] = 1;
    const nv = geom.attributes.position.count, acc = new Float64Array(nv * 3), I = geom.index.array, nI = geom.index.count, P = d.P;
    for (let i = 0; i + 2 < nI; i += 3) {
      const a = I[i], b = I[i + 1], c = I[i + 2];
      if (!want[d.gid[a]] && !want[d.gid[b]] && !want[d.gid[c]]) continue;
      const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
      const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) { acc[3 * v] += nx; acc[3 * v + 1] += ny; acc[3 * v + 2] += nz; }
    }
    const unit = (v) => { const l = Math.hypot(acc[3 * v], acc[3 * v + 1], acc[3 * v + 2]); return l > 1e-30 ? [acc[3 * v] / l, acc[3 * v + 1] / l, acc[3 * v + 2] / l] : null; };
    for (let g = 0; g < d.ng; g++) {
      if (!want[g]) continue;
      const cs = [];
      for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) { const v = d.gItems[j], u = unit(v); if (u) cs.push([v, u]); }
      for (const [v, u] of cs) {
        let x = 0, y = 0, z = 0;
        for (const [w, o] of cs) if (u[0] * o[0] + u[1] * o[1] + u[2] * o[2] > 0.7071) { x += acc[3 * w]; y += acc[3 * w + 1]; z += acc[3 * w + 2]; }
        const l = Math.hypot(x, y, z) || 1;
        nrm.setXYZ(v, x / l, y / l, z / l);
      }
    }
    nrm.needsUpdate = true;
  }

}


/** Distance from (px, py) to the segment (ax, ay)–(bx, by), in pixels. */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
