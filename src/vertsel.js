// Select points (mesh edit): pick vertices of the edited mesh with a marquee, a lasso or a brush, then delete them
// or weld them together (from "close ones merge" up to "all into one point").
//
// Vertices are handled by position: a scan splits every vertex on a texture seam into copies, and they move and
// go together. By default only points you can see are picked (a ray from the eye must reach them); "Through" also
// picks the hidden ones. Edits rewrite the same index buffer (like Simplify) and go onto the ⌘Z stack.
import { polyTip, isDoubleClick } from './polytip.js';
import { quadInfo, quadOfTriangle, isDiagonal } from './primitives.js';
import * as THREE from 'three';
import { followBehind } from './behind.js';
import { MeshBVH } from 'three-mesh-bvh';
import { settings, setSetting } from './settings.js';
import { icon } from './icons.js';
import { bindBrushKeys } from './brushkeys.js';
import { SCULPT_MODES, sculptRing } from './sculpt.js';
import { geometryEdited, fmtLen } from './simplify.js';
import { flatten, autoMark } from './flatten.js';
import { extrude, bevel, MESH_OPS, growOnce } from './meshops.js';
import { SYM_AXES, symCentre } from './symmetry.js';
import { parseLength } from './gizmo.js';
import { formatLen } from './scale.js';
import { fillHoles, holeOutline } from './holes.js';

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
    this.points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffd84d, size: 6, sizeAttenuation: false, depthTest: false, transparent: true }));
    this.points.matrixAutoUpdate = false; this.points.matrixWorldAutoUpdate = false;
    this.points.renderOrder = 3; this.points.raycast = () => {}; this.points.visible = false;
    app.viewer.helpers.add(this.points);
    // the selection's edges (both ends selected) and faces (all three corners) light up too
    this.selFaces = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffcc33, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.selEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9, depthTest: false }));
    for (const o of [this.selFaces, this.selEdges]) {
      o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; o.raycast = () => {}; o.visible = false; o.frustumCulled = false;
      app.viewer.helpers.add(o);
    }
    this.selFaces.renderOrder = 2; this.selEdges.renderOrder = 3;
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

  // ---------------------------------------------------------------- UI
  render() {
    if (this.app.tool === 'meshop' && this.app.meshEdit) { this.renderOp(); return; }
    const s = settings, mode = s.vselMode;
    const seg = (id, label, title) => `<button class="${this.active && mode === id ? 'active' : ''}" data-m="${id}" title="${title}">${label}</button>`;
    const w = this.weldInfo();
    this.box.innerHTML = `
      <div class="paint-row">
        <div class="segmented paint-mode" role="group" aria-label="Selection shape">
          <button class="vsel-pick ${!this.app.tool ? 'active' : ''}" data-m="select" title="Select (V) — click points, edges or faces; drag to orbit" aria-label="Select">${icon('pick')}</button>${seg('lasso', 'Lasso', 'Draw around the points (L)')}${seg('poly', 'Polyline', 'Click corners around the points; click the first one, double-click or Enter to finish (Shift+L)')}${seg('marquee', 'Marquee', 'Drag a rectangle (M)')}${seg('brush', 'Brush', 'Paint over the points (P)')}
        </div>
        <div class="segmented paint-mode vsel-reach" role="group" aria-label="Which points">
          <button class="${s.vselThrough ? '' : 'active'}" data-t="0" title="Only points you can see (X toggles)">Visible</button>
          <button class="${s.vselThrough ? 'active' : ''}" data-t="1" title="Also points behind walls and the surface (X toggles)">Through walls</button>
        </div>
        ${mode === 'brush' ? `<span class="paint-sliders vsel-size"><label title="Brush size on screen ([ and ])">Size <input type="range" data-k="vselSize" min="4" max="200" step="1" value="${s.vselSize}"><output>${s.vselSize}</output></label></span>` : ''}
      </div>
      <div class="paint-row">
        <span class="vsel-count">${this.countLabel()}</span>
        <button class="btn small" data-p="all" title="Select all points (⌘A)">All</button>
        <button class="btn small" data-p="invert" title="Select the others">Invert</button>
        <button class="btn small" data-p="none" title="Clear the selection (Esc)"${this.count ? '' : ' disabled'}>None</button>
      </div>
      <div class="paint-row paint-sliders">
        <label title="How far apart points may be and still merge — at the right end everything becomes one point">Weld <input type="range" data-k="vselWeld" min="0" max="1" step="0.01" value="${s.vselWeld}"${this.count > 1 || this.lastWeld ? '' : ' disabled'}><output class="vsel-weld-out">${w.label}</output></label>
        <button class="btn small" data-p="weld" title="Merge the selected points that are this close (move them to their middle)"${this.count > 1 ? '' : ' disabled'}>Weld</button>
        <button class="btn small danger" data-p="delete" title="Remove the selected points and their triangles (Delete)"${this.count ? '' : ' disabled'}>${icon('trash')}<span>Delete</span></button>
      </div>
      <div class="paint-row vsel-model">
        <button class="btn small" data-p="extrude" title="Pull the selected faces (or edges) out, with walls along their sides — the pointer sets the distance, a click ends (E). Each goes along its own normal"${this.count ? '' : ' disabled'}>${icon('extrude')}<span>Extrude</span></button>
        <button class="btn small" data-p="inset" title="Make the selected faces smaller inside their border, with a ring of new faces around them — moving the pointer towards their middle insets deeper, a click ends (I)"${this.count ? '' : ' disabled'}>${icon('inset')}<span>Inset</span></button>
        <button class="btn small" data-p="bevel" title="Cut the selected edges off into slanted faces — moving the pointer away makes them wider, a click ends (⌘B)"${this.count > 1 ? '' : ' disabled'}>${icon('bevel')}<span>Bevel</span></button>
      </div>
      <div class="paint-row vsel-sub">
        <div class="btn-group" role="group" aria-label="Subdivide the mesh">
          <button class="btn small" data-p="subdiv" title="Split every face of the mesh into quads (a quad into 4) — the shape stays as it is">Subdivide</button>
          <button class="btn small" data-p="subsmooth" title="Split every face into quads and round the mesh (Catmull-Clark) — a cube becomes a rounded box">Smooth</button>
        </div>
      </div>
      <div class="paint-row paint-sliders vsel-flat">
        <button class="btn small" data-p="automark" title="Lasso roughly around a bump, then keep only what sticks out of the surface around it (and what lies under it)"${this.count ? '' : ' disabled'}>Auto-mark</button>
        <button class="btn small" data-p="flatten" title="Rebuild the selection as the surface around it — removes bumps and blobs"${this.count ? '' : ' disabled'}>Flatten</button>
        <label title="How many rings of points outside the selection ease into the flat patch">Blend <input type="range" data-k="vselBlend" min="0" max="6" step="1" value="${s.vselBlend}"><output>${s.vselBlend}</output></label>
        <label class="simp-merge" title="Merge the crowded points of the flattened patch to the spacing around it"><input type="checkbox" data-c="vselThin"${s.vselThin ? ' checked' : ''}> Thin</label>
        <label class="simp-merge" title="Repaint the patch with the texture of the ground beside it"><input type="checkbox" data-c="vselTex"${s.vselTex ? ' checked' : ''}> Texture</label>
      </div>
      ${this.holesLive ? `<div class="paint-row vsel-holes">
        <span class="vsel-holes-q">${icon('warn')}<span>Flatten left <b>${this.holes.loops.length}</b> hole${this.holes.loops.length > 1 ? 's' : ''} (outlined in red) — fill them?</span></span>
        <button class="btn small primary" data-p="fillholes" title="Close them with triangles as dense as the mesh around, textured like the ground beside them">Fill holes</button>
        <button class="btn small" data-p="leaveholes" title="Keep the holes">Leave</button>
      </div>` : ''}
      ${this.docked ? '' : `<div class="paint-row">
        <span class="paint-tip">${this.tip()}</span>
        <button class="btn small" data-p="undo" title="Undo (⌘Z)">Undo</button>
        <button class="btn small" data-p="close" title="Back to looking around the mesh">Done</button>
      </div>`}`;
    for (const b of this.box.querySelectorAll('[data-m]')) b.onclick = () => (b.dataset.m === 'select' ? this.app.setTool(null) : this.app.vselMode(b.dataset.m));
    for (const b of this.box.querySelectorAll('[data-t]')) b.onclick = () => this.setThrough(b.dataset.t === '1');
    for (const c of this.box.querySelectorAll('[data-c]')) c.onchange = (e) => setSetting(c.dataset.c, e.target.checked);
    const on = (k, fn) => { const b = this.box.querySelector(`[data-p="${k}"]`); if (b) b.onclick = fn; };
    on('all', () => this.selectAll());
    on('invert', () => this.invert());
    on('none', () => this.clear());
    on('weld', () => this.weld());
    on('delete', () => this.deletePoints());
    on('extrude', () => extrude(this.app));
    on('inset', () => extrude(this.app, 'inset'));
    on('bevel', () => bevel(this.app));
    on('subdiv', () => this.app.subdivide([this.mesh], false));
    on('subsmooth', () => this.app.subdivide([this.mesh], true));
    on('flatten', () => { flatten(this); this.app.toolDone(); }); // then Select: a click away closes the box
    on('automark', () => autoMark(this));
    on('undo', () => this.app.undoDelete());
    on('fillholes', () => { this.fillHoles(); this.app.toolDone(); });
    on('leaveholes', () => this.setHoles(null));
    on('close', () => this.app.setTool(null));
    for (const r of this.box.querySelectorAll('input[type=range]')) {
      r.oninput = () => {
        const k = r.dataset.k;
        setSetting(k, +r.value);
        if (k === 'vselSize') { r.nextElementSibling.textContent = r.value; this.updateRing(); return; }
        if (k === 'vselBlend') { r.nextElementSibling.textContent = r.value; return; }
        this.box.querySelector('.vsel-weld-out').textContent = this.weldInfo().label;
        this.reweld();
      };
    }
  }

  /** A Modeling tool is on: its own settings instead of the selection tools. */
  renderOp() {
    const s = settings, op = s.meshOp || 'extrude', O = MESH_OPS.find((o) => o[0] === op) || MESH_OPS[0];
    const step = formatLen(0.01);
    const amt = (key, label, title) => `<div class="paint-row vsel-amt">
        <label title="${title}">${label}</label>
        <input class="num" type="text" data-amt="${key}" value="${formatLen(s[key])}" title="${title} — type a length (12cm, 0.5m, a bare number in the app's unit)">
        <button class="btn small primary" data-p="apply" title="Apply this amount to the selection now"${this.count ? '' : ' disabled'}>Apply</button>
      </div>`;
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
        <div class="paint-row sym-row"><label title="Mirror every stroke across a plane: pick the axis it stands square to (the mesh's own axis closest to it)">Symmetry</label>
          <div class="segmented paint-mode sym-axes" role="radiogroup" aria-label="Symmetry axis">${[['', 'Off', 'No symmetry'], ...SYM_AXES.map(([a, l]) => [a, l, `Mirror across the plane square to ${l}${a === 'z' ? ' (up)' : a === 'y' ? ' (depth)' : ''}`])].map(([a, l, t]) => `<button role="radio" aria-checked="${(s.sculptSym || '') === a}" class="${(s.sculptSym || '') === a ? 'active' : ''}${a ? ` ax-${a}` : ''}" data-sym="${a}" title="${t}">${l}</button>`).join('')}</div></div>
        ${s.sculptSym ? `<div class="paint-row vsel-amt sym-off"><label title="Where the plane stands: its distance from the mesh's origin along ${s.sculptSym.toUpperCase()}">Offset</label>
          <input class="num" type="text" data-symoff value="${formatLen(s.sculptSymOffset || 0)}" title="Type a length (12cm, -0.5m, a bare number in the app's unit) · ↑ ↓ step">
          <button class="btn small" data-p="symcentre" title="Put the plane through the middle of the mesh">Centre</button>
          <button class="btn small" data-p="symzero" title="Back to the mesh's origin (0)">Origin</button></div>` : ''}`;
    } else if (op === 'grow') {
      const gm = s.growMode || 'rings', seg = (v, l, t) => `<button role="radio" aria-checked="${gm === v}" class="${gm === v ? 'active' : ''}" data-gm="${v}" title="${t}">${l}</button>`;
      const dis = this.count ? '' : ' disabled';
      body = `<div class="segmented paint-mode" role="radiogroup" aria-label="Grow by">${seg('rings', 'Rings', 'Steps along the edges: each ring takes in the next row of neighbours')}${seg('dist', 'Distance', 'How far along the surface from the selection')}</div>
        ${gm === 'rings'
          ? `<div class="paint-row paint-sliders"><label title="Rows of neighbours per press">Rings <input type="range" data-gr min="1" max="20" step="1" value="${s.growRings}"><output>${s.growRings}</output></label></div>`
          : `<div class="paint-row vsel-amt"><label title="How far along the surface">Distance</label><input class="num" type="text" data-gd value="${formatLen(s.growDist)}" title="Type a length (12cm, 0.5m, a bare number in the app's unit) · Enter grows, Shift+Enter shrinks"></div>`}
        <div class="paint-row grow-btns"><button class="btn small" data-p="shrink" title="Give back the outer ring / this distance of the selection"${dis}>${icon('minus')}<span>Shrink</span></button><button class="btn small primary" data-p="grow" title="Take in this much more around the selection"${dis}>${icon('plus')}<span>Grow</span></button></div>`;
    } else if (op === 'bevel') body = amt('bevelWidth', 'Width', 'How far the cut goes along the sides — points: their corner is cut off; edges: a slanted face along them');
    else body = `<div class="paint-row paint-sliders">
        <label title="How far apart points may be and still merge — at the right end everything becomes one point">Weld <input type="range" data-k="vselWeld" min="0" max="1" step="0.01" value="${s.vselWeld}"${this.count > 1 || this.lastWeld ? '' : ' disabled'}><output class="vsel-weld-out">${this.weldInfo().label}</output></label>
        <button class="btn small primary" data-p="weld" title="Merge the selected points that are this close"${this.count > 1 ? '' : ' disabled'}>Weld</button>
      </div>`;
    this.box.innerHTML = `
      <div class="paint-row vsel-op-head">
        <span class="vsel-op-name">${icon(O[2])}<b>${O[1]}</b>${O[3] ? `<kbd>${O[3]}</kbd>` : ''}</span>
        <button class="btn small" data-p="select" title="Back to Select (V)">${icon('pick')}<span>Select</span></button>
      </div>
      <div class="vsel-op-hint">${O[4]}${op === 'draw' ? ' · Shift: sides at 15° steps (Free)' : op === 'grow' ? ((s.growMode || 'rings') === 'dist' ? ` · Shift: steps of ${step}` : '') : op !== 'weld' && op !== 'sculpt' ? ` · Shift: steps of ${step}` : ''}</div>
      ${op === 'sculpt' ? '' : `<div class="paint-row"><span class="vsel-count">${this.countLabel()}</span></div>`}
      ${body}`;
    const on = (k, fn) => { const b = this.box.querySelector(`[data-p="${k}"]`); if (b) b.onclick = fn; };
    on('select', () => this.app.setTool(null));
    on('weld', () => this.weld());
    on('grow', () => growOnce(this.app, 1));
    on('shrink', () => growOnce(this.app, -1));
    for (const b of this.box.querySelectorAll('[data-gm]')) b.onclick = () => { setSetting('growMode', b.dataset.gm); this.render(); };
    const gr = this.box.querySelector('[data-gr]');
    if (gr) gr.oninput = () => { setSetting('growRings', +gr.value); gr.nextElementSibling.textContent = gr.value; };
    const gd = this.box.querySelector('[data-gd]');
    if (gd) {
      const read = () => { const v = parseLength(gd.value); if (v == null || !(v > 0)) { gd.value = formatLen(s.growDist); return null; } setSetting('growDist', v); gd.value = formatLen(v); return v; };
      gd.onchange = read;
      gd.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (read() != null) growOnce(this.app, e.shiftKey ? -1 : 1); } };
    }
    for (const b of this.box.querySelectorAll('[data-sym]')) b.onclick = () => { setSetting('sculptSym', b.dataset.sym); this.render(); };
    const so = this.box.querySelector('[data-symoff]');
    if (so) {
      const set = (v) => { setSetting('sculptSymOffset', v); so.value = formatLen(v); };
      so.onchange = () => { const v = parseLength(so.value); if (v == null) so.value = formatLen(s.sculptSymOffset || 0); else set(v); };
      so.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); so.onchange(); so.blur(); }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set(+((s.sculptSymOffset || 0) + (e.key === 'ArrowUp' ? 1 : -1) * 0.01 * (e.shiftKey ? 10 : 1)).toFixed(4)); }
      };
    }
    on('symcentre', () => { if (this.mesh) { setSetting('sculptSymOffset', +symCentre(this.mesh, s.sculptSym).toFixed(4)); this.render(); } });
    on('symzero', () => { setSetting('sculptSymOffset', 0); this.render(); });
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
    const inp = this.box.querySelector('[data-amt]');
    if (inp) {
      const read = () => { const v = parseLength(inp.value); if (v == null || v < 0) { inp.value = formatLen(s[inp.dataset.amt]); return null; } setSetting(inp.dataset.amt, v); inp.value = formatLen(v); return v; };
      inp.onchange = read;
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = read(); if (v != null) apply(v); } };
      const apply = (v) => {
        if (!this.count || !(v > 0)) return;
        if (op === 'bevel') bevel(this.app, null, { value: v }); else extrude(this.app, op, null, { value: v });
        this.render();
      };
      on('apply', () => { const v = read(); if (v != null) apply(v); });
    }
    const r = this.box.querySelector('input[type=range]:not([data-sk]):not([data-gr])');
    if (r) r.oninput = () => { setSetting('vselWeld', +r.value); this.box.querySelector('.vsel-weld-out').textContent = this.weldInfo().label; this.reweld(); };
  }

  tip() {
    const t = this.app.isTouch;
    if (!this.active) return t ? 'Pick Lasso, Polyline, Marquee or Brush to select more' : 'L lasso · ⇧L polyline · M marquee · P brush to select more · Esc clears';
    const m = settings.vselMode;
    const how = m === 'marquee' ? 'Drag a rectangle over points' : m === 'lasso' ? 'Draw around points' : m === 'poly' ? 'Click corners around points — click the first corner, double-click or Enter to finish; Backspace takes the last one back' : 'Paint over points';
    if (t) return `${how} (start on the mesh; drag elsewhere to turn)`;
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
    if (settings.vselThrough) return () => true;
    const geom = d.geom;
    if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
    const bvh = geom.userData.paintBvh, cam = this.app.viewer.camera;
    const inv = this.mesh.matrixWorld.clone().invert();
    const eye = cam.position.clone().applyMatrix4(inv);
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld).transformDirection(inv).normalize();
    if (!geom.boundingSphere) geom.computeBoundingSphere();
    const far = geom.boundingSphere.radius * 4 + eye.distanceTo(geom.boundingSphere.center);
    const ortho = !!cam.isOrthographicCamera, ray = new THREE.Ray(), p = new THREE.Vector3();
    const eps = d.edge * 0.25;
    return (g) => {
      p.fromArray(d.gp, 3 * g);
      if (ortho) { ray.direction.copy(fwd); ray.origin.copy(p).addScaledVector(fwd, -far); }
      else { ray.origin.copy(eye); ray.direction.subVectors(p, eye); }
      const dist = ortho ? far : ray.direction.length();
      if (!ortho) ray.direction.multiplyScalar(1 / dist);
      const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, dist - eps - dist * 1e-5);
      return !h;
    };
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
    const poly = g.pts;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const [x, y] of poly) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    this.syncMesh();
    if (!this.sel || this.sel.length !== g.d.ng) { this.sel = new Uint8Array(g.d.ng); this.count = 0; }
    this.apply(this.inRegion(g, (x, y) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1 && inPoly(poly, x, y)), g.op);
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
      if (!this.active || this.drag || app.spacePan) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return; // right / middle: orbit, pan as usual
      if (e.metaKey || e.ctrlKey) return; // ⌘/Ctrl+drag: orbit the view
      this.syncMesh();
      if (settings.vselMode === 'poly') { e.preventDefault(); e.stopImmediatePropagation(); this.polyClick(e); return; }
      const d = this.data();
      if (!d) return;
      // touch: start on the mesh to select (elsewhere one finger turns the view)
      if (e.pointerType !== 'mouse') { const h = app.pick({ x: e.clientX, y: e.clientY }); if (!h || h.object !== this.mesh) return; }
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
          this.apply(this.inRegion(g, (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1), g.op);
        } else if (mode === 'lasso' && g.pts.length > 2) {
          const poly = g.pts;
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (const [x, y] of poly) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
          this.apply(this.inRegion(g, (x, y) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1 && inPoly(poly, x, y)), g.op);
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

  /** Visible points whose screen position passes test(x, y). */
  inRegion(g, test) {
    const { sx, sy } = g.scr, out = new Set();
    for (let i = 0; i < sx.length; i++) {
      const x = sx[i];
      if (x !== x || !test(x, sy[i])) continue;
      if (g.vis(i)) out.add(i);
    }
    return out;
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
    const set = this.inRegion(g, (px, py) => (px - x) ** 2 + (py - y) ** 2 <= r * r);
    this.apply(set, g.op === 'sub' ? 'sub' : 'add', true);
  }

  finishBrush() {
    this.lastWeld = null;
    if (this.selType === 'edge' || this.selType === 'face') { const d = this.data(); if (d) { this.sel = this.whole(d, this.sel); this.recount(); } }
    else if (this.count) this.lockType('point');
  }

  /** Change the selection: set (replace), add or sub. */
  apply(set, op, quiet = false, kind = 'point') {
    const sel = this.sel;
    // Edges / Faces: an area takes only the whole edges / faces inside it (the brush: when it lifts)
    if (op !== 'sub' && !quiet && (this.selType === 'edge' || this.selType === 'face')) {
      const d = this.data(), m = d && new Uint8Array(d.ng);
      if (m) { for (const i of set) m[i] = 1; const w = this.whole(d, m); set = new Set(); for (let i = 0; i < w.length; i++) if (w[i]) set.add(i); }
    }
    if (op === 'set') sel.fill(0);
    for (const i of set) sel[i] = op === 'sub' ? 0 : 1;
    if (op !== 'sub' && set.size && !quiet) this.lockType(kind);
    this.recount();
    if (!quiet) this.lastWeld = null;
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
      for (const f of el.faces) {
        if (!f.every((g) => sel[g])) continue;
        faces++;
        for (let k = 1; k + 1 < f.length; k++) { at(f[0], a); at(f[k], b); at(f[k + 1], c); area += b.sub(a).cross(c.sub(a)).length() / 2; }
      }
      for (let i = 0; i < el.edges.length; i += 2) if (sel[el.edges[i]] && sel[el.edges[i + 1]]) edges++;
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
      const el = this.elements(d), sel = this.sel;
      let k = 0;
      if (this.selType === 'face') { for (const c of el.faces) if (c.every((g) => sel[g])) k++; }
      else for (let i = 0; i < el.edges.length; i += 2) if (sel[el.edges[i]] && sel[el.edges[i + 1]]) k++;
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
  invert() { this.syncMesh(); const d = this.data(); if (!d) return; const s = this.sel || new Uint8Array(d.ng); for (let i = 0; i < d.ng; i++) s[i] = d.used[i] && !s[i] ? 1 : 0; this.sel = s; this.lastWeld = null; this.recount(); this.recordSel(); }
  clear() { if (this.sel) this.sel.fill(0); this.lastWeld = null; this.recount(); this.recordSel(); }

  /** A change of the point selection is a step of ⌘Z / ⌘⇧Z (on the same mesh, while its points are unchanged). */
  recordSel() {
    const g = this.mesh?.geometry;
    if (!g) { this._rec = null; return; }
    const d = this.data(); if (!d) return;
    const idx = [];
    if (this.sel && this.sel.length === d.ng) for (let i = 0; i < d.ng; i++) if (this.sel[i]) idx.push(i);
    const cur = { g, ng: d.ng, idx: Uint32Array.from(idx) };
    let prev = this._rec;
    this._rec = cur;
    if (this.app._replaying) return;
    if (!prev || prev.g !== g || prev.ng !== d.ng) prev = { g, ng: d.ng, idx: new Uint32Array(0) }; // another mesh or edited points: from none
    if (prev.idx.length === cur.idx.length && prev.idx.every((v, i) => v === cur.idx[i])) return;
    const ok = (r) => this.mesh?.geometry === r.g && this.data()?.ng === r.ng;
    const go = (r) => {
      if (!ok(r)) return;
      this.sel = new Uint8Array(r.ng);
      for (const i of r.idx) this.sel[i] = 1;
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
    this.selEdges.visible = on && t !== 'point';
    this.selFaces.visible = on && (t === 'face' || !t);
    if (!on) return;
    this.showEdgesFaces(d);
    if (!pts.visible) return;
    const arr = new Float32Array(this.count * 3);
    let k = 0;
    for (let g = 0; g < this.sel.length; g++) if (this.sel[g]) { arr[k++] = d.gp[3 * g]; arr[k++] = d.gp[3 * g + 1]; arr[k++] = d.gp[3 * g + 2]; }
    pts.geometry.dispose();
    pts.geometry = new THREE.BufferGeometry();
    pts.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    pts.material.size = this.count < 2000 ? 6 : this.count < 20000 ? 4 : 3; // many points: smaller dots, the mesh still shows
    this.update();
  }

  /** The whole faces (a quad as one: no half quads lit along a diagonal) and edges of the selection, lit up.
   *  Faces mode: only the edges of the selected faces. */
  showEdgesFaces(d) {
    const sel = this.sel, el = this.elements(d), F = [], E = [];
    const faceOnly = this.selType === 'face', inFace = faceOnly ? new Set() : null;
    const ek = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
    for (const c of el.faces) {
      if (!c.every((g) => sel[g])) continue;
      for (let k = 1; k + 1 < c.length; k++) F.push(c[0], c[k], c[k + 1]);
      if (inFace) for (let k = 0; k < c.length; k++) inFace.add(ek(c[k], c[(k + 1) % c.length]));
    }
    const X = el.edges;
    for (let i = 0; i < X.length; i += 2) {
      const a = X[i], b = X[i + 1];
      if (sel[a] && sel[b] && (!inFace || inFace.has(ek(a, b)))) E.push(a, b);
    }
    const pos = new THREE.BufferAttribute(d.gp, 3);
    const big = d.ng > 65535;
    for (const [o, list] of [[this.selFaces, F], [this.selEdges, E]]) {
      o.geometry.dispose();
      o.geometry = new THREE.BufferGeometry();
      o.geometry.setAttribute('position', pos);
      o.geometry.setIndex(new THREE.BufferAttribute(big ? new Uint32Array(list) : new Uint16Array(list), 1));
    }
    this.selEdges.material.opacity = E.length > 60000 ? 0.5 : 0.9; // many edges: lighter, the mesh still shows
  }

  update() {
    if ((this.points.visible || this.holeLines.visible) && this.mesh) {
      this.mesh.updateWorldMatrix(true, false);
      for (const o of [this.points, this.holeLines, this.selFaces, this.selEdges]) o.matrixWorld.copy(this.mesh.matrixWorld);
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
    const snap = this.snapshot(geom, []);
    const removed = this.compact(geom, (a, b, c) => !sel[gid[a]] && !sel[gid[b]] && !sel[gid[c]]);
    const n = this.count;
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
    if (!groups.length) { if (!again) this.app.toast('No selected points are that close — move the Weld slider right', '', 2000); return; }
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
      const out = this.box.querySelector('.vsel-weld-out');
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

function inPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (px, py) to the segment (ax, ay)–(bx, by), in pixels. */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
