// FreeDee — app wiring: loading, walking, UI.
import { duplicateNode } from './duplicate.js';
import { ObjectSelect } from './objsel.js';
import * as THREE from 'three';
import { orientedBox } from './obb.js';
import { colorPicker } from './colorpicker.js';

/**
 * A texture's identity for "same material": its image, not the Texture object (copies with other tiling,
 * offset or rotation share it). Separately loaded copies of one image match by a tiny pixel fingerprint.
 */
const texKeys = new WeakMap();
let texCanvas;
function textureKey(t) {
  const img = t.source?.data ?? t.image;
  if (!img || typeof img !== 'object') return `src:${t.source?.uuid || t.uuid}`;
  if (texKeys.has(img)) return texKeys.get(img);
  let key = `src:${t.source?.uuid || t.uuid}`;
  try {
    const w = img.width || img.videoWidth, h = img.height || img.videoHeight;
    if (w && h && (img instanceof HTMLImageElement || img instanceof HTMLCanvasElement || img instanceof ImageBitmap)) {
      texCanvas ||= Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
      const g = texCanvas.getContext('2d', { willReadFrequently: true });
      g.clearRect(0, 0, 8, 8);
      g.drawImage(img, 0, 0, 8, 8);
      const d = g.getImageData(0, 0, 8, 8).data;
      let fp = '';
      for (let i = 0; i < d.length; i += 4) fp += ((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4)).toString(16).padStart(3, '0');
      key = `img:${w}x${h}:${fp}`;
    } else if (img.data && w && h) { // raw pixel data (DataTexture, some loaders): sample it
      const d = img.data, step = Math.max(1, Math.floor(d.length / 64));
      let fp = '';
      for (let i = 0; i < d.length; i += step) fp += (d[i] >> 4).toString(16);
      key = `raw:${w}x${h}:${fp}`;
    }
  } catch { /* cross-origin or compressed: fall back to the shared source */ }
  texKeys.set(img, key);
  return key;
}

// Material switch: the looks of each kind (the first is picked when the kind is chosen); the rest sit under "…"
const LOOK_CATS = { solid: ['solid', 'unlit', 'clay'], texture: ['original', 'uv', 'vcolor'], shader: ['matcap', 'rim', 'toon', 'xray'] };
const LOOK_SHORT = { copy: 'Picked', solid: 'Lit', unlit: 'Flat', clay: 'Clay', original: 'Original', uv: 'UV grid', vcolor: 'Vertex', matcap: 'Matcap', rim: 'Rim', toon: 'Toon', xray: 'X-ray' };
const LOOK_CAT_OF = Object.fromEntries(Object.entries(LOOK_CATS).flatMap(([c, ids]) => ids.map((id) => [id, c])));
const lookCategory = (mode) => mode === 'copy' ? 'texture' : LOOK_CAT_OF[mode] || 'more';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Viewer, ENV_NAMES } from './viewer.js';
import { Input } from './input.js';
import { Player, buildCollider, findSpawn, groundFromPoints, objectForFace } from './physics.js';
import { ModelManager, UP_AXES } from './models.js';
import { loadLocalFiles, loadURL, filesFromDataTransfer, filesFromInput, MODEL_EXTS, IMAGE_EXTS } from './loaders.js';
import { UNITS, unitLabel, formatLen, lenUnit } from './scale.js';
import { TreePanel, isLocked } from './tree.js';
import { PRIMITIVES, makePrimitive, quadEdges, flipQuads } from './primitives.js';
import { extrude, bevel, bindMeshTools, MESH_OPS } from './meshops.js';
import { drawCancel } from './draw.js';
import { PrimPanel } from './primpanel.js';
import { MODES as OSEL_MODES } from './objsel.js';
const OSEL_ICON = { marquee: 'osel', lasso: 'oselLasso', poly: 'oselPoly', brush: 'oselBrush' };
import { MeasureTool } from './measure.js';
import { Painter } from './paint.js';
import { Simplifier } from './simplify.js';
import { VertexSelect } from './vertsel.js';
import { Gizmo, applyMovedPaths, origTransform } from './gizmo.js';
import { Healer } from './heal.js';
import { Outliner } from './outline.js';
import { BEHIND_MODES } from './behind.js';
import { MaterialsPanel } from './materials.js';
import { Aligner } from './align.js';
import { LOOKS, lookInfo, applyLooks, effectiveLook, restoreLooks, setLookEntries, copyLook, copySource, effectiveAdj } from './looks.js';
import { PROJECTIONS } from './texproj.js';
import { Pegman } from './pegman.js';
import { Session, applyHiddenPaths, applyLockedPaths, applyDeletedPaths, newSourceId } from './session.js';
import { planSave, chooseFile, saveEntry, saveFormat } from './exporter.js';
import { buildDemoHouse } from './demo.js';
import { icon } from './icons.js';
import { VERSION } from './version.js';
import { settings, setSetting, onSettingChange, resetSettings, isTouch, DEFAULTS } from './settings.js';

const $ = (s) => document.querySelector(s);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Mesh edit's facing contrast (Settings → Display, 0–1): faces and wire lines turned to the camera show stronger. */
const EDIT_FACING = { value: 0.7 };

/**
 * Mesh edit's stand-in for a material: normals (the original is kept in userData.dimOf for saving), see-through,
 * with facing contrast: faces turned to the camera nearly solid and a little brighter, faces seen edge-on faint,
 * back faces fainter and darker still.
 */
function editNormalsOf(o) {
  const n = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  n.userData = { editDim: true, dimOf: o };
  n.onBeforeCompile = (sh) => {
    sh.uniforms.uFacing = EDIT_FACING;
    sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vEditView;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvEditView = - mvPosition.xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'varying vec3 vEditView;\nuniform float uFacing;\nvoid main() {')
      .replace('gl_FragColor = vec4( normalize( normal ) * 0.5 + 0.5, diffuseColor.a );', `
	vec3 nn = normalize( normal );
	float fr = abs( dot( nn, normalize( vEditView ) ) ); // 1: facing the camera, 0: edge-on
	float a = diffuseColor.a * mix( 1.0, mix( 0.3, 2.4, fr * fr ), uFacing );
	vec3 col = ( nn * 0.5 + 0.5 ) * mix( 1.0, 0.8 + 0.3 * fr, uFacing );
	if ( ! gl_FrontFacing ) { a *= mix( 1.0, 0.45, uFacing ); col *= mix( 1.0, 0.65, uFacing ); }
	gl_FragColor = vec4( col, clamp( a, 0.0, 0.92 ) );`);
  };
  n.customProgramCacheKey = () => 'editFacing';
  return n;
}

/** Mesh edit's wire: white lines, bright where their face turns to the camera, faint behind (facing contrast). */
function editWireMaterial(wireframe) {
  return new THREE.ShaderMaterial({
    wireframe, transparent: true, depthWrite: false,
    uniforms: { color: { value: new THREE.Color(0xffffff) }, opacity: { value: 0.45 }, uFacing: EDIT_FACING },
    vertexShader: `varying float vF;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  float l = length( normal );
  vF = l > 0.0 ? dot( normalize( normalMatrix * normal ), normalize( - mv.xyz ) ) : 1.0;
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: `uniform vec3 color; uniform float opacity; uniform float uFacing; varying float vF;
void main() {
  float front = smoothstep( -0.05, 0.2, vF );
  float k = mix( 0.3, 1.0 + 0.9 * clamp( vF, 0.0, 1.0 ), front ); // behind: faint · facing you: up to almost twice as strong
  gl_FragColor = vec4( color, clamp( opacity * mix( 1.0, k, uFacing ), 0.0, 1.0 ) );
}`,
  });
}

class App {
  constructor() {
    this.isTouch = isTouch;
    this.viewer = new Viewer($('#viewport'));
    this.viewer.outliner = new Outliner(this.viewer);
    this.models = new ModelManager(this.viewer);
    this.input = new Input(this.viewer.renderer.domElement, $('#touch-ui'));
    this.input.hasSelection = () => !!this.tree?.selected;
    this.player = new Player();
    this.collider = null;
    this.groundGeoms = [];
    this.mode = { fly: false, noclip: false, orbit: false };
    this.speedMult = 1;
    this.personScale = 1;
    this.yaw = 0; this.pitch = 0; this.gyroYaw = 0;
    this.eyeY = null;
    this.tool = null;
    this.busy = false;

    this.orbit = new OrbitControls(this.viewer.camera, this.viewer.renderer.domElement);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    // turning the view by hand makes it your own view again (§ comes back to it after the preset views)
    this.orbit.addEventListener('start', () => { if (!this.camAnim) this.viewIdx = -1; });
    this.orbit.addEventListener('end', () => this.snapToView());

    this.tree = new TreePanel($('#layers'), this);
    this.materialsPanel = new MaterialsPanel(this, $('#materials'));
    // left panel tabs: Layers · Materials
    $('#left-panel .left-tabs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-ltab]'); if (b) this.setLeftTab(b.dataset.ltab); });
    setLookEntries(() => this.models.entries);
    this.measure = new MeasureTool(this);
    this.painter = new Painter(this);
    this.simplifier = new Simplifier(this);
    this.vsel = new VertexSelect(this);
    this.osel = new ObjectSelect(this);
    this.gizmo = new Gizmo(this);
    this.healer = new Healer(this);
    this.primPanel = new PrimPanel(this);
    this.aligner = new Aligner(this);
    this.session = new Session(this);
    // remember whether the last click was in a panel / tool bar (then A = fit view) or in the 3D view

    this.buildToolbar();
    this.pegman = new Pegman(this, $('#map-ctrls [data-id="pegman"]'));
    this.bindUI();
    this.bindInput();
    this.renderSettings();
    this.renderHelp();
    this.renderDesign();
    this.initPanels();
    if (settings.leftTab === 'materials') this.setLeftTab('materials');
    this.updateHud();

    this.models.addEventListener('change', (e) => {
      if (e.detail.geometry) this.scheduleColliderRebuild();
      this.materialsPanel?.invalidate();
      this.session.changed();
      this.renderDesign();
      this.tree.render();
      this.tree.refreshHighlight();
      this.updateSceneExtents();
      this.onIsolationChanged(); // the model's turn may have changed (loaded, removed, up axis)
    });
    document.documentElement.style.setProperty('--icon-stroke', settings.iconStroke ?? 2);
    onSettingChange((k) => {
      if (k === 'gridAlignModel' || k === 'isoLocal') this.onIsolationChanged();
      if (k === 'groundPlane' || k === 'collisions') this.updateHud();
      if (k === 'eyeHeight' || k === 'gravity') this.setPersonScale(this.personScale, true);
      if (k === 'fov') this.applyFov(settings.fov);
      if (k === 'grid' && this.rightOpen && this.rightTab === 'design') this.renderScene();
      if (k === 'showFps') $('#fps').hidden = !settings.showFps;
      if (!k || k === 'iconStroke') document.documentElement.style.setProperty('--icon-stroke', settings.iconStroke ?? 2); // Settings → Advanced
      if (k === 'doubleSided') { for (const e of this.models.entries) applyLooks(e); this.renderDesign?.(); } // adjusted copies follow
      if (k === 'units') { // lengths everywhere: panels, layer list, settings (dimension labels follow each frame)
        this.renderDesign();
        this.tree?.render();
        const su = document.querySelector('#s-units');
        if (su) su.value = settings.units;
      }
    });
    $('#fps').hidden = !settings.showFps;

    this.player.place(new THREE.Vector3(0, 0, 6));
    this.viewer.onUpdate((dt) => this.update(dt));
    this.loadFromQuery();
    if (isTouch) { $('#touch-ui').hidden = false; document.body.classList.add('touch'); }
    this.initSheets();
  }

  // ------------------------------------------------------------------ UI
  buildToolbar() {
    const tb = $('#toolbar');
    // Bottom bar: tools | ⋯ menu (the modes edit · walk · fly are in the view controls, top right)
    const items = [
      ['pick', 'pick', 'Select (V) — click objects, drag to orbit, Space/right-drag to pan · rest the pointer here for Lasso (L), Polyline lasso (⇧L), Marquee (M), Brush (P)'],
      ['add', 'primCube', 'Add — 3D shapes (cube, sphere, cylinder…) and a 2D plane, 1 m, placed where you look'],
      ['measure', 'measure', 'Measure (Shift+M) — distance; rest the pointer here for the menu'],
      ['tools', 'hammer', 'Tools — Paint (B), Simplify (Shift+B); rest the pointer here for the menu'],
    ];
    const mk = (parent, id, ic, title) => {
      const b = document.createElement('button');
      b.className = 'icon-btn'; b.dataset.id = id; b.title = title; b.setAttribute('aria-label', title);
      b.innerHTML = icon(ic); b.dataset.defIc = ic; b.dataset.shown = ic;
      if (id !== 'pegman') b.onclick = (e) => { e.stopPropagation(); this.toolbarAction(id); };
      parent.appendChild(b);
      return b;
    };
    for (const [id, ic, title, only] of items) {
      if (only === 'desk' && isTouch) continue;
      if (id === 'sep') { if (tb.lastChild?.classList.contains('sep')) continue; const s = document.createElement('div'); s.className = 'sep norm-only'; tb.appendChild(s); continue; }
      mk(tb, id, ic, title).classList.add('norm-only');
    }
    // Mesh edit (double-click a mesh in the layers): the bar becomes [× Esc] | select · paint · simplify
    {
      const ex = document.createElement('button');
      ex.className = 'bar-btn me-only'; ex.dataset.id = 'exitMeshEdit';
      ex.title = 'Finish editing the mesh (Esc)'; ex.setAttribute('aria-label', 'Finish editing the mesh');
      ex.innerHTML = `${icon('close')}<kbd>Esc</kbd>`;
      ex.onclick = (e) => { e.stopPropagation(); this.exitMeshEdit(); };
      tb.appendChild(ex);
      const s = document.createElement('div'); s.className = 'sep me-only'; tb.appendChild(s);
      for (const [id, ic, title] of [
        ['mePick', 'pick', 'Select (V) — click points, edges or faces; rest the pointer here for Marquee (M), Lasso (L), Polyline lasso (⇧L), Brush (P)'],
      ]) mk(tb, id, ic, title).classList.add('me-only');
      const s1 = document.createElement('div'); s1.className = 'sep me-only'; tb.appendChild(s1);
      for (const [id, ic, title] of [ // the Modeling tools, each its own button
        ['opExtrude', 'extrude', 'Extrude (E) — drag the blue arrow (or a selected face) out along the normal'],
        ['opInset', 'inset', 'Inset (I) — drag the dot on a face\'s side into the face'],
        ['opBevel', 'bevel', 'Bevel (B) — drag the dot on an edge off it'],
        ['opDraw', 'pen', 'Draw (D) — Free: click points on a plane facing you; On mesh: drag across faces to cut them'],
        ['opSculpt', 'sculpt', 'Sculpt (S) — brush over the surface to shape it: Draw, Smooth, Flatten, Grab'],
        ['opWeld', 'weld', 'Weld — drag right on the selected points to merge them'],
      ]) mk(tb, id, ic, title).classList.add('me-only');
      const s3 = document.createElement('div'); s3.className = 'sep me-only'; tb.appendChild(s3);
      for (const [id, ic, title] of [
        ['simplify', 'simplify', 'Simplify (Shift+B) — brush over dense areas to thin them out'],
      ]) mk(tb, id, ic, title).classList.add('me-only');
      // what a click takes: points · edges · faces (none lit: any — the first pick decides)
      const s2 = document.createElement('div'); s2.className = 'sep me-only'; tb.appendChild(s2);
      for (const [id, ic, title] of [
        ['selPoint', 'selPoint', 'Points (1) — select points only'],
        ['selEdge', 'selEdge', 'Edges (2) — select whole edges only'],
        ['selFace', 'selFace', 'Faces (3) — select whole faces only'],
      ]) mk(tb, id, ic, title).classList.add('me-only');
    }
    // Walk bar: shown instead of the bottom bar while walking or flying — two small boards:
    // [× Esc]  [select · measure · paint]
    const wb = $('#walkbar');
    const board = (label) => { const d = document.createElement('div'); d.className = 'mini-bar'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', label); wb.appendChild(d); return d; };
    const exit = document.createElement('button');
    exit.className = 'bar-btn'; exit.dataset.id = 'exitWalk';
    exit.title = 'Back to Select — the 3D view (Esc)';
    exit.innerHTML = `${icon('close')}<kbd>Esc</kbd>`; exit.setAttribute('aria-label', 'Exit walk mode');
    exit.onclick = (e) => { e.stopPropagation(); this.setTool(null); this.setMode('orbit'); };
    board('Exit').appendChild(exit);
    // tools (select · measure · paint)
    const tools = board('Tools');
    // 1–9 pick them in order; the same number again: no tool (just walking — clicks select nothing)
    [['walkPick', 'pick', 'Select (V, 1) — click an object to select it and leave walk mode'],
      ['walkMeasure', 'measure', 'Measure (M, 2) — click to place points; every two make a dimension line'],
      ['walkPaint', 'brush', 'Paint (B, 3) — hold the mouse button to spray at the crosshair'],
    ].forEach(([id, ic, title], i) => { const b = mk(tools, id, ic, title); b.insertAdjacentHTML('beforeend', `<kbd class="wk-num">${i + 1}</kbd>`); });
    // the mode switch (edit · walk · fly) is in the view controls, top right
    // Panel toggles: floating next to each panel (bottom corners of the view; top corners on touch)
    for (const [id, ic, title, side] of [['panelL', 'panelLeft', 'Show / hide the layers panel (T)', 'left'], ['panelR', 'panelRight', 'Show / hide the properties panel (Shift+P)', 'right']]) {
      const w = document.createElement('div');
      w.className = `side-toggle ${side}`;
      $('#stage').appendChild(w);
      mk(w, id, ic, title);
    }
    // Top-right view controls: zoom in / out, fit to view and the walk figure (drag it onto the model to walk there,
    // click it to walk from where you are). Flying: hold Space while walking.
    const mc = $('#map-ctrls');
    mk(mc, 'zoomIn', 'plus', 'Zoom in');
    mk(mc, 'zoomOut', 'minus', 'Zoom out');
    mk(mc, 'fitView', 'fit', 'Fit to view — the selection, or everything (A)');
    mk(mc, 'pegman', 'pegman', 'Walk: drag the figure onto the model to walk there · click it to walk from where you are (Shift+2) · hold Space to fly');
    bindMeshTools(this);
    this.initToolMenus();
    this.initPanelTab();
    document.addEventListener('pointerdown', (e) => {
      if (!$('#more-menu').hidden && !e.target.closest('#more-menu, [data-id="more"]')) this.showMoreMenu(false);
      if (!$('#add-menu').hidden && !e.target.closest('#add-menu, [data-id="add"]')) this.showAddMenu(false);
      for (const [id, tm] of Object.entries(this.toolMenus || {})) if (id !== 'add' && !tm.el.hidden && !e.target.closest(`#${tm.el.id}, #toolbar [data-id="${id}"]`)) this.showToolMenu(id, false);
    }, true);
    $('#file-open').innerHTML = icon('upload');
    $('#file-open').onclick = () => $('#file-input').click();
    // the left panel's header: ☰ menu · FreeDee · undo · redo · save · open
    $('#app-menu-btn').innerHTML = icon('menu');
    $('#app-menu-btn').onclick = () => this.showAppMenu($('#app-menu').hidden);
    $('#file-undo').innerHTML = icon('undo');
    $('#file-undo').onclick = () => this.undoDelete();
    $('#file-redo').innerHTML = icon('redo');
    $('#file-redo').onclick = () => this.redo();
    document.addEventListener('pointerdown', (e) => { if (!$('#app-menu').hidden && !e.target.closest('#app-menu, #app-menu-btn')) this.showAppMenu(false); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#app-menu').hidden) { e.stopPropagation(); this.showAppMenu(false); } }, true);
    this.syncUndoButtons();
    $('#file-save').innerHTML = icon('save');
    $('#file-save').onclick = () => this.saveModels();
    // Double-click any input that has a default to reset it (sliders, number fields, colour, checkboxes)
    document.addEventListener('dblclick', (e) => {
      const inp = e.target.closest?.('input[data-default]');
      if (!inp) return;
      e.preventDefault();
      const d = inp.dataset.default;
      if (inp.type === 'checkbox') inp.checked = d === 'true'; else inp.value = d;
      // a slider resets its number field too (and the other way round)
      const twin = inp.id.endsWith('-num') ? document.getElementById(inp.id.slice(0, -4)) : document.getElementById(`${inp.id}-num`);
      if (twin && twin.type !== 'checkbox') twin.value = d;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      inp.classList.remove('reset-flash'); void inp.offsetWidth; inp.classList.add('reset-flash');
    });
  }

  toolbarAction(id) {
    switch (id) {
      case 'panelL': this.setLeft(!this.leftOpen); break;
      case 'selPoint': case 'selEdge': case 'selFace': this.vsel.setSelType({ selPoint: 'point', selEdge: 'edge', selFace: 'face' }[id], true); break;
      case 'panelR': this.setRight(!this.rightOpen); break;
      case 'more': this.showMoreMenu($('#more-menu').hidden); break;
      case 'add': this.showToolMenu('add', $('#add-menu').hidden || !$('#add-menu').contains(document.activeElement), true); break; // opened by hover: a click keeps it and takes the keyboard
      case 'tools': // Paint / Simplify: a click opens the menu (on a touch screen too); while one is on, a click goes back to Select
        if (this.brushTool && !this.meshEdit) this.setTool(null);
        else this.showToolMenu('tools', $('#tools-menu').hidden || !$('#tools-menu').contains(document.activeElement), true);
        break;
      case 'mePick': if (isTouch && (!this.tool || this.tool === 'vsel')) this.showToolMenu('mePick', $('#me-sel-menu').hidden); else this.setTool(null); break;
      case 'opExtrude': case 'opInset': case 'opBevel': case 'opWeld': case 'opDraw': case 'opSculpt': this.meshOpTool(id.slice(2).toLowerCase()); break;
      case 'pick': if (isTouch && !this.meshEdit && (!this.tool || this.tool === 'osel')) this.showToolMenu('pick', $('#osel-menu').hidden); else this.setTool(null); break; // touch (no hover): a tap on the active Select opens its menu
      case 'edit': this.setMode('orbit'); break; // the 3D view (keeps the tool)
      case 'measure': this.setTool('measure'); break;
      // the brushes (paint, simplify) carry over into walk / fly; other tools end
      case 'walk': if (this.mode.orbit && !this.brushTool) this.setTool(null); this.setMode('walk'); break;
      case 'walkPick': this.walkNoTool = !this.tool && !this.walkNoTool; this.setTool(null); break; // lit again: no tool
      case 'walkMeasure': this.setTool(this.tool === 'measure' ? null : 'measure'); break;
      case 'paint': this.setTool('paint'); break;
      case 'walkPaint': this.setTool(this.tool === 'paint' ? null : 'paint'); break;
      case 'simplify': this.setTool('simplify'); break;
      case 'vsel': this.setTool('vsel'); break;
      case 'zoomIn': this.zoom(1); break;
      case 'zoomOut': this.zoom(-1); break;
      case 'resetView': this.resetView(); break;
      case 'fitView': this.setTool(null); this.fitView(); break;
    }
  }

  /** ⋯ menu in the bottom bar: panel visibility. */
  /** The ☰ menu in the left panel's header: files, settings, help and the panels. */
  showAppMenu(open) {
    const menu = $('#app-menu'), btn = $('#app-menu-btn');
    menu.hidden = !open;
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', String(!!open));
    if (!open) return;
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
    const has = this.models.entries.length > 0;
    const items = [
      ['open', 'Open files…', '', true],
      ['save', 'Save as…', `${mod}S`, has],
      null,
      ['settings', 'Settings', `${mod},`, true],
      ['help', 'Help & shortcuts', '?', true],
      null,
      ['left', 'Model panel (layers)', 'T', true, this.leftOpen],
      ['right', 'Properties panel', '⇧P', true, this.rightOpen],
    ];
    menu.innerHTML = items.map((it) => (!it ? '<div class="menu-sep" role="separator"></div>'
      : `<button role="${it[4] != null ? 'menuitemcheckbox' : 'menuitem'}" data-m="${it[0]}" ${it[4] != null ? `aria-checked="${it[4]}"` : ''}${it[3] ? '' : ' disabled'}>
        <span class="mi-check">${it[4] ? icon('check') : ''}</span><span class="mi-label">${it[1]}</span>${it[2] ? `<kbd>${it[2]}</kbd>` : ''}</button>`)).join('');
    const act = {
      open: () => $('#file-input').click(), save: () => this.saveModels(),
      settings: () => this.toggleRightTab('settings'), help: () => this.toggleRightTab('help'),
      left: () => this.setLeft(!this.leftOpen), right: () => this.setRight(!this.rightOpen),
    };
    for (const b of menu.querySelectorAll('[data-m]')) b.onclick = () => { this.showAppMenu(false); act[b.dataset.m](); };
    const r = btn.getBoundingClientRect();
    Object.assign(menu.style, { position: 'fixed', left: `${r.left}px`, top: `${r.bottom + 6}px`, bottom: 'auto', right: 'auto' });
  }

  /** The header's undo / redo buttons: dim when there is nothing to undo / redo. */
  syncUndoButtons() {
    const u = $('#file-undo'), r = $('#file-redo');
    if (u) u.disabled = !this.undoStack?.length;
    if (r) r.disabled = !this.redoStack?.length;
  }

  showMoreMenu(open) {
    const menu = $('#more-menu');
    menu.hidden = !open;
    $('#toolbar [data-id="more"]')?.classList.toggle('active', open);
    if (!open) return;
    const both = this.leftOpen && this.rightOpen;
    const items = [
      ['left', 'Model panel (info & layers)', 'T', this.leftOpen],
      ['right', 'Properties panel', '⇧P', this.rightOpen],
      ['both', both ? 'Hide both panels' : 'Show both panels', '⌘\\', null],
    ];
    menu.innerHTML = items.map(([id, label, key, on]) => `<button role="menuitemcheckbox" data-m="${id}" ${on != null ? `aria-checked="${on}"` : ''}>
      <span class="mi-check">${on ? icon('check') : ''}</span><span class="mi-label">${label}</span><kbd>${key}</kbd></button>`).join('');
    menu.querySelector('[data-m="left"]').onclick = () => { this.setLeft(!this.leftOpen); this.showMoreMenu(true); };
    menu.querySelector('[data-m="right"]').onclick = () => { this.setRight(!this.rightOpen); this.showMoreMenu(true); };
    menu.querySelector('[data-m="both"]').onclick = () => { const any = this.leftOpen || this.rightOpen; this.setLeft(!any); this.setRight(!any); this.showMoreMenu(true); };
    // place it above the ⋯ button (below it when the bar is at the top on phones)
    const btn = $('#toolbar [data-id="more"]').getBoundingClientRect();
    const st = $('#stage').getBoundingClientRect();
    const w = menu.offsetWidth;
    menu.style.left = `${Math.max(8, Math.min(st.width - w - 8, btn.right - st.left - w))}px`;
    if (isTouch) { menu.style.top = `${btn.bottom - st.top + 8}px`; menu.style.bottom = ''; }
    else { menu.style.bottom = `${st.bottom - btn.top + 8}px`; menu.style.top = ''; }
  }

  /** Add (toolbar): the menu of 3D primitives — click one, or ↑ / ↓ and Enter; Esc closes. */
  showAddMenu(open) { this.showToolMenu('add', open, true); }

  /**
   * Toolbar buttons with a menu (Select, Add, Measure, Tools; a small triangle in their corner): the menu opens when the
   * pointer rests on the button (or on a click / tap) and closes when it leaves both.
   */
  initToolMenus() {
    this.toolMenus = {
      add: {
        el: $('#add-menu'), title: 'Add',
        items: () => [...PRIMITIVES.filter(([k]) => k !== 'plane').map(([kind, label, ic]) => ({ id: kind, label, ic })),
          { sep: '2D' }, ...PRIMITIVES.filter(([k]) => k === 'plane').map(([kind, label, ic]) => ({ id: kind, label: `${label} (2D)`, ic }))],
        pick: (kind) => this.addPrimitive(kind),
      },
      pick: { // Select hosts the area selections
        el: $('#osel-menu'), title: 'Select',
        items: () => [{ id: 'select', label: 'Select', ic: 'pick', key: 'V', on: !this.tool, title: 'Click objects, drag to orbit' },
          ...OSEL_MODES.map(([m, label, t]) => ({ id: m, label, ic: OSEL_ICON[m], key: { marquee: 'M', lasso: 'L', poly: '⇧L', brush: 'P' }[m], on: this.tool === 'osel' && settings.oselMode === m, title: t }))],
        pick: (m) => {
          if (m === 'select') { this.setTool(null); return; }
          setSetting('oselMode', m); if (this.meshEdit) this.exitMeshEdit(); if (!this.mode.orbit) this.setMode('orbit');
          if (this.tool !== 'osel') this.setTool('osel'); else this.osel.setMode(m);
        },
      },
      measure: {
        el: $('#measure-menu'), title: 'Measure',
        items: () => [{ id: 'distance', label: 'Distance', ic: 'measure', key: '⇧M', on: this.tool === 'measure', title: 'Click two points: a dimension line; a known length rescales the model' }],
        pick: () => { if (this.meshEdit) this.exitMeshEdit(); if (this.tool !== 'measure') this.setTool('measure'); },
      },
      mePick: { // mesh edit: Select hosts the area selections of points
        el: $('#me-sel-menu'), title: 'Select',
        items: () => [{ id: 'select', label: 'Select', ic: 'pick', key: 'V', on: !this.tool, title: 'Click points, edges or faces; drag to orbit' },
          ...OSEL_MODES.map(([m, label, t]) => ({ id: m, label, ic: OSEL_ICON[m], key: { marquee: 'M', lasso: 'L', poly: '⇧L', brush: 'P' }[m], on: this.tool === 'vsel' && settings.vselMode === m, title: t.replace(/objects/g, 'points') }))],
        pick: (m) => { if (m === 'select') this.setTool(null); else this.vselMode(m); },
      },
      tools: {
        el: $('#tools-menu'), title: 'Tools',
        items: () => [{ id: 'paint', label: 'Paint', ic: 'brush', key: 'B', on: this.tool === 'paint', title: 'Spray colour onto the texture (clone too)' },
          { id: 'simplify', label: 'Simplify', ic: 'simplify', key: '⇧B', on: this.tool === 'simplify', title: 'Brush over dense mesh to thin it out' }],
        pick: (t) => this.setTool(t),
      },
    };
    for (const [id, tm] of Object.entries(this.toolMenus)) {
      const btn = this.toolBtn(id);
      if (!btn) continue;
      btn.classList.add('has-menu'); btn.setAttribute('aria-haspopup', 'menu');
      const later = (fn, ms) => { clearTimeout(tm.timer); tm.timer = setTimeout(fn, ms); };
      btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !e.buttons) later(() => this.showToolMenu(id, true, false), 120); });
      btn.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') later(() => this.showToolMenu(id, false), 250); });
      tm.el.addEventListener('pointerenter', () => clearTimeout(tm.timer));
      tm.el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !tm.el.contains(document.activeElement)) later(() => this.showToolMenu(id, false), 250); });
    }
    this.syncOselButton();
  }

  /** Open (build) or close a toolbar menu; focus: put the keyboard on its first item (click / tap, not hover). */
  showToolMenu(id, open, focus = false) {
    const tm = this.toolMenus?.[id];
    if (!tm) return;
    const menu = tm.el, btnEl = this.toolBtn(id);
    if (open) for (const k of Object.keys(this.toolMenus)) if (k !== id && !this.toolMenus[k].el.hidden) this.showToolMenu(k, false);
    clearTimeout(tm.timer);
    menu.hidden = !open;
    btnEl?.classList.toggle('menu-open', open);
    btnEl?.setAttribute('aria-expanded', String(open));
    if (!open) return;
    const items = tm.items();
    menu.innerHTML = `<div class="menu-head">${tm.title}</div>` + items.map((it) => it.sep ? `<div class="menu-sep"></div>` : `<button role="menuitem" data-item="${it.id}" ${it.title ? `title="${it.title}"` : ''}><span class="mi-ico">${icon(it.ic)}</span><span class="mi-label">${it.label}</span>${it.on ? `<span class="mi-check">${icon('check')}</span>` : ''}${it.key ? `<kbd>${it.key}</kbd>` : ''}</button>`).join('');
    const btns = [...menu.querySelectorAll('[data-item]')];
    btns.forEach((b) => { b.onclick = () => { this.showToolMenu(id, false); tm.pick(b.dataset.item); }; });
    menu.onkeydown = (e) => {
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); btns[e.key === 'Home' ? 0 : btns.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.showToolMenu(id, false); btnEl?.focus(); }
      else return;
      e.stopPropagation();
    };
    const r = btnEl.getBoundingClientRect(), st = $('#stage').getBoundingClientRect(), w = menu.offsetWidth;
    menu.style.left = `${Math.max(8, Math.min(st.width - w - 8, r.left + r.width / 2 - st.left - w / 2))}px`;
    if (isTouch) { menu.style.top = `${r.bottom - st.top + 8}px`; menu.style.bottom = ''; }
    else { menu.style.bottom = `${st.bottom - r.top + 8}px`; menu.style.top = ''; }
    if (focus) btns[0].focus({ preventScroll: true });
  }

  /** The bottom bar's own button (not the mesh-edit bar's twin with the same id). */
  toolBtn(id) { return $(`#toolbar .norm-only[data-id="${id}"]`) || $(`#toolbar [data-id="${id}"]`); }

  /**
   * A toolbar button with a menu shows the tool from its menu that is on (Lasso, Polyline, Marquee, Brush · Paint,
   * Simplify), so you can see which one you started; when it ends (back to Select) the button's own icon returns.
   * Add shows the shape just added for a moment.
   */
  syncOselButton() {
    const set = (id, ic) => {
      const b = this.toolBtn(id);
      if (!b) return;
      if (b.dataset.shown === ic) return;
      b.dataset.shown = ic;
      b.innerHTML = icon(ic);
      b.classList.toggle('sub-tool', ic !== b.dataset.defIc);
    };
    set('pick', this.tool === 'osel' ? OSEL_ICON[this.osel?.mode || settings.oselMode] || 'pick' : 'pick');
    set('tools', this.tool === 'paint' ? 'brush' : this.tool === 'simplify' ? 'simplify' : 'hammer');
    set('add', this._addedIc || 'primCube');
    set('mePick', this.tool === 'vsel' ? OSEL_ICON[settings.vselMode] || 'pick' : 'pick');
  }

  /** Add: the button shows the shape just added for a moment, then its own icon again. */
  flashAdded(ic) {
    this._addedIc = ic;
    this.syncOselButton();
    clearTimeout(this._addedT);
    this._addedT = setTimeout(() => { this._addedIc = null; this.syncOselButton(); }, 1200);
  }


  /** Where a model opened next to others goes: the ground where the view points, or (looking up or far away) under the camera. */
  dropPoint() {
    const cam = this.viewer.camera, gy = this.groundY ?? this.viewer.gridY ?? 0;
    const o = cam.getWorldPosition(new THREE.Vector3()), dir = cam.getWorldDirection(new THREE.Vector3());
    const size = this.models.bounds().getSize(new THREE.Vector3()).length() || 50;
    if (dir.y < -0.02) {
      const t = (gy - o.y) / dir.y;
      if (t > 0 && t < Math.max(200, size * 4)) return o.addScaledVector(dir, t).setY(gy);
    }
    return o.setY(gy);
  }

  /** Where Add puts a new shape: in the selected group, next to the selected object, else in the first model. */
  addTarget() {
    const o = this.tree.selected;
    if (o && this.models.entryOf(o) && !o.userData.measure && !o.userData.lookPart) {
      const e = this.models.entryOf(o);
      if (o === e.wrapper) return { e, parent: this.defaultAddParent(e) };
      if (!o.isMesh && !o.isPoints && o.isGroup !== false && this.tree.childrenOf(o).length) return { e, parent: o };
      return { e, parent: o.parent, after: o };
    }
    const e = this.models.entries[0];
    return e ? { e, parent: this.defaultAddParent(e) } : null;
  }

  defaultAddParent(e) { // a file's single top group (like "Demo house"), else the file itself
    const k = e.inner.children.filter((c) => !c.userData.measure && !c.userData.lookPart);
    return k.length === 1 && !k[0].isMesh && !k[0].isPoints ? k[0] : e.inner;
  }

  /** The point Add places a shape on: the surface at the centre of the view, else the ground under the orbit point. */
  addPoint() {
    const r = this.viewer.renderer.domElement.getBoundingClientRect();
    const hit = this.pick(this.mode.orbit ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null);
    if (hit) return hit.point.clone();
    const t = this.mode.orbit ? this.orbit.target.clone() : this.viewer.camera.position.clone().add(this.viewer.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize().multiplyScalar(3));
    t.y = this.tree?.isolated?.length ? this.viewer.gridAnchor?.y ?? 0 : this.groundY ?? this.viewer.gridY ?? 0;
    return t;
  }

  /** Add a primitive (1 m, upright, standing on the point under the view centre); selected; one ⌘Z; kept with the session. */
  async addPrimitive(kind) {
    if (this.meshEdit) this.exitMeshEdit();
    if (!this.models.entries.length) await this.newScene();
    const tg = this.addTarget();
    if (!tg) return;
    const { e, parent } = tg;
    const m = makePrimitive(kind);
    if (!m) return;
    this.flashAdded(PRIMITIVES.find((x) => x[0] === kind)?.[2] || 'primCube');
    // names stay unique among siblings: Cube, Cube 2, …
    const taken = new Set(parent.children.map((c) => c.name));
    if (taken.has(m.name)) { let n = 2; while (taken.has(`${m.name} ${n}`)) n++; m.name = `${m.name} ${n}`; }
    const p = this.addPoint();
    parent.updateWorldMatrix(true, false);
    const world = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z); // upright, 1 m (the world is in metres)
    const local = parent.matrixWorld.clone().invert().multiply(world);
    local.decompose(m.position, m.quaternion, m.scale);
    const index = tg.after ? parent.children.indexOf(tg.after) + 1 : parent.children.length;
    const path = [];
    for (let x = parent; x && x !== e.inner; x = x.parent) path.unshift(x.parent.children.indexOf(x));
    const op = { prim: kind, at: path.join('/'), i: index, name: m.name, m: local.toArray().map((v) => +v.toFixed(6)) };
    const prevSel = [...this.tree.selection];
    const after = () => {
      this.models.prepareObjects(e);
      if (!this.tree.isolated?.length) { // the file's size (Model section) grows with what is added
        const bx = new THREE.Box3().setFromObject(e.orient);
        if (!bx.isEmpty()) e.rawSize = bx.getSize(new THREE.Vector3()).divideScalar(this.models.scaleOf(e) || 1);
      }
      this.scheduleColliderRebuild();
      this.updateSceneExtents?.();
      this.session.saveState();
      this.materialsPanel.invalidate();
      this.tree.render();
      this.renderDesign();
    };
    const put = () => {
      parent.add(m);
      parent.children.splice(parent.children.indexOf(m), 1);
      parent.children.splice(Math.min(index, parent.children.length), 0, m);
      e.deleted.push(op);
      for (let x = m.parent; x; x = x.parent) if (x !== e.wrapper) this.tree.expanded.add(x); else { this.tree.expanded.add(x); break; }
      this.tree.setSelection([m], m);
      after();
    };
    const take = () => {
      parent.remove(m);
      const i = e.deleted.lastIndexOf(op);
      if (i >= 0) e.deleted.splice(i, 1);
      this.tree.setSelection(prevSel, prevSel[0] || null);
      after();
    };
    put();
    this.setLeft(true, 'layers');
    this.toast(`${m.name} added — ⌘Z to undo`, '', 1400);
    const undo = () => { take(); this.toast(`Undone: add ${m.name}`, '', 1000); return () => { put(); this.toast(`Redone: add ${m.name}`, '', 1000); return undo; }; };
    this.pushUndo({ undo });
  }

  /** An empty scene to add shapes to (Add with nothing open); kept with the session like a file. */
  async newScene(opts = {}) {
    const object = new THREE.Group();
    object.name = 'Scene';
    const source = opts.source || { kind: 'scene', id: newSourceId(), name: 'Scene' };
    const ok = await this.addResults([{ object, name: 'Scene', format: 'scene', meta: { mpu: 1, mpuSource: 'new scene (metres)', mpuConfidence: 'high' } }], 'Scene', { ...opts, source });
    this.doneLoading();
    return ok;
  }

  /** Zoom buttons: dolly in the 3D view, narrow/widen the field of view while walking or flying. */
  zoom(dir) {
    if (!this.models.entries.length) return;
    const cam = this.viewer.camera;
    if (this.mode.orbit) {
      // smooth dolly; repeated clicks continue from where the running animation is heading
      const a = this.camAnim;
      const pos = a ? a.p1 : cam.position, t = a ? a.t1.clone() : this.orbit.target.clone();
      const off = pos.clone().sub(t).multiplyScalar(dir > 0 ? 0.7 : 1 / 0.7);
      this.animateCamera(t.clone().add(off), t, 0.3);
    } else {
      const from = this.fovAnim ? this.fovAnim.f1 : cam.fov;
      const f1 = THREE.MathUtils.clamp(from * (dir > 0 ? 0.8 : 1.25), 15, 100);
      this.fovAnim = { f0: cam.fov, f1, k: 0, duration: 0.3 };
      this.toast(`Field of view ${Math.round(f1)}°`, '', 1000);
    }
  }

  /** Hold Space in the 3D view: the left mouse button pans instead of orbiting (like Figma's hand tool). */
  setSpacePan(on) {
    on = !!on;
    if (this.spacePan === on) return;
    this.spacePan = on;
    this.orbit.mouseButtons.LEFT = on ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    document.body.classList.toggle('space-pan', on);
    if (!on) document.body.classList.remove('panning');
  }

  /** Walking / flying starts focused: panels out of the way and (desktop) the mouse captured for crosshair look. */
  enterWalkUI() {
    this._panelsBeforeWalk = { l: this.leftOpen, r: this.rightOpen };
    this.setLeft(false, false);
    this.setRight(false, null, false);
    if (!isTouch) this.input.requestLock();
    this.updateToolbarState();
  }

  /** Back in the 3D view: panels as they were before walking. */
  leaveWalkUI() {
    this.input.exitLock();
    const p = this._panelsBeforeWalk;
    this._panelsBeforeWalk = null;
    if (p) {
      this.setLeft(p.l, false);
      this.setRight(p.r, null, false);
    }
    this.updateToolbarState();
  }

  /** The default tool: Select in the 3D view. `frame` frames all models, otherwise keeps the camera. */
  enterSelectMode(frame = true) {
    this.setTool(null);
    if (!this.mode.orbit) this.setOrbit(true, frame);
    else if (frame) this.fitView(null);
    this.updateHud();
  }

  get selectMode() { return this.tool === 'pick' || (this.mode.orbit && !this.tool); }

  /** Eye height of the person, in metres (settings eye height × person scale). */
  get eyeHeight() { return settings.eyeHeight * this.personScale; }

  /**
   * Person scale: trackpad pinch while walking/flying makes you a giant or an ant.
   * Scales eye height, body capsule, step height, jump, gravity and speed together.
   */
  setPersonScale(s, quiet = false) {
    s = THREE.MathUtils.clamp(s, 0.01, 100);
    if (Math.abs(s - 1) < 0.03) s = 1; // snap back to real size
    this.personScale = s;
    const p = this.player;
    p.radius = 0.3 * s; p.height = Math.max(1.8, settings.eyeHeight + 0.1) * s; p.stepHeight = 0.4 * s; p.gravity = (settings.gravity || 22) * s;
    this.eyeY = null;
    const cam = this.viewer.camera;
    if (!this.mode.orbit && this.viewer.baseNear) { cam.near = this.viewer.baseNear * Math.min(1, s); cam.updateProjectionMatrix(); }
    this.updateHud();
    this.session?.saveView?.();
    if (!quiet) this.toast(`Person ×${s < 1 ? s.toPrecision(2) : s.toFixed(s < 10 ? 2 : 1)} · eye ${formatLen(this.eyeHeight)}`, '', 900);
  }

  /** Home button: normal field of view and everything visible in view. */
  resetView() {
    if (!this.models.entries.length) return;
    const cam = this.viewer.camera;
    this.fovAnim = null;
    if (cam.fov !== settings.fov) this.applyFov(settings.fov);
    this.fitView(null);
  }

  /** Walking from the 3D view: stand on whatever is below the camera (floor, roof, ground), facing the same way. */
  dropToFloor() {
    const cam = this.viewer.camera.position;
    const probe = cam.clone();
    let y = this.player.probeFloor(settings.collisions ? this.collider : null, probe, 0, 1e5);
    const gy = this.walkGroundY();
    if (gy != null && (y == null || y < gy) && cam.y > gy) y = gy;
    if (y == null) return; // nothing below: just fall
    const feet = new THREE.Vector3(cam.x, y, cam.z);
    if (this.collider && settings.collisions) this.player.resolve(this.collider, feet, feet);
    this.player.place(feet);
    this.player.velocity.set(0, 0, 0);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -0.35, 0.35);
    this.eyeY = null;
  }

  setMode(m) {
    if (m === 'orbit') this.walkNoTool = false; // the next walk starts with Select again
    this._drop = null;
    if (!this.models.entries.length) return;
    if (m !== 'orbit' && this.meshEdit) this.exitMeshEdit(); // walking / flying ends mesh editing
    // leaving walk/fly for the 3D view keeps the camera where it is (Home / A frame the model)
    if (m === 'orbit') { if (!this.mode.orbit) this.setOrbit(true, false); return; }
    if (this.mode.orbit) {
      this.setOrbit(false); // player now stands at the camera, looking the same way
      if (m === 'walk') this.dropToFloor();
    }
    this.mode.fly = m === 'fly';
    if (!this.mode.fly) this.mode.noclip = false;
    this.updateHud();
  }

  bindUI() {
    $('#file-input').addEventListener('change', (e) => {
      const files = filesFromInput(e.target.files);
      e.target.value = '';
      if (files.length) this.openFiles(files);
    });
    $('#welcome-open').onclick = () => $('#file-input').click();
    $('#welcome-demo').onclick = () => this.loadDemo();
    $('#welcome-version').textContent = `v${VERSION}`;
    $('#welcome-reopen').onclick = async () => {
      const r = await this.session.reopenable();
      if (!r || !(await this.session.restore(r.key))) this.toast('Could not reopen the last model', 'warn');
    };
    this.updateReopen();
    for (const b of document.querySelectorAll('#panel-tabs button')) b.onclick = () => this.setRight(true, b.dataset.tab);

    // Drag & drop anywhere
    let depth = 0;
    const overlay = $('#drop-overlay');
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; overlay.hidden = false; e.preventDefault(); } });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
    window.addEventListener('drop', async (e) => {
      e.preventDefault(); depth = 0; overlay.hidden = true;
      const files = await filesFromDataTransfer(e.dataTransfer);
      if (files.length) this.openFiles(files);
      else {
        const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
        if (url && /^https?:/i.test(url)) {
          const mode = await this.askOpen(1, basename(url.trim()));
          if (mode) this.loadUrls([url.trim()], { replace: mode === 'replace', keep: mode === 'add' });
        }
      }
    });
  }

  /**
   * Portrait phones ("sheets" layout): the bar sits at the bottom between the two panel buttons; a panel opens as a
   * bottom sheet that shrinks the 3D view; Measure is a sheet too; walking shows a semi-transparent sheet with the
   * joystick and the action buttons over the view. The sheets' heights go to --dock (view shrinks) / --walk-dock (overlay).
   */
  get sheets() { return document.body.classList.contains('sheets'); }

  initSheets() {
    const body = document.body, stage = $('#stage');
    const check = () => {
      const on = isTouch && window.innerHeight > window.innerWidth;
      const land = isTouch && !on; // landscape phones: panels on the right, vertical bar, joystick left + actions right
      if (on !== body.classList.contains('sheets') || land !== body.classList.contains('land')) {
        body.classList.toggle('sheets', on); body.classList.toggle('land', land); this.updateToolbarState();
      }
      sync();
    };
    const sync = () => {
      const on = body.classList.contains('sheets');
      const mb = [...document.querySelectorAll('.tool-box')].find((x) => !x.hidden) || $('#measure-box'), ws = $('#touch-ui .walk-sheet');
      const walking = on && body.classList.contains('walking');
      const panel = on && (!$('#left-panel').hidden || !$('#right-panel').hidden);
      const walkH = walking ? ws.offsetHeight : 0;
      const mbH = on && !mb.hidden ? mb.offsetHeight : 0;
      const root = document.documentElement.style;
      root.setProperty('--walk-dock', `${walkH}px`);
      root.setProperty('--mb-b', `${walkH}px`); // the measure sheet sits on the walk sheet while walking
      root.setProperty('--dock', `${walking ? 0 : mbH}px`); // the view shrinks for the measure sheet (not while walking)
      const below = walkH + mbH;
      root.setProperty('--bar-b', below ? `${below + 8}px` : panel ? '16px' : 'calc(16px + var(--safe-bottom))');
      body.classList.toggle('sheet-at-bottom', on && !walking && !panel); // the measure sheet reaches the screen edge
      // landscape: the vertical bar hugs the right edge of the view (next to the panel or the walk actions)
      const land = body.classList.contains('land');
      const lWalk = land && body.classList.contains('walking');
      const lPanel = land && (!$('#left-panel').hidden || !$('#right-panel').hidden);
      root.setProperty('--bar-r', lWalk ? 'calc(184px + var(--safe-right))' : lPanel ? '8px' : 'calc(8px + var(--safe-right))');
    };
    this.syncSheets = sync;
    const ro = new ResizeObserver(sync);
    for (const b of document.querySelectorAll('.tool-box')) { ro.observe(b); new MutationObserver(sync).observe(b, { attributes: true, attributeFilter: ['hidden'] }); }
    ro.observe($('#touch-ui .walk-sheet'));
    new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ['class'] });
    for (const id of ['#left-panel', '#right-panel']) new MutationObserver(sync).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
    window.addEventListener('resize', check);
    // drag the grab bar of a panel sheet: resize it; pull it most of the way down to close it
    for (const side of ['left', 'right']) {
      const panel = $(`#${side}-panel`);
      const grab = document.createElement('div');
      grab.className = 'sheet-grab'; grab.title = 'Drag to resize · pull down to close';
      panel.prepend(grab);
      let st = null;
      grab.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        st = { id: e.pointerId, y: e.clientY, h: panel.offsetHeight };
        try { grab.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
        panel.classList.add('swiping');
      });
      grab.addEventListener('pointermove', (e) => {
        if (!st || e.pointerId !== st.id) return;
        const max = window.innerHeight - 160;
        const h = Math.min(max, st.h - (e.clientY - st.y));
        document.documentElement.style.setProperty('--sheet-h', `${Math.max(80, h)}px`);
      });
      const end = (e) => {
        if (!st || e.pointerId !== st.id) return;
        const h = panel.offsetHeight; st = null;
        panel.classList.remove('swiping');
        if (h < 160) { // pulled down: close, back to the usual height next time
          side === 'left' ? this.setLeft(false) : this.setRight(false);
          document.documentElement.style.removeProperty('--sheet-h');
        }
      };
      grab.addEventListener('pointerup', end); grab.addEventListener('pointercancel', end);
    }
    check();
  }

  // Panels: layers on the left, properties (design / settings / help) on the right, like Figma.
  get narrow() { return window.innerWidth <= 900; }

  initPanels() {
    this.rightTab = 'design';
    const wide = !this.narrow && !isTouch;
    this.setLeft(wide && settings.leftPanel, false);
    this.setRight(wide && settings.rightPanel, 'design', false);
    this.initPanelResize();
    this.initPanelFade();
    this.initCollapsibleSections();
    const indent = () => {
      document.documentElement.style.setProperty('--tree-indent', `${settings.treeIndent ?? 8}px`);
      document.documentElement.style.setProperty('--tree-gap', `${settings.treeGap ?? 8}px`);
    };
    onSettingChange((k) => { if (!k || k === 'treeIndent' || k === 'treeGap') indent(); });
    indent();
    this.initPanelSwipe();
  }

  /**
   * Section headers in the right panel fold their section (everything up to the next header or divider).
   * Works on any render: a MutationObserver wraps new headers; the folded state is remembered per tab + title.
   */
  initCollapsibleSections() {
    const KEY = '3dwalk.collapsed.v1';
    let folded;
    try { folded = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { folded = new Set(); }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...folded])); } catch { /* private mode */ } };
    const panel = $('#right-panel');
    const setFold = (head, body, on) => {
      head.classList.toggle('folded', on);
      body.hidden = on;
      const b = head.querySelector('.sec-toggle'), t = on ? 'Expand section' : 'Collapse section';
      b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-expanded', String(!on));
    };
    const wrap = () => {
      for (const head of panel.querySelectorAll('.section-title:not([data-fold])')) {
        const tab = head.closest('.tab')?.id || '';
        const key = `${tab}:${head.textContent.trim().toLowerCase()}`;
        head.dataset.fold = key;
        const body = document.createElement('div');
        body.className = 'section-body';
        let n = head.nextSibling;
        while (n && !(n.nodeType === 1 && (n.classList.contains('section-title') || n.classList.contains('divider')))) {
          const next = n.nextSibling; body.appendChild(n); n = next;
        }
        head.after(body);
        const label = document.createElement('span');
        label.className = 'sec-label';
        while (head.firstChild) label.appendChild(head.firstChild);
        const btn = document.createElement('button');
        btn.className = 'icon-btn sm sec-toggle';
        btn.innerHTML = icon('chevron');
        head.append(label, btn);
        head.onclick = (e) => {
          if (e.target.closest('a, input, select, kbd') && !e.target.closest('.sec-toggle')) return;
          const on = !head.classList.contains('folded');
          on ? folded.add(key) : folded.delete(key);
          save(); setFold(head, body, on);
        };
        setFold(head, body, folded.has(key));
      }
    };
    new MutationObserver(wrap).observe(panel, { childList: true, subtree: true });
    wrap();
  }

  /** Touch: swipe a panel toward its screen edge to put it away (left panel to the left, right panel to the right). */
  initPanelSwipe() {
    for (const [panel, side] of [[$('#left-panel'), 'left'], [$('#right-panel'), 'right']]) {
      const sideSign = side === 'left' ? -1 : 1;
      let dirSign = sideSign;
      let st = null;
      panel.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch' || this.sheets || e.target.closest('input, select, textarea, .resize-handle, .sheet-grab')) return;
        dirSign = document.body.classList.contains('land') ? 1 : sideSign; // landscape phones: both panels sit on the right
        st = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), drag: false, w: panel.offsetWidth };
      });
      panel.addEventListener('pointermove', (e) => {
        if (!st || e.pointerId !== st.id) return;
        const dx = e.clientX - st.x, dy = e.clientY - st.y;
        if (!st.drag) {
          if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { st = null; return; } // vertical: let it scroll
          if (Math.abs(dx) < 12 || Math.sign(dx) !== dirSign) return;
          st.drag = true;
          try { panel.setPointerCapture(e.pointerId); } catch { /* ignore */ }
          panel.classList.add('swiping');
        }
        const off = Math.max(0, dx * dirSign);
        panel.style.transform = `translateX(${dirSign * off}px)`;
      });
      const end = (e) => {
        if (!st || e.pointerId !== st.id) return;
        const s = st; st = null;
        if (!s.drag) return;
        const off = Math.max(0, (e.clientX - s.x) * dirSign);
        const fast = off / Math.max(1, performance.now() - s.t) > 0.5; // px/ms flick
        panel.classList.remove('swiping');
        if (e.type !== 'pointercancel' && (off > s.w * 0.3 || fast)) {
          panel.style.transform = `translateX(${dirSign * 100}%)`;
          setTimeout(() => { panel.style.transform = ''; side === 'left' ? this.setLeft(false) : this.setRight(false); }, 180);
        } else panel.style.transform = '';
      };
      panel.addEventListener('pointerup', end);
      panel.addEventListener('pointercancel', end);
    }
  }

  /**
   * See-through panels: 75 % opaque when idle; after 3 s it fades 1 % per second down to 10 %.
   * Hovering or focusing either panel makes both solid; leaving starts again from 75 %.
   */
  initPanelFade() {
    // the side panels plus the floating controls next to them dim (and wake) together
    const panels = [$('#left-panel'), $('#right-panel'), $('#map-ctrls'), ...document.querySelectorAll('.side-toggle')];
    const root = document.documentElement.style;
    let alpha = settings.panelIdle, hover = new Set(), idleSince = performance.now();
    const set = (a) => root.setProperty('--panel-alpha', (a / 100).toFixed(3));
    const restart = () => { alpha = settings.panelIdle; set(alpha); idleSince = performance.now(); };
    const apply = () => {
      document.body.classList.toggle('no-panel-dim', !settings.panelDim);
      root.setProperty('--panel-hover', (settings.panelHover / 100).toFixed(2));
    };
    const update = () => {
      const active = hover.size > 0 || panels.some((p) => p.contains(document.activeElement));
      if (active === document.body.classList.contains('panels-active')) return;
      document.body.classList.toggle('panels-active', active);
      if (!active) restart();
    };
    for (const p of panels) {
      p.addEventListener('pointerenter', () => { hover.add(p); update(); });
      p.addEventListener('pointerleave', () => { hover.delete(p); update(); });
      p.addEventListener('focusin', update);
      p.addEventListener('focusout', () => setTimeout(update));
    }
    onSettingChange((k) => {
      if (!k || k.startsWith('panel')) { apply(); if (!k || k === 'panelIdle' || k === 'panelDim') restart(); }
    });
    apply(); set(alpha);
    setInterval(() => {
      const min = Math.min(settings.panelMin, settings.panelIdle);
      if (!settings.panelDim || document.body.classList.contains('panels-active') || alpha <= min) return;
      if (performance.now() - idleSince < settings.panelDelay * 1000) return; // hold before fading
      alpha = Math.max(min, alpha - settings.panelFadeRate);
      set(alpha);
    }, 1000);
  }

  /** Panels are resizable by dragging their inner edge; widths are remembered. Double-click resets. */
  initPanelResize() {
    const MIN = 200, MAX = 640;
    const defs = { left: 256, right: 296 };
    const apply = (side, w) => {
      w = Math.round(Math.min(MAX, Math.max(MIN, w, 0)));
      document.documentElement.style.setProperty(`--${side}-w`, `${w}px`);
      return w;
    };
    // The 3D view runs under the see-through panels (wide layout); keep the canvas and projection in step.
    const syncUnderlay = () => {
      const cover = (el) => (!this.narrow && !el.hidden ? el.offsetWidth : 0);
      const l = cover($('#left-panel')), r = cover($('#right-panel'));
      const st = $('#stage').style;
      st.setProperty('--under-l', `${l}px`); st.setProperty('--under-r', `${r}px`);
      this.viewer.setUnderlay(l, r);
    };
    const ro = new ResizeObserver(syncUnderlay);
    ro.observe($('#left-panel')); ro.observe($('#right-panel')); ro.observe($('#stage'));
    for (const id of ['#left-panel', '#right-panel']) new MutationObserver(syncUnderlay).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
    apply('left', settings.leftWidth || defs.left);
    apply('right', settings.rightWidth || defs.right);
    for (const side of ['left', 'right']) {
      const panel = $(`#${side}-panel`);
      const h = document.createElement('div');
      h.className = 'resize-handle';
      h.title = 'Drag to resize · double-click to reset';
      panel.appendChild(h);
      let start = null;
      h.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        start = { x: e.clientX, w: panel.getBoundingClientRect().width, id: e.pointerId };
        try { h.setPointerCapture(e.pointerId); } catch {}
        h.classList.add('dragging'); document.body.classList.add('resizing');
      });
      h.addEventListener('pointermove', (e) => {
        if (!start || e.pointerId !== start.id) return;
        const dx = e.clientX - start.x;
        const max = Math.min(MAX, window.innerWidth - 480 - (side === 'left' ? (this.rightOpen ? $('#right-panel').offsetWidth : 0) : (this.leftOpen ? $('#left-panel').offsetWidth : 0)));
        apply(side, Math.min(Math.max(MIN, max), start.w + (side === 'left' ? dx : -dx)));
      });
      const end = (e) => {
        if (!start || (e && e.pointerId !== start.id)) return;
        start = null;
        h.classList.remove('dragging'); document.body.classList.remove('resizing');
        setSetting(`${side}Width`, Math.round(panel.getBoundingClientRect().width));
      };
      h.addEventListener('pointerup', end);
      h.addEventListener('pointercancel', end);
      h.addEventListener('dblclick', () => setSetting(`${side}Width`, apply(side, defs[side])));
    }
  }

  /** Left panel: file bar + layers. (`tab` is accepted for older callers and ignored.) */
  setLeft(open, tab = null, remember = true) {
    if (typeof tab === 'boolean') { remember = tab; tab = null; }
    this.leftOpen = open;
    $('#left-panel').hidden = !open;
    if (open) { this.tree.render(); if (this.narrow) this.setRight(false, null, false); this.input.exitLock(); }
    if (remember && !this.narrow) setSetting('leftPanel', open);
    this.updateToolbarState();
  }

  /** Show a tab of the right panel (does not open the panel or release the mouse). */
  showRightTab(tab) {
    this.rightTab = tab;
    for (const b of document.querySelectorAll('#panel-tabs button')) b.classList.toggle('active', b.dataset.tab === this.rightTab);
    for (const sct of document.querySelectorAll('#right-panel .tab')) sct.classList.toggle('active', sct.id === `tab-${this.rightTab}`);
    if (tab === 'design') this.renderDesign();
    if (tab === 'settings') this.renderSettings();
  }

  /** Keep the walking part of Settings in step with the mode and speed (keys, wheel, pinch). */
  syncWalkTab() {
    if (this.rightOpen && this.rightTab === 'settings') this.updateWalkTab();
  }

  /** Settings → Walk: walk/fly switch, speed, body, physics, looking and the walking shortcuts. */
  renderWalk() {
    const el = $('#walk-settings');
    if (!el) return;
    const k = (s) => s.split(' ').map((x) => `<kbd>${x}</kbd>`).join(' ');
    const fly = this.mode.fly || this.mode.noclip;
    const base = fly ? settings.flySpeed : settings.walkSpeed;
    // settings shared with the Settings tab (same keys, same defaults)
    const sset = (key, label, min, max, step, unit) => `<div class="row"><label for="w-${key}">${label}</label>${this.sliderField(`w-${key}`, { min, max, step, value: settings[key], def: DEFAULTS[key], unit, attrs: `data-wset="${key}"` })}</div>`;
    const scheck = (key, label) => `<div class="row"><label for="w-${key}">${label}</label><input id="w-${key}" type="checkbox" data-wcheck="${key}" data-default="${DEFAULTS[key]}" ${settings[key] ? 'checked' : ''}></div>`;
    el.innerHTML = `<div class="section-title">Walk</div>
      <p class="muted">Hold ${k('Space')} to fly while you hold it (on touch: the Jump button).</p>
      <div class="row"><label for="w-noclip">Through walls (no-clip) ${k('N')}</label><input id="w-noclip" type="checkbox" data-default="false" ${this.mode.noclip ? 'checked' : ''}></div>
      <div class="section-title">Speed</div>
      <div class="row"><label for="w-speed">${fly ? 'Fly' : 'Walk'} speed</label>
        ${this.sliderField('w-speed', fly ? { min: 1, max: 200, step: 1, value: Math.round(base * this.speedMult), def: base, unit: 'm/s' } : { min: 0.2, max: 20, step: 0.1, value: +(base * this.speedMult).toFixed(1), def: base, unit: 'm/s' })}</div>
      <p class="muted">Scroll or ${k('+')} ${k('−')} over the view also change it.</p>
      ${sset('sprintMult', `Run ${k('Shift')}`, 1, 5, 0.1, '×')}
      ${scheck('smoothMove', 'Smooth start & stop')}
      <p class="muted">Off: you stop the moment you let go of the keys.</p>
      <div class="divider"></div>
      <div class="section-title">Body</div>
      ${sset('eyeHeight', 'Eye height', 0.3, 2.5, 0.05, 'm')}
      ${sset('crouchEye', 'Crouch eye height (hold C)', 0.2, 1.5, 0.05, 'm')}
      ${sset('jumpHeight', 'Jump height', 0.2, 3, 0.1, 'm')}
      <div class="row"><label for="w-person" title="Scales eye height, body, steps, jump and speed together — become a giant or an ant">Person scale <span class="muted">(pinch)</span></label>
        ${this.sliderField('w-person', { min: 0.1, max: 10, step: 0.05, value: +this.personScale.toPrecision(3), def: 1, unit: '×' })}</div>
      <div class="divider"></div>
      <div class="section-title">Physics</div>
      ${scheck('collisions', 'Collide with model')}
      ${scheck('groundPlane', 'Virtual ground under model')}
      ${sset('gravity', '<span title="Earth = 9.81 m/s². Jump height stays the same; lower gravity makes jumps and falls slower.">Gravity</span>', 1, 250, 0.1, 'm/s²')}
      <div class="divider"></div>
      <div class="section-title">Looking</div>
      ${isTouch ? sset('touchSens', 'Look speed (drag)', 0.2, 3, 0.1, '×') + sset('joySens', 'Joystick sensitivity', 0.3, 3, 0.1, '×') : sset('mouseSens', 'Mouse sensitivity', 0.2, 3, 0.1, '')}
      ${scheck('invertY', 'Invert vertical look')}
      <div class="divider"></div>
`;
    el.querySelector('#w-noclip').onchange = (e) => { this.mode.noclip = e.target.checked; if (this.mode.noclip) this.mode.fly = true; this.updateHud(); this.renderWalk(); };
    this.bindSliderField(el, 'w-speed', (v) => { this.speedMult = Math.max(0.01, v / base); this.updateHud(); });
    this.bindSliderField(el, 'w-person', (v) => { if (v > 0) this.setPersonScale(v, true); });
    el.querySelectorAll('input[type=range][data-wset]').forEach((r) => { const key = r.dataset.wset; this.bindSliderField(el, `w-${key}`, (v) => setSetting(key, v)); });
    el.querySelectorAll('[data-wcheck]').forEach((c) => { c.onchange = () => setSetting(c.dataset.wcheck, c.checked); });
    this._walkTabState = `${fly}|${this.mode.noclip}`;
  }

  /** Refresh Settings → Walk when mode or speed changed elsewhere (keys, wheel), without rebuilding while typing. */
  updateWalkTab() {
    const fly = this.mode.fly || this.mode.noclip;
    if (!$('#walk-settings')) return;
    if (this._walkTabState !== `${fly}|${this.mode.noclip}`) { this.renderWalk(); return; }
    const r = $('#w-speed'), n = $('#w-speed-num');
    if (!r || document.activeElement === n || document.activeElement === r) return;
    const v = (fly ? settings.flySpeed : settings.walkSpeed) * this.speedMult;
    r.value = n.value = fly ? Math.round(v) : +v.toFixed(1);
    const pr = $('#w-person'), pn = $('#w-person-num');
    if (pr && document.activeElement !== pn && document.activeElement !== pr) pr.value = pn.value = +this.personScale.toPrecision(3);
  }

  setRight(open, tab = null, remember = true) {
    this.rightOpen = open;
    if (tab) this.rightTab = tab;
    $('#right-panel').hidden = !open;
    for (const b of document.querySelectorAll('#panel-tabs button')) b.classList.toggle('active', b.dataset.tab === this.rightTab);
    for (const sct of document.querySelectorAll('#right-panel .tab')) sct.classList.toggle('active', sct.id === `tab-${this.rightTab}`);
    if (open) {
      if (this.rightTab === 'design') this.renderDesign();
      if (this.rightTab === 'settings') this.renderSettings();
      if (this.narrow) this.setLeft(false, false);
      this.input.exitLock();
    }
    if (remember && !this.narrow) setSetting('rightPanel', open);
    this.updateToolbarState();
  }

  /** Open the right panel on a tab, or close it if that tab is already showing. */
  toggleRightTab(tab) {
    if (this.rightOpen && this.rightTab === tab) this.setRight(false); else this.setRight(true, tab);
  }

  updateToolbarState() {
    const walking = !this.mode.orbit && this.models.entries.length > 0;
    $('#toolbar').hidden = walking;
    $('#walkbar').hidden = !walking;
    document.body.classList.toggle('walking', walking); // corner buttons: bare white icons over the scene
    // portrait phones: the walk sheet takes the bottom, so a panel sheet closes when walking starts
    if (walking && (this.sheets || document.body.classList.contains('land')) && (this.leftOpen || this.rightOpen)) queueMicrotask(() => { this.setLeft(false, false); this.setRight(false, null, false); });
    // two groups: the tool (select / measure) and the mode (edit = the 3D view / walk / fly)
    const toolId = ['measure', 'paint', 'simplify', 'vsel', 'osel'].includes(this.tool) ? this.tool : 'pick';
    const modeId = this.mode.orbit ? 'edit' : this.mode.fly ? 'fly' : 'walk';
    for (const b of document.querySelectorAll('#toolbar .icon-btn, #walkbar .icon-btn, #map-ctrls .icon-btn, .side-toggle .icon-btn')) {
      const id = b.dataset.id;
      let on = false;
      if (id === 'pick' || id === 'measure' || id === 'paint' || id === 'simplify' || id === 'vsel' || id === 'osel') on = id === toolId;
      if (id === 'pick' && toolId === 'osel' && b.classList.contains('norm-only')) on = true; // Select hosts the area selections
      if (id === 'tools') on = toolId === 'paint' || toolId === 'simplify'; // Tools hosts the brushes
      if (id === 'walkPaint') on = this.tool === 'paint';
      if (id === 'edit' || id === 'walk' || id === 'fly') on = id === modeId;
      if (id === 'walkPick') on = !this.tool && !this.walkNoTool;
      if (id === 'walkMeasure') on = this.tool === 'measure';
      if (id === 'pegman') on = !!this.pegman?.armed;
      if (id === 'mePick') on = !this.tool || this.tool === 'vsel';
      if (/^op[A-Z]/.test(id)) on = this.tool === 'meshop' && settings.meshOp === id.slice(2).toLowerCase();
      if (id === 'selPoint' || id === 'selEdge' || id === 'selFace') on = this.vsel?.selType === { selPoint: 'point', selEdge: 'edge', selFace: 'face' }[id];
      b.classList.toggle('on', on);
      if (id === 'panelL') b.classList.toggle('open', !!this.leftOpen);
      if (id === 'panelR') b.classList.toggle('open', !!this.rightOpen);
    }
    this.syncOselButton();
  }

  /** Start screen: Restore previous session — the last model(s) as you left them (disabled when there is none). */
  async updateReopen() {
    const b = $('#welcome-reopen');
    const r = await this.session?.reopenable();
    // always shown; without a saved session it is disabled and says why
    b.disabled = !r;
    b.textContent = 'Restore previous session';
    b.title = r ? `Load ${r.sources.map((s) => s.name).join(', ')} again, as you left it` : 'No previous session to restore';
  }

  toast(msg, kind = '', ms = 3500) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`; t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), ms);
    while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
  }

  /** The progress card: inside the welcome card (in place of its buttons) while that shows, else over the view. */
  placeLoadingCard(active) {
    const card = $('.loading-card'), w = $('#welcome');
    const dock = active && !w.hidden;
    w.classList.toggle('busy', dock);
    if (dock) { if (card.parentElement.id === 'loading') w.querySelector('.welcome-actions').before(card); }
    else if (card.parentElement.id !== 'loading') $('#loading').appendChild(card);
    $('#loading').hidden = !active || dock;
  }

  progress(text, frac) {
    this._loadingOn = true; this.placeLoadingCard(true);
    $('#loading-text').textContent = text;
    const bar = $('#loading-bar');
    if (frac == null) { bar.classList.add('indeterminate'); bar.style.width = ''; } else { bar.classList.remove('indeterminate'); bar.style.width = `${Math.round(frac * 100)}%`; }
    // Cancel stays on the card through every step of a load (and of a save)
    if (this.loadJob || this._saving) $('#loading-foot').hidden = false;
    if (this.loadJob && frac == null) $('#loading-pct').textContent = '';
  }
  doneLoading() { this._loadingOn = false; this.placeLoadingCard(false); $('#loading-foot').hidden = true; }

  /** A load that the progress card can cancel: { cancel, check() } (check throws once cancelled). */
  startLoadJob() {
    const job = { cancel: false };
    job.check = () => { if (job.cancel) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' }); };
    this.loadJob = job;
    $('#loading-pct').textContent = '';
    $('#loading-cancel').onclick = () => {
      job.cancel = true;
      this.busy = false; // free at once: a new file can be opened; the old one is dropped when its reading ends
      this.doneLoading();
      this.toast('Loading cancelled', '', 1500);
    };
    return job;
  }

  /** Progress for a cancellable load: the card with Cancel (stops with AbortError once cancelled). */
  loadProgress(job) {
    return (t, p) => {
      job.check();
      this.progress(t, p);
      $('#loading-foot').hidden = false;
      $('#loading-pct').textContent = p == null ? '' : `${Math.floor(p * 100)} %`;
    };
  }

  updateHud() {
    this.gizmo?.sync(); // the gizmo shows with Select in the 3D view only
    // cursor state for the 3D view (see the cursor rules in app.css)
    const bc = document.body.classList;
    bc.toggle('orbit-view', !!this.mode.orbit);
    bc.toggle('tool-measure', this.tool === 'measure');
    if (this.painter?.active) this.painter.updateRing();
    if (this.simplifier?.active) this.simplifier.updateRing();
    bc.toggle('pegman-armed', !!this.pegman?.armed);
    $('#mode-chip').hidden = !this.mode.noclip || this.mode.orbit;
    const sc = $('#speed-chip');
    sc.hidden = Math.abs(this.speedMult - 1) < 0.01;
    sc.textContent = `speed ×${this.speedMult.toFixed(this.speedMult < 1 ? 2 : 1)}`;
    const pc = $('#person-chip');
    pc.hidden = this.personScale === 1 || this.mode.orbit;
    for (const id of ['s-person', 'w-person']) { // keep person-scale fields in sync (pinch, other tab)
      const r = document.getElementById(id), n = document.getElementById(`${id}-num`);
      if (r && document.activeElement !== r && document.activeElement !== n) r.value = n.value = +this.personScale.toPrecision(3);
    }
    pc.textContent = `person ×${this.personScale < 1 ? this.personScale.toPrecision(2) : this.personScale.toFixed(1)}`;
    $('#touch-ui').classList.toggle('flying', this.mode.fly || this.mode.noclip);
    const tui = $('#touch-ui');
    tui.querySelector('[data-act="noclip"]').classList.toggle('on', this.mode.noclip);
    tui.querySelector('[data-act="gyro"]').classList.toggle('on', this.input.gyro.active);
    const hasContent = this.models.entries.length > 0;
    if ($('#welcome').hidden && !hasContent) this.updateReopen();
    if ($('#welcome').hidden !== hasContent) { $('#welcome').hidden = hasContent; if (this._loadingOn) this.placeLoadingCard(true); }
    $('#app').classList.toggle('has-model', hasContent);
    $('#crosshair').hidden = !this.input.locked || this.mode.orbit;
    const hint = $('#hint');
    if (!hasContent) hint.hidden = true;
    else if (this.pegman?.armed) { hint.hidden = false; hint.innerHTML = `${isTouch ? 'Tap' : 'Click'} on the model where you want to stand · <b>Esc</b> to cancel`; }
    else if (this.matPick) { hint.hidden = false; hint.innerHTML = `${isTouch ? 'Tap' : 'Click'} an object to use its material · <b>Esc</b> to cancel`; }
    else if (this.mode.orbit) hint.hidden = true; // select mode: no hint over the view (see Help)
    else if (this.tool === 'pick') { hint.hidden = false; hint.innerHTML = `${isTouch ? 'Tap' : 'Click'} an object to select it`; }
    else if (isTouch) { hint.hidden = this.hintDismissed; hint.innerHTML = 'Left stick: move · drag: look · buttons: jump · Shift run · fly · no-clip · gyro'; }
    else hint.hidden = true; // walking on desktop: shortcuts are in Settings → Walk
    this.updateToolbarState();
    this.syncWalkTab();
  }

  // ------------------------------------------------------------------ Settings / Help / Models panels
  renderSettings() {
    const el = $('#tab-settings');
    const rows = [];
    const slider = (key, label, min, max, step, fmt = '') =>
      `<div class="row"><label for="s-${key}">${label}</label>${this.sliderField(`s-${key}`, { min, max, step, value: settings[key], def: DEFAULTS[key], unit: fmt, attrs: `data-slider="${key}"` })}</div>`;
    const check = (key, label) => `<div class="row"><label for="s-${key}">${label}</label><input id="s-${key}" type="checkbox" data-key="${key}" data-default="${DEFAULTS[key]}" ${settings[key] ? 'checked' : ''}></div>`;
    const select = (key, label, opts) => `<div class="row"><label for="s-${key}">${label}</label><select id="s-${key}" data-key="${key}">${opts.map(([v, t]) => `<option value="${v}" ${String(settings[key]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
    // unit shown after each slider's number field
    const fmts = { walkSpeed: 'm/s', flySpeed: 'm/s', sprintMult: '×', eyeHeight: 'm', jumpHeight: 'm', mouseSens: '', touchSens: '×', joySens: '×', pointSize: '×' };
    this.settingFmts = fmts;
    // walking settings (speed, run, eye/jump height, person scale, look, physics) live in Settings → Walk (top)
    rows.push('<div id="walk-settings"></div>');
    rows.push('<div class="section-title">Display</div>');
    rows.push(select('units', 'Units (sizes, positions, dimension lines)', [['mm', 'Millimetres (mm)'], ['cm', 'Centimetres (cm)'], ['m', 'Metres (m)']]));
    rows.push(check('doubleSided', 'Show back faces'));
    rows.push(slider('pointSize', 'Point size', 0.2, 5, 0.1, '×'));
    rows.push(slider('editFacing', 'Mesh edit: facing contrast (faces and lines turned to you show stronger)', 0, 100, 5, '%'));
    rows.push(check('playAnimations', 'Play animations'));
    rows.push(check('showFps', 'Show FPS'));
    rows.push(slider('outlineWidth', 'Outline of the selection / hover', 1, 12, 1, 'px'));
    rows.push(check('outlineStripes', 'Moving stripes on the outline'));
    const tile = (key, label) => `<div class="row"><label for="s-${key}">${label}</label><span class="bg-ctrl">${this.colorTile(`s-${key}`, settings[key], label)}</span></div><div class="cp-pop" data-for="s-${key}" hidden></div>`;
    rows.push(tile('outlineSelColor', 'Selection outline colour'));
    rows.push(tile('outlineHovColor', 'Hover outline colour'));
    rows.push(slider('hoverFill', 'Hover fill (white over the object)', 0, 100, 5, '%'));
    rows.push(check('hoverPulse', 'Pulse the hover fill'));
    rows.push('<div class="row"><span class="muted">Behind walls (where a surface is in front)</span></div>');
    rows.push(select('behindMeasure', 'Dimension lines', BEHIND_MODES));
    rows.push(select('behindOutline', 'Selection outline', BEHIND_MODES));
    rows.push(select('behindMarkers', 'Other markers (point pairs, hole outlines, boxes)', BEHIND_MODES));
    rows.push(check('isoLocal', 'Isolate (Shift+A) shows the layer on its own: at 0, 0 on the ground, without the scene\'s turn and scale'));
    rows.push(slider('viewSnap', 'Snap to front / top / side views within', 0, 10, 0.5, '°'));
    rows.push('<div class="section-title">Tools</div>');
    rows.push(check('toolOnce', 'Back to Select after each use (stroke, selection, dimension)'));
    rows.push(slider('gizmoSize', 'Gizmo size (centre to arrow tip)', 50, 240, 5, 'px'));
    rows.push(slider('shiftMult', 'Shift step (gizmo snaps to 1 cm / 1° / 1 % × this; fields change this much faster)', 1, 100, 1, '×'));
    rows.push('<div class="section-title">Panels</div>');
    rows.push(check('panelDim', 'Dim panels when not in use'));
    if (settings.panelDim) {
      rows.push('<div class="subgroup" aria-label="Dimming settings">');
      rows.push(slider('panelIdle', 'Opacity when idle', 10, 100, 1, '%'));
      rows.push(slider('panelDelay', 'Fade starts after', 0, 30, 1, 's'));
      rows.push(slider('panelFadeRate', 'Fade speed', 0, 10, 0.5, '%/s'));
      rows.push(slider('panelMin', 'Lowest opacity', 0, 100, 1, '%'));
      rows.push(slider('panelHover', 'Opacity on hover', 10, 100, 1, '%'));
      rows.push('</div>');
    }
    rows.push('<div class="section-title">Layers</div>');
    rows.push(slider('treeIndent', 'Indent', 0, 32, 1, 'px'));
    rows.push(slider('treeGap', 'Gap', 0, 24, 1, 'px'));
    rows.push('<p class="muted">Indent: shift per level. Gap: space between chevron, icon and name.</p>');
    rows.push('<div class="section-title">Phones</div>');
    rows.push(slider('touchSens', 'Drag look speed', 0.2, 3, 0.1, '×'));
    rows.push(slider('joySens', 'Joystick sensitivity', 0.3, 3, 0.1, '×'));
    rows.push('<p class="muted">Joystick: above 1× a smaller push reaches full speed; below 1× the top speed is lower.</p>');
    rows.push(check('gyro', 'Gyroscope look'));
    rows.push('<div class="section-title">Loading</div>');
    rows.push(select('loadMode', 'Opening files with a model open', [['ask', 'Ask'], ['add', 'Add to scene'], ['replace', 'Replace']]));
    rows.push(check('restoreLast', 'Reopen last model & view on start'));
    rows.push(select('maxPoints', 'Max points per cloud', [[1e6, '1 M'], [3e6, '3 M'], [5e6, '5 M'], [1e7, '10 M'], [2e7, '20 M'], [5e7, '50 M']]));
    rows.push('<div class="section-title">Advanced</div>');
    rows.push(slider('iconStroke', 'Icon line thickness', 1, 3, 0.25, 'px'));
    rows.push('<div class="btn-row"><button class="btn small" id="reset-settings">Reset settings</button></div>');
    el.innerHTML = rows.join('');
    this.renderWalk();
    for (const [key, label] of [['outlineSelColor', 'Selection outline colour'], ['outlineHovColor', 'Hover outline colour']]) {
      this.bindColorTile(el, `s-${key}`, { value: settings[key], def: DEFAULTS[key], label, onInput: (hex) => setSetting(key, hex), rerender: () => this.renderSettings() });
    }
    el.querySelectorAll('[data-slider]').forEach((inp) => {
      if (inp.type !== 'range') return;
      const key = inp.dataset.slider;
      this.bindSliderField(el, `s-${key}`, (v) => setSetting(key, v));
    });
    el.querySelectorAll('[data-key]').forEach((inp) => {
      const key = inp.dataset.key;
      inp.addEventListener('input', async () => {
        let v = inp.type === 'checkbox' ? inp.checked : inp.value;
        if (inp.dataset.num !== undefined || key === 'maxPoints') v = +v;
        if (key === 'gyro' && v) {
          try { await this.input.enableGyro(); } catch (err) { this.toast(err.message, 'warn'); inp.checked = false; return; }
        }
        if (key === 'gyro' && !v) this.disableGyro();
        setSetting(key, v);
        if (key === 'panelDim') this.renderSettings();
      });
    });
    $('#reset-settings').onclick = () => { resetSettings(); this.renderSettings(); this.toast('Settings reset'); };
  }

  // Gyro button (touch bar): same as the Settings checkbox
  async toggleGyro() {
    if (this.input.gyro.active) { this.disableGyro(); setSetting('gyro', false); this.toast('Gyroscope look off', '', 1500); }
    else {
      try { await this.input.enableGyro(); } catch (err) { this.toast(err.message, 'warn'); return; }
      setSetting('gyro', true); this.toast('Gyroscope look on: turn the phone to look', '', 1800);
    }
    this.updateHud();
    if (this.rightTab === 'settings') this.renderSettings();
  }

  disableGyro() {
    this.input.disableGyro();
    // continue from the current view direction
    const dir = this.viewer.camera.getWorldDirection(new THREE.Vector3());
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
  }

  renderHelp() {
    const k = (s) => s.split(' ').map((x) => `<kbd>${x}</kbd>`).join(' ');
    $('#tab-help').innerHTML = `
      <div class="section-title">Keyboard & mouse</div>
      <table class="keys">
        <tr><td>${k('W A S D')}</td><td>Move</td></tr>
        <tr><td>${k('← → ↑ ↓')}</td><td>Look around (turn left/right, look up/down)</td></tr>
        <tr><td>Mouse</td><td>Look — click the view to capture the mouse, <kbd>Esc</kbd> to release. Dragging also works.</td></tr>
        <tr><td>${k('Space')}</td><td>Jump · hold: fly while you hold it</td></tr>
        <tr><td>${k('C')}</td><td>Walking: crouch (hold) for tight spaces, at half speed; hold 1 s standing still: drop through the floor · flying: down</td></tr>
        <tr><td>${k('Q')} · ${k('E')}</td><td>Fly down · up</td></tr>
        <tr><td>${k('Shift')}</td><td>Run · while flying: faster and through walls</td></tr>
        <tr><td>Wheel · ${k('+')} ${k('-')}</td><td>Change speed</td></tr>
        <tr><td>${k('N')}</td><td>No-clip (fly through walls)</td></tr>
        <tr><td>${k('O')}</td><td>Orbit overview</td></tr>
        <tr><td>Figure icon</td><td>Drag it from the bottom tool bar onto the model to start walking there (or click it, then click the model)</td></tr>
        <tr><td>${k('R')}</td><td>Back to start point</td></tr>
        <tr><td>${k('Shift')}+${k('1')} / ${k('2')} / ${k('3')}</td><td>3D view (orbit, pan, zoom) / walk (WASD) / fly</td></tr>
        <tr><td>hold ${k('Space')} + drag</td><td>3D view: pan (like Figma), also while a tool is on (Paint, Simplify, Measure); right-drag pans too. Cmd/Ctrl/Shift+drag orbits like a plain drag</td></tr>
        <tr><td>${k('T')} · ${k('Shift')}+${k('P')}</td><td>Model panel (file, Info, Layers) · properties panel (drag their inner edge to resize; also in the ⋯ menu of the bottom bar)</td></tr>
        <tr><td>${k('⌘')}+${k('\\')} (Ctrl+${k('\\')})</td><td>Hide / show both panels</td></tr>
        <tr><td>${k('Enter')} · ${k('Shift')}+${k('Enter')}</td><td>Select the first layer inside the selection · select its parent</td></tr>
        <tr><td>${k('Tab')} · ${k('Shift')}+${k('Tab')}</td><td>Select the next · previous layer on the same level</td></tr>
        <tr><td>${k('Shift')}+click · ${k('⌘')}+click</td><td>Layers: select a range · add / remove one layer</td></tr>
        <tr><td>click · double-click · ${k('⌘')}+click</td><td>In the view: select the group (folder) · go one level deeper · select the deepest object. ${k('Shift')} adds / removes</td></tr>
        <tr><td>${k('⌘')}+${k(',')} (Ctrl+${k(',')})</td><td>Settings (again: close the panel); also ${k('`')} or ${k('Alt')}+${k('8')}</td></tr>
        <tr><td>${k('⇧')}+${k('⌘')}+${k('L')}</td><td>Lock / unlock the selection: a locked layer (also the lock beside its eye in Layers) cannot be picked in the view — clicks go through to what is behind; Layers still selects it; a duplicate is a locked copy</td></tr>
        <tr><td>${k('⌘')}+${k('G')}</td><td>Group the selection at any level: layers go into a new group inside their model; whole models (file rows) and groups of models go into a group of models at the top of Layers (clicking in the view then selects that group). Named Group, Group 2…; placed where the first one was; selected; one ⌘Z; kept with the session</td></tr>
        <tr><td>${k('⌘')}+${k('R')}</td><td>Rename the selected layer, model or group (or double-click its name in Layers): Enter keeps it, Esc cancels; one ⌘Z; kept with the session</td></tr>
        <tr><td>${k('⇧')}+${k('⌘')}+${k('G')}</td><td>Ungroup: the selected group's layers go to its place in its parent and the empty group is removed; they stay where they are in the view. On a model's row: the row goes and its layers stand at the top of Layers (still one model: Model section, saving). One ⌘Z; kept with the session</td></tr>
        <tr><td>Layers: drag</td><td>Drag a row (or the selection) to reorder layers: a line shows where they go; drop onto the middle of a group's row to put them into it. They stay where they are in the view; only inside their own model; Esc cancels; one ⌘Z; kept with the session</td></tr>
        <tr><td>${k('⌘')}+${k('D')} (Ctrl+${k('D')})</td><td>Duplicate the selection: each copy goes right after its original, on the same level of Layers (also in Actions); ⌘Z undoes it</td></tr>
        <tr><td>${k('Alt')}+${k('1')} · ${k('2')}</td><td>Left panel: Layers · Materials (the tab already showing: close the panel)</td></tr>
        <tr><td>${k('Alt')}+${k('7')} · ${k('8')} · ${k('9')}</td><td>Right panel: Design · Settings · Help (the tab already showing: close the panel)</td></tr>
        <tr><td>${k('Alt')}+${k('L')}</td><td>Collapse the selected folder (nothing selected or not open: collapse all layers)</td></tr>
        <tr><td>${k('Alt')}+${k('Shift')}+${k('L')}</td><td>Expand all layers</td></tr>
        <tr><td>${k('Shift')}+${k('A')}</td><td>Isolate the selection (again: show everything): on its own at 0, 0, without the scene's turn and scale</td></tr>
        <tr><td>${k('I')}</td><td>Pick material: then click an object, the selection gets its material (Esc cancels)</td></tr>
        <tr><td>${k('Delete')}</td><td>Delete the selection (layers or measurements)</td></tr>
        <tr><td>${k('⌘Z')} · ${k('⌘')}+${k('Shift')}+${k('Z')}</td><td>Undo · redo (deleted layers, moves / turns / scales, paint and simplify strokes, point edits, flatten, and selections of layers or points; Ctrl+Y redoes too)</td></tr>
        <tr><td>Gizmo</td><td>On the selection (Select tool): hold Alt as you start dragging an arrow, a triangle or the centre dot to duplicate the selection and move the copy (one ⌘Z; Alt-click alone makes nothing). Drag an arrow, a triangle (two axes) or the centre dot to move (the dot places it on the surface under the pointer — floor, wall, another object — turned to lie on it when Pivot is a side such as Bottom; Alt: in the screen's plane), a grey cube to scale along its axis, a square to scale along two axes (hold Shift: all axes 1:1:1), an arc to rotate. Hold Shift to snap: moves put the pivot on the grid of 1 cm × the Shift step in Settings (10 cm by default; the dot on a surface too, and Shift+arrows step to the next grid line), turns go in 1° × the step (10°); scaling snaps with Alt (1 % × the step, 0.1×). While dragging, a readout by the pointer shows the axis and the change (distance, angle or scale factor). Arrow keys nudge the selection 1 cm (Shift: 10 cm) along the gizmo axes nearest to the screen's right / up; ⌘⇧+arrows scale 1 % along them (→ ↑ bigger, ← ↓ smaller). Click a handle without dragging to type the amount (50cm, 90, 150 %; ↑ / ↓ step 1 cm, 1° or 1 %, Shift ×10) and press Enter. Esc while dragging cancels. In mesh edit it moves, turns and scales the selected points. Right panel → Transform: Global / Local axes (W switches), Pivot (centre, bottom / floor, top, sides, the layer's or the scene's origin; Shift+W goes to the next one), Position · Size · Rotation · Scale fields (drag the X Y Z letter to change; Shift: × the Shift step), Size (last) is the real size along the axes: type one to scale (a number is in the app's unit — the Units switch below it, also in Settings → Display, sets mm / cm / m for every length in the app; 120cm, 1.2m, 45" work too; ↑ / ↓ one unit, Shift ×10), the lock keeps the proportions, the reset button at the end of a row puts it back as in the file</td></tr>
        <tr><td>${k('M')} · ${k('L')} · ${k('P')}</td><td>Select area: select objects with a marquee · lasso · brush (also the menu of the Select button: rest the pointer on it) (Shift adds, Alt removes; X through walls; Groups or Objects level; again: back to Select)</td></tr>
        <tr><td>${k('Shift')}+${k('L')}</td><td>Polyline lasso: click corners around objects; click the first corner, double-click or press Enter to select what is inside (Shift adds, Alt removes); Backspace takes the last corner back, Esc drops it</td></tr>
        <tr><td>${k('M')} · ${k('L')} · ${k('P')}</td><td>Mesh edit: select points with marquee · lasso · brush (Shift+L: polyline lasso — click corners, click the first one, double-click or Enter to finish)</td></tr>
        <tr><td>${k('X')}</td><td>Mesh edit: select visible points only · through walls</td></tr>
        <tr><td>${k('1')} · ${k('2')} · ${k('3')}</td><td>Mesh edit: select points · edges · faces (the first pick decides until you switch; the lit one again: any)</td></tr>
        <tr><td>${k('E')}</td><td>Mesh edit: the Extrude tool — drag its blue arrow or a selected face (E again: Select)</td></tr>
        <tr><td>${k('I')}</td><td>Mesh edit: the Inset tool — drag the dot into a face (I again: Select)</td></tr>
        <tr><td>${k('B')}</td><td>Mesh edit: the Bevel tool — drag the dot off an edge (B again: Select)</td></tr>
        <tr><td>${k('S')}</td><td>Mesh edit: the Sculpt tool — Draw (Shift out, Alt in), Smooth, Flatten, Grab; [ and ] the radius</td></tr>
        <tr><td>${k('D')}</td><td>Mesh edit: the Draw tool — Free: click points (first point: a face; double-click: a line); On mesh: drag to cut faces</td></tr>
        <tr><td>${k('⌘')}+${k('B')}</td><td>Mesh edit: bevel the selected edges (away from them: wider; click or Enter ends, Esc cancels)</td></tr>
        <tr><td>${k('⌘S')}</td><td>Save as… — the edited model, in the format it came in (visible layers, replaced textures, plain looks)</td></tr>
        <tr><td>${k('§')} · ${k('Shift')}+${k('§')}</td><td>Next · previous view: front, top, left, right, back, then back to your own angled view. Front, top and side views are orthographic (no perspective; zoom and pan keep it, rotating turns perspective back on). Let go within 1° of one and it snaps to it (Settings → Display)</td></tr>
        <tr><td>${k('⌘')}+${k('F')}</td><td>Search layers (Esc closes the search)</td></tr>
        <tr><td>${k('⌘')}+${k('Shift')}+${k('H')}</td><td>Hide / show the selected object</td></tr>
        <tr><td>Click (walking)</td><td>Select object at crosshair</td></tr>
        <tr><td>${k('A')}</td><td>Select mode only: fit the selected object (or everything visible) in view and orbit around its centre. Mesh edit: fit the selected points (none: the whole mesh). While walking or flying A moves left.</td></tr>
        <tr><td>trackpad pinch</td><td>While walking or flying: person scale (spread = bigger, pinch = smaller). Reset in Settings.</td></tr>
        <tr><td>${k('Shift')}+${k('M')}</td><td>Measure tool (while walking also ${k('M')}) · hold ${k('Shift')} for the second point to snap to X / Y / Z and 15° steps</td></tr>
        <tr><td>${k('G')}</td><td>Toggle grid</td></tr>
      </table>
      <div class="section-title">Phone & tablet</div>
      <p>To move, turn or resize objects, select them with Select: a small gizmo appears at the centre of the selection (arrows, triangles and the centre dot move, the grey cubes and squares scale, the arcs rotate). The Transform section of the right panel (or W) switches between Global and Local axes, hides or shows the gizmo, and has Position, Size (the real size: type a size to scale the object; the lock keeps proportions), Rotation and Scale fields. Changes are saved with ⌘S and kept with the session; ⌘Z undoes each one.</p>
      <p>To edit a mesh, double-click (double-tap) it in the layers, double-click it in the view once it is selected, press Enter, or use Edit mesh in Actions: the view stays where it is, the mesh shows a see-through normals material with a white wireframe (the texture comes back while painting and is what gets saved), the bar shows only Select, Modeling and Simplify, its wireframe shows over it, the rest turns grey and see-through, Esc finishes. After each stroke, selection or dimension the tool goes back to Select (Settings → Tools); ⌘/Ctrl+drag orbits while a tool is on. Walking: hold Space (or the Jump button) to fly up while you hold it; let go to walk again. Hold C 1 s standing still to drop through the floor onto the one below. Select points (Shift+V, or M / L / P / Shift+L in mesh edit): Marquee, Lasso, Polyline lasso (click corners; the first corner, a double-click or Enter finishes) or Brush (selected points, their edges and faces light up yellow; no selection box while editing); Shift adds, Alt removes (the pointer shows + / −, also mid-drag), a click takes a point, edge or face (with Select too: Shift+click adds, Alt+click removes; what a click would take shows under the pointer: a ringed blue dot, a blue edge or a tinted triangle), ⌘A all (with some selected: all of the pieces they are on; again: the whole mesh); only points you can see — Through walls (X) takes hidden ones too; ⌘/Ctrl+drag orbits. Delete (or the Delete key) removes them with their triangles; Weld merges points that are closer than the slider says — at the right end all into one point — and moving the slider right after Weld redoes it live; ⌘Z undoes. Flatten removes bumps and blobs: lasso around one (Auto-mark keeps only what sticks out of the surface around it), then Flatten rebuilds it as that surface — Blend eases a few rings around it, Thin evens out the crowded points, Texture gives the patch its own texture: the ground beside it, cloned and healed so it blends into its border. If it opens holes, they are outlined in red and Fill holes closes them at the density around, with a texture to match. Then the tool is Select again: click away in the view to close the box. Paint (B): spray colour onto the model — drag on it (paint lands only where the brush touches in 3D, also on scans with scattered texture atlases); Pick / Alt+click takes a colour; Clone mode copies texture like a clone stamp — Alt+click (or Set source) the spot to copy from, then paint where it should go (the source follows the brush, also across scattered atlases); works while walking too (hold the mouse button to spray at the crosshair). Simplify (Shift+B): brush over a dense area to thin its mesh to the density around it (or Pick spacing / Alt+click from an area you like); Keep shape protects curved detail; Merge layers also removes a surface hidden right behind the brushed one (within Depth, any object), e.g. two sheets lying on each other; ⌘Z undoes a stroke. Both brushes: [ and ] make the brush smaller / larger; hold Alt to pick (colour, clone source or spacing — the pick button lights up and the pointer turns into an eyedropper). Lidar scan → Heal (Selection panel, a mesh or a group): welds a shattered scan (every triangle with its own corners, a scattered texture atlas) into one continuous mesh and bakes its texture into a few large pieces — then painting and editing work across the old seams; Texture Auto keeps the scan's detail (or 2048–8192), Cancel stops it, ⌘Z undoes. Lidar scan → Align (two or more scans selected): the first selected stays (Reference), the others move onto it — refined where they already roughly lie, else found by trying every turn about the vertical; Keep level allows no tilt; the panel shows how much lies on the reference and how far apart, Distances colours them green (on it) to red (doubled); a scan without a confident match stays put, but its placements are listed to choose from; Reference picks the scan that stays; Start from: Auto / Where it is / Search all turns; Match within: how far apart surfaces still count as one; Point pairs → Pick…: click a spot on one scan, then the same spot on the other (reaches through to it behind), Backspace removes the last, Esc ends — 1 pair shifts, 2 turn, 3+ tilt; Fit surfaces too refines with the surfaces; Recalculate fits again; ⌘Z undoes. Selected objects are outlined in yellow along their real edges and the one under the pointer in blue, as moving stripes of a lighter and a darker shade and the hovered one gets a slowly pulsing 25 % white veil (faint where something stands in front; Settings → Display: width, stripes on / off, both colours, hover fill and its pulse). Dimension lines behind walls hide (selected ones stay). Settings → Display → Behind walls: Show / Faint / Hide for dimension lines, the selection outline and other markers (point pairs, hole outlines, boxes). Left panel → Materials: every material in the project; click a row to select its layers (Shift / ⌘ adds or removes); the selection's materials show selected. Material → Adjust (Texture / Solid): colour, texture on / off, opacity, roughness, metalness, glow, double-sided; (Shader) opacity, matcap colour, toon glow, flat shading; Reset clears them. Materials tab: Sort by Name, Type or Used (click again to reverse); double-click a name to rename the material. The Material section's top field shows the selection's material: click it to give the selection any material in the project (type to search, ↑ / ↓ and Enter to pick, Esc closes). The link icon means other objects use the material too, so editing it (look, colour, Adjust, Reset, Replace texture) changes them all; click it to break the link and give the selection its own copy ("Wood 2"). ↺ resets to the file's material, the eyedropper (I) picks one from the view. Isolate (Shift+A) shows the selection on its own, like a freshly opened file: standing on the grid at 0, 0, without the scene's turn and scale (Settings → Display); leaving brings the view back. The bottom bar has four buttons, each with a menu (rest the pointer on it; tap on touch): Select (Select, Lasso L, Polyline lasso ⇧L, Marquee M, Brush P), Add (3D shapes and a 2D plane), Measure (Distance ⇧M) and Tools (Paint B, Simplify ⇧B). While a tool from a menu is on, its button shows that tool's icon (Lasso, Polyline lasso, Marquee, Brush on Select; Paint or Simplify on Tools) and goes back to its own icon when the tool ends; Add shows the shape just added for a moment. Polyline lasso: on the first corner a ring and the tip “Click to close the loop and select” show; a double-click anywhere also finishes it. Tab / Shift+Tab in a field of the right panel goes to the next / previous field (also right after typing a value, which is applied); Tab picks the next layer only when the keyboard is not in the panel (click the view or Layers). A model opened next to others stands on the ground where the view points (pointing at the sky: under the camera) and gets selected. Shift+click a gizmo scale cube to type one factor for X, Y and Z. The ground grid is white at 25 % (black on a white background). Add (the cube in the bottom bar): a menu of 3D shapes — Cube, Sphere, Cylinder, Cone, Pyramid, Torus, Capsule, Plane (↑ / ↓ and Enter, Esc closes). The shape is 1 m, upright, standing on the surface at the centre of the view (or the ground); it goes into the selected group, next to the selected object, or into the model (with nothing open, into a new Scene); its own grey material; selected afterwards; kept with the session; one ⌘Z. Selection → Parametric shape (a shape made with Add): its sizes (in the app's unit; 12cm, 0.5m work too), segments per axis (Cube, Plane) or around / along it, Bevel (radius of rounded edges, and its segments) for Cube and Cylinder, Top diameter for Cone, Sides for Pyramid, Type for Sphere (UV, Quad: a rounded cube without poles, Ico) and Faces: Quads or Triangles (quads show without diagonals in the Wireframe looks and stay quads in OBJ export); ↑ / ↓ change a field (Shift ×10, the field keeps the keyboard), drag its letter left / right, Reset shape goes back to the default; each change rebuilds the mesh, is one ⌘Z and is kept with the session (a mesh edit is replaced by it). Plane (2D): Shape Rectangle (width, depth, segments X / Z) or Disc (diameter, sides, rings), Facing Floor (lying) or Wall (standing on its bottom edge). A selected parametric shape shows its wireframe in blue — also when it is one of several selected objects, or inside a selected group. In mesh edit the gizmo always sits at the centre of the selected points; in Local its Y axis stands on their face (along the normal), on an edge X runs along it. A shape made of quads stays quads after you edit it (move points, faces or edges); only the quads whose triangles you delete or weld become triangles. Mesh edit has a Points · Edges · Faces switch in the bottom bar (keys 1 · 2 · 3): at first a click takes whatever is under the pointer, but the first pick (a point, an edge or a face) keeps that type — hover and clicks then take only that, and a marquee, lasso or brush keeps only the whole edges or faces inside it. Switch the type there; clicking the lit one again goes back to any. Deselecting everything (a click beside the mesh, Esc, None) goes back to any too. The selection is lit as whole faces only (no half quad along a diagonal when three of its corners are picked), and the Selection panel shows the mesh's faces · edges · points, what is selected of them, and the selection's size and area. **Extrude** (E, or the button in the points box) pulls the selected whole faces out with walls along their open sides — or, with only edges, a wall along each edge; the pointer sets the distance (Shift: in steps), a click or Enter ends it, Esc takes it back, ⌘Z undoes. Each point goes along its own normal — separate faces each go out of their own side (a corner of several faces moves the same distance from each). The gizmo follows the same rule in Local: its Y arrow moves every point out along its own normal, and the selection's separate pieces each move across, turn and scale around their own centre and axes (Global moves the selection as one). Moved points keep hard edges hard. **Inset** (I, or the button next to Extrude) makes the selected faces smaller inside their border, with a ring of new faces around them: neighbouring selected faces inset together as one region, every border point ends the same distance from its sides. Moving the pointer towards the faces' middle insets deeper; click or Enter ends, Esc takes it back. Then E extrudes the inner faces (a panel, a window, a button). The mesh-edit bar now has two menus like the bar outside it: **Select** (rest the pointer on it) holds Select, Marquee, Lasso, Polyline lasso and Brush, and **Modeling** (the toolbox) holds Extrude, Inset, Bevel and Weld as tools — with one on, a click still selects, and dragging on the selection runs it: Extrude pulls along the normals, Inset towards the middle, Weld merges the selected points more the further right you drag (release ends, Esc cancels); the gizmo hides while a Modeling tool is on. The button shows the tool that is on. Extrude starts with Local axes (each face along its own normal); press W while extruding to pull everything one way (Global) and back. **Bevel** (⌘B / Ctrl+B, the button in the points box, or the Bevel tool in Modeling) cuts the selected edges off into slanted faces: the faces beside an edge give up a strip, their corners slide along their other sides, and where beveled edges end or meet (a cube corner) the gap is closed with a face. Moving the pointer away from the edges makes the bevel wider (Shift: in steps; it stops before points would pass each other); a click or Enter ends it, Esc takes it back, ⌘Z undoes. The new faces are selected (Faces). One segment (a chamfer); edges need a face on both sides. With the Extrude tool on, a blue arrow sits in the middle of the selected faces, pointing along their normal: drag it to extrude by an exact distance along that arrow (hold Shift to snap in steps); you can still drag the faces themselves. Inset and Bevel get a dot instead: with the tool on, rest the pointer on a face and a white-ringed blue dot sits on its side nearest the pointer (Inset) or on the nearest edge between two faces (Bevel); drag the dot into the face (Inset) or off the edge (Bevel) and the cut follows it exactly (Shift: in steps). The tools can be picked with nothing selected: the dot (and Extrude's arrow, on the face under the pointer) shows on hover, and dragging it selects that face or edge first; a handle on the selection works on the whole selection. In mesh edit the right panel shows only what applies to editing: Editing mesh (the mesh, its faces · edges · points and what is selected), Tools (Lasso / Polyline / Marquee / Brush, Visible / Through walls, All / Invert / None, Weld, Delete, Extrude, Inset, Bevel, Flatten) and the Transform of the selected points, with Fit and Finish editing; with the right panel closed the tools float over the view. Paint is not offered in mesh edit (finish editing to paint); Simplify stays. The Modeling tools are their own buttons in the mesh-edit bar (no menu): Extrude (E), Inset (I), Bevel (B) and Weld — a key or a click turns the tool on (its arrow or dots show), the same again goes back to Select; ⌘B still bevels the selected edges at once. In the panel's Tools, the selection switch starts with Select (the pointer): it is lit while plain clicking selects, and Lasso, Polyline, Marquee or Brush light up while that one is on (Brush adds its Size slider); with a Modeling tool on, none is lit. Bevel works on points too: in Points (or with no whole edge selected) each selected point gets its corner cut off by a new face across its sides; with the Bevel tool on, a dot shows on the point under the pointer — drag it into the corner. While a Modeling tool is on, the panel's Tools show that tool instead of the selection tools: its name and key, a Select button to go back, what it does, the selection, and its settings — Extrude: Along normals / One direction (W) and Distance; Inset: Distance; Bevel: Width; Weld: the Weld slider. Type an amount (12cm, 0.5m, a bare number in the app's unit) and press Enter or Apply to apply it to the selection at once; a drag fills in the amount it ended at. When a drag of a Modeling tool ends (its arrow or dot, or a drag on the selection), the tool goes back to Select and the result stays selected; a cancelled drag (Esc) keeps the tool on, and Apply in the panel keeps it on too. Mesh edit's see-through normals look has facing contrast: faces turned to the camera show nearly solid and a little brighter, faces seen edge-on fade, back faces are fainter and darker; the wireframe follows the same rule — lines on faces turned to you are brighter, lines behind are faint. Settings → Display → Mesh edit: facing contrast (0 % is the old even look, 70 % by default). Holding Shift while dragging Extrude, Inset or Bevel snaps the amount to whole centimetres (1 cm steps). In mesh edit, double-click the background (beside the mesh) to finish editing, like Esc. The left panel's header: ☰ (a menu with Open files…, Save as…, Settings, Help & shortcuts and the two panels), the app's name FreeDee, then Undo, Redo (dim when there is nothing to undo / redo), Save as… (download) and Open files… (upload); the open model's name and its triangles / points now sit in a quiet line at the top of Layers. **Draw** (D, the pen in the mesh-edit bar) has two modes in the panel: **Free** — click points on a plane facing you (through the point of the mesh under the first click, else the mesh's middle); click the first point again to close them into a new face, or double-click / Enter to keep an open line (edges only — E then pulls it into a wall); Shift turns each side to 15° steps, Backspace takes the last point back, Esc drops it. **On mesh** — drag across the mesh: every face the stroke crosses is cut by a straight line from where the stroke enters it to where it leaves it, through as many faces as you drag over (also over corners and round edges); the cut's points are selected (Edges). A face beside the cut's ends gets the cut's point on its side and is split around that point. ⌘Z undoes either. In mesh edit, **Alt + drag a gizmo arrow** extrudes the selection along that arrow (one undo step). Faces with more than four corners that bevel, extrude, inset and Draw leave (a face beside a bevel, say) now stay one face: no diagonals in the wireframe, one click selects them, OBJ export writes them as one polygon. Axes are now shown **Z up**: the third field of Position, Rotation, Scale and Size (and the parametric shape's Size / Segments) is always the vertical one; Y is the depth. The gizmo's up arrow is blue (Z), the depth arrow green (Y), and the floor's depth line is green. Moving, turning or scaling layers no longer moves the ground grid (it stays where the models put it when they were loaded), also when nothing is below the layer. While walking, the number keys 1–9 pick the walk bar's tools in order (1 Select, 2 Measure, 3 Paint — the small number in each button's corner); pressing the number of the tool that is on turns it off, Select too: then no tool is on and clicks only look around (nothing gets selected) until you pick one again. Material → **Texture projection** lays the texture onto the shape: Planar (straight through it from its thinnest side), Box (each face from the side it faces), Spherical, Cylindrical (around its up axis) or Unwrap — the mesh's own texture layout (a mesh without one gets its six sides laid out side by side); going back to Unwrap restores the file's layout. **Texture transformation**: Tiling X / Y (how many times it repeats), Offset X / Y (1 = a whole tile) and Rotation (degrees, around its middle) — live as you type or step with ↑ / ↓; Reset goes back to 1 × 1, 0, 0°. Both are kept with the session, one ⌘Z each, and on a linked material they change every object that uses it. **Sculpt** (S, the mountain in the mesh-edit bar) is a brush that shapes the surface: Draw pushes it out (+) or in (−) — the panel's Direction, or hold Shift for out and Alt for in (like adding / removing a selection; the ring shows + / −, red for in); Smooth evens out bumps; Flatten levels it towards its plane; Grab drags the surface under the ring along with the pointer. Radius is on screen ([ and ] change it); Sharpness goes from a soft edge to a narrow peak (the dashed inner ring is where it works at full strength); Impact is how much each dab moves. With Apple Pencil (or any pen) pressing harder sculpts more (Pen pressure, on by default); the ring follows the pencil's hover. Points shared by several faces stay one point; each stroke is one ⌘Z; ⌘ / Ctrl+drag still orbits. Settings no longer lists the walking shortcuts (they come back once they can be changed). Drop images (PNG, JPEG, WebP, GIF, BMP, AVIF — or pick them with Open files…) on their own and each opens as a flat 2D plate: standing upright, the image's proportions with its longer side 1 m, seen from both sides (transparent PNGs stay transparent), added to the scene next to what is open (no Add / Replace question); change its size in Transform. Images dropped together with a model are still that model's textures. In mesh edit a quad shape keeps its quads: the wireframe has no diagonals, a click or hover takes a whole quad (its four points), the selected quads are outlined without their diagonals and moving points keeps them; deleting or welding points turns it into triangles. Shapes are welded: a point shared by several faces (corners, edges, seams) is one point in mesh edit, and OBJ export writes it once. Layers: drag rows to reorder them (a line shows where they go; onto the middle of a group's row puts them into it; dragging a selected row moves the whole selection; they keep their place in the view; Esc cancels). ⌘G groups the selection into a new group, ⇧⌘G ungroups (also Actions → Group / Ungroup) — at any level: layers inside a model, or whole models and groups of models at the top of Layers (drag those to reorder them too); each one ⌘Z, kept with the session. Rename anything: double-click its name in Layers, or ⌘R (Enter keeps, Esc cancels; one ⌘Z). Lock (the lock beside a layer's eye in Layers, Actions → Lock or ⇧⌘L) makes a layer and everything in it unselectable in the view — clicks, hover and Select area go through it; duplicating it or its folder makes a locked copy. Double-sided shows what is drawn: ticked when the faces show from both sides. Settings → Display → Show back faces (on by default) makes every material double-sided unless you choose here — untick it to see a one-sided material (and Flip normals) properly. Click the gizmo's centre dot (without dragging) to see a ball at every place the pivot can go — hover one for its name, click it to put the pivot there (Esc or a click away closes; the current one is orange). Actions → Flip normals turns the faces of the selection inside out (a one-sided material then shows its other side, e.g. to see into a box). Material changes (a look, its colour, Replace texture…, a material from the field, Reset / Pick material), showing / hiding / isolating layers, the Model section (units, scale, up axis, Remove) and making or deleting dimension lines are one ⌘Z each. Touch: long-press an object to fit it to the view (like A). Phones (portrait): the panel buttons beside the bottom bar open the panels as bottom sheets (drag the grab bar to resize, pull down to close); Measure and walking use a bottom sheet too. Landscape: both panels open on the right and the bar stands upright beside them; walking: the move stick bottom-left; on the right No-clip, Gyro, Shift, Jump (hold it to fly) and a look stick. View controls (top right): zoom in, zoom out, fit and the walk figure — drag it onto the model to walk there, click it to walk from where you are; there is no fly mode button: hold Space (or Jump) while walking to fly.</p>
      <p>Left stick moves, drag anywhere else to look. Buttons: Jump (flying: ▲▼); bottom row: Shift (run; flying: faster), Fly, No-clip (through walls), Gyro (look around by turning the phone; also in Settings).</p>
      <div class="section-title">Loading</div>
      <p>Drop files or whole folders on the page, or use the open button. OBJ needs its .mtl and textures dropped together (or zipped). Several models at once (files, ZIPs or folders) each become a model of their own. With a model already open a box asks: Add to scene (Enter) keeps it and adds the new ones beside it, Replace closes it, Cancel (Esc) opens nothing; tick Don't ask again, or set it in Settings → Loading (Ask / Add to scene / Replace). You can also open <code>?model=URL</code>. On the start screen, <b>Restore previous session</b> loads the last model(s) as you left them (greyed out when there is none).</p>
      <p class="small" style="color:var(--text-dim)">Formats: ${MODEL_EXTS.join(', ')}, zip — and images (${IMAGE_EXTS.join(', ')}), which open as flat plates.</p>
      <div class="section-title">Size</div>
      <p>The unit is taken from the file when it says (glTF, FBX, USD, DAE, 3MF, LAS). Otherwise it is guessed from ceiling heights, named objects (door, chair…) and overall size. Fix it in the <b>Info</b> tab, or measure something with the measure tool and type its real length.</p>
      <p class="muted version">FreeDee v${VERSION}</p>`;
  }

  /** Right panel "Design" tab: selected object + model properties. */
  renderDesign() {
    this.materialsPanel?.syncSelected(); // rows of the selected materials
    this.renderSelection();
    this.renderModels();
    this.renderScene();
  }

  /**
   * Slider with a number field next to it. Both carry data-default, so a double-click resets them.
   * Returns the inner HTML; wire it with bindSliderField().
   */
  sliderField(id, { min, max, step, value, def, unit = '', attrs = '' }) {
    const v = +(+value).toFixed(6);
    return `<span class="slider-field">
      <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-default="${def}" ${attrs}>
      <input id="${id}-num" class="num" type="number" min="${min}" step="${step}" value="${v}" data-default="${def}" aria-label="${id} value" ${attrs}>
      <span class="unit">${unit}</span></span>`;
  }

  /** Keep the slider and its number field in sync and call onValue(number) on changes. */
  bindSliderField(root, id, onValue) {
    const r = root.querySelector(`#${id}`), n = root.querySelector(`#${id}-num`);
    const min = +r.min;
    r.addEventListener('input', () => { n.value = r.value; onValue(+r.value); });
    n.addEventListener('input', () => {
      const v = +n.value;
      if (n.value === '' || !Number.isFinite(v) || v < min) return; // wait until it's a valid number
      r.value = v; onValue(v);
    });
    n.addEventListener('change', () => { if (n.value === '' || +n.value < min) { n.value = r.value; } });
  }

  /** A colour tile (button); clicking it opens the inline picker in the row below. */
  colorTile(id, value, label) {
    const open = this._openTile === id;
    return `<button type="button" class="color-tile${open ? ' open' : ''}" id="${id}" style="--tile:${value}" aria-label="${label}" aria-expanded="${open}" title="${label} — click to edit"></button>`;
  }

  /**
   * Wire a colour tile: click toggles its picker (one open at a time, kept open across re-renders).
   * opts: { value, def, label, onInput(hex) } — the section re-renders when a pick is finished (Auto / text update).
   */
  bindColorTile(root, id, { value, def, label, onInput, rerender = () => this.renderScene() }) {
    const tile = root.querySelector(`#${id}`), pop = root.querySelector(`.cp-pop[data-for="${id}"]`);
    if (!tile || !pop) return;
    const build = () => {
      colorPicker(pop, { value, def, label, onInput: (hex) => { tile.style.setProperty('--tile', hex); onInput(hex); }, onChange: rerender });
      pop.hidden = false;
    };
    if (this._openTile === id) build();
    tile.onclick = () => {
      if (this._openTile === id) { this._openTile = null; pop.hidden = true; tile.classList.remove('open'); tile.setAttribute('aria-expanded', 'false'); return; }
      this._openTile = id;
      rerender(); // closes any other picker, opens this one
    };
  }

  /** Design tab, Scene section: background colour, ground grid, perspective (field of view). */
  renderScene() {
    const el = $('#design-scene');
    if (!this.models.entries.length || this.tree?.selected) { el.innerHTML = ''; return; }
    const bg = '#' + this.viewer.scene.background.getHexString();
    const groundCol = settings.groundColor || this.viewer.groundAutoColor();
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
    el.innerHTML = `<div class="divider"></div><div class="section-title">Scene</div>
      <div class="row"><label for="sc-bg">Background</label>
        <span class="bg-ctrl">${settings.bgColor ? '<button class="btn small" id="sc-bg-auto" title="Use the lighting preset colour">Auto</button>' : '<span class="muted">auto</span>'}
        ${this.colorTile('sc-bg', bg, 'Background colour')}</span></div>
      <div class="cp-pop" data-for="sc-bg" hidden></div>
      <div class="row"><label for="sc-grid">Ground grid <kbd>${mod}'</kbd></label><input id="sc-grid" type="checkbox" data-default="${DEFAULTS.grid}" ${settings.grid ? 'checked' : ''}></div>
      <div class="row"><label for="sc-groundVisible" title="A solid plane at ground level under the model (visual only; walking on it is under Walk → Physics)">Ground plane</label><input id="sc-groundVisible" type="checkbox" data-skey="groundVisible" data-default="${DEFAULTS.groundVisible}" ${settings.groundVisible ? 'checked' : ''}></div>
      ${settings.groundVisible ? `<div class="subgroup" aria-label="Ground plane settings">
      <div class="row sub"><label for="sc-groundColor">Colour</label>
        <span class="bg-ctrl">${settings.groundColor ? '<button class="btn small" id="sc-groundColor-auto" title="Use the lighting preset colour">Auto</button>' : '<span class="muted">auto</span>'}
        ${this.colorTile('sc-groundColor', groundCol, 'Ground colour')}</span></div>
      <div class="cp-pop" data-for="sc-groundColor" hidden></div>
      <div class="row sub"><label for="sc-groundOpacity" title="100 % = solid; lower lets the grid and anything below show through">Opacity</label>${this.sliderField('sc-groundOpacity', { min: 0, max: 100, step: 1, value: settings.groundOpacity, def: DEFAULTS.groundOpacity, unit: '%' })}</div>
      <div class="row sub"><label for="sc-groundSize" title="Width of the plane, in multiples of the scene size">Size</label>${this.sliderField('sc-groundSize', { min: 1, max: 20, step: 0.5, value: settings.groundSize, def: DEFAULTS.groundSize, unit: '×' })}</div>
      <div class="row sub"><label for="sc-groundDoubleSide" title="Also draw the plane when seen from below">Double-sided</label><input id="sc-groundDoubleSide" type="checkbox" data-skey="groundDoubleSide" data-default="${DEFAULTS.groundDoubleSide}" ${settings.groundDoubleSide ? 'checked' : ''}></div>
      <div class="row sub"><label for="sc-groundLit" title="On: shaded by the lights and fog. Off: one flat colour">Lit</label><input id="sc-groundLit" type="checkbox" data-skey="groundLit" data-default="${DEFAULTS.groundLit}" ${settings.groundLit ? 'checked' : ''}></div></div>` : ''}
      <div class="row"><label for="sc-fov" title="Field of view: low = flat, almost orthographic; high = strong perspective">Perspective</label>
        ${this.sliderField('sc-fov', { min: 10, max: 110, step: 1, value: settings.fov, def: DEFAULTS.fov, unit: '°' })}</div>`;
    this.bindColorTile(el, 'sc-bg', { value: bg, def: this.viewer.presetBg(), label: 'Background colour',
      onInput: (hex) => setSetting('bgColor', hex === this.viewer.presetBg() ? '' : hex) });
    el.querySelector('#sc-bg-auto')?.addEventListener('click', () => { setSetting('bgColor', ''); this.renderScene(); });
    el.querySelector('#sc-grid').onchange = (e) => setSetting('grid', e.target.checked);
    el.querySelectorAll('[data-skey]').forEach((c) => { c.onchange = () => setSetting(c.dataset.skey, c.checked); });
    this.bindSliderField(el, 'sc-fov', (v) => setSetting('fov', THREE.MathUtils.clamp(v, 1, 170)));
    if (settings.groundVisible) {
      this.bindColorTile(el, 'sc-groundColor', { value: groundCol, def: this.viewer.groundAutoColor(), label: 'Ground colour',
        onInput: (hex) => setSetting('groundColor', hex === this.viewer.groundAutoColor() ? '' : hex) });
      el.querySelector('#sc-groundColor-auto')?.addEventListener('click', () => { setSetting('groundColor', ''); this.renderScene(); });
      this.bindSliderField(el, 'sc-groundOpacity', (v) => setSetting('groundOpacity', THREE.MathUtils.clamp(v, 0, 100)));
      this.bindSliderField(el, 'sc-groundSize', (v) => setSetting('groundSize', THREE.MathUtils.clamp(v, 0.5, 100)));
    }

    // Lighting (Display options — back faces, point size, animations, FPS — are in Settings)
    el.insertAdjacentHTML('beforeend', `<div class="divider"></div><div class="section-title">Lighting</div>
      <div class="row"><label for="d-envPreset">Preset</label><select id="d-envPreset">${ENV_NAMES.map((n) => `<option value="${n}" ${settings.envPreset === n ? 'selected' : ''}>${n[0].toUpperCase() + n.slice(1)}</option>`).join('')}</select></div>
      <div class="row"><label for="d-presetMix" title="Blend between pure ambient light (soft, from all around, no sun) and the lighting preset. 50 % = 1 : 1.">Ambient ↔ preset</label>${this.sliderField('d-presetMix', { min: 0, max: 100, step: 1, value: settings.presetMix, def: DEFAULTS.presetMix, unit: '%' })}</div>
      <p class="muted">Left: pure ambient light · middle: 1 : 1 · right: pure preset.</p>`);
    el.querySelector('#d-envPreset').onchange = (e) => { setSetting('envPreset', e.target.value); this.renderScene(); };
    this.bindSliderField(el, 'd-presetMix', (v) => setSetting('presetMix', THREE.MathUtils.clamp(v, 0, 100)));

    // Effects (last section): fog and ambient occlusion, each with its own settings while on
    const fx = (id, key, min, max, step, unit) => this.sliderField(id, { min, max, step, value: settings[key], def: DEFAULTS[key], unit });
    const fogCol = settings.fogColor || bg;
    el.insertAdjacentHTML('beforeend', `<div class="divider"></div><div class="section-title">Effects</div>
      <div class="row"><label for="fx-fog" title="Distant things fade into the fog colour, for a sense of depth in large scenes">Fog</label><input id="fx-fog" type="checkbox" data-skey="fog" data-default="${DEFAULTS.fog}" ${settings.fog ? 'checked' : ''}></div>
      ${settings.fog ? `<div class="subgroup" aria-label="Fog settings">
      <div class="row sub"><label for="fx-fogNear" title="Distance where the fog begins, as a share of the scene size">Start</label>${fx('fx-fogNear', 'fogNear', 0, 300, 5, '%')}</div>
      <div class="row sub"><label for="fx-fogFar" title="Distance where everything is fully fogged, as a share of the scene size">End</label>${fx('fx-fogFar', 'fogFar', 20, 1000, 10, '%')}</div>
      <div class="row sub"><label for="fx-fogColor">Colour</label>
        <span class="bg-ctrl">${settings.fogColor ? '<button class="btn small" id="fx-fogColor-auto" title="Use the background colour">Auto</button>' : '<span class="muted">background</span>'}
        ${this.colorTile('fx-fogColor', fogCol, 'Fog colour')}</span></div>
      <div class="cp-pop" data-for="fx-fogColor" hidden></div></div>` : ''}
      <div class="row"><label for="fx-ao" title="Soft contact shadows in corners and creases (costs some frame rate)">Ambient occlusion</label><input id="fx-ao" type="checkbox" data-skey="ao" data-default="${DEFAULTS.ao}" ${settings.ao ? 'checked' : ''}></div>
      ${settings.ao ? `<div class="subgroup" aria-label="Ambient occlusion settings">
      <div class="row sub"><label for="fx-aoRadius" title="How far around a corner the shadow reaches (100 % = automatic, from the scene size)">Radius</label>${fx('fx-aoRadius', 'aoRadius', 10, 400, 5, '%')}</div>
      <div class="row sub"><label for="fx-aoIntensity" title="How dark the contact shadows get">Strength</label>${fx('fx-aoIntensity', 'aoIntensity', 0, 300, 5, '%')}</div>
      <div class="row sub"><label for="fx-aoQuality" title="More samples: smoother shadows, lower frame rate">Quality</label><select id="fx-aoQuality">${['low', 'medium', 'high'].map((q) => `<option value="${q}" ${settings.aoQuality === q ? 'selected' : ''}>${q[0].toUpperCase() + q.slice(1)}</option>`).join('')}</select></div>
      <div class="row sub"><label for="fx-aoOnly" title="Show only the occlusion as a grey image, to tune radius and strength">Show occlusion only</label><input id="fx-aoOnly" type="checkbox" data-skey="aoOnly" data-default="${DEFAULTS.aoOnly}" ${settings.aoOnly ? 'checked' : ''}></div></div>` : ''}`);
    el.querySelectorAll('[data-skey]').forEach((c) => {
      c.onchange = () => { setSetting(c.dataset.skey, c.checked); if (['fog', 'ao', 'groundVisible'].includes(c.dataset.skey)) this.renderScene(); };
    });
    if (settings.fog) {
      this.bindSliderField(el, 'fx-fogNear', (v) => setSetting('fogNear', THREE.MathUtils.clamp(v, 0, 1000)));
      this.bindSliderField(el, 'fx-fogFar', (v) => setSetting('fogFar', THREE.MathUtils.clamp(v, 1, 5000)));
      this.bindColorTile(el, 'fx-fogColor', { value: fogCol, def: bg, label: 'Fog colour',
        onInput: (hex) => setSetting('fogColor', hex === bg ? '' : hex) });
      el.querySelector('#fx-fogColor-auto')?.addEventListener('click', () => { setSetting('fogColor', ''); this.renderScene(); });
    }
    if (settings.ao) {
      this.bindSliderField(el, 'fx-aoRadius', (v) => setSetting('aoRadius', THREE.MathUtils.clamp(v, 1, 2000)));
      this.bindSliderField(el, 'fx-aoIntensity', (v) => setSetting('aoIntensity', THREE.MathUtils.clamp(v, 0, 1000)));
      el.querySelector('#fx-aoQuality').onchange = (e) => setSetting('aoQuality', e.target.value);
    }
  }

  /**
   * Change the field of view. In the 3D view the camera moves to keep the target the same size on screen
   * (a dolly zoom), so only the strength of the perspective changes.
   */
  applyFov(fov) {
    const cam = this.viewer.camera;
    if (this.mode.orbit && cam.fov !== fov) {
      const t = this.orbit.target;
      const k = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(fov) / 2);
      const off = cam.position.clone().sub(t).multiplyScalar(k);
      cam.position.copy(t).add(off);
      this.orbit.update();
    }
    cam.fov = fov;
    cam.far = Math.max(cam.far, cam.position.distanceTo(this.orbit.target) * 4);
    cam.updateProjectionMatrix();
  }

  /**
   * Tab / Shift+Tab in a field of the right panel: the next / previous field, also when the value just typed
   * rebuilds the panel (committing it would otherwise drop the keyboard to the page, where Tab picks the next layer).
   */
  initPanelTab() {
    const keyOf = (el) => (el.id ? `#${CSS.escape(el.id)}` : el.tagName.toLowerCase() + [...el.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'name').map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join(''));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.altKey || e.metaKey || e.ctrlKey) return;
      const f = e.target, panel = f?.closest?.('#right-panel');
      if (!panel || !f.matches('input, select, textarea')) return;
      // fields and buttons with words, not the small icon buttons (reset, lock…) between the fields, like Figma
      const focusable = (el) => !el.disabled && el.tabIndex >= 0 && el.offsetParent !== null && !el.closest('[hidden]') && !el.matches('.icon-btn');
      const list = [...panel.querySelectorAll('input, select, textarea, button, [tabindex]')].filter(focusable);
      const next = list[list.indexOf(f) + (e.shiftKey ? -1 : 1)];
      if (!next) return; // the browser's own Tab out of the panel
      e.preventDefault();
      const key = keyOf(next), nth = [...panel.querySelectorAll(key)].indexOf(next);
      f.blur(); // commits the value (change): the panel may be built again
      const go = () => {
        const n = next.isConnected ? next : panel.querySelectorAll(key)[Math.max(0, nth)];
        if (!n || n === document.activeElement) return;
        n.focus();
        if (n.select && n.type !== 'checkbox' && n.type !== 'range') n.select();
      };
      go(); queueMicrotask(go); requestAnimationFrame(go);
    }, true);
  }

  /** renderSelection, keeping the keyboard where it was: a field that had focus gets it back (with its caret). */
  renderSelection() {
    const el = $('#design-selection');
    const f = document.activeElement;
    if (!f || f === document.body || !el?.contains(f) || !f.matches('input, select, textarea, button')) return this._renderSelection();
    const key = f.id ? `#${CSS.escape(f.id)}` : f.tagName.toLowerCase() + [...f.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'name').map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
    let range = null;
    try { range = f.selectionStart != null ? [f.selectionStart, f.selectionEnd] : null; } catch { range = null; } // number inputs have none
    this._renderSelection();
    // after the foldable sections have taken in the new rows (that move blurs them): a microtask, and a frame to be sure
    const restore = () => {
      const g = el.querySelector(key);
      if (!g || g === document.activeElement || (document.activeElement && document.activeElement !== document.body && document.activeElement !== f)) return;
      g.focus({ preventScroll: true });
      if (range) try { g.setSelectionRange(...range); } catch { /* number input */ }
    };
    queueMicrotask(restore);
    requestAnimationFrame(restore);
  }

  _renderSelection() {
    const el = $('#design-selection');
    const o = this.tree?.selected;
    this.gizmo?.sync();
    this.vsel?.undock(); // the points box may sit in this section: keep it out of the rebuild
    if (o && this.meshEdit === o && this.tree.selection.length <= 1) { this.renderEditPanel(el, o); return; }
    if (!o || !this.models.entries.length) {
      this.primPanel?.updateWire();
      el.innerHTML = ''; // nothing selected: no Selection section (how to select is in Help)
      return;
    }
    const sel = this.tree.selection.length ? this.tree.selection : [o];
    const multi = sel.length > 1;
    const box = this.tree.selectionBox();
    const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
    const c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    let tris = 0, pts = 0, meshes = 0;
    for (const s of sel) s.traverse((x) => {
      if (x.userData.measurePart || x.userData.lookPart) return;
      if (x.isMesh) { meshes++; const g = x.geometry; tris += (g.index ? g.index.count : g.attributes.position?.count || 0) / 3; }
      if (x.isPoints) pts += x.geometry.attributes.position.count;
    });
    const meas = sel.filter((x) => x.userData.measure);
    const allMeas = meas.length === sel.length;
    // a single turned layer: its size along its own axes (the box outlined in the view)
    let ob = !multi && !allMeas ? orientedBox(o) : null;
    if (!ob?.rotated) ob = null;
    const name = o.userData.entry ? o.userData.entry.name : (o.name || o.type);
    const f = (v) => v.toFixed(2);
    // distinct materials by look (the same rule as Select same material)
    const matKeys = new Set();
    if (!allMeas) for (const x of sel) x.traverse((m) => { if (m.isMesh && !m.userData.lookPart) for (const k of this.materialKeys(m)) matKeys.add(k); });
    const nMat = matKeys.size;
    el.innerHTML = `<div class="section-title">Selection <span class="sec-count" title="${sel.length} object${sel.length === 1 ? '' : 's'} selected">(${sel.length})</span></div>
      ${multi ? `<div class="row"><label>Layers</label><span class="val sel-name-val" title="${esc(sel.map((x) => x.name || x.type).join(', '))}">${sel.length} selected</span></div>`
        : `<div class="row"><label>${o.userData.entry ? 'File' : o.userData.folder ? 'Models' : o.userData.measure ? 'Measurement' : esc(o.type)}</label><span class="val sel-name-val" title="${esc(name)}">${esc(name)}</span></div>`}
      ${allMeas ? `<div class="row"><label>Length</label><span class="val">${meas.map((m) => formatLen(this.measure.lengthOf(m))).join(' · ')}</span></div>` : `${ob ? `<div class="row"><label title="${ob.baked ? 'The shape is turned (found from its faces)' : 'The layer is rotated'}: width × depth × height along its own axes, as outlined in the view">Local size</label><span class="val">${formatLen(ob.size.x)} × ${formatLen(ob.size.z)} × ${formatLen(ob.size.y)}</span></div>
      <div class="row sub"><label title="Axis-aligned box in the scene: width × depth × height">World box</label><span class="val">${formatLen(size.x)} × ${formatLen(size.z)} × ${formatLen(size.y)}</span></div>` : `<div class="row"><label title="Width × depth × height">Size</label><span class="val">${formatLen(size.x)} × ${formatLen(size.z)} × ${formatLen(size.y)}</span></div>`}
      <div class="row"><label title="Centre of the bounding box (X, Y, Z — Z up)">Centre</label><span class="val">${f(c.x)}, ${f(c.z)}, ${f(c.y)} m</span></div>`}
      ${meshes ? `<div class="row"><label>Meshes</label><span class="val">${meshes.toLocaleString()} · ${Math.round(tris).toLocaleString()} tris</span></div>` : ''}
      ${this.meshEdit === o && !multi ? '<div id="me-geo"></div>' : ''}
      ${pts ? `<div class="row"><label>Points</label><span class="val">${pts.toLocaleString()}</span></div>` : ''}
      <div class="row"><label for="sel-vis">Visible</label><input id="sel-vis" type="checkbox" title="⌘+Shift+H" ${sel.every((x) => x.visible) ? 'checked' : ''}></div>
      ${this.gizmo.panelHtml()}
      ${this.primPanel.panelHtml(sel)}
      ${allMeas ? '' : `<div class="divider"></div><div class="section-title">${nMat === 1 ? 'Material' : 'Materials'} <span class="sec-count" title="${nMat} different material${nMat === 1 ? '' : 's'} in the selection (and inside it)">(${nMat})</span></div>${this.lookRows(sel)}`}
      ${allMeas ? '' : this.healer.panelHtml(sel)}
      <div class="divider"></div><div class="section-title">Actions</div>
      <div class="btn-row">
        <button class="btn small primary" data-s="fit" title="Fit in view and orbit around it (A)">Fit (A)</button>
        ${!multi && o.isMesh && !this.tree.childrenOf(o).length && this.meshEdit !== o ? '<button class="btn small" data-s="editMesh" title="Edit this mesh: paint and simplify it, with its wireframe shown and the rest greyed (Enter, or double-click it)">Edit mesh <kbd>↵</kbd></button>' : ''}
        <div class="btn-group" role="group" aria-label="Visibility">
          <button class="btn small" data-s="isolate" title="Show only the selection (Shift+A)">Isolate</button>
          <button class="btn small" data-s="showall" title="Show every layer">Show all</button>
        </div>
        ${meshes ? `<button class="btn small" data-s="sameMat" title="Select every object that uses the same material as the selection (same material, or same material name)">Select same material</button>` : ''}
        ${meshes && !this.meshEdit ? `<button class="btn small" data-s="flipNormals" title="Turn the faces of the selection (and everything inside it) inside out: what showed its back now shows its front — e.g. see into a box whose material is one-sided. ⌘S saves it into the file">Flip normals</button>` : ''}
        ${meshes ? `<button class="btn small" data-s="replaceTex" title="Choose an image: it becomes the texture of the selection (and everything inside it). ⌘S saves it into the file">Replace texture…</button>` : ''}
        ${this.dupParts(sel).length && !this.meshEdit ? `<button class="btn small" data-s="duplicate" title="Duplicate ${multi ? 'the selection' : 'this layer'} (⌘D): the copy goes right after the original, on the same level of Layers, with its own shape and the same (linked) materials">Duplicate <kbd>⌘D</kbd></button>` : ''}
        ${!this.meshEdit && (this.movableLayers(sel).length || this.topItems(sel).length) ? `<button class="btn small" data-s="group" title="Put ${multi ? 'the selection' : 'this layer'} into a new group (⌘G)">${icon('group')}Group <kbd>⌘G</kbd></button>` : ''}
        ${!this.meshEdit && sel.some((x) => this.canUngroup(x)) ? `<button class="btn small" data-s="ungroup" title="Take the layers out of the group and remove it (⌘⇧G)">${icon('ungroup')}Ungroup <kbd>⇧⌘G</kbd></button>` : ''}
        ${sel.some((x) => !x.userData.measure) ? (() => { const locked = sel.every((x) => x.userData.locked); return `<button class="btn small${locked ? ' active' : ''}" data-s="lock" aria-pressed="${locked}" title="${locked ? 'Unlock: selectable in the view again' : 'Lock: not selectable in the view (Layers still selects it); a duplicate is locked too'} (⇧⌘L)">${icon(locked ? 'lock' : 'unlock')}${locked ? 'Unlock' : 'Lock'}</button>`; })() : ''}
        ${meas.length || sel.some((x) => !x.userData.entry && !x.userData.measure) ? `<button class="btn small danger" data-s="delete" title="Delete ${multi ? 'the selection' : 'this layer'} (Delete) — ⌘Z brings it back">Delete</button>` : ''}
      </div>`;
    el.querySelector('[data-s="delete"]')?.addEventListener('click', () => this.deleteSelected());
    el.querySelector('[data-s="duplicate"]')?.addEventListener('click', () => this.duplicateSelected());
    el.querySelector('[data-s="lock"]')?.addEventListener('click', () => this.toggleLockSelected());
    el.querySelector('[data-s="group"]')?.addEventListener('click', () => this.groupSelected());
    el.querySelector('[data-s="ungroup"]')?.addEventListener('click', () => this.ungroupSelected());
    this.bindLookRows(el, sel);
    this.bindAdjustRows(el, sel);
    this.gizmo.bindPanel(el);
    this.primPanel.bindPanel(el, sel);
    this.healer.bindPanel(el, sel);
    this.updateEditInfo();
    const vis = el.querySelector('#sel-vis');
    vis.indeterminate = multi && !sel.every((x) => x.visible) && sel.some((x) => x.visible);
    vis.onchange = (e) => this.tree.setVisible(sel, e.target.checked);
    el.querySelector('[data-s="fit"]').onclick = () => this.fitView(multi ? sel : o);
    el.querySelector('[data-s="editMesh"]')?.addEventListener('click', () => this.enterMeshEdit(o));
    el.querySelector('[data-s="isolate"]').onclick = () => this.tree.isolate(sel);
    el.querySelector('[data-s="showall"]').onclick = () => this.tree.showAll();
    el.querySelector('[data-s="sameMat"]')?.addEventListener('click', () => this.selectSameMaterial(sel));
    this.bindMaterialRow(el, sel);
    el.querySelector('[data-s="replaceTex"]')?.addEventListener('click', () => this.replaceTexture(sel));
    el.querySelector('[data-s="flipNormals"]')?.addEventListener('click', () => this.flipNormals(sel));
  }

  /**
   * Mesh edit: only what applies to editing points — the mesh and what is selected of it, the points box
   * (selection modes, Weld / Delete, Extrude / Inset / Bevel, Flatten) and the Transform of the selected points.
   */
  renderEditPanel(el, o) {
    el.innerHTML = `<div class="section-title">Editing mesh</div>
      <div class="row"><label>Mesh</label><span class="val sel-name-val" title="${esc(o.name || o.type)}">${esc(o.name || o.type)}</span></div>
      <div id="me-geo"></div>
      <div class="divider"></div><div class="section-title">Tools</div>
      <div id="me-points-slot"></div>
      ${this.gizmo.panelHtml()}
      <div class="divider"></div>
      <div class="btn-row">
        <button class="btn small" data-s="fit" title="Fit the mesh in view (A)">Fit (A)</button>
        <button class="btn small primary" data-s="exitEdit" title="Finish editing the mesh (Esc)">Finish editing <kbd>Esc</kbd></button>
      </div>`;
    this.gizmo.bindPanel(el);
    this.updateEditInfo();
    el.querySelector('[data-s="fit"]').onclick = () => this.fitView(o);
    el.querySelector('[data-s="exitEdit"]').onclick = () => this.exitMeshEdit();
    this.vsel.dock();
    this.vsel.syncBox();
  }

  /** Does anything in the selection show another material than the file's (a look on it, inside it or above it)? */
  materialChanged(sel) {
    for (const o of sel) {
      if (effectiveLook(o).mode !== 'original') return true;
      let found = false;
      o.traverse((x) => { if (!found && ((x.userData.look && x.userData.look.mode !== 'original') || x.userData.matName)) found = true; });
      if (found) return true;
    }
    return false;
  }

  /** Actions → Reset material: the selection (and everything inside it) goes back to the material from the file. */
  resetMaterial(sel) {
    sel = this.matTargets(sel);
    const entries = new Set(), before = this.matState(sel);
    for (const o of sel) {
      o.traverse((x) => { if (x.userData.lookPart) return; delete x.userData.look; delete x.userData.matName; });
      // a look set on a group above still reaches it: say "original" here explicitly
      if (effectiveLook(o).mode !== 'original') o.userData.look = { mode: 'original' };
      const e = this.models.entryOf(o);
      if (e) entries.add(e);
    }
    for (const e of entries) applyLooks(e);
    this.recordMaterial(sel, before, 'Reset material');
    this.session.saveState();
    this.toast(sel.length > 1 ? `Material reset on ${sel.length} layers` : 'Material reset', '', 1200);
    this.renderSelection();
  }

  /** Actions → Pick material: the next click in the view takes the material of the object under it. */
  setMatPick(on) {
    this.matPick = on;
    if (on && !this.mode.orbit) this.setMode('orbit');
    document.body.classList.toggle('mat-pick', on);
    if (on) this.toast('Click an object to use its material · Esc cancels', '', 2000);
    this.updateHud();
    this.renderSelection();
  }

  /** Give the selection the material of src: its look when it has one, else its own material. */
  applyPickedMaterial(src) {
    const sel = this.tree.selection.length ? this.tree.selection : [this.tree.selected].filter(Boolean);
    if (!sel.length || !src?.isMesh) return;
    const own = effectiveLook(src);
    const look = own.mode !== 'original' ? { ...own } : copyLook(src);
    if (!look) return;
    const entries = new Set(), before = this.matState(sel);
    const srcName = src.userData.matName, srcAdj = effectiveAdj(src); // the whole material: its Adjust values too
    for (const o of sel) {
      o.userData.look = { ...look };
      o.traverse((x) => {
        if (x.userData.lookPart) return;
        delete x.userData.matAdj;
        if (x.isMesh) { if (srcName) x.userData.matName = srcName; else delete x.userData.matName; }
      });
      if (srcAdj && Object.keys(srcAdj).length) o.userData.matAdj = { ...srcAdj };
      const e = this.models.entryOf(o);
      if (e) entries.add(e);
    }
    for (const e of entries) applyLooks(e);
    this.recordMaterial(sel, before, 'Pick material');
    this.session.saveState();
    const mat = src.userData.origMaterial ?? src.material;
    const name = own.mode !== 'original' ? lookInfo(own.mode).label : (Array.isArray(mat) ? mat[0]?.name : mat?.name) || src.name || 'that object';
    this.toast(`Material from ${name}`, '', 1500);
  }

  /**
   * Actions → Select same material: every mesh (in every open file) that looks the same as the selection —
   * the same texture image (tiling, offset and rotation ignored), else the same fill colour and kind of shading,
   * or the same look (style) when one is set. Separate copies of one material in the file match too.
   */
  selectSameMaterial(sel) {
    const isMesh = (m) => m.isMesh && !m.userData.lookPart && !m.userData.measurePart;
    const want = new Set();
    let sample = null;
    for (const o of sel) o.traverse((m) => { if (isMesh(m)) for (const k of this.materialKeys(m)) { want.add(k); sample ||= k; } });
    if (!want.size) { this.toast('The selection has no materials', 'warn'); return; }
    const list = [];
    for (const e of this.models.entries) e.inner.traverse((m) => {
      if (isMesh(m) && this.materialKeys(m).some((k) => want.has(k))) list.push(m);
    });
    this.tree.setSelection(list, list.includes(this.tree.selected) ? this.tree.selected : list[0], true);
    const what = want.size > 1 ? `${want.size} looks` : sample.startsWith('tex') ? 'the same texture' : sample.startsWith('look') ? 'the same style' : `colour ${this._keyLabel?.get(sample) || ''}`;
    this.toast(`${list.length.toLocaleString()} object${list.length === 1 ? '' : 's'} with ${what}`, '', 1800);
  }

  /** How a mesh looks, as comparable keys (one per material slot). */
  materialKeys(mesh) {
    const own = mesh.userData.matName ? `|n:${mesh.userData.matName}` : ''; // unlinked: its own material, whatever it looks like
    return this.lookKeys(mesh).map((k) => k + own);
  }

  lookKeys(mesh) {
    const look = effectiveLook(mesh);
    if (look.mode !== 'original' && look.mode !== 'copy') return [`look|${look.mode}|${look.color || ''}`];
    let mat = mesh.userData.origMaterial ?? mesh.material;
    if (look.mode === 'copy') { const src = copySource(look); if (src) mat = src.userData.origMaterial ?? src.material; }
    // mesh edit lends normals / dimmed copies: count the real material
    return (Array.isArray(mat) ? mat : [mat]).filter(Boolean).map((m) => this.materialKey(m.userData?.editDim ? m.userData.dimOf : m));
  }

  materialKey(m) {
    // kind of shading: lit materials count as one (Standard / Physical / Phong / Lambert)
    const kind = m.isMeshBasicMaterial ? 'flat' : m.isMeshToonMaterial ? 'toon' : m.isMeshMatcapMaterial ? 'matcap' : m.isMeshNormalMaterial ? 'normal' : 'lit';
    const q = (v) => Math.round(v * 63); // tiny colour differences (rounding in exporters) still match
    const col = m.color ? `#${m.color.getHexString()}` : '';
    const colq = m.color ? [m.color.r, m.color.g, m.color.b].map(q).join(',') : '';
    const alpha = m.transparent ? q(m.opacity ?? 1) : 63;
    if (m.map) return `tex|${kind}|${textureKey(m.map)}|${colq}|${alpha}`;
    const key = `col|${kind}|${colq}|${alpha}|${m.vertexColors ? 'v' : ''}`;
    (this._keyLabel ||= new Map()).set(key, col);
    return key;
  }

  /**
   * Material section: how the selected layers are drawn. A switch of kinds (Solid · Texture · Shader · …),
   * the kind's own options below it (a smaller switch, and the colour for looks that use one).
   */
  lookRows(sel) {
    const looks = sel.map((o) => effectiveLook(o));
    const same = looks.every((l) => l.mode === looks[0].mode);
    const cur = same ? looks[0].mode : '';
    const cat = cur ? lookCategory(cur) : '';
    const info = lookInfo(cur);
    const seg = (cls, items, active, attr) => `<div class="segmented ${cls}" role="radiogroup">${items.map(([id, label, title]) =>
      `<button type="button" role="radio" aria-checked="${id === active}" class="${id === active ? 'active' : ''}" ${attr}="${id}" title="${title || label}">${label}</button>`).join('')}</div>`;
    const top = seg('look-cats', [
      ['solid', 'Solid', 'One colour fill (lit, flat or clay)'],
      ['texture', 'Texture', 'The model’s own materials and textures, or a UV / vertex-colour check'],
      ['shader', 'Shader', 'Matcap, rim light, toon or x-ray'],
      ['more', '…', 'More looks: wireframe, normals, face orientation…'],
    ], cat, 'data-cat');
    let sub = '';
    if (!same) sub = '<p class="muted">Mixed — pick a kind to set it on all selected layers.</p>';
    else if (LOOK_CATS[cat]) {
      const ids = cur === 'copy' ? [...LOOK_CATS[cat], 'copy'] : LOOK_CATS[cat];
      sub = seg('look-modes small', ids.map((id) => [id, LOOK_SHORT[id], lookInfo(id).label]), cur, 'data-mode');
      if (cur === 'copy') {
        const src = copySource(looks[0]);
        sub += `<div class="row"><label>From</label><span class="val sel-name-val">${src ? esc(src.name || src.type) : '<span class="muted">(gone)</span>'}</span></div>`;
      }
    }
    else if (cat === 'more') sub = `<div class="row"><label>Style</label><button type="button" class="btn small look-more-btn" title="Change the style">${esc(info.label)} …</button></div>`;
    const col = same && info.color ? (looks[0].color || info.color) : null;
    return `${this.materialRow(sel)}${top}${sub ? `<div class="subgroup look-sub">${sub}
      ${col ? `<div class="row"><label>Colour</label></div><div id="sel-look-color" data-value="${col}" data-default="${info.color}"></div>` : ''}</div>` : ''}${same && (cat === 'texture' || cat === 'solid' || cat === 'shader') ? this.adjustRows(sel, cat, cur) : ''}`;
  }

  /**
   * Is the selection's material linked, i.e. used by objects outside the selection too? Returns those objects
   * (meshes) — an edit of a linked material (look, colour, Adjust, Reset, Replace texture) changes them as well.
   */
  linkedOthers(sel) {
    const keys = this.materialsPanel.selectedKeys(sel), inside = new Set();
    for (const o of sel) o.traverse((x) => inside.add(x));
    const out = new Set();
    for (const r of this.materialsPanel.rowsNow()) if (keys.has(r.key)) for (const m of r.meshes) if (!inside.has(m) && this.models.entryOf(m)) out.add(m);
    return [...out];
  }

  /**
   * Materials tab → double-click a name: every object of the material (row r) gets the new name — it stays one
   * material, saved with the session and written as the material's name by Save as…. Empty: the file's name again.
   */
  renameMaterial(r, name) {
    const meshes = r.meshes.filter((m) => this.models.entryOf(m));
    if (!meshes.length) return;
    const before = this.matState(meshes);
    for (const m of meshes) { if (name) m.userData.matName = name; else delete m.userData.matName; }
    this.recordMaterial(meshes, before, 'Rename material');
    this.session.saveState();
    this.toast(name ? `Material renamed to ${name}` : 'Material name from the file again', '', 1400);
    this.renderSelection();
  }

  /** What a material edit of sel changes: sel, and every object linked to its material. */
  matTargets(sel) { return [...sel, ...this.linkedOthers(sel)]; }

  /**
   * Break the link: the selection gets a material of its own (one per material it has), named after the old one
   * with the next free number ("Wood" → "Wood 2"); from then on its edits stay on the selection. One ⌘Z.
   */
  unlinkMaterial(sel) {
    const rows = this.materialsPanel.rowsNow(), keys = this.materialsPanel.selectedKeys(sel);
    const names = new Set(rows.map((r) => r.name.toLowerCase()));
    const before = this.matState(sel), newName = new Map();
    for (const r of rows) {
      if (!keys.has(r.key)) continue;
      const m = /^(.*?)\s+(\d+)$/.exec(r.name);
      const base = m ? m[1] : r.name;
      let n = m ? +m[2] + 1 : 2;
      while (names.has(`${base} ${n}`.toLowerCase())) n++;
      names.add(`${base} ${n}`.toLowerCase());
      newName.set(r.key, `${base} ${n}`);
    }
    let made = 0;
    for (const o of sel) o.traverse((x) => {
      if (!x.isMesh || x.userData.lookPart || x.userData.measurePart) return;
      const k = this.materialKeys(x).find((kk) => newName.has(kk));
      if (k) { x.userData.matName = newName.get(k); made++; }
    });
    if (!made) return;
    this.recordMaterial(sel, before, 'Unlink material');
    this.session.saveState();
    const list = [...new Set(newName.values())];
    this.toast(list.length === 1 ? `New material ${list[0]} — edits now change only the selection` : `${list.length} new materials — edits now change only the selection`, '', 2200);
    this.renderSelection();
  }

  /**
   * Top of the Material section: the selection's material as a field (swatch + name; Mixed when it has several),
   * a menu of every material in the project to give it, then Reset material and Pick material (I).
   */
  materialRow(sel) {
    const rows = this.materialsPanel.rowsNow(), keys = this.materialsPanel.selectedKeys(sel);
    const mine = rows.filter((r) => keys.has(r.key));
    const one = mine.length === 1 ? mine[0] : null;
    const bg = (r) => (r.swatch.startsWith('url(') ? `background-image:${r.swatch}` : `background:${r.swatch}`);
    const label = one ? `<span class="mat-swatch" style="${bg(one)}"></span><span class="mat-field-name">${esc(one.name)}</span>`
      : `<span class="mat-swatch mixed"></span><span class="mat-field-name muted">${mine.length ? `Mixed (${mine.length})` : 'No material'}</span>`;
    const changed = this.materialChanged(sel), others = mine.length ? this.linkedOthers(sel).length : 0;
    const linkBtn = others
      ? `<button type="button" class="icon-btn mat-act" data-m="unlink" title="Linked: ${mine.length > 1 ? 'these materials are' : 'this material is'} also used by ${others} other object${others === 1 ? '' : 's'} — edits change them too. Click to break the link: the selection gets a material of its own" aria-label="Break the material link">${icon('link')}</button>`
      : `<button type="button" class="icon-btn mat-act" data-m="unlink" disabled title="Not linked: only the selection uses ${mine.length > 1 ? 'these materials' : 'this material'}" aria-label="Material not linked">${icon('unlink')}</button>`;
    return `<div class="mat-field-row">
      <button type="button" class="mat-field" aria-haspopup="menu" aria-expanded="false" ${rows.length ? '' : 'disabled'} title="The selection's material — click to give it another one from the project">${label}<span class="mat-caret">${icon('caret')}</span></button>
      ${linkBtn}
      <button type="button" class="icon-btn mat-act" data-m="reset" ${changed ? '' : 'disabled'} title="${changed ? `Reset material: back to the material from the file (also for everything inside the selection${others ? ' and the linked objects' : ''})` : 'Already the material from the file'}" aria-label="Reset material">${icon('reset')}</button>
      <button type="button" class="icon-btn mat-act${this.matPick ? ' active' : ''}" data-m="pick" aria-pressed="${!!this.matPick}" title="Pick material (I): click this, then click any object in the view — the selection gets its material (Esc cancels)" aria-label="Pick material">${icon('eyedropper')}</button>
    </div>`;
  }

  bindMaterialRow(el, sel) {
    el.querySelector('.mat-act[data-m="reset"]')?.addEventListener('click', () => this.resetMaterial(sel));
    el.querySelector('.mat-act[data-m="unlink"]')?.addEventListener('click', () => this.unlinkMaterial(sel));
    el.querySelector('.mat-act[data-m="pick"]')?.addEventListener('click', () => this.setMatPick(!this.matPick));
    el.querySelector('.mat-field')?.addEventListener('click', (ev) => this.showMaterialMenu(ev.currentTarget, sel));
  }

  /**
   * The material field's menu: every material in the project (swatch, name, objects); a pick gives it to sel.
   * A search field on top filters as you type (name or kind); ↑ / ↓ move through the results, Enter picks, Esc closes.
   */
  showMaterialMenu(anchor, sel) {
    if (document.querySelector('.mat-menu')) { document.querySelector('.mat-menu').remove(); anchor.setAttribute('aria-expanded', 'false'); return; }
    const rows = this.materialsPanel.rowsNow(), keys = this.materialsPanel.selectedKeys(sel);
    const bg = (r) => (r.swatch.startsWith('url(') ? `background-image:${r.swatch}` : `background:${r.swatch}`);
    const m = document.createElement('div');
    m.className = 'menu mat-menu';
    m.innerHTML = `<div class="menu-head">Materials in the project</div>
      <div class="mat-search"><span class="mat-search-ico">${icon('search')}</span><input type="text" role="combobox" aria-expanded="true" aria-controls="mat-menu-list" aria-autocomplete="list" placeholder="Search materials" autocomplete="off" spellcheck="false" aria-label="Search materials"></div>
      <div class="mat-menu-list" id="mat-menu-list" role="listbox" aria-label="Materials"></div>`;
    document.body.appendChild(m);
    anchor.setAttribute('aria-expanded', 'true');
    const input = m.querySelector('input'), list = m.querySelector('.mat-menu-list');
    let shown = rows, active = Math.max(0, rows.findIndex((r) => keys.has(r.key)));
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      shown = q ? rows.filter((r) => `${r.name} ${r.sub} ${r.type}`.toLowerCase().includes(q)) : rows;
      active = Math.min(Math.max(active, 0), shown.length - 1);
      list.innerHTML = shown.length ? shown.map((r, i) => `<button type="button" role="option" id="mat-opt-${i}" aria-selected="${i === active}" class="${i === active ? 'kb-active' : ''}" data-i="${i}" tabindex="-1" title="${esc(r.name)}${r.sub ? ` — ${esc(r.sub)}` : ''}">
        <span class="mi-check">${keys.has(r.key) ? icon('check') : ''}</span><span class="mat-swatch" style="${bg(r)}"></span><span class="mi-label">${esc(r.name)}</span><span class="mi-count">${r.meshes.length}</span></button>`).join('')
        : '<div class="mat-menu-empty">No material matches</div>';
      if (shown.length) input.setAttribute('aria-activedescendant', `mat-opt-${active}`); else input.removeAttribute('aria-activedescendant');
    };
    const setActive = (i, scroll = true) => {
      if (!shown.length) return;
      active = (i + shown.length) % shown.length;
      list.querySelectorAll('[data-i]').forEach((b) => { const on = +b.dataset.i === active; b.classList.toggle('kb-active', on); b.setAttribute('aria-selected', on); });
      input.setAttribute('aria-activedescendant', `mat-opt-${active}`);
      if (scroll) list.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    draw();
    // under the field, or above it when there is more room there; it shrinks towards the field as results drop out
    const r0 = anchor.getBoundingClientRect();
    m.style.width = `${Math.max(r0.width, 240)}px`;
    const below = innerHeight - r0.bottom - 12, above = r0.top - 12;
    if (below >= Math.min(m.offsetHeight, 320) || below >= above) { m.style.top = `${r0.bottom + 4}px`; m.style.maxHeight = `${Math.min(below, innerHeight * 0.6)}px`; }
    else { m.style.bottom = `${innerHeight - r0.top + 4}px`; m.style.maxHeight = `${Math.min(above, innerHeight * 0.6)}px`; }
    m.style.left = `${Math.max(8, Math.min(r0.left, innerWidth - m.offsetWidth - 8))}px`;
    list.querySelector('.kb-active')?.scrollIntoView({ block: 'center' });
    input.focus();
    const close = () => { m.remove(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', away, true); };
    const away = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
    document.addEventListener('pointerdown', away, true);
    const pick = (i) => {
      const r = shown[i], src = r?.meshes.find((x) => this.models.entryOf(x));
      close();
      anchor.focus();
      if (src) { this.applyPickedMaterial(src); this.renderSelection(); requestAnimationFrame(() => document.querySelector('#design-selection .mat-field')?.focus()); }
    };
    input.addEventListener('input', () => { active = 0; draw(); list.scrollTop = 0; });
    m.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing here is not a shortcut
      const page = Math.max(1, Math.floor(list.clientHeight / 40));
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      else if (e.key === 'PageDown') { e.preventDefault(); setActive(Math.min(active + page, shown.length - 1)); }
      else if (e.key === 'PageUp') { e.preventDefault(); setActive(Math.max(active - page, 0)); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown.length) pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); if (input.value) { input.value = ''; draw(); } else { close(); anchor.focus(); } }
      else if (e.key === 'Tab') { e.preventDefault(); setActive(active + (e.shiftKey ? -1 : 1)); }
    });
    list.addEventListener('pointermove', (e) => { const b = e.target.closest('[data-i]'); if (b && +b.dataset.i !== active) setActive(+b.dataset.i, false); });
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) pick(+b.dataset.i); });
  }

  /** The first material the selection shows (for the Adjust defaults). */
  sampleMaterial(sel) {
    let m = null;
    for (const o of sel) o.traverse((x) => { if (!m && x.isMesh && !x.userData.lookPart) { const b = x.userData.origMaterial ?? x.material; m = Array.isArray(b) ? b[0] : b; } });
    return m;
  }

  /**
   * Material → Adjust: colour (tints the texture, or fills when the texture is off), texture on / off, opacity,
   * roughness, metalness, glow and double-sided — over the file's material or the look. Double-click a slider
   * (or its field) to go back to the file's value; Reset clears them all.
   */
  adjustRows(sel, cat, mode) {
    const a = effectiveAdj(sel[0]) || {};
    const shader = cat === 'shader';
    // shader looks: matcap / toon materials (no roughness or metalness; already double-sided)
    const m = (shader ? { color: new THREE.Color(mode === 'matcap' ? 0xffffff : 0) } : this.sampleMaterial(sel)) || {};
    const own = sel.some((o) => { let y = false; o.traverse((x) => { if (x.userData.matAdj) y = true; }); return y; });
    const hasMap = sel.some((o) => { let y = false; o.traverse((x) => { const b = x.userData.origMaterial ?? x.material; if ([b].flat().some((mm) => mm?.map)) y = true; }); return y; });
    const baseCol = m.color ? `#${m.color.getHexString()}` : '#ffffff';
    const pct = (v) => Math.round(v * 100);
    const slider = (key, label, title, o) => `<div class="row" title="${title}"><label for="adj-${key}">${label}</label>${this.sliderField(`adj-${key}`, o)}</div>`;
    const texture = cat === 'texture', tint = texture || mode === 'matcap';
    const has = { rough: !shader, metal: !shader, glow: !shader || mode === 'toon', double: !shader, flat: shader && mode !== 'toon' }; // toon has no flat shading
    return `<div class="subgroup adjust-sub">
      <div class="row adj-head"><span class="sub-title">Adjust</span><button type="button" class="btn small" data-adj="reset" ${own ? '' : 'disabled'} title="Back to the file's values for the selection and everything inside it">Reset</button></div>
      ${tint ? `<div class="row"><label for="adj-color" title="${shader ? 'Tints the matcap' : 'Tints the texture; with the texture off, the fill colour'}">Colour</label><span class="bg-ctrl">${this.colorTile('adj-color', a.color || baseCol, 'Material colour')}</span></div><div class="cp-pop" data-for="adj-color" hidden></div>` : ''}
      ${texture && hasMap ? `<div class="row"><label for="adj-tex" title="Off: only the colour shows">Texture</label><input type="checkbox" id="adj-tex" ${a.tex === false ? '' : 'checked'}></div>` : ''}
      ${slider('opacity', 'Opacity', 'See-through: 100 % solid', { min: 0, max: 100, step: 1, value: pct(a.opacity ?? 1), def: 100, unit: '%' })}
      ${has.rough ? slider('rough', 'Roughness', '0 glossy, 1 matte', { min: 0, max: 1, step: 0.01, value: a.rough ?? m.roughness ?? 0.8, def: +(m.roughness ?? 0.8).toFixed(2) }) : ''}
      ${has.metal ? slider('metal', 'Metalness', '0 plastic / stone, 1 metal', { min: 0, max: 1, step: 0.01, value: a.metal ?? m.metalness ?? 0, def: +(m.metalness ?? 0).toFixed(2) }) : ''}
      ${has.glow ? slider('glow', 'Glow', 'Shines by itself in its colour (not lit by the scene)', { min: 0, max: 2, step: 0.05, value: a.glow ?? 0, def: 0 }) : ''}
      ${has.double ? `<div class="row"><label for="adj-double" title="Draw the back of the faces too (open shells, thin walls). Off: the faces show from their front only — also when Settings → Show back faces is on (that setting is the default for materials you have not set here)">Double-sided</label><input type="checkbox" id="adj-double" ${(a.double ?? m.side === THREE.DoubleSide) ? 'checked' : ''}></div>` : ''}
      ${has.flat ? `<div class="row"><label for="adj-flat" title="Each triangle shaded flat: shows the facets">Flat shading</label><input type="checkbox" id="adj-flat" ${a.flat ? 'checked' : ''}></div>` : ''}
    </div>${shader ? '' : this.textureRows(a, hasMap)}`;
  }

  /** Material → Texture projection (how the texture is laid onto the shape) and Texture transformation. */
  textureRows(a, hasMap) {
    const pj = a.proj || 'uv';
    const fld = (key, ax, val, step, title) => `<label class="xf-field" title="${title}"><span class="xf-ax pp-ax">${ax}</span><input type="number" step="${step}" data-tx="${key}" value="${+(+val).toFixed(4)}" aria-label="${title}"></label>`;
    const row = (label, title, fields) => `<div class="xf-row"><span class="xf-label" title="${title}">${label}</span><div class="xf-fields" style="grid-template-columns:repeat(2,minmax(0,1fr))">${fields}</div></div>`;
    return `<div class="subgroup adjust-sub tex-sub">
      <div class="row adj-head"><span class="sub-title">Texture projection</span></div>
      <div class="tex-proj" role="radiogroup" aria-label="Texture projection">${PROJECTIONS.map(([id, label, ic, tip]) => `<button type="button" class="icon-btn${pj === id ? ' active' : ''}" role="radio" aria-checked="${pj === id}" data-proj="${id}" title="${label} — ${tip}">${icon(ic)}</button>`).join('')}</div>
      <div class="row adj-head"><span class="sub-title">Texture transformation</span><button type="button" class="btn small" data-tx-reset ${['repX', 'repY', 'offX', 'offY', 'rot'].some((k) => a[k] != null) ? '' : 'disabled'} title="Tiling 1 × 1, no offset, no rotation">Reset</button></div>
      ${hasMap ? '' : '<div class="muted tex-none">No texture on this material yet — these apply once it has one.</div>'}
      ${row('Tiling', 'How many times the texture repeats across', fld('repX', 'X', a.repX ?? 1, 0.1, 'Tiling X') + fld('repY', 'Y', a.repY ?? 1, 0.1, 'Tiling Y'))}
      ${row('Offset', 'Moves the texture (1 = one whole tile)', fld('offX', 'X', a.offX ?? 0, 0.05, 'Offset X') + fld('offY', 'Y', a.offY ?? 0, 0.05, 'Offset Y'))}
      <div class="xf-row"><span class="xf-label" title="Turns the texture around its middle">Rotation</span><div class="xf-fields" style="grid-template-columns:repeat(2,minmax(0,1fr))"><span></span>${fld('rot', '°', a.rot ?? 0, 1, 'Rotation in degrees')}</div></div>
    </div>`;
  }

  /** Wire the Adjust rows: each change is applied live and is one ⌘Z (a slider drag is one step). */
  bindAdjustRows(el, sel) {
    if (!el.querySelector('.adjust-sub')) return;
    this.bindTextureRows(el, sel);
    const shown = sel;
    sel = this.matTargets(sel); // a linked material: its other objects change too
    const mode = effectiveLook(sel[0]).mode, shader = lookCategory(mode) === 'shader';
    const m = (shader ? { color: new THREE.Color(0xffffff) } : this.sampleMaterial(sel)) || {};
    const set = (key, value) => {
      const entries = new Set(), before = this.matState(sel);
      for (const o of sel) {
        const a = { ...(o.userData.matAdj || {}) };
        if (value == null) delete a[key]; else a[key] = value;
        if (Object.keys(a).length) o.userData.matAdj = a; else delete o.userData.matAdj;
        const e = this.models.entryOf(o);
        if (e) entries.add(e);
      }
      for (const e of entries) applyLooks(e);
      this.recordMaterial(sel, before, 'Adjust material', `adj|${key}|${sel.map((o) => o.uuid).join()}`);
      const rb = el.querySelector('[data-adj="reset"]');
      if (rb) rb.disabled = !shown.some((o) => { let y = false; o.traverse((x) => { if (x.userData.matAdj) y = true; }); return y; });
      this.session.saveState();
    };
    const near = (v, d) => Math.abs(v - d) < 1e-6;
    this.bindSliderField(el, 'adj-opacity', (v) => set('opacity', near(v, 100) ? null : v / 100));
    // back at the file's value: no adjustment (a Phong / Lambert material keeps its own kind)
    const std = !!m.isMeshStandardMaterial;
    const slide = (id, fn) => { if (el.querySelector(`#${id}`)) this.bindSliderField(el, id, fn); };
    slide('adj-rough', (v) => set('rough', std && near(v, m.roughness) ? null : v));
    slide('adj-metal', (v) => set('metal', std && near(v, m.metalness) ? null : v));
    slide('adj-glow', (v) => set('glow', v > 0 ? v : null));
    el.querySelector('#adj-tex')?.addEventListener('change', (ev) => { set('tex', ev.target.checked ? null : false); this.renderSelection(); });
    el.querySelector('#adj-double')?.addEventListener('change', (ev) => set('double', ev.target.checked === (m.side === THREE.DoubleSide) ? null : ev.target.checked)); // the default: no own choice
    el.querySelector('#adj-flat')?.addEventListener('change', (ev) => set('flat', ev.target.checked || null));
    const base = m.color ? `#${m.color.getHexString()}` : '#ffffff';
    this.bindColorTile(el, 'adj-color', { value: effectiveAdj(sel[0])?.color || base, def: base, label: 'Material colour',
      onInput: (hex) => set('color', hex.toLowerCase() === base.toLowerCase() ? null : hex), rerender: () => this.renderSelection() });
    el.querySelector('[data-adj="reset"]')?.addEventListener('click', () => {
      const entries = new Set(), before = this.matState(sel);
      for (const o of sel) o.traverse((x) => { if (x.userData.matAdj) delete x.userData.matAdj; });
      for (const o of sel) { const e = this.models.entryOf(o); if (e) entries.add(e); }
      for (const e of entries) applyLooks(e);
      this.recordMaterial(sel, before, 'Reset adjustments');
      this.session.saveState();
      this.renderSelection();
    });
  }

  /** Texture projection buttons and the Tiling / Offset / Rotation fields: each change one ⌘Z, live. */
  bindTextureRows(el, sel) {
    const box = el.querySelector('.tex-sub');
    if (!box) return;
    sel = this.matTargets(sel);
    const DEF = { repX: 1, repY: 1, offX: 0, offY: 0, rot: 0 };
    const setMany = (vals, label, merge) => {
      const entries = new Set(), before = this.matState(sel);
      for (const o of sel) {
        const a = { ...(o.userData.matAdj || {}) };
        for (const [k, v] of Object.entries(vals)) if (v == null) delete a[k]; else a[k] = v;
        if (Object.keys(a).length) o.userData.matAdj = a; else delete o.userData.matAdj;
        const e = this.models.entryOf(o);
        if (e) entries.add(e);
      }
      for (const e of entries) applyLooks(e);
      this.recordMaterial(sel, before, label, merge);
      this.session.saveState();
    };
    for (const b of box.querySelectorAll('[data-proj]')) b.onclick = () => {
      const id = b.dataset.proj;
      setMany({ proj: id === 'uv' ? null : id }, `Texture projection: ${PROJECTIONS.find((p) => p[0] === id)[1]}`);
      for (const x of box.querySelectorAll('[data-proj]')) { x.classList.toggle('active', x === b); x.setAttribute('aria-checked', x === b); }
    };
    for (const inp of box.querySelectorAll('[data-tx]')) {
      const key = inp.dataset.tx;
      const apply = () => {
        let v = parseFloat(String(inp.value).replace(',', '.'));
        if (!Number.isFinite(v)) { inp.value = DEF[key]; v = DEF[key]; }
        if ((key === 'repX' || key === 'repY') && Math.abs(v) < 1e-3) v = 0.001; // never 0: the texture would vanish into a point
        setMany({ [key]: Math.abs(v - DEF[key]) < 1e-9 ? null : v }, 'Texture transformation', `tx|${key}|${sel.map((o) => o.uuid).join()}`);
        const rb = box.querySelector('[data-tx-reset]'); if (rb) rb.disabled = false;
      };
      inp.addEventListener('input', apply); // live (arrows / typing)
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); inp.select(); } });
    }
    box.querySelector('[data-tx-reset]')?.addEventListener('click', () => { setMany({ repX: null, repY: null, offX: null, offY: null, rot: null }, 'Reset texture transformation'); this.renderSelection(); });
  }

  bindLookRows(el, sel) {
    const targets = this.matTargets(sel); // a linked material: its other objects change too
    const set = (mode, color) => {
      const sel = targets;
      const entries = new Set(), before = this.matState(sel);
      for (const o of sel) {
        // "Original" on a layer inside a styled group must say so explicitly; otherwise just drop the look
        let inherited = false;
        for (let p = o.parent; p; p = p.parent) if (p.userData.look) { inherited = p.userData.look.mode !== 'original'; break; }
        if (mode === 'original' && !inherited) delete o.userData.look;
        else o.userData.look = { mode, color: color || undefined };
        const e = this.models.entryOf(o);
        if (e) entries.add(e);
      }
      for (const e of entries) applyLooks(e);
      // a colour being dragged is one step; picking a look is a step of its own
      this.recordMaterial(sel, before, color ? 'Look colour' : 'Material', color ? `color|${sel.map((o) => o.uuid).join()}` : null);
      this.session.saveState();
    };
    const cats = el.querySelector('.look-cats');
    if (!cats) return;
    const cur = () => effectiveLook(sel[0]).mode;
    const pick = (mode) => { set(mode, null); this.renderSelection(); };
    cats.onclick = (e) => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      const c = b.dataset.cat;
      if (c === 'more') { this.showLookMenu(b, pick); return; }
      if (!b.classList.contains('active')) pick(LOOK_CATS[c][0]); // a new kind starts with its first look
    };
    el.querySelector('.look-modes')?.addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) pick(b.dataset.mode); });
    el.querySelector('.look-more-btn')?.addEventListener('click', (e) => this.showLookMenu(e.currentTarget, pick));
    // colour: picker right in the panel (updates live while dragging)
    const c = el.querySelector('#sel-look-color');
    if (c) colorPicker(c, { value: c.dataset.value, def: c.dataset.default, label: 'Look colour', onInput: (hex) => set(cur(), hex) });
  }

  /** "…" menu of the Material switch: the looks that are not Solid, Texture or Shader (and the planned ones, disabled). */
  showLookMenu(anchor, pick) {
    document.querySelector('.look-menu')?.remove();
    const cur = effectiveLook(this.tree.selected).mode;
    const m = document.createElement('div');
    m.className = 'menu look-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = LOOKS.filter((g) => g.items.some((i) => !LOOK_CAT_OF[i.id])).map((g) => `<div class="menu-head">${g.group}</div>${g.items.filter((i) => !LOOK_CAT_OF[i.id]).map((i) =>
      `<button role="menuitemradio" aria-checked="${i.id === cur}" data-mode="${i.id}" ${i.soon ? 'disabled title="Not built yet"' : ''}><span class="mi-check">${i.id === cur ? icon('check') : ''}</span><span class="mi-label">${i.label}</span>${i.soon ? '<span class="mi-soon">soon</span>' : ''}</button>`).join('')}`).join('<div class="menu-sep"></div>');
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = `${Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8)}px`;
    m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`;
    const close = () => { m.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
    const away = (e) => { if (!m.contains(e.target)) close(); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    m.onclick = (e) => { const b = e.target.closest('[data-mode]:not([disabled])'); if (b) { close(); pick(b.dataset.mode); } };
  }

  modelStats(e) {
    return [
      e.stats.tris ? `${e.stats.tris.toLocaleString()} triangles` : '',
      e.stats.points ? `${e.stats.points.toLocaleString()} points${e.decimated ? ` (of ${e.totalPoints.toLocaleString()})` : ''}` : '',
      e.formats.join(', ').toUpperCase(),
      e.bytes ? `${(e.bytes / 1048576).toFixed(1)} MB` : '',
    ].filter(Boolean).join(' · ');
  }

  /** Top of the left panel: open button + file name and stats of the loaded model(s). */
  renderFileBar() {
    const es = this.models.entries;
    const name = $('#file-name'), meta = $('#file-meta');
    const save = $('#file-save');
    save.disabled = !es.length;
    this.syncUndoButtons();
    if (es.length) {
      const f = saveFormat(es[0].formats?.[0] || 'glb');
      save.title = `Save as… (⌘S) — the edited model as .${f.ext}${es.length > 1 ? ' (each model its own file)' : ''}: visible layers, replaced textures and plain looks`;
    }
    if (!es.length) { name.textContent = 'No model'; meta.textContent = 'Open or drop a 3D file'; name.title = ''; meta.title = ''; return; }
    if (es.length === 1) {
      name.textContent = es[0].name; name.title = es[0].name;
      meta.textContent = this.modelStats(es[0]);
    } else {
      name.textContent = `${es.length} models`; name.title = es.map((e) => e.name).join('\n');
      const tris = es.reduce((a, e) => a + (e.stats.tris || 0), 0), pts = es.reduce((a, e) => a + (e.stats.points || 0), 0);
      meta.textContent = [tris ? `${tris.toLocaleString()} triangles` : '', pts ? `${pts.toLocaleString()} points` : ''].filter(Boolean).join(' · ');
    }
    meta.title = meta.textContent;
  }

  renderModels() {
    this.renderFileBar();
    const el = $('#design-models');
    if (this.tree?.selected) { el.innerHTML = ''; return; } // like Figma: with a selection only its properties show
    const single = this.models.entries.length === 1;
    if (!this.models.entries.length) {
      el.innerHTML = '<div class="empty">No model loaded.<br><br><button class="btn" id="m-open">Open files…</button></div>';
      el.querySelector('#m-open').onclick = () => $('#file-input').click();
      return;
    }
    const unitOpts = (e) => {
      const opts = UNITS.map((u) => `<option value="${u.mpu}" ${Math.abs(u.mpu - e.mpu) < 1e-9 ? 'selected' : ''}>${u.label}</option>`);
      if (!UNITS.some((u) => Math.abs(u.mpu - e.mpu) < 1e-9)) opts.unshift(`<option value="${e.mpu}" selected>${unitLabel(e.mpu)}</option>`);
      return opts.join('');
    };
    el.innerHTML = `<div class="section-title">${single ? 'Model' : 'Models'}</div>` + this.models.entries.map((e) => {
      const s = this.models.scaleOf(e);
      const size = e.rawSize.clone().multiplyScalar(s);
      const stats = this.modelStats(e);
      const d = e.detected;
      return `<div class="model-card" data-id="${e.id}">
        ${single ? '' : `<h3>${esc(e.name)}</h3>
        <div class="meta">${stats}</div>`}
        <div class="detect"><span class="conf ${d.confidence}">${d.confidence}</span> Detected: 1 unit = ${unitLabel(d.mpu)}<br><span style="color:var(--text-dim)">${esc(d.source)}</span></div>
        <div class="row"><label title="Width × depth × height">Size</label><span class="val">${formatLen(size.x)} × ${formatLen(size.z)} × ${formatLen(size.y)}</span></div>
        <div class="row"><label>File units</label><select data-f="unit">${unitOpts(e)}</select></div>
        <div class="row"><label>Scale</label>
          <span class="scale-ctrl"><button class="btn small" data-f="half" title="Half size">÷2</button><input type="number" step="any" min="0" value="${+e.userScale.toPrecision(5)}" data-f="scale" data-default="1" aria-label="Extra scale factor"><button class="btn small" data-f="double" title="Double size">×2</button></span></div>
        <div class="row"><label>Up axis</label><select data-f="up">${UP_AXES.map((a) => `<option ${a === e.upAxis ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
        <div class="btn-row">
          <button class="btn small" data-f="goto">Walk here</button>
          <button class="btn small" data-f="reset">Reset scale</button>
          ${e.clips?.length ? `<span class="meta">${e.clips.length} animation(s)</span>` : ''}
          <button class="btn small danger" data-f="remove">Remove</button>
        </div>
      </div>`;
    }).join('');
    el.querySelectorAll('.model-card').forEach((card) => {
      const e = this.models.entries.find((x) => x.id === +card.dataset.id);
      const f = (n) => card.querySelector(`[data-f="${n}"]`);
      // each change is one ⌘Z
      const rec = (label, fn) => { const before = this.modelState(e); fn(); this.respawn(); this.recordModelState(e, before, label); };
      f('unit').onchange = () => rec('File units', () => this.models.setUnit(e, +f('unit').value));
      f('scale').onchange = () => { const v = +f('scale').value; if (v > 0) rec('Scale', () => this.models.setUserScale(e, v)); };
      f('scale').addEventListener('keydown', (ev) => ev.stopPropagation());
      f('half').onclick = () => rec('Half size', () => this.models.setUserScale(e, e.userScale / 2));
      f('double').onclick = () => rec('Double size', () => this.models.setUserScale(e, e.userScale * 2));
      f('up').onchange = () => rec('Up axis', () => this.models.setUpAxis(e, f('up').value));
      f('reset').onclick = () => rec('Reset scale', () => { e.mpu = e.detected.mpu; this.models.setUserScale(e, 1); });
      f('goto').onclick = () => { this.respawn(e); };
      f('remove').onclick = () => this.removeModel(e);
    });
    el.insertAdjacentHTML('beforeend', `<div class="row"><label for="m-gridAlign" title="Turn the ground grid (and the § views) to the model's walls when they are not along the world axes">Align grid to model</label><input id="m-gridAlign" type="checkbox" data-default="${DEFAULTS.gridAlignModel}" ${settings.gridAlignModel ? 'checked' : ''}></div>`);
    el.querySelector('#m-gridAlign').onchange = (ev) => setSetting('gridAlignModel', ev.target.checked);
  }

  /** Turn of the whole model about the vertical (radians), from the oriented box of the biggest model; 0 if none. */
  modelYaw() {
    if (!settings.gridAlignModel) return 0;
    const e = [...this.models.entries].sort((a, b) => b.rawSize.lengthSq() * this.models.scaleOf(b) ** 2 - a.rawSize.lengthSq() * this.models.scaleOf(a) ** 2)[0];
    return e ? this.yawOf(orientedBox(e.inner)) : 0;
  }

  /** Angle about the vertical of an oriented box that stands upright (null when it is not turned or is tilted). */
  yawOf(ob) {
    if (!ob?.rotated) return null;
    const k = ob.corners, edges = [k[1].clone().sub(k[0]), k[2].clone().sub(k[0]), k[4].clone().sub(k[0])];
    const up = edges.findIndex((e) => e.lengthSq() > 1e-12 && Math.abs(e.y) / e.length() > 0.999);
    if (up < 0) return null;
    const e = edges.find((v, i) => i !== up && v.lengthSq() > 1e-12);
    return e ? Math.atan2(-e.z, e.x) : null;
  }

  // ------------------------------------------------------------------ Loading
  /**
   * Open files the user dropped or chose: each dropped file, zip or folder becomes a model of its own (loose
   * textures, .bin and .mtl files go with every loose model). With a model open: Add to scene or Replace (asked,
   * or as set in Settings → Loading).
   */
  async openFiles(files) {
    if (this.busy) return;
    const groups = groupFiles(files);
    // images alone: plates added to the scene (no Add / Replace question)
    const onlyImages = files.every((f) => IMAGE_EXTS.includes(f.path.split('.').pop().toLowerCase()));
    const mode = onlyImages ? (this.models.entries.length ? 'add' : 'replace') : await this.askOpen(groups.length, groups.length === 1 ? groups[0].name : '');
    if (!mode) return;
    for (let i = 0; i < groups.length; i++) {
      this._loadCancelled = false;
      await this.loadFiles(groups[i].files, { replace: mode === 'replace' && i === 0, keep: mode === 'add' || i > 0 });
      if (this._loadCancelled) break;
    }
    if (groups.length > 1) this.toast(`${groups.length} files opened as ${groups.length} models`, '', 2500);
  }

  /** 'add', 'replace' or null (cancelled): asks only when a model is open and Settings say Ask. */
  askOpen(count, name) {
    if (!this.models.entries.length) return Promise.resolve('replace');
    const m = settings.loadMode;
    if (m === 'add' || m === 'replace') return Promise.resolve(m);
    const box = $('#open-ask');
    $('#open-ask-title').textContent = count > 1 ? `Open ${count} files` : `Open ${name || 'file'}`;
    const open = this.models.entries.length;
    $('#open-ask-text').textContent = `${open === 1 ? 'A model is' : `${open} models are`} already open. Add ${count > 1 ? 'the files' : 'it'} to the scene next to ${open === 1 ? 'it' : 'them'}, or replace ${open === 1 ? 'it' : 'them'}?`;
    $('#open-ask-remember').checked = false;
    this.input.exitLock(); // a walk view holds the mouse: free it for the dialog
    box.hidden = false;
    return new Promise((resolve) => {
      const done = (v) => {
        box.hidden = true;
        window.removeEventListener('keydown', key, true);
        if (v && $('#open-ask-remember').checked) setSetting('loadMode', v);
        resolve(v);
      };
      const key = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done('add'); }
      };
      window.addEventListener('keydown', key, true);
      for (const b of box.querySelectorAll('[data-open]')) b.onclick = () => done(b.dataset.open === 'cancel' ? null : b.dataset.open);
      box.onclick = (e) => { if (e.target === box) done(null); };
      box.querySelector('[data-open="add"]').focus();
    });
  }

  async loadFiles(files, opts = {}) {
    if (this.busy) return false;
    this.busy = true;
    const job = this.startLoadJob();
    try {
      const results = await loadLocalFiles(files, this.viewer.renderer, this.loadProgress(job));
      job.check();
      const top = files[0].path.split('/');
      const name = results.length === 1 ? results[0].name : top.length > 1 ? top[0] : `${results.length} files`;
      const source = opts.source || { kind: 'files', id: newSourceId(), files, name };
      return await this.addResults(results, name, { ...opts, source, job });
    } catch (err) {
      if (err?.name === 'AbortError' || job.cancel) { this._loadCancelled = true; return false; }
      console.error(err);
      this.toast(err.message || String(err), 'error', 6000);
      return false;
    } finally {
      if (this.loadJob === job) { this.busy = false; this.doneLoading(); this.loadJob = null; }
    }
  }

  async loadUrls(urls, opts = {}) {
    if (this.busy) return false;
    this.busy = true;
    let ok = false;
    const job = this.startLoadJob();
    try {
      for (let i = 0; i < urls.length; i++) {
        const results = await loadURL(urls[i], this.viewer.renderer, this.loadProgress(job));
        job.check();
        const name = results[0]?.name || 'model';
        const source = opts.source || { kind: 'url', id: newSourceId(), url: new URL(urls[i], location.href).href, name };
        ok = (await this.addResults(results, name, { ...opts, source, keep: opts.keep || i > 0, job })) || ok;
      }
      return ok;
    } catch (err) {
      if (err?.name === 'AbortError' || job.cancel) return ok;
      console.error(err);
      this.toast(`Could not load: ${err.message || err}`, 'error', 7000);
      return ok;
    } finally {
      if (this.loadJob === job) { this.busy = false; this.doneLoading(); this.loadJob = null; }
    }
  }

  /**
   * Add loaded results as one model entry.
   * opts: keep (don't replace current models), source (to remember it), state (saved adjustments to re-apply), quiet.
   */
  async addResults(results, name, opts = {}) {
    for (const r of results) if (r.error) this.toast(`${r.name}: ${r.error.message || r.error}`, 'error', 7000);
    if (!results.some((r) => r.object)) return false;
    opts.job?.check(); // cancelled while reading: drop it before anything changes
    this.progress('Preparing…', null);
    await nextFrame();
    opts.job?.check();
    // replacing: the old models step aside (hidden, out of the list) until the new one is ready,
    // so cancelling while it is prepared brings them back
    let old = [];
    if ((opts.replace ?? settings.replaceOnLoad) && !opts.keep && this.models.entries.length) {
      this.tree.select(null);
      old = this.models.entries.map((e) => ({ e, vis: e.wrapper.visible }));
      for (const { e } of old) e.wrapper.visible = false;
      this.models.entries = [];
    }
    const restoreOld = () => {
      if (!old.length) return;
      this.models.entries = [...old.map((o) => o.e), ...this.models.entries];
      for (const { e, vis } of old) e.wrapper.visible = vis;
      old = [];
      this.models.layout();
      this.models.emitChange();
    };
    let entry = null;
    try {
      entry = this.models.addEntry(results, name);
      if (!entry) { restoreOld(); return false; }
      entry.source = opts.source || null;
      const st = opts.state;
      // opened next to other models: it stands on the ground where the view points (pointing at the sky: under the camera)
      if (!st && opts.keep && !opts.quiet && this.models.entries.length > 1) { entry.place = this.dropPoint(); this.models.layout(); }
      if (st) {
        if (st.upAxis && st.upAxis !== entry.upAxis) { entry.upAxis = st.upAxis; this.models.applyOrientation(entry); }
        if (st.mpu > 0) entry.mpu = st.mpu;
        if (st.userScale > 0) entry.userScale = st.userScale;
        if (st.visible === false) entry.wrapper.visible = false;
        if (st.name) { entry.name = st.name; entry.wrapper.name = st.name; } // renamed in Layers
        if (st.flat) entry.flat = true; // ungrouped in Layers: no row of its own
        if (Array.isArray(st.place)) entry.place = new THREE.Vector3().fromArray(st.place); // where it was put when opened
        applyDeletedPaths(entry, st.deleted);
        applyMovedPaths(entry, st.moved);
        if (!entry.rawSize.lengthSq()) { const bx = new THREE.Box3().setFromObject(entry.orient); if (!bx.isEmpty()) entry.rawSize = bx.getSize(new THREE.Vector3()).divideScalar(this.models.scaleOf(entry) || 1); } // a new scene: its size comes from what was added
        applyHiddenPaths(entry, st.hidden);
        applyLockedPaths(entry, st.locked);
        if (st.fileLocked) entry.wrapper.userData.locked = true;
        this._lockMemo = null;
        this.measure.restore(entry, st.measures);
        restoreLooks(entry, st.looks);
        this.models.layout();
        this.models.emitChange();
      }
      await this.rebuildCollider(true);
      clearTimeout(this._colTimer);
      if (opts.job?.cancel) { // cancelled while preparing: drop the new model, the old ones come back
        this.models.remove(entry);
        restoreOld();
        await this.rebuildCollider(false);
        this.updateHud();
        return false;
      }
      for (const { e } of old) { this.models.entries.push(e); this.models.remove(e); } // replaced for good
      old = [];
      this.respawn(entry);
      // start in select mode (the 3D view, framed on the model — a model added where you look keeps the view); it is selected
      if (!opts.quiet) {
        this.enterSelectMode(!entry.place);
        this.tree.select(entry.wrapper, true);
        this.renderDesign();
      }
      this.session.changed();
      if (opts.quiet) { this.updateHud(); return true; }
      const d = entry.detected;
      if (/^(png|jpe?g|webp|gif|bmp|avif)$/i.test(entry.format || '') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(entry.name || '')) { this.toast(`Image added as a plate · ${entry.name} · the longer side is 1 m (Size in Transform to change it)`, '', 3000); this.updateHud(); return true; }
      this.toast(`Units: 1 unit = ${unitLabel(d.mpu)} — ${d.source}`, d.confidence === 'low' || d.method === 'corrected' ? 'warn' : '', d.method === 'corrected' ? 9000 : 6000);
      if (entry.decimated) this.toast(`Large point cloud: showing ${entry.stats.points.toLocaleString()} of ${entry.totalPoints.toLocaleString()} points (see Settings)`, 'warn', 6000);
      this.updateHud();
      return true;
    } catch (err) {
      if (entry && this.models.entries.includes(entry)) this.models.remove(entry);
      restoreOld(); // a failed load leaves the old models as they were
      throw err;
    }
  }

  async loadDemo(opts = {}) {
    const object = buildDemoHouse();
    const source = opts.source || { kind: 'demo', id: newSourceId(), name: 'Demo house' };
    const ok = await this.addResults([{ object, name: 'Demo house', format: 'demo', meta: { mpu: 1, mpuSource: 'built-in demo (metres)', mpuConfidence: 'high' } }], 'Demo house', { ...opts, source });
    this.doneLoading();
    return ok;
  }

  async loadFromQuery() {
    const params = new URLSearchParams(location.search);
    const urls = params.getAll('model').flatMap((u) => u.split('|')).filter(Boolean);
    if (params.has('demo')) this.loadDemo();
    else if (urls.length) this.loadUrls(urls);
    else {
      try { await this.session.restore(); } catch (err) { console.warn('FreeDee: restore failed', err); }
      this.doneLoading();
    }
  }

  /** Put the camera back where it was (saved view). */
  applyView(v) {
    if (!v) return;
    const V = (a) => new THREE.Vector3().fromArray(a);
    if (v.mode === 'orbit') {
      this.setOrbit(true, false);
      this.viewer.camera.position.copy(V(v.cam));
      this.orbit.target.copy(V(v.target));
      this.orbit.update();
    } else {
      if (this.mode.orbit) this.setOrbit(false);
      this.player.place(V(v.feet));
      this.eyeY = null;
      this.yaw = v.yaw; this.pitch = v.pitch;
      this.mode.fly = v.mode === 'noclip'; // a saved fly mode walks now (flying: hold Space)
      this.mode.noclip = v.mode === 'noclip';
    }
    if (v.speed > 0) this.speedMult = v.speed;
    if (v.person > 0 && v.person !== 1) this.setPersonScale(v.person, true);
    this.updateHud();
  }

  // ------------------------------------------------------------------ Fit view (A)
  /** Bounds of what is actually visible under `root` (hidden parts don't count). */
  visibleBounds(root) {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    root.updateMatrixWorld(true);
    let hidden = false;
    for (let p = root.parent; p; p = p.parent) if (!p.visible) hidden = true;
    if (hidden || !root.visible) return box;
    root.traverseVisible((o) => {
      if (!(o.isMesh || o.isPoints) || !o.geometry?.attributes?.position) return;
      if (o.isInstancedMesh) { o.computeBoundingBox(); tmp.copy(o.boundingBox); } else {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        tmp.copy(o.geometry.boundingBox);
      }
      tmp.applyMatrix4(o.matrixWorld);
      box.union(tmp);
    });
    return box;
  }

  /** Fit the selected object (or all visible content) in view and orbit around its centre. */
  /** Mesh edit: fit the selected points in view (none selected: the whole mesh). */
  fitEditSelection() {
    const vs = this.vsel, m = this.meshEdit;
    vs.syncMesh();
    const d = vs.count ? vs.data() : null;
    if (!d || !vs.sel) { this.fitView(m); return; }
    m.updateWorldMatrix(true, false);
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (let g = 0; g < vs.sel.length; g++) if (vs.sel[g]) box.expandByPoint(v.set(d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2]).applyMatrix4(m.matrixWorld));
    box.expandByScalar((d.edge || 0) * (m.matrixWorld.getMaxScaleOnAxis() || 1) * 2); // one point: still some mesh around it
    this.fitView(box);
  }

  fitView(obj = this.tree.selection.length > 1 ? this.tree.selection : this.tree.selected) {
    let box;
    if (obj?.isBox3) box = obj.clone(); // a box in the world (e.g. selected points)
    else if (Array.isArray(obj)) {
      box = new THREE.Box3();
      for (const o of obj) box.union(this.visibleBounds(o));
      if (box.isEmpty()) box = this.tree.selectionBox();
    } else {
      box = this.visibleBounds(obj || this.viewer.content);
      if (obj && box.isEmpty()) box = new THREE.Box3().setFromObject(obj);
    }
    if (box.isEmpty()) { this.toast('Nothing visible to fit', '', 1500); return; }
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 0.01);
    const cam = this.viewer.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    // coming from walking (looking level): look down a little for a nicer overview
    if (!this.mode.orbit && dir.y > -0.35) { dir.y = -0.35; dir.normalize(); }
    const vfov = THREE.MathUtils.degToRad(cam.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (this.viewer.visibleAspect || cam.aspect));
    const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
    if (!this.mode.orbit) this.setOrbit(true, false);
    // allow getting close to small objects
    cam.near = Math.min(this.viewer.baseNear ?? cam.near, Math.max(0.001, dist / 200));
    cam.updateProjectionMatrix();
    this.animateCamera(sphere.center.clone().addScaledVector(dir, -dist), sphere.center.clone());
    this.updateHud();
  }

  /**
   * § / Shift+§: step through the standard views around the current centre, keeping the distance —
   * front · top · left · right · back · and back to your own (angled) view, the one you had before the first press.
   */
  /** The § views: [name, direction from the target to the camera] (turned with the ground grid). */
  viewPresets() {
    const yaw = this.viewer.gridYaw || 0, Y = new THREE.Vector3(0, 1, 0);
    return [
      ['Front', new THREE.Vector3(0, 0, 1)], ['Top', new THREE.Vector3(0, 1, 0.0005)], ['Left', new THREE.Vector3(-1, 0, 0)],
      ['Right', new THREE.Vector3(1, 0, 0)], ['Back', new THREE.Vector3(0, 0, -1)],
    ].map(([n, d]) => [n, d.normalize().applyAxisAngle(Y, yaw)]);
  }

  /** Let go of the view close to front / top / a side (Settings → Snap…): snap to it, orthographic. */
  snapToView() {
    const deg = settings.viewSnap || 0;
    if (!deg || !this.mode.orbit || this.camAnim || this.viewer.ortho) return;
    const cam = this.viewer.camera, target = this.orbit.target;
    const off = cam.position.clone().sub(target), dist = off.length();
    if (dist < 1e-6) return;
    off.normalize();
    const views = this.viewPresets();
    const cos = Math.cos(THREE.MathUtils.degToRad(deg));
    const i = views.findIndex(([, d]) => off.dot(d) >= cos);
    if (i < 0) return;
    const [name, d] = views[i];
    this.customView = { pos: cam.position.clone(), target: target.clone() }; // § can still go back to it
    this.viewIdx = i;
    this.orthoDir = null;
    this.orbit._sphericalDelta?.set(0, 0, 0); this.orbit._panOffset?.set(0, 0, 0); // stop the drag's glide
    this.animateCamera(target.clone().addScaledVector(d, dist), target.clone(), 0.15);
    this.orthoNext = d;
    this.toast(`${name} view`, '', 1200);
  }

  cycleView(step) {
    const views = this.viewPresets();
    if (!this.mode.orbit) this.setOrbit(true, false);
    const cam = this.viewer.camera, target = (this.camAnim?.t1 || this.orbit.target).clone();
    const pos = this.camAnim?.p1 || cam.position;
    let idx = this.viewIdx ?? -1;
    if (idx === -1) this.customView = { pos: pos.clone(), target }; // remember your own view
    const n = views.length + 1; // the presets + your own
    idx = ((idx + 1 + step) % n + n) % n - 1; // -1 = your own
    this.viewIdx = idx;
    this.orthoDir = null; this.orthoNext = null; // the flat projection waits for the turn to end
    if (idx === -1 && this.customView) {
      this.viewer.setOrtho(false);
      this.animateCamera(this.customView.pos.clone(), this.customView.target.clone(), 0.45);
      this.toast('Your view (angled)', '', 1200);
    } else {
      const dist = Math.max(pos.distanceTo(target), 0.01);
      const [name, d] = views[idx]; // (turned with the ground grid)
      this.animateCamera(target.clone().addScaledVector(d, dist), target, 0.45);
      this.orthoNext = d; // front / top / sides: orthographic once there (no perspective)
      this.toast(`${name} view`, '', 1200);
    }
    this.updateHud();
  }

  animateCamera(toPos, toTarget, duration = 0.35) {
    this.camAnim = {
      p0: this.viewer.camera.position.clone(), p1: toPos,
      t0: this.orbit.target.clone(), t1: toTarget, k: 0, duration,
    };
  }

  // ------------------------------------------------------------------ Collision
  scheduleColliderRebuild() {
    clearTimeout(this._colTimer);
    this._colTimer = setTimeout(() => this.rebuildCollider(false), 250);
  }

  async rebuildCollider(showProgress) {
    const content = this.viewer.content;
    let tris = 0;
    content.traverseVisible((o) => { if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
    if (showProgress && tris > 300_000) { this.progress(`Building collision for ${Math.round(tris).toLocaleString()} triangles…`, null); await nextFrame(); }
    this.groundGeoms.forEach((g) => g.dispose());
    this.groundGeoms = [];
    for (const e of this.models.entries) {
      if (!e.wrapper.visible) continue;
      for (const p of e.pointClouds) {
        if (!isVisible(p)) continue;
        const g = groundFromPoints(p);
        if (g) this.groundGeoms.push(g);
      }
    }
    const t0 = performance.now();
    this.collider?.geometry.dispose();
    this.collider = buildCollider(content, this.groundGeoms);
    if (this.collider?.userData.truncated) this.toast('Model is very large: collision covers only part of it', 'warn');
    console.info(`FreeDee: collider ${this.collider?.userData.triangles || 0} tris in ${(performance.now() - t0).toFixed(0)} ms`);
  }

  /**
   * Outline what a click would select: in the 3D view the object under the mouse (group level, or the deepest
   * with Cmd/Ctrl held); while walking the object under the crosshair. Layers hover wins while over the list.
   */
  updateViewHover() {
    const tree = this.tree;
    if (!tree || tree.hoverRow) return;
    let target = null;
    if (this.models.entries.length && !this.tool && !this.pegman?.armed) {
      const walking = !this.mode.orbit;
      const pos = walking ? (this.input.locked || isTouch ? null : undefined) : this._mouse || undefined;
      if (pos !== undefined && !this.spacePan) {
        const hit = this.pick(pos, { select: !this.matPick });
        if (hit?.object) {
          // the single object (what a click selects there) while walking, with Cmd/Ctrl held, or while picking a material
          const deep = walking || this._deep || this.matPick;
          target = deep ? hit.object : tree.pickTarget(hit.object);
        }
      }
    }
    if (target || this._viewHover) { tree.setHover(target); this._viewHover = !!target; }
  }

  /** Isolated: the grid moves under the isolated layer(s), centred, at their bottom. Otherwise back to the origin. */
  onIsolationChanged() {
    this.applyIsoView();
    const iso = this.tree?.isolated;
    const base = () => this.viewer.setGridAnchor(null, this.modelYaw() || 0); // not isolated: origin, turned with the model
    if (!iso?.length) { base(); return; }
    const box = new THREE.Box3();
    for (const o of iso) box.union(this.visibleBounds(o));
    if (box.isEmpty()) { base(); return; }
    const c = box.getCenter(new THREE.Vector3());
    const anchor = { x: c.x, y: box.min.y, z: c.z, yaw: 0 };
    // one layer turned about the vertical: the grid turns with it (its oriented box gives the angle)
    const ob = iso.length === 1 ? orientedBox(iso[0]) : null;
    const yaw = this.yawOf(ob);
    if (yaw !== null) { anchor.yaw = yaw; anchor.x = ob.center.x; anchor.z = ob.center.z; }
    this.viewer.setGridAnchor(anchor);
  }

  /**
   * Isolation shows the layer on its own, as if its file held only it: its shape in the model's units and up axis,
   * without the turns, scales and places of the layers above it (nor its own), standing on the ground at 0, 0.
   * Only the view moves (the content group): the layers keep their real placement, and editing works as usual.
   * Several isolated layers keep their places towards each other (their common parent is the frame).
   */
  applyIsoView() {
    const content = this.viewer?.content;
    if (!content) return;
    const iso = this.tree?.isolated?.length ? this.tree.isolated.filter((o) => this.models.entryOf(o)) : null;
    const key = iso?.length && settings.isoLocal !== false ? iso.map((o) => o.uuid).join() : '';
    if (key === (this._isoKey || '')) return; // the same isolation: the view stays (moves inside it stay too)
    const cam = this.viewer.camera, wasIso = !!this._isoKey;
    if (!wasIso && key) this._isoCam = { p: cam.position.clone(), t: this.orbit.target.clone() }; // to come back to
    this._isoKey = key;
    content.position.set(0, 0, 0); content.quaternion.identity(); content.scale.set(1, 1, 1);
    content.updateMatrixWorld(true);
    if (key) {
      // the frame: the one layer, or the layers' common parent (within one model)
      let ref = iso[0];
      if (iso.length > 1) {
        const chain = []; for (let p = iso[0].parent; p; p = p.parent) chain.push(p);
        ref = chain.find((p) => iso.every((o) => { for (let q = o.parent; q; q = q.parent) if (q === p) return true; return false; })) || null;
      }
      const e = this.models.entryOf(iso[0]);
      const C = new THREE.Matrix4();
      if (ref && e && ref !== content && ref !== this.viewer.scene) {
        // the model's units and up axis, without its place: the file's own frame
        const unit = e.orient.matrixWorld.clone().setPosition(0, 0, 0);
        C.multiplyMatrices(unit, ref.matrixWorld.clone().invert());
      }
      C.decompose(content.position, content.quaternion, content.scale);
      content.updateMatrixWorld(true);
      const box = new THREE.Box3();
      for (const o of iso) box.union(this.visibleBounds(o));
      if (!box.isEmpty()) { // stand it on the ground at the origin
        const c = box.getCenter(new THREE.Vector3());
        content.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
        content.updateMatrixWorld(true);
      }
    }
    this.scheduleColliderRebuild();
    this.updateSceneExtents();
    this.tree?.refreshHighlight?.(true);
    this.gizmo?.sync();
    if (!this.mode?.orbit) return;
    if (key) this.fitView(iso); // look at it where it now stands
    else if (wasIso && this._isoCam) { // back: the view from before the isolation
      cam.position.copy(this._isoCam.p); this.orbit.target.copy(this._isoCam.t); this.orbit.update();
      this._isoCam = null;
    }
  }

  onVisibilityChanged() { this.scheduleColliderRebuild(); this.session.saveState(); }

  /** keepGround: layers were only moved / turned / scaled — the grid and the ground stay where they are. */
  updateSceneExtents(keepGround = false) {
    const b = this.models.bounds();
    if (b.isEmpty()) return;
    const size = b.getSize(new THREE.Vector3());
    const max = Math.max(size.x, size.y, size.z);
    this.viewer.setSceneScale(max);
    const y = keepGround && this.groundY != null ? this.groundY : b.min.y;
    this.viewer.setGrid(Math.max(size.x, size.z), y);
    this.groundY = y;
  }

  /** Height of the virtual ground to walk on: the model's bottom, or while isolated the grid under the layer. */
  walkGroundY() {
    if (!settings.groundPlane) return null;
    const a = this.tree?.isolated?.length ? this.viewer.gridAnchor : null;
    return a ? a.y : this.groundY ?? null;
  }

  /** Hold C: fall through the floor under the feet onto the next floor below with room to stand (or the ground). */
  startDrop() {
    const p = this.player, feet = p.feet, col = settings.collisions ? this.collider : null;
    let y = null;
    if (col) {
      const ray = new THREE.Ray(new THREE.Vector3(feet.x, feet.y - 0.05 * this.personScale, feet.z), new THREE.Vector3(0, -1, 0));
      const nm = new THREE.Matrix3().getNormalMatrix(col.matrixWorld), n = new THREE.Vector3();
      const hits = col.geometry.boundsTree.raycast(ray, THREE.DoubleSide).sort((a, b) => a.distance - b.distance);
      for (const h of hits) {
        if (!h.face || n.copy(h.face.normal).applyMatrix3(nm).normalize().y < 0.5) continue; // a floor faces up
        const c = new THREE.Vector3(feet.x, h.point.y, feet.z);
        if (p.isClear(col, c, p.radius + 0.02, p.height)) { y = h.point.y; break; } // room to stand there
      }
    }
    const gy = this.walkGroundY();
    if (gy != null && gy < feet.y - 0.05 && (y == null || gy > y) && (!col || p.isClear(col, new THREE.Vector3(feet.x, gy, feet.z), p.radius + 0.02, p.height))) y = gy;
    if (y == null) { this.toast('No floor below to drop onto', '', 1400); return; }
    this._drop = { y };
    p.onGround = false; p.velocity.set(0, 0, 0);
    this.toast('Dropping through the floor', '', 1000);
  }

  // ------------------------------------------------------------------ Movement & camera
  respawn(entry = null) {
    this._drop = null;
    this.updateSceneExtents(true);
    const box = entry ? new THREE.Box3().setFromObject(entry.wrapper) : this.models.bounds();
    if (box.isEmpty()) return;
    const gy = settings.groundPlane ? this.groundY : null;
    const kinds = (entry ? [entry] : this.models.entries).map((e) => e.kind);
    const size0 = box.getSize(new THREE.Vector3());
    const fits = (feet) => {
      const out = this.player.resolve(this.collider, feet, new THREE.Vector3());
      return Math.hypot(out.x - feet.x, out.z - feet.z) < 0.05 && Math.abs(out.y - feet.y) < 0.3;
    };
    const sp = findSpawn(this.collider, box, gy, {
      fits, preferInside: kinds.every((k) => k === 'points') && Math.max(size0.x, size0.z) > 5,
    });
    this.player.place(sp.feet);
    this.eyeY = null;
    if (this.mode.orbit) this.setOrbit(false);
    this.mode.fly = false; this.mode.noclip = false;
    if (sp.lookAt) this.lookAt(sp.lookAt, sp.feet.clone().setY(sp.feet.y + this.eyeHeight));
    else { this.pitch = 0; }
    this.spawnPose = { feet: sp.feet.clone(), yaw: this.yaw, pitch: this.pitch };
    // very large scenes: start faster
    const size = box.getSize(new THREE.Vector3());
    this.speedMult = Math.max(size.x, size.z) > 500 ? 4 : 1;
    // small objects (a part, a figurine) are nicer to inspect in orbit view
    if (Math.max(size.x, size.y, size.z) < 1.2) { this.setOrbit(true); return; }
    this.updateHud();
  }

  lookAt(target, from) {
    const d = target.clone().sub(from);
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    this.gyroYaw = 0;
  }

  /** Something got selected (layers, keyboard…) while walking: selecting belongs to Select mode, so go back there. */
  onSelect() {
    if (!this.mode.orbit) { this.setTool(null); this.setMode('orbit'); }
    // the selection's properties live on the Design tab: switch there from Settings / Help (panel stays as it is)
    if (this.rightTab !== 'design') this.showRightTab('design');
  }

  /** Delete / Backspace: delete the selection — measurements, and model layers (⌘Z brings layers back). */
  deleteSelected() {
    const sel = this.tree.selection;
    if (!sel.length) return;
    if (sel.length && sel.every((o) => o.userData.folder)) { // groups of models: empty ones go; others are ungrouped first
      const empty = sel.filter((o) => !this.tree.childrenOf(o).length);
      if (!empty.length) { this.toast('A group of models: ungroup it (⇧⌘G), or remove its models in the Model section', '', 2200); return; }
      this.restructure(null, 'delete group', ({ remove }) => { for (const g of empty) remove(g); }, { select: () => [] });
      return;
    }
    const meas = sel.filter((o) => o.userData.measure);
    // model layers: not a whole model (Remove in the Model section), not one inside another selected layer
    const parts = sel.filter((o) => !o.userData.measure && !o.userData.entry && this.models.entryOf(o) && o !== this.models.entryOf(o).inner
      && !sel.some((p) => p !== o && p.getObjectById(o.id)));
    if (!meas.length && !parts.length) { this.toast('Remove a whole model in the Model section', '', 2000); return; }
    this.tree.setSelection([], null);
    const mUndo = meas.length ? this.measure.detach(meas) : null;
    const lUndo = parts.length ? this.layersUndo(this.removeLayers(parts)) : null;
    // one ⌘Z brings back the layers and the dimension lines
    const both = (a, b) => () => { const ra = a?.(), rb = b?.(); return () => { const ua = ra?.(), ub = rb?.(); return both(ua, ub); }; };
    if (mUndo || lUndo) this.pushUndo({ undo: both(mUndo, lUndo) });
    this.tree.render();
    this.renderDesign();
    const n = meas.length + parts.length;
    const what = parts.length ? (n > 1 ? `${n} layers` : parts[0].name || 'Layer') : (n > 1 ? `${n} measurements` : 'Measurement');
    this.toast(`${what} deleted${parts.length ? ' — ⌘Z to undo' : ''}`, '', 1600);
  }

  /** The selected layers a duplicate can be made of: not whole models, dimension lines or layers inside another selected one. */
  dupParts(sel) {
    return sel.filter((o) => !o.userData.measure && !o.userData.entry && this.models.entryOf(o) && o !== this.models.entryOf(o).inner
      && !sel.some((p) => p !== o && p.getObjectById(o.id)));
  }

  /**
   * ⌘D / Actions → Duplicate: a copy of each selected layer, right after it under the same parent (layers from
   * different places stay on their own levels). The copies get selected. One ⌘Z; kept with the session.
   */
  duplicateSelected({ quiet = false } = {}) {
    const parts = this.dupParts(this.tree.selection);
    if (!parts.length) { this.toast(this.tree.selection.length ? 'Whole models and dimension lines can\'t be duplicated' : 'Select layers to duplicate them (⌘D)', '', 1800); return; }
    const made = []; // { c, parent, index, e, op }
    for (const o of parts) {
      const e = this.models.entryOf(o), path = [];
      for (let x = o; x && x !== e.inner; x = x.parent) path.unshift(x.parent.children.indexOf(x));
      const c = duplicateNode(o);
      if (!c) continue;
      const op = { dup: path.join('/') };
      e.deleted.push(op); // replayed with the session, in order with deletes
      made.push({ c, parent: c.parent, index: c.parent.children.indexOf(c), e, op });
    }
    if (!made.length) return;
    const after = () => {
      for (const e of new Set(made.map((m) => m.e))) applyLooks(e);
      this.scheduleColliderRebuild();
      this.session.saveState();
      this.materialsPanel.invalidate();
      this.tree.render();
      this.renderDesign();
    };
    const put = () => { // (re)insert the copies where they were made, newest last
      for (const m of made) {
        m.parent.add(m.c);
        m.parent.children.splice(m.parent.children.indexOf(m.c), 1);
        m.parent.children.splice(Math.min(m.index, m.parent.children.length), 0, m.c);
        m.e.deleted.push(m.op);
      }
      this.tree.setSelection(made.map((m) => m.c), made[0].c);
      after();
    };
    const take = () => {
      if (made.some((m) => m.c === this.meshEdit || m.c.getObjectById(this.meshEdit?.id ?? -1))) this.exitMeshEdit();
      for (const m of [...made].reverse()) {
        m.parent.remove(m.c);
        const i = m.e.deleted.lastIndexOf(m.op);
        if (i >= 0) m.e.deleted.splice(i, 1);
      }
      this.tree.setSelection(parts, parts[0]);
      after();
    };
    this.tree.setSelection(made.map((m) => m.c), made[0].c);
    after();
    const n = made.length;
    if (!quiet) this.toast(`${n > 1 ? `${n} layers` : parts[0].name || 'Layer'} duplicated — ⌘Z to undo`, '', 1400);
    const undo = () => { take(); this.toast('Undone: duplicate', '', 1000); return () => { put(); this.toast('Redone: duplicate', '', 1000); return undo; }; };
    const entry = { undo, take };
    this.pushUndo(entry);
    return entry;
  }

  /** Take model layers out (kept for undo): returns the batch. */
  removeLayers(parts) {
    const batch = [];
    for (const o of parts) {
      const e = this.models.entryOf(o), parent = o.parent;
      if (!e || !parent) continue;
      const index = parent.children.indexOf(o), path = [];
      for (let x = o; x && x !== e.inner; x = x.parent) path.unshift(x.parent.children.indexOf(x));
      parent.remove(o);
      e.deleted.push(path.join('/'));
      batch.push({ o, parent, index, e });
    }
    this.scheduleColliderRebuild();
    this.session.saveState();
    return batch;
  }

  /** The undo of a layer delete (it returns its redo, which returns the undo again). */
  layersUndo(batch) {
    return () => {
      this.restoreLayers(batch);
      return () => {
        if (batch.some((b) => b.o === this.meshEdit)) this.exitMeshEdit();
        const again = this.removeLayers(batch.map((b) => b.o));
        this.tree.setSelection([], null);
        this.tree.render();
        this.renderDesign();
        this.toast(again.length > 1 ? `${again.length} layers deleted again` : `${again[0]?.o.name || 'Layer'} deleted again`, '', 1200);
        return this.layersUndo(again);
      };
    };
  }

  /** Layers were moved, turned or scaled (gizmo, Transform fields, undo). final: the change is done. */
  onTransformed(final) {
    this.tree.refreshHighlight(true);
    if (!final) { this.gizmo.syncInputs(); return; }
    this.scheduleColliderRebuild();
    this.updateSceneExtents(true); // the grid stays put: moving a layer up / down doesn't move the ground
    this.session.saveState();
    this.renderSelection();
  }

  /** A model's units, scale and up axis (the Model section), for undo. */
  modelState(e) { return { mpu: e.mpu, userScale: e.userScale, upAxis: e.upAxis }; }

  /** One ⌘Z for a change in the Model section (units, scale, up axis) or a rescale from a measurement. */
  recordModelState(e, before, label) {
    if (this._replaying) return;
    const after = this.modelState(e);
    if (after.mpu === before.mpu && after.userScale === before.userScale && after.upAxis === before.upAxis) return;
    const put = (st, msg) => {
      if (!this.models.entries.includes(e)) return;
      e.mpu = st.mpu; e.userScale = st.userScale;
      if (e.upAxis !== st.upAxis) { e.upAxis = st.upAxis; this.models.applyOrientation(e); }
      this.models.layout(); this.models.emitChange();
      this.respawn();
      this.gizmo?.sync?.();
      this.renderSelection();
      this.toast(msg, '', 1000);
    };
    const undo = () => { put(before, `Undone: ${label}`); return () => { put(after, `Redone: ${label}`); return undo; }; };
    this.pushUndo({ undo });
  }

  /** Model section → Remove: the model leaves the scene; ⌘Z brings it back as it was. */
  removeModel(e) {
    const inIt = (o) => this.models.entryOf(o) === e;
    if (this.tree.selection.some(inIt)) this.tree.setSelection(this.tree.selection.filter((o) => !inIt(o)), null);
    const index = this.models.detach(e);
    if (index < 0) return;
    this.updateHud();
    this.toast(`Removed ${e.name} — ⌘Z brings it back`, '', 2000);
    const out = () => { this.models.detach(e); this.updateHud(); this.toast(`Redone: Remove ${e.name}`, '', 1000); };
    const back = () => { this.models.reattach(e, index); this.updateHud(); this.toast(`Undone: Remove ${e.name}`, '', 1000); };
    const undo = () => { back(); return () => { out(); return undo; }; };
    // the model's memory is freed once this step falls off the end of the history
    this.pushUndo({ undo, drop: () => { if (!this.models.entries.includes(e)) { this.models.entries.push(e); this.models.remove(e); } } });
  }

  /** Every undoable change goes here: a new change clears what could be redone. */
  pushUndo(entry) {
    (this.undoStack ||= []).push(entry);
    if (this.undoStack.length > 50) this.undoStack.shift().drop?.();
    this.redoStack = [];
    this.syncUndoButtons();
  }

  /** ⌘Z: undo the last change (a layer delete, a paint or simplify stroke, a point edit…). */
  undoDelete() {
    let entry = this.undoStack?.pop();
    while (entry?.noop?.()) entry = this.undoStack.pop(); // a selection of layers that are gone: skip it
    if (!entry) { this.toast('Nothing to undo', '', 1000); return; }
    this._replaying = true;
    let redo;
    try { redo = entry.undo(); } finally { this._replaying = false; }
    if (typeof redo === 'function') (this.redoStack ||= []).push(redo);
    this.syncUndoButtons();
  }

  /** ⌘⇧Z: redo what ⌘Z undid. */
  redo() {
    const fn = this.redoStack?.pop();
    if (!fn) { this.toast('Nothing to redo', '', 1000); return; }
    this._replaying = true;
    let undo;
    try { undo = fn(); } finally { this._replaying = false; }
    if (typeof undo === 'function') { (this.undoStack ||= []).push({ undo }); if (this.undoStack.length > 50) this.undoStack.shift(); }
    this.syncUndoButtons();
  }

  restoreLayers(batch) {
    for (const { o, parent, index, e } of [...batch].reverse()) {
      parent.add(o);
      parent.children.splice(parent.children.indexOf(o), 1);
      parent.children.splice(Math.min(index, parent.children.length), 0, o);
      e.deleted.pop();
    }
    this.scheduleColliderRebuild();
    this.session.saveState();
    this.tree.setSelection(batch.map((b) => b.o), batch[0].o);
    this.tree.render();
    this.renderDesign();
    this.toast(batch.length > 1 ? `${batch.length} layers back` : `${batch[0].o.name || 'Layer'} back`, '', 1200);
  }

  /**
   * ⌘S: save the edited model as a file — the Save dialog first (a "-edited" name, never the original's),
   * then the file is built in pieces with a % and Cancel. Several models: the one of the selection (else the first).
   */
  async saveModels() {
    const es = this.models.entries;
    if (!es.length) { this.toast('Nothing to save — open a model first', '', 1500); return; }
    if (this._saving) return;
    const e = (this.tree.selected && this.models.entryOf(this.tree.selected)) || es[0];
    const plan = planSave(e);
    this._saving = true;
    try {
      const target = await chooseFile(plan.name, plan.ext); // straight from the click: the browser shows its dialog only then
      if (target === false) return; // cancelled in the dialog
      const name = target?.handle?.name || plan.name;
      const foot = $('#loading-foot'), pct = $('#loading-pct');
      const show = (frac, text) => {
        this.progress(text || `Saving ${name}…`, frac == null ? null : Math.min(1, frac));
        pct.textContent = frac == null ? '' : `${Math.min(100, Math.floor(frac * 100))} %`;
      };
      show(0);
      foot.hidden = false;
      const { job, done } = saveEntry(e, plan, target, (f, t) => show(f, t ? `${t}` : null));
      $('#loading-cancel').onclick = () => { job.cancel = true; $('#loading-text').textContent = 'Cancelling…'; };
      const { bytes } = await done;
      const mb = bytes / 1048576;
      const more = es.length > 1 ? ` · ${es.length} models are open: select a layer of another one to save it` : '';
      this.toast(`Saved ${name} (${mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} kB`})${plan.note ? ` — ${plan.note}` : ''}${this.tree.isolated ? ' · only the isolated part was visible' : ''}${target ? '' : ' · downloaded (this browser has no Save dialog)'}${more}`, '', plan.note || more ? 5000 : 2500);
    } catch (err) {
      if (err?.name === 'AbortError') this.toast('Saving cancelled — nothing was written', '', 2000);
      else {
        console.error(err);
        const big = err instanceof RangeError || /string length|allocation|memory/i.test(err.message || '');
        this.toast(big ? `Could not save: the model is too big for the browser's memory in .${plan.ext} — try hiding parts first` : `Could not save: ${err.message || err}`, 'error', 6000);
      }
    } finally {
      $('#loading-foot').hidden = true;
      this.doneLoading();
      this._saving = false;
    }
  }

  /**
   * Alt+1 / 2 / 3: the left panel's tabs (Layers, Materials) · Alt+7 / 8 / 9: the right panel's (Design, Settings,
   * Help). Opens the panel on that tab; the key of the tab already showing closes the panel.
   */
  panelTabKey(n) {
    if (n <= 3) {
      const tab = ['layers', 'materials'][n - 1];
      if (!tab) { this.toast('The left panel has two tabs: Alt+1 Layers · Alt+2 Materials', '', 1500); return; }
      const cur = settings.leftTab === 'materials' ? 'materials' : 'layers';
      if (this.leftOpen && cur === tab) { this.setLeft(false); return; }
      this.setLeftTab(tab);
      if (!this.leftOpen) this.setLeft(true);
      return;
    }
    this.toggleRightTab(['design', 'settings', 'help'][n - 7]);
  }

  /** Left panel: show the Layers or the Materials tab (remembered). */
  setLeftTab(tab) {
    const mat = tab === 'materials';
    $('#tab-layers').hidden = mat;
    $('#tab-materials').hidden = !mat;
    $('#left-panel .layer-head-btns').hidden = mat; // search, filter and … belong to Layers
    $('#left-panel .left-tabs').querySelectorAll('[data-ltab]').forEach((b) => {
      const on = b.dataset.ltab === (mat ? 'materials' : 'layers');
      b.classList.toggle('active', on); b.setAttribute('aria-selected', on);
    });
    setSetting('leftTab', mat ? 'materials' : 'layers');
    if (mat) this.materialsPanel.invalidate();
  }

  /** What sel (and everything inside it) shows: its look and the file's material, for a material undo step. */
  matState(sel) {
    const out = [], seen = new Set();
    for (const o of sel) o?.traverse((x) => {
      if (seen.has(x) || x.userData.lookPart) return;
      seen.add(x);
      const u = x.userData;
      out.push({ x, look: 'look' in u ? (u.look ? { ...u.look } : u.look) : undefined, has: 'look' in u, orig: x.isMesh ? (u.origMaterial ?? x.material) : undefined,
        adj: u.matAdj ? { ...u.matAdj } : null, name: u.matName });
    });
    return out;
  }

  /**
   * One ⌘Z for a material change of sel (a look, a replaced texture, a picked or reset material): before is
   * matState(sel) taken before the change. Changes with the same key in quick succession (a colour being
   * dragged) are one step.
   */
  recordMaterial(sel, before, label, key) {
    this.materialsPanel?.invalidate();
    if (this._replaying) return;
    const top = this.undoStack?.[this.undoStack.length - 1];
    if (key && top?.matKey === key && performance.now() - top.t < 1500) { top.after = this.matState(sel); top.t = performance.now(); return; }
    const put = (st, msg) => {
      this.materialsPanel?.invalidate();
      const entries = new Set();
      for (const s of st) {
        const u = s.x.userData;
        if (s.has) u.look = s.look ? { ...s.look } : s.look; else delete u.look;
        if (s.adj) u.matAdj = { ...s.adj }; else delete u.matAdj;
        if (s.name) u.matName = s.name; else delete u.matName;
        if (s.x.isMesh) u.origMaterial = s.orig;
        const e = this.models.entryOf(s.x);
        if (e) entries.add(e);
      }
      for (const e of entries) applyLooks(e);
      this.session.saveState();
      this.renderSelection();
      this.toast(msg, '', 1000);
    };
    this.materialsPanel?.invalidate();
    const entry = { matKey: key, t: performance.now(), after: this.matState(sel) };
    const undo = () => { put(before, `Undone: ${label}`); return () => { put(entry.after, `Redone: ${label}`); return undo; }; };
    entry.undo = undo;
    this.pushUndo(entry);
  }

  /**
   * Actions → Flip normals: the faces of the selected meshes (and everything inside them) turn inside out —
   * the triangle winding reverses and the normals point the other way, so a one-sided material shows the other
   * side (look into a closed box). A shape shared with objects outside the selection gets its own flipped copy;
   * otherwise it is flipped in place. One ⌘Z; ⌘S writes it into the file.
   */
  flipNormals(sel) {
    const inSel = new Set();
    for (const o of sel) o.traverse((x) => { if (x.isMesh && !x.userData.lookPart && !x.userData.measurePart && x.geometry?.attributes?.position) inSel.add(x); });
    if (!inSel.size) { this.toast('No meshes in the selection', 'warn'); return; }
    const users = new Map(); // geometry → every mesh in the open models using it
    for (const e of this.models.entries) e.inner.traverse((x) => { if (x.isMesh && x.geometry) { if (!users.has(x.geometry)) users.set(x.geometry, []); users.get(x.geometry).push(x); } });
    const inPlace = [], copies = []; // copies: { meshes, from, to }
    const geos = new Set([...inSel].map((m) => m.geometry));
    for (const g of geos) {
      const mine = [...inSel].filter((m) => m.geometry === g);
      if ((users.get(g) || []).some((m) => !inSel.has(m))) {
        const c = g.clone();
        flipGeometry(c);
        copies.push({ meshes: mine, from: g, to: c });
      } else { flipGeometry(g); inPlace.push(g); }
    }
    const apply = (k) => { for (const c of copies) for (const m of c.meshes) m.geometry = c[k]; };
    apply('to');
    const done = (msg) => { this.viewer.requestRender?.(); this.renderSelection(); if (msg) this.toast(msg, '', 1000); };
    const n = inSel.size;
    this.toast(`Normals flipped on ${n.toLocaleString()} object${n === 1 ? '' : 's'} — ⌘S saves it into the file`, '', 2200);
    const undo = () => { for (const g of inPlace) flipGeometry(g); apply('from'); done('Undone: flip normals'); return () => { for (const g of inPlace) flipGeometry(g); apply('to'); done('Redone: flip normals'); return undo; }; };
    this.pushUndo({ undo });
    done();
  }

  /** Actions → Replace texture…: an image file becomes the texture of the selected objects. */
  replaceTexture(sel) {
    sel = this.matTargets(sel);
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      let tex;
      try { tex = await new THREE.TextureLoader().loadAsync(URL.createObjectURL(file)); } catch { this.toast('Could not read that image', 'error', 3000); return; }
      tex.name = file.name;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.viewer.renderer.capabilities.getMaxAnisotropy();
      const made = new Map(), entries = new Set(), before = this.matState(sel);
      let n = 0;
      const swap = (m, e) => {
        if (!m || !('map' in m)) return m;
        if (made.has(m)) return made.get(m);
        const c = m.clone(), t = tex.clone();
        const old = m.map;
        // keep how the old texture sat on the model (glTF / USD textures are not flipped)
        t.flipY = old ? old.flipY : !/^(glb|gltf|usd[azc]?)$/.test(e.formats?.[0] || '');
        if (old) { t.wrapS = old.wrapS; t.wrapT = old.wrapT; t.repeat.copy(old.repeat); t.offset.copy(old.offset); t.rotation = old.rotation; t.center.copy(old.center); t.channel = old.channel; }
        else { t.wrapS = t.wrapT = THREE.RepeatWrapping; if (c.color) c.color.set(0xffffff); }
        t.needsUpdate = true;
        c.map = t; c.needsUpdate = true;
        made.set(m, c);
        return c;
      };
      for (const o of sel) o.traverse((x) => {
        if (!x.isMesh || x.userData.lookPart) return;
        const e = this.models.entryOf(x);
        if (!e) return;
        const base = x.userData.origMaterial ?? x.material;
        x.userData.origMaterial = Array.isArray(base) ? base.map((m) => swap(m, e)) : swap(base, e);
        if (!x.userData.look && !('look' in x.userData)) x.material = x.userData.origMaterial;
        entries.add(e); n++;
      });
      for (const e of entries) applyLooks(e);
      this.recordMaterial(sel, before, 'Replace texture');
      this.toast(`Texture ${file.name} on ${n} object${n === 1 ? '' : 's'} — ⌘S saves it into the file (not kept after a reload)`, '', 3500);
      this.renderSelection();
    };
    input.click();
  }

  setOrbit(on, frame = true) {
    if (!on) { this.viewer.setOrtho(false); this.orthoDir = this.orthoNext = null; } // walking: always perspective
    const cam = this.viewer.camera;
    const was = this.mode.orbit;
    this.mode.orbit = on;
    if (was && !on) this.enterWalkUI();
    if (!was && on) this.leaveWalkUI();
    this.orbit.enabled = on;
    this.input.orbitView = on;
    if (!on) this.setSpacePan(false);
    this.camAnim = null;
    if (on && !frame) {
      // keep the camera exactly where it is; orbit around what you are looking at
      this.input.exitLock();
      const dir = cam.getWorldDirection(new THREE.Vector3());
      const hit = this.pick(null);
      let d = hit ? hit.distance : 0;
      if (!(d > 0)) {
        const b = this.models.bounds();
        d = b.isEmpty() ? 5 : Math.max(2 * this.personScale, cam.position.distanceTo(b.getCenter(new THREE.Vector3())));
      }
      this.orbit.target.copy(cam.position).addScaledVector(dir, d);
      this.orbit.update();
    }
    else if (on) {
      this.input.exitLock();
      const b = this.models.bounds();
      const c = b.isEmpty() ? new THREE.Vector3() : b.getCenter(new THREE.Vector3());
      const r = b.isEmpty() ? 5 : b.getSize(new THREE.Vector3()).length() / 2;
      this.orbit.target.copy(c);
      // same framing at any field of view (narrow FOV = further away)
      const kf = Math.tan(THREE.MathUtils.degToRad(35)) / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      cam.position.copy(c).add(new THREE.Vector3(r * 0.9, r * 0.8, r * 1.3).multiplyScalar(kf));
      cam.far = Math.max(cam.far, r * kf * 8);
      cam.updateProjectionMatrix();
      cam.lookAt(c);
      this.orbit.update();
    } else {
      if (this.viewer.baseNear) { cam.near = this.viewer.baseNear; cam.updateProjectionMatrix(); }
      // continue from the camera position, flying, so you don't drop from the sky
      const dir = cam.getWorldDirection(new THREE.Vector3());
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
      this.player.place(cam.position.clone().setY(cam.position.y - this.eyeHeight));
      this.eyeY = null;
      this.mode.fly = true;
    }
    this.updateHud();
  }

  // ------------------------------------------------------------------ mesh edit
  /** Edit one mesh (double-click it in the layers): the bar holds only select · paint · simplify, the brushes
   *  work on this mesh only, and its wireframe shows over the texture. Esc / × finishes. */
  enterMeshEdit(mesh) {
    if (!mesh?.isMesh) return;
    if (this.meshEdit) this.exitMeshEdit(false);
    if (!this.mode.orbit) this.setMode('orbit');
    this.setTool(null);
    this.meshEdit = mesh;
    if (this.vsel) this.vsel.selType = null; // any: the first pick (a point, an edge or a face) decides
    const wire = this.meshEditWireFor(mesh.geometry);
    this.meshEditWire = wire;
    // typical edge length (sampled), for fading the wire when its triangles get small on screen
    {
      const g = mesh.geometry, P = g.attributes.position, I = g.index, n = I ? I.count / 3 : P.count / 3, lens = [];
      const va = new THREE.Vector3(), vb = new THREE.Vector3();
      for (let f = 0; f < n; f += Math.max(1, Math.floor(n / 3000))) {
        va.fromBufferAttribute(P, I ? I.getX(3 * f) : 3 * f); vb.fromBufferAttribute(P, I ? I.getX(3 * f + 1) : 3 * f + 1);
        lens.push(va.distanceTo(vb));
      }
      lens.sort((x, y) => x - y);
      wire.userData.edge = (lens[lens.length >> 1] || 0) * (mesh.matrixWorld.getMaxScaleOnAxis() || 1);
    }
    this.viewer.helpers.add(wire);
    this.syncMeshEdit();
    document.body.classList.add('mesh-edit');
    // phones: the panel sheets would cover the mesh — close them
    if ((this.sheets || document.body.classList.contains('land')) && (this.leftOpen || this.rightOpen)) queueMicrotask(() => { this.setLeft(false, false); this.setRight(false, null, false); });
    this.dimOthers(mesh, true);
    if (!this.tree.selection.includes(mesh) || this.tree.selection.length !== 1) this.tree.select(mesh);
    this.tree.refreshHighlight(true); // no selection box while editing
    this.setEditNormals(true); // the view stays as it is; the mesh shows its shape (normals) while editing
    const tris = mesh.geometry.index ? mesh.geometry.index.count / 3 : mesh.geometry.attributes.position.count / 3;
    this.toast(`Editing ${mesh.name || 'mesh'} · ${Math.round(tris).toLocaleString()} triangles — Select points (Shift+V), Paint (B), Simplify (Shift+B) · Esc finishes`, '', 3000);
    this.updateHud();
    this.updateToolbarState();
    this.renderSelection();
  }

  /** Mesh edit: the selected faces · edges · points (and their size and area) in the Selection panel, live. */
  updateEditInfo() {
    const el = document.getElementById('me-geo');
    const st = el && this.meshEdit ? this.vsel.stats() : null;
    if (el) {
      if (!st) el.innerHTML = '';
      else {
        const n = (k, w) => `${k.toLocaleString()} ${w}${k === 1 ? '' : 's'}`;
        const t = st.total, u = lenUnit(), A = st.area, au = u === 'mm' ? ['mm²', 1e6] : u === 'cm' ? ['cm²', 1e4] : ['m²', 1];
        el.innerHTML = `<div class="row"><label title="The whole mesh">Geometry</label><span class="val">${n(t.faces, 'face')} · ${n(t.edges, 'edge')} · ${n(t.points, 'point')}</span></div>
          <div class="row"><label title="Selected in mesh edit: whole faces (all corners), whole edges (both ends) and points">Selected</label><span class="val">${st.points ? `${n(st.faces, 'face')} · ${n(st.edges, 'edge')} · ${n(st.points, 'point')}` : 'nothing'}</span></div>
          ${st.size ? `<div class="row sub"><label title="The selected points' box in the scene: width × depth × height">Size</label><span class="val">${formatLen(st.size.x)} × ${formatLen(st.size.z)} × ${formatLen(st.size.y)}</span></div>` : ''}
          ${st.faces ? `<div class="row sub"><label title="The area of the selected faces">Area</label><span class="val">${(A * au[1]).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${au[0]}</span></div>` : ''}`;
      }
    }
    const h = document.querySelector('#design-selection .xf-hint-pts');
    if (h && st) h.textContent = `${st.points.toLocaleString()} point${st.points === 1 ? '' : 's'}: rotate and scale them with the gizmo`;
  }

  exitMeshEdit(update = true) {
    this.cancelDraw();
    this.vsel?.setHover(-1);
    if (!this.meshEdit) return;
    this.setEditNormals(false);
    this.meshEdit = null;
    this.vsel.syncBox();
    if (this.meshEditWire) { this.viewer.helpers.remove(this.meshEditWire); this.meshEditWire.material.dispose(); this.meshEditWire = null; }
    document.body.classList.remove('mesh-edit');
    this.dimOthers(null, false);
    this.tree.refreshHighlight(true);
    if (update) { this.setTool(null); this.updateToolbarState(); this.renderSelection(); }
  }

  /** Mesh edit shows the edited mesh with a normals material (its shape and facets read at a glance) — not while
   *  painting, which needs the texture. The material is only lent: saving writes the original (userData.dimOf). */
  setEditNormals(on) {
    const cur = this._editMat, m = this.meshEdit;
    if (on && m && !cur) {
      const orig = m.material;
      const shown = Array.isArray(orig) ? orig.map(editNormalsOf) : editNormalsOf(orig);
      m.material = shown;
      this._editMat = { mesh: m, orig, shown };
      this.syncEditXray();
    } else if (!on && cur) {
      if (cur.mesh.material === cur.shown) cur.mesh.material = cur.orig;
      for (const x of [cur.shown].flat()) x.dispose();
      this._editMat = null;
    }
  }

  /** Give a mesh a new own material (e.g. Flatten's patch adds a slot) wherever it lives now: under a look
   *  (origMaterial), lent out to mesh edit's normals view, or shown directly. */
  setBaseMaterial(mesh, mat) {
    const ud = mesh.userData, cur = this._editMat?.mesh === mesh ? this._editMat : null;
    const base = 'origMaterial' in ud ? ud.origMaterial : cur ? cur.orig : mesh.material;
    if ('origMaterial' in ud) ud.origMaterial = mat;
    if (cur && cur.orig === base) {
      const shows = mesh.material === cur.shown;
      for (const x of [cur.shown].flat()) x.dispose();
      cur.orig = mat;
      cur.shown = Array.isArray(mat) ? mat.map(editNormalsOf) : editNormalsOf(mat);
      this.syncEditXray();
      if (shows) mesh.material = cur.shown;
      else if (mesh.material === base) mesh.material = mat;
    } else if (mesh.material === base) mesh.material = mat;
  }

  /** Mesh edit's look: the normals view is see-through (what lies behind shows — selecting visible points or
   *  through walls alike), with a white wireframe and the selection in yellow on top. */
  syncEditXray() {
    const cur = this._editMat;
    if (!cur) return;
    const on = true;
    for (const m of [cur.shown].flat()) {
      if (m.transparent === on) continue;
      m.transparent = on; m.opacity = on ? 0.35 : 1; m.depthWrite = !on; m.needsUpdate = true;
    }
  }

  /** After a tool has been used once (a stroke, a selection, a dimension): back to Select (Settings → Tools). */
  toolDone() {
    if (!settings.toolOnce || !this.tool) return;
    const t = this.tool;
    setTimeout(() => { if (this.tool === t) this.setTool(null); }, 0); // after this press's own click handling
  }

  /** M / L / P: Select area in object mode (marquee, lasso, brush); in mesh edit the point tools. Again: Select. */
  oselKey(m) {
    if (this.meshEdit) { this.vselMode(m); return; }
    if (this.tool === 'osel' && settings.oselMode === m) { this.setTool(null); return; }
    if (!this.mode.orbit) this.setMode('orbit');
    setSetting('oselMode', m);
    if (this.tool === 'osel') this.osel.setMode(m); else this.setTool('osel');
    this.syncOselButton();
  }

  /** M / L / P in mesh edit (and the box's buttons): select points with a marquee, lasso or brush. */
  vselMode(m) {
    if (m !== settings.vselMode) this.vsel.cancelDrag(); // a half-drawn polyline goes
    setSetting('vselMode', m);
    if (this.tool !== 'vsel') this.setTool('vsel');
    else this.vsel.render();
    this.vsel.updateRing();
  }

  /** Mesh edit isolates without hiding: every other mesh and point cloud shows grey and see-through (a temporary
   *  copy of its material, sharing its textures); the originals come back on exit. */
  dimOthers(keep, on) {
    if (!on) {
      for (const [o, m] of this._dimmed || []) if (o.material !== undefined) o.material = m;
      for (const d of this._dimCache?.values() || []) d.dispose(); // the copies only (textures are shared, kept)
      this._dimmed = null; this._dimCache = null;
      return;
    }
    const cache = new Map();
    const dim = (m) => {
      if (!m) return m;
      let d = cache.get(m);
      if (d) return d;
      d = m.clone();
      d.transparent = true; d.depthWrite = false;
      d.opacity = (m.opacity ?? 1) * 0.3;
      if (!m.isPointsMaterial) {
        d.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>',
            '#include <dithering_fragment>\n  { float l = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114)); gl_FragColor.rgb = mix(vec3(l), vec3(0.62), 0.4); }');
        };
        d.customProgramCacheKey = () => `edit-dim|${m.customProgramCacheKey ? m.customProgramCacheKey() : ''}`;
      } else if (d.color) d.color.lerp(new THREE.Color(0x9aa0a8), 0.7);
      d.userData = { ...m.userData, editDim: true, dimOf: m };
      cache.set(m, d);
      return d;
    };
    this._dimmed = [];
    for (const e of this.models.entries) e.inner.traverse((o) => {
      if (o === keep || (!o.isMesh && !o.isPoints) || o.userData.measure || o.userData.measurePart) return;
      if (o.userData.lookPart && o.parent === keep) return; // the edited mesh's own look overlay
      this._dimmed.push([o, o.material]);
      o.material = Array.isArray(o.material) ? o.material.map(dim) : dim(o.material);
    });
    this._dimCache = cache;
  }

  /** The white wire over the edited mesh: its quads' edges (a parametric shape), else every triangle's. */
  meshEditWireFor(geom) {
    const q = quadEdges(geom);
    const wire = q ? new THREE.LineSegments(q, editWireMaterial(false)) : new THREE.Mesh(geom, editWireMaterial(true));
    wire.matrixAutoUpdate = false; wire.matrixWorldAutoUpdate = false;
    wire.raycast = () => {};
    wire.renderOrder = 2;
    return wire;
  }

  /** Every frame while editing: the wireframe follows the mesh (and the mode ends if the mesh is gone). */
  syncMeshEdit() {
    const m = this.meshEdit, w = this.meshEditWire;
    if (!m.parent || !this.models.entryOf(m)) { this.exitMeshEdit(); return; }
    m.updateWorldMatrix(true, false);
    w.matrixWorld.copy(m.matrixWorld);
    let vis = true;
    for (let p = m; p; p = p.parent) if (!p.visible) { vis = false; break; }
    w.visible = vis;
    const want = quadEdges(m.geometry) || m.geometry; // its quads (kept through edits), else its triangles
    if (w.geometry !== want) {
      if (!!w.isLineSegments === (want !== m.geometry)) w.geometry = want;
      else { // quads ↔ triangles: another kind of wire
        const nw = this.meshEditWireFor(m.geometry);
        nw.userData.edge = w.userData.edge;
        this.viewer.helpers.remove(w); w.material.dispose();
        this.viewer.helpers.add(nw);
        this.meshEditWire = nw;
        return this.syncMeshEdit();
      }
    }
    // fade the wire when its edges are only a few pixels long (from afar it would cover the texture)
    const cam = this.viewer.camera, el = this.viewer.renderer.domElement;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    const c = m.geometry.boundingSphere.center.clone().applyMatrix4(m.matrixWorld);
    const target = this.orbit.enabled ? this.orbit.target : c;
    const d = Math.max(1e-3, cam.position.distanceTo(target));
    const pxPerM = this.viewer.ortho ? el.clientHeight / Math.max(1e-6, (cam.top - cam.bottom) / cam.zoom) : el.clientHeight / (2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    const px = w.userData.edge * pxPerM;
    w.material.uniforms.opacity.value = THREE.MathUtils.clamp((px - 1.5) / 6, 0.1, 0.45); // white: a little lighter than the blue it was
    EDIT_FACING.value = (settings.editFacing ?? 70) / 100;
  }

  /** Mesh edit: turn a Modeling tool on (Extrude, Inset, Bevel, Weld); the one that is on again: back to Select. */
  meshOpTool(op) {
    if (!this.meshEdit) return;
    this.cancelDraw();
    if (this.tool === 'meshop' && settings.meshOp === op) { this.setTool(null); return; }
    setSetting('meshOp', op);
    this.setTool('meshop');
    const o = MESH_OPS.find((x) => x[0] === op);
    if (o) this.toast(`${o[1]}: ${o[4]}`, '', 2200);
  }

  /** A half-drawn Draw line / stroke goes (another tool, leaving mesh edit). */
  cancelDraw() { drawCancel(this); }

  get brushTool() { return this.tool === 'paint' || this.tool === 'simplify'; }

  setTool(t) {
    if (t) this.walkNoTool = false;
    this.cancelDraw?.();
    if (this.meshEdit && t === 'paint') { this.toast('Paint works outside mesh edit — finish editing first (Esc)', '', 1800); return; }
    if (this.meshEdit && t && t !== 'simplify' && t !== 'vsel' && t !== 'meshop') { this.toast('Finish editing the mesh first (Esc)', '', 1500); return; }
    if (t === 'vsel' && !this.meshEdit) { this.toast('Select points works in mesh edit — double-click a mesh (or select it and press Enter)', '', 2500); return; }
    this.tool = t;
    this.input.toolActive = !!t;
    this.measure.setActive(t === 'measure');
    this.painter.setActive(t === 'paint');
    this.simplifier.setActive(t === 'simplify');
    this.vsel.setActive(t === 'vsel');
    this.osel?.setActive(t === 'osel');
    if (this.meshEdit) this.setEditNormals(t !== 'paint'); // painting shows the real material
    this.updateHud();
    this.updateToolbarState();
  }

  bindInput() {
    const inp = this.input;
    inp.addEventListener('action', (e) => {
      const a = e.detail;
      if (!this.models.entries.length && !['help', 'escape', 'settings', 'tree', 'props', 'togglePanels'].includes(a)) return;
      switch (a) {
        case 'jump': this._jump = true; break;
        case 'toggleNoclip':
          this.mode.noclip = !this.mode.noclip;
          if (this.mode.noclip) this.mode.fly = true;
          this.toast(this.mode.noclip ? 'No-clip on: fly through walls' : 'No-clip off', '', 1500);
          this.updateHud(); break;
        case 'toggleGyro': this.toggleGyro(); break;
        case 'toggleOrbit': this.setOrbit(!this.mode.orbit, false); break;
        case 'modeOrbit': this.setTool(null); this.setMode('orbit'); break;
        case 'modeWalk': this.setTool(null); this.setMode('walk'); break;
        // A (fit) and Shift+A (isolate) only in select mode (Select tool, or the plain 3D view); while walking A strafes
        case 'fitKey':
          if (this.meshEdit && this.mode.orbit) this.fitEditSelection(); // mesh edit: the selected points (also with a tool on)
          else if (this.selectMode) this.fitView();
          break;
        case 'isolateKey': {
          if (!this.selectMode) break;
          const sel = this.tree.selection, iso = this.tree.isolated;
          const same = iso && iso.length === sel.length && sel.every((x) => iso.includes(x));
          if (iso && (!sel.length || same)) { this.tree.showAll(); this.toast('Showing everything', '', 1000); }
          else if (sel.length) {
            this.tree.isolate(sel);
            this.toast(`Isolated: ${sel.length > 1 ? `${sel.length} layers` : sel[0].name || 'object'} · Shift+A again to show all`, '', 1500);
          } else this.toast('Select an object to isolate it', '', 1500);
          break;
        }
        case 'expandLayers': this.tree.expandAll(); break;
        case 'walkTool1': case 'walkTool2': case 'walkTool3': case 'walkTool4': case 'walkTool5': case 'walkTool6': case 'walkTool7': case 'walkTool8': case 'walkTool9': {
          const btns = [...document.querySelectorAll('#walkbar .mini-bar[aria-label="Tools"] .icon-btn')], b = btns[+a.slice(-1) - 1];
          if (!b) break;
          if (b.classList.contains('on')) { this.walkNoTool = true; this.setTool(null); this.toast('No tool — just walking', '', 900); } // the same number again: off
          else if (b.dataset.id === 'walkPick') { this.walkNoTool = false; this.setTool(null); }
          else { this.walkNoTool = false; this.toolbarAction(b.dataset.id); }
          this.updateToolbarState();
          break;
        }
        case 'panelTab1': case 'panelTab2': case 'panelTab3': case 'panelTab7': case 'panelTab8': case 'panelTab9':
          this.panelTabKey(+a.slice(-1)); break;
        case 'respawn': this.respawn(); break;
        case 'tree': this.setLeft(!this.leftOpen); break;
        // M / L / P: select with a marquee / lasso / brush (objects; points in mesh edit) — while walking M measures
        case 'props': this.oselKey('brush'); break;
        case 'lassoKey': this.oselKey('lasso'); break;
        case 'oselMarquee': if (!this.meshEdit) this.setTool(this.tool === 'measure' ? null : 'measure'); break; // Shift+M: Measure
        case 'oselLasso': this.oselKey('poly'); break; // Shift+L: polyline lasso (objects, or points in mesh edit)
        case 'oselBrush': this.setRight(!this.rightOpen); break; // Shift+P: the right panel
        case 'gizmoSpaceKey': this.gizmo.setSpace(this.gizmo.space === 'local' ? 'world' : 'local'); break; // W: Global ↔ Local
        case 'selPoint': case 'selEdge': case 'selFace': this.vsel.setSelType({ selPoint: 'point', selEdge: 'edge', selFace: 'face' }[a], true); break;
        case 'extrude': extrude(this); break;
        case 'inset': extrude(this, 'inset'); break;
        case 'bevel': bevel(this); break;
        case 'gizmoPivotKey': this.gizmo.nextPivot(); break; // Shift+W: where the gizmo sits
        case 'xrayKey': if (this.meshEdit) this.vsel.setThrough(!settings.vselThrough); else if (this.tool === 'osel') this.osel.setThrough(!settings.oselThrough); break; // X: select through walls
        case 'togglePanels': { const any = this.leftOpen || this.rightOpen; this.setLeft(!any); this.setRight(!any); break; }
        case 'help': this.toggleRightTab('help'); break;
        case 'settings': this.toggleRightTab('settings'); break;
        case 'measure': if (!this.meshEdit && !this.mode.orbit) this.setTool(this.tool === 'measure' ? null : 'measure'); else this.oselKey('marquee'); break; // M: marquee (walking: measure)
        case 'grid': setSetting('grid', !settings.grid); break;
        case 'selectChild': {
          const o = this.tree.selected;
          if (!o) break;
          if (o.isMesh && this.tree.selection.length === 1 && !this.tree.childrenOf(o).length) { if (this.meshEdit !== o) this.enterMeshEdit(o); break; } // Enter on a mesh: edit it
          if (!this.tree.selectChild()) this.toast('No layers inside', '', 1000);
          break;
        }
        case 'selectParent': this.tree.selectParent(); break;
        case 'collapseLayers': this.tree.collapse(); break;
        case 'selectNextSibling': this.tree.selectSibling(1); break;
        case 'selectPrevSibling': this.tree.selectSibling(-1); break;
        case 'toggleSelVisible': {
          const sel = this.tree.selection;
          if (!sel.length) { this.toast('Select an object to hide or show it', '', 1500); break; }
          const show = !sel.every((x) => x.visible); // like Figma: mixed → show all, else hide all
          this.tree.setVisible(sel, show);
          this.toast(`${show ? 'Shown' : 'Hidden'}: ${sel.length > 1 ? `${sel.length} layers` : sel[0].name || 'object'}`, '', 1200);
          break;
        }
        case 'speedUp': this.changeSpeed(1); break;
        case 'speedDown': this.changeSpeed(-1); break;
        case 'paintTool': if (this.meshEdit) this.meshOpTool('bevel'); else this.setTool(this.tool === 'paint' ? null : 'paint'); break; // B: Bevel in mesh edit
        case 'extrudeTool': this.meshOpTool('extrude'); break;
        case 'insetTool': this.meshOpTool('inset'); break;
        case 'drawTool': this.meshOpTool('draw'); break;
        case 'sculptTool': this.meshOpTool('sculpt'); break;
        case 'simplifyTool': this.setTool(this.tool === 'simplify' ? null : 'simplify'); break;
        case 'vselTool': { // Shift+V: select points of the edited mesh (a selected mesh goes into mesh edit first)
          if (this.meshEdit) { this.setTool(this.tool === 'vsel' ? null : 'vsel'); break; }
          const o = this.tree.selected;
          if (o?.isMesh && this.tree.selection.length === 1 && !this.tree.childrenOf(o).length) { this.enterMeshEdit(o); this.setTool('vsel'); }
          else this.toast('Select points: double-click a mesh to edit it first', '', 2000);
          break;
        }
        case 'selectTool': this.setTool(null); if (!this.mode.orbit) this.toast('Select: click an object', '', 1200); break;
        // Backspace: undo the last measure point / line; otherwise go up a level in the isolated tree
        case 'backspace':
          if (this.meshEdit) { if (this.vsel.count) this.vsel.deletePoints(); else this.toast('Select points to delete them — M, L or P', '', 1500); break; } // points, never the layer
          if (this.tool === 'measure' && (this.measure.points.length || this.measure.recent.length)) this.measure.undo();
          else if (this.tree.selection.length) this.deleteSelected(); // like Figma: Backspace deletes the selection
          else if (this.tree.isolated) this.tree.isolateUp();
          break;
        case 'deleteKey': if (this.meshEdit) { if (this.vsel.count) this.vsel.deletePoints(); else this.toast('Select points to delete them — M, L or P', '', 1500); } else this.deleteSelected(); break;
        case 'save': this.saveModels(); break;
        case 'undo': this.undoDelete(); break;
        case 'redo': this.redo(); break;
        case 'findLayer': this.setLeft(true, 'layers'); this.tree.openSearch(true); break;
        case 'pickMaterial': { // I: pick a material in the view for the selection (again: cancel)
          const sel = this.tree.selection.length ? this.tree.selection : [this.tree.selected].filter(Boolean);
          let meshes = false;
          for (const o of sel) o.traverse((x) => { if (x.isMesh && !x.userData.lookPart) meshes = true; });
          if (this.matPick) this.setMatPick(false);
          else if (meshes) this.setMatPick(true);
          else this.toast('Select the objects to change first, then press I to pick a material', '', 2000);
          break;
        }
        case 'viewNext': this.cycleView(1); break;
        case 'viewPrev': this.cycleView(-1); break;
        case 'duplicate': if (!this.meshEdit) this.duplicateSelected(); break;
        case 'lockSel': this.toggleLockSelected(); break;
        case 'group': if (this.mode.orbit) this.groupSelected(); break;
        case 'rename': if (this.mode.orbit && !this.meshEdit) this.renameSelected(); break;
        case 'ungroup': if (this.mode.orbit) this.ungroupSelected(); break;
        case 'selectAllLayers':
          if (this.meshEdit) { this.vsel.syncMesh(); this.vsel.selectAll(); break; }
          if (this.mode.orbit) { const n = this.tree.selectAllSiblings(); if (n) { this.setLeft(true, 'layers'); this.toast(`${n} layers selected`, '', 900); } }
          break;
        case 'escape':
          if (!$('#more-menu').hidden) this.showMoreMenu(false);
          else if (this.pegman.armed) this.pegman.setArmed(false);
          else if (this.matPick) this.setMatPick(false);
          else if (this.meshEdit && this.vsel.count) this.vsel.clear();
          else if (this.meshEdit) this.exitMeshEdit();
          else if (this.tool) this.setTool(null);
          else if (!this.mode.orbit) this.setMode('orbit'); // Esc while walking/flying: back to Select
          else if (this.tree.selected && this.selectMode) this.tree.select(null);
          else if (this.narrow && (this.leftOpen || this.rightOpen)) { this.setLeft(false); this.setRight(false); }
          break;
      }
    });
    inp.addEventListener('pinch', (e) => { if (this.input.joyActive) return; if (!this.mode.orbit && this.models.entries.length) this.setPersonScale(this.personScale * e.detail); });
    inp.addEventListener('wheel', (e) => { if (!this.mode.orbit) this.changeSpeed(-e.detail); });
    inp.addEventListener('lock', () => this.updateHud());
    // Esc while the mouse is captured: the browser releases it (we never see the key) → back to Select
    // Mouse released (Esc) while walking: stay in walk mode so the walk bar can be used; click the view to look again, Esc again to exit
    inp.addEventListener('lockLost', () => {
      if (!this.mode.orbit && this.models.entries.length) { this.toast('Mouse released — click the view to look around · Esc to exit', '', 2200); this.updateHud(); }
    });
    inp.addEventListener('drag', () => {
      if (isTouch && !this.hintDismissed && this.models.entries.length) { this.hintDismissed = true; this.updateHud(); }
    });
    inp.addEventListener('spacePan', (e) => this.setSpacePan(e.detail && this.mode.orbit));
    // Drag cursors in the 3D view: hand while panning (Space or right drag), rotate while orbiting, zoom on middle drag
    // remember where the mouse is over the view (for the hover outline); forget it while dragging or outside
    const cv = this.viewer.renderer.domElement;
    cv.addEventListener('pointermove', (e) => { this._mouse = e.pointerType === 'mouse' && !e.buttons ? { x: e.clientX, y: e.clientY } : null; this._deep = e.metaKey || e.ctrlKey; });
    // ⌘/Ctrl held: the hover outline goes to the single object under the mouse (re-check at once on press / release)
    const mod = (e) => {
      if (!/^(Meta|Control|OS)/.test(e.key)) return;
      const deep = e.metaKey || e.ctrlKey;
      if (deep !== this._deep) { this._deep = deep; this.updateViewHover(); }
    };
    window.addEventListener('keydown', mod);
    window.addEventListener('keyup', mod);
    window.addEventListener('blur', () => { this._deep = false; });
    cv.addEventListener('pointerleave', () => { this._mouse = null; });
    // Panning is Space+drag (or right-drag) only. OrbitControls pans on Cmd/Ctrl/Shift+drag by itself and swaps
    // rotate/pan while a modifier is held — so for such a press the left button is set to "pan", which it turns into rotate.
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.spacePan || !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
      this.orbit.mouseButtons.LEFT = THREE.MOUSE.PAN;
      const back = () => { if (!this.spacePan) this.orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE; window.removeEventListener('pointerup', back, true); window.removeEventListener('pointercancel', back, true); };
      window.addEventListener('pointerup', back, true);
      window.addEventListener('pointercancel', back, true);
    }, true);
    this.viewer.renderer.domElement.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || !this.mode.orbit || (this.tool && !this.spacePan)) return;
      const pan = this.spacePan || e.button === 2;
      document.body.classList.add(pan ? 'panning' : e.button === 1 ? 'zooming' : 'rotating');
    });
    window.addEventListener('pointerup', () => document.body.classList.remove('panning', 'rotating', 'zooming'));
    // Touch: long-press an object in the 3D view = fit it to view (A). An object that is not selected yet is selected first.
    {
      let lp = null;
      const cancel = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
      cv.addEventListener('pointerdown', (e) => {
        cancel();
        if (e.pointerType === 'mouse' || !e.isPrimary || !this.mode.orbit || this.tool || this.pegman.armed || this.matPick) return;
        const at = { x: e.clientX, y: e.clientY };
        lp = { x: at.x, y: at.y, timer: setTimeout(() => {
          lp = null;
          const hit = this.pick(at, { select: true });
          if (!hit) return;
          const sel = this.tree.selection.length ? this.tree.selection : this.tree.selected ? [this.tree.selected] : [];
          const inSel = sel.some((o) => { for (let p = hit.object; p; p = p.parent) if (p === o) return true; return false; });
          if (!inSel) this.tree.select(this.tree.pickTarget(hit.object, false), true);
          this._longPressAt = performance.now(); // the tap that ends this press does not select again
          navigator.vibrate?.(10);
          this.fitView();
        }, 550) };
      });
      cv.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) cancel(); });
      for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, cancel);
    }
    inp.addEventListener('click', (e) => {
      const info = e.detail;
      if (this.spacePan) return; // Space held: the click belongs to panning, not selecting
      if (this.gizmo.tookClick || this.aligner?.tookClick) return; // a press on the gizmo: not a click on what is under it
      if (this.brushTool) return; // the brushes handle their own presses (src/paint.js, src/simplify.js)
      if (this.meshEdit) {
        if (this.tool === 'meshop' && (settings.meshOp === 'draw' || settings.meshOp === 'sculpt')) return; // Draw / Sculpt take their own presses
        // editing a mesh: the layer selection stays on it. A click with Select (after Flatten, a marquee…)
        // closes the point box: the points are let go and holes left unanswered are left as they are
        if ((!this.tool || this.tool === 'meshop') && !info.center) { // Select (and the Modeling tools): a click near a point takes it (Shift adds, Alt takes away)
          const h = this.vsel.elementAt(info.x, info.y); // a point, else an edge, else a face
          if (h) { this.vsel.clickElement(h, info.alt ? 'sub' : info.shift ? 'add' : 'set'); return; }
        }
        if ((!this.tool || this.tool === 'meshop') && !info.center && !info.shift && !info.alt) { // a double-click beside the mesh: finish editing
          const now = performance.now();
          if (now - (this._meBgAt || 0) < 400 && Math.hypot(info.x - this._meBgX, info.y - this._meBgY) < 8 && !this.vsel.faceAt(info.x, info.y)) { this._meBgAt = 0; this.exitMeshEdit(); return; }
          this._meBgAt = this.vsel.faceAt(info.x, info.y) ? 0 : now; this._meBgX = info.x; this._meBgY = info.y;
        }
        if ((!this.tool || this.tool === 'meshop') && this.vsel.shown && !info.shift && !info.alt) { this.vsel.setHoles(null); this.vsel.clear(); this.vsel.syncBox(); }
        return;
      }
      if (performance.now() - (this._longPressAt || 0) < 800) return; // the end of a long press (fit to view)
      if (this.pegman.armed) { this.pegman.dropAt(info.center ? null : info); return; }
      if (this.matPick) { // Pick material: take it from the object under the click (any depth)
        const hit = this.pick(info.center ? null : info);
        if (hit?.object?.isMesh) { this.applyPickedMaterial(hit.object); this.setMatPick(false); }
        return;
      }
      // in the plain 3D view a click selects (same as the Select tool)
      if (this.mode.orbit) {
        const tool = this.tool || 'pick';
        const hit = this.pick(info, { select: tool !== 'measure' });
        if (!hit) {
          // clicked on the background: deselect (measure also tells you nothing was hit)
          if (this.tree.selected && !info.shift && !info.meta) this.tree.select(null);
          if (tool === 'measure') this.toast('Nothing there', '', 1200);
          return;
        }
        if (tool === 'measure') this.measure.add(hit);
        else {
          this.setLeft(true, 'layers');
          // Like Figma: a click picks the group (folder) level, a double-click goes one level deeper,
          // Cmd/Ctrl+click picks the deepest object; Shift adds / removes
          const now = performance.now();
          const dbl = now - (this._pickAt || 0) < 400 && Math.hypot(info.x - this._pickX, info.y - this._pickY) < 8;
          this._pickAt = dbl ? 0 : now; this._pickX = info.x; this._pickY = info.y;
          // double-click on the mesh that is already selected (the deepest level): edit it
          if (dbl && !info.shift && hit.object.isMesh && this.tree.selected === hit.object && this.tree.selection.length === 1 && !this.tree.childrenOf(hit.object).length) { this.enterMeshEdit(hit.object); return; }
          const target = info.meta ? hit.object : this.tree.pickTarget(hit.object, dbl);
          if (info.shift) this.tree.toggle(target, true); else this.tree.select(target, true);
        }
        return;
      }
      // walking/flying: aim with the crosshair (mouse captured) or tap (touch); a click with a free mouse captures it again
      const aimed = info.center || info.type !== 'mouse';
      const noTool = !this.tool && this.walkNoTool; // no tool (the same number again): clicks only look around
      const hitW = this.pick(info.center ? null : info, { select: this.tool !== 'measure' && !noTool });
      if (aimed && hitW && noTool) return;
      if (aimed && hitW) {
        if (this.tool === 'measure') this.measure.add(hitW);
        else { this.setLeft(true, 'layers'); this.tree.select(hitW.object, true); } // selecting leaves walk mode
        return;
      }
      if (aimed && this.tool === 'measure') { this.toast('Nothing there', '', 1200); return; }
      const sky = !hitW;
      const now = performance.now();
      clearTimeout(this._lockTimer);
      if (sky && now - (this._skyClickAt || 0) < 400) { this._skyClickAt = 0; this.setMode('orbit'); return; }
      this._skyClickAt = sky ? now : 0;
      if (info.type === 'mouse' && info.button === 0 && this.models.entries.length && !info.center) {
        // on the sky, wait a moment in case it becomes a double-click
        if (sky) this._lockTimer = setTimeout(() => { if (!this.mode.orbit) inp.requestLock(); }, 400);
        else inp.requestLock();
      }
    });
    // Gyro on touch devices needs a user gesture on iOS: retry on first touch if it was enabled before.
    if (settings.gyro) {
      const tryGyro = () => this.input.enableGyro().then(() => this.updateHud()).catch(() => setSetting('gyro', false));
      window.addEventListener('pointerdown', tryGyro, { once: true });
    }
  }

  changeSpeed(dir) {
    this.speedMult = THREE.MathUtils.clamp(this.speedMult * (dir > 0 ? 1.25 : 0.8), 0.05, 200);
    this.updateHud();
  }

  /** ⇧⌘L / Actions → Lock: lock the selection (all locked already: unlock it). */
  toggleLockSelected() {
    const sel = this.tree.selection.filter((x) => !x.userData.measure);
    if (!sel.length) { this.toast('Select a layer to lock it', '', 1500); return; }
    this.tree.setLocked(sel, !sel.every((x) => x.userData.locked));
    this.renderDesign();
  }

  // ------------------------------------------------------------------ Layers structure: drag to reorder, group, ungroup
  /** A layer's place and transform (and what changes with it), for the undo of a structure change. */
  layerState(o) {
    return { parent: o.parent, index: o.parent ? o.parent.children.indexOf(o) : -1, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(),
      orig: origTransform.get(o), visible: o.visible, locked: !!o.userData.locked };
  }

  /** Put layers back to saved states: all taken out first, then put in by index, so the places come out exact. */
  applyLayerStates(states) {
    for (const [o] of states) o.parent?.remove(o);
    const back = [...states].filter(([, st]) => st.parent).sort((a, b) => a[1].index - b[1].index);
    for (const [o, st] of back) {
      st.parent.add(o);
      st.parent.children.splice(st.parent.children.indexOf(o), 1);
      st.parent.children.splice(Math.min(st.index, st.parent.children.length), 0, o);
    }
    for (const [o, st] of states) {
      o.position.copy(st.p); o.quaternion.copy(st.q); o.scale.copy(st.s);
      origTransform.set(o, st.orig);
      o.visible = st.visible;
      if (st.locked) o.userData.locked = true; else delete o.userData.locked;
      o.updateMatrixWorld(true);
    }
  }

  /** Path of a layer from its model's content ('' = the content itself), as the session replays it. */
  layerPath(e, o) {
    const path = [];
    for (let x = o; x && x !== e.inner; x = x.parent) path.unshift(x.parent.children.indexOf(x));
    return path.join('/');
  }

  /**
   * Change the layer tree of one model (drag in Layers, ⌘G, ⌘⇧G): fn gets { move, group, remove } and makes the
   * changes; each is logged for the session in order. Layers keep where they are in the world. One ⌘Z.
   */
  restructure(e, label, fn, { select, expand = [] } = {}) {
    if (this.meshEdit) this.exitMeshEdit();
    const len0 = e ? e.deleted.length : 0, before = new Map();
    let changed = 0;
    // before a parent's children change, all of them are remembered as they are (so ⌘Z puts back the exact order)
    const touchKids = (par) => { if (par) for (const c of par.children) if (!before.has(c)) before.set(c, this.layerState(c)); };
    const touch = (o) => { touchKids(o.parent); if (!before.has(o)) before.set(o, this.layerState(o)); };
    const insert = (par, o, i) => { par.add(o); par.children.splice(par.children.indexOf(o), 1); par.children.splice(Math.min(i, par.children.length), 0, o); };
    const api = {
      move: (o, par, i) => {
        if (!o.parent || o === par) return;
        for (let x = par; x; x = x.parent) if (x === o) return; // not into itself
        touch(o); touchKids(par);
        const from = e && this.layerPath(e, o), to = e && this.layerPath(e, par);
        const old = o.parent;
        old.updateWorldMatrix(true, false); par.updateWorldMatrix(true, false); o.updateWorldMatrix(true, false);
        const world = o.matrixWorld.clone(), inv = par.matrixWorld.clone().invert();
        const orig = origTransform.get(o);
        old.remove(o);
        insert(par, o, i);
        inv.clone().multiply(world).decompose(o.position, o.quaternion, o.scale);
        if (orig) { // Reset still puts it where the file had it
          const w = old.matrixWorld.clone().multiply(new THREE.Matrix4().compose(orig.p, orig.q, orig.s));
          const st = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
          inv.clone().multiply(w).decompose(st.p, st.q, st.s);
          origTransform.set(o, st);
        }
        o.updateMatrixWorld(true);
        if (e) e.deleted.push({ mv: from, to, i: par.children.indexOf(o), m: o.matrix.toArray().map((v) => +v.toFixed(7)) });
        changed++;
      },
      group: (par, i, name) => {
        touchKids(par);
        const g = new THREE.Group();
        g.name = name;
        if (!e) g.userData.folder = true; // a group of models (project level)
        before.set(g, { parent: null, index: -1, p: g.position.clone(), q: g.quaternion.clone(), s: g.scale.clone(), orig: null, visible: true, locked: false });
        insert(par, g, i);
        if (e) e.deleted.push({ grp: this.layerPath(e, par), i: par.children.indexOf(g), name });
        changed++;
        return g;
      },
      remove: (o) => { touch(o); if (e) e.deleted.push(this.layerPath(e, o)); o.parent.remove(o); changed++; },
      touch,
    };
    const sel0 = [...this.tree.selection], prim0 = this.tree.selected;
    fn(api);
    const ops = e ? e.deleted.slice(len0) : [];
    if (!changed) return false;
    const after = new Map([...before.keys()].map((o) => [o, this.layerState(o)]));
    if (typeof expand === 'function') expand = expand();
    const sel1 = select ? select() : sel0, prim1 = sel1.includes(prim0) ? prim0 : sel1[0] || null;
    const done = (states, sel, prim) => {
      if (states) this.applyLayerStates(states);
      for (const x of expand) for (let p = x; p && p !== this.viewer.content; p = p.parent) this.tree.expanded.add(p);
      for (const o of sel) for (let p = o.parent; p && p !== this.viewer.content; p = p.parent) this.tree.expanded.add(p);
      this._lockMemo = null;
      this.tree.setSelection(sel.filter((o) => o.parent), prim);
      this.scheduleColliderRebuild();
      this.updateSceneExtents?.();
      this.session.saveState();
      this.materialsPanel.invalidate();
      this.tree.render();
      this.renderDesign();
      this.gizmo?.sync?.();
    };
    done(null, sel1, prim1);
    const undo = () => {
      if (e) e.deleted.splice(len0, ops.length);
      done(before, sel0, prim0);
      this.toast(`Undone: ${label}`, '', 1000);
      return () => { if (e) e.deleted.push(...ops); done(after, sel1, prim1); this.toast(`Redone: ${label}`, '', 1000); return undo; };
    };
    this.pushUndo({ undo });
    return true;
  }

  /** Layers that can be moved, grouped or reordered (not whole models, not dimension lines), in their Layers order. */
  movableLayers(list) {
    const ok = list.filter((o) => !o.userData.entry && !o.userData.measure && !o.userData.measurePart && !o.userData.lookPart && this.models.entryOf(o) && o !== this.models.entryOf(o).inner);
    const clean = ok.filter((o) => !ok.some((p) => p !== o && p.getObjectById(o.id))); // a layer inside another one goes with it
    return this.treeOrder(clean);
  }

  /** Models and groups of models in the list (not one inside another listed group), in their Layers order. */
  topItems(list) {
    const ok = list.filter((o) => this.tree.isItem(o));
    return this.treeOrder(ok.filter((o) => !ok.some((p) => p !== o && p.getObjectById(o.id))));
  }

  /** Drag in Layers: models and groups of models into a group of models (null: the top level) before `before`. */
  moveTopItems(list, folder, before = null) {
    const objs = this.topItems(list);
    if (!objs.length) return false;
    const par = folder || this.viewer.content;
    if (objs.some((o) => o === par || o.getObjectById(par.id))) return false;
    while (before && objs.includes(before)) before = before.parent.children[before.parent.children.indexOf(before) + 1] || null;
    const at = before ? par.children.indexOf(before) : par.children.length;
    const run = par.children.slice(at - objs.length, at);
    if (objs.every((o) => o.parent === par) && run.length === objs.length && run.every((o, i) => o === objs[i])) return false;
    const label = objs.length > 1 ? `move ${objs.length} items` : `move ${this.tree.nameOf(objs[0])}`;
    return this.restructure(null, label, ({ move }) => {
      for (const o of objs) move(o, par, before ? par.children.indexOf(before) : par.children.length);
    }, { select: () => objs, expand: folder ? [folder] : [] });
  }

  /** Layers sorted as they are listed (depth first). */
  treeOrder(list) {
    const key = (o) => { const k = []; for (let x = o; x.parent; x = x.parent) k.unshift(x.parent.children.indexOf(x)); return k; };
    const keys = new Map(list.map((o) => [o, key(o)]));
    return [...list].sort((a, b) => {
      const ka = keys.get(a), kb = keys.get(b);
      for (let i = 0; i < Math.min(ka.length, kb.length); i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
      return ka.length - kb.length;
    });
  }

  /**
   * Drag in Layers: put the layers into `parent` (a layer, or a model's row = its top level) right before `before`
   * (null: at the end), in their listed order. They stay where they are in the world.
   */
  moveLayers(list, parent, before = null) {
    const objs = this.movableLayers(list);
    if (!objs.length) return false;
    const e = this.models.entryOf(objs[0]);
    if (objs.some((o) => this.models.entryOf(o) !== e)) { this.toast('Layers from different models can\'t be moved together', '', 1800); return false; }
    const par = parent.userData.entry ? parent.userData.entry.inner : parent;
    if (this.models.entryOf(par) !== e && par !== e.inner) { this.toast('Layers move only inside their own model', '', 1800); return false; }
    if (objs.some((o) => o === par || o.getObjectById(par.id))) return false;
    while (before && objs.includes(before)) before = before.parent.children[before.parent.children.indexOf(before) + 1] || null;
    // nothing to do: already there, in this order
    const at = before ? par.children.indexOf(before) : par.children.length;
    const run = par.children.slice(at - objs.length, at);
    if (objs.every((o) => o.parent === par) && run.length === objs.length && run.every((o, i) => o === objs[i])) return false;
    const label = objs.length > 1 ? `move ${objs.length} layers` : `move ${objs[0].name || 'layer'}`;
    return this.restructure(e, label, ({ move }) => {
      for (const o of objs) move(o, par, before ? par.children.indexOf(before) : par.children.length);
    }, { select: () => objs, expand: [par] });
  }

  /** ⌘G: put the selected layers into a new group, at the place of the first of them. */
  groupSelected() {
    if (this.meshEdit || !this.models.entries.length) return;
    const sel = this.tree.selection;
    if (!sel.length) { this.toast('Select layers to group them (⌘G)', '', 1500); return; }
    if (sel.some((o) => this.tree.isItem(o))) { // models and groups of models: a group of models at the top of Layers
      const items = this.topItems(sel);
      if (items.length !== sel.filter((o) => !sel.some((p) => p !== o && p.getObjectById(o.id))).length) { this.toast('Group whole models and their layers separately', '', 1800); return; }
      const par = items[0].parent, index = par.children.indexOf(items[0]);
      const name = this.uniqueName(par, 'Group');
      let g = null;
      this.restructure(null, 'group', ({ move, group }) => {
        g = group(par, index, name);
        for (const o of items) move(o, g, g.children.length);
      }, { select: () => [g], expand: () => [g] });
      this.toast(`${name}: ${items.length} item${items.length > 1 ? 's' : ''} grouped — ⇧⌘G ungroups`, '', 1400);
      return;
    }
    const objs = this.movableLayers(sel);
    if (!objs.length) { this.toast('Dimension lines can\'t be grouped', '', 1500); return; }
    const e = this.models.entryOf(objs[0]);
    if (objs.some((o) => this.models.entryOf(o) !== e)) { this.toast('Layers from different models can\'t be grouped', '', 1800); return; }
    const par = objs[0].parent, index = par.children.indexOf(objs[0]);
    const name = this.uniqueName(par, 'Group');
    let g = null;
    this.restructure(e, 'group', ({ move, group }) => {
      g = group(par, index, name);
      for (const o of objs) move(o, g, g.children.length);
    }, { select: () => [g], expand: () => [g] });
    this.toast(`${name}: ${objs.length} layer${objs.length > 1 ? 's' : ''} grouped — ⌘⇧G ungroups`, '', 1400);
  }

  /** base, or base 2, base 3… — not taken by another layer in parent. */
  uniqueName(par, base) {
    const taken = new Set(par.children.map((c) => c.userData.entry ? c.userData.entry.name : c.name));
    let name = base, n = 2;
    while (taken.has(name)) name = `${base} ${n++}`;
    return name;
  }

  /** Rename a layer, a model or a group of models (Layers: double-click the name, or ⌘R). One ⌘Z; kept with the session. */
  renameLayer(o, name) {
    const e = o.userData.folder ? null : this.models.entryOf(o);
    const old = o.userData.entry ? o.userData.entry.name : o.name;
    if (!name || name === old || o.userData.measure) { this.tree.render(); return; }
    const inner = e && !o.userData.entry && o !== e.inner;
    const op = inner ? { ren: this.layerPath(e, o), name } : null;
    const set = (v, withOp) => {
      if (o.userData.entry) { o.userData.entry.name = v; o.name = v; } else o.name = v;
      if (op) { if (withOp) e.deleted.push(op); else { const i = e.deleted.lastIndexOf(op); if (i >= 0) e.deleted.splice(i, 1); } }
      this.session.saveState();
      this.tree.render();
      this.renderDesign();
      this.updateHud?.();
    };
    set(name, true);
    this.toast(`Renamed to ${name}`, '', 1000);
    const undo = () => { set(old, false); this.toast('Undone: rename', '', 1000); return () => { set(name, true); this.toast('Redone: rename', '', 1000); return undo; }; };
    this.pushUndo({ undo });
  }

  /** ⌘R: rename the selected layer in Layers. */
  renameSelected() {
    const o = this.tree.selected;
    if (!o || o.userData.measure) { this.toast('Select a layer to rename it (⌘R)', '', 1500); return; }
    this.setLeft(true, 'layers');
    this.tree.rename(o);
  }

  /** The top of Layers for the session: models (by source) and groups of models with their name, place and state. */
  projectTree() {
    const item = (o) => o.userData.folder
      ? { folder: o.name, m: o.matrix.toArray().map((v) => +v.toFixed(7)), v: o.visible, l: !!o.userData.locked, items: o.children.filter((c) => this.tree.isItem(c)).map(item).filter(Boolean) }
      : o.userData.entry?.source?.id ? { src: o.userData.entry.source.id } : null;
    return this.viewer.content.children.filter((c) => this.tree.isItem(c)).map(item).filter(Boolean); // models themselves, also ungrouped ones
  }

  /** Rebuild the groups of models (and the order of the top level) saved by projectTree. */
  applyProjectTree(list) {
    if (!Array.isArray(list) || !list.length) return;
    const bySrc = new Map(this.models.entries.filter((e) => e.source?.id).map((e) => [e.source.id, e]));
    const put = (items, par) => {
      for (const it of items || []) {
        if (it?.folder != null) {
          const g = new THREE.Group();
          g.name = it.folder; g.userData.folder = true;
          if (it.m) { g.matrix.fromArray(it.m); g.matrix.decompose(g.position, g.quaternion, g.scale); }
          g.visible = it.v !== false;
          if (it.l) g.userData.locked = true;
          par.add(g);
          put(it.items, g);
          if (!g.children.length) par.remove(g);
        } else if (it?.src && bySrc.has(it.src)) {
          const w = bySrc.get(it.src).wrapper;
          w.parent?.remove(w);
          par.add(w);
        }
      }
    };
    const content = this.viewer.content;
    const rest = this.viewer.content.children.filter((c) => this.tree.isItem(c)).filter((o) => !list.some((it) => it?.src && it.src === o.userData.entry?.source?.id));
    put(list, content);
    for (const o of rest) if (o.parent === content) { content.remove(o); content.add(o); } // models not in the list stay last
    content.updateMatrixWorld(true);
    this._lockMemo = null;
    this.tree.render();
    this.scheduleColliderRebuild();
  }

  /**
   * ⇧⌘G on a model's row: the row goes, its layers stand at the top of Layers (or of its group of models). The model
   * stays a model (Model section, saving, units). ⌘Z brings the row back; kept with the session.
   */
  ungroupModels(list) {
    const set = (flat) => {
      for (const e of list) e.flat = flat;
      const sel = flat ? list.flatMap((e) => this.tree.childrenOf(e.wrapper)) : list.map((e) => e.wrapper);
      this.tree.setSelection(sel, sel[0] || null);
      this.session.saveState();
      this.tree.render();
      this.renderDesign();
    };
    set(true);
    this.toast(`Ungrouped: ${list.length > 1 ? `${list.length} models` : list[0].name} — its layers are at the top of Layers`, '', 1600);
    const undo = () => { set(false); this.toast('Undone: ungroup', '', 1000); return () => { set(true); this.toast('Redone: ungroup', '', 1000); return undo; }; };
    this.pushUndo({ undo });
  }

  /** Can this layer be ungrouped (a plain group or folder with layers in it, not an object that only holds parts)? */
  canUngroup(o) {
    if (o.userData.folder) return this.tree.childrenOf(o).length > 0; // a group of models
    if (o.userData.entry) return !o.userData.entry.flat && this.tree.childrenOf(o).length > 0; // a model: its layers go to the top of Layers
    return !o.userData.entry && !o.userData.measure && !o.isMesh && !o.isPoints && !o.isLine && !o.isLight && !o.isCamera && !o.isBone
      && !!this.models.entryOf(o) && o !== this.models.entryOf(o).inner && this.tree.childrenOf(o).some((c) => !c.userData.measure);
  }

  /** ⌘⇧G: take the layers out of the selected groups (at the group's place) and remove the empty groups. */
  ungroupSelected() {
    if (this.meshEdit) return;
    const models = this.tree.selection.filter((o) => o.userData.entry && this.canUngroup(o));
    if (models.length) { this.ungroupModels(models.map((o) => o.userData.entry)); return; }
    const groups = this.treeOrder(this.tree.selection.filter((o) => this.canUngroup(o)));
    if (!groups.length) { this.toast(this.tree.selection.length ? 'Select a group to ungroup it (⌘⇧G)' : 'Select a group to ungroup it (⌘⇧G)', '', 1500); return; }
    const byEntry = new Map(); // groups of models: key null
    for (const g of groups) { const e = g.userData.folder ? null : this.models.entryOf(g); if (!byEntry.has(e)) byEntry.set(e, []); byEntry.get(e).push(g); }
    if (byEntry.size > 1) { this.toast('Ungroup in one model at a time', '', 1500); return; }
    const [[e, list]] = byEntry;
    const freed = [];
    this.restructure(e, 'ungroup', ({ move, remove, touch }) => {
      for (const g of list) {
        if (!g.parent) continue;
        const par = g.parent;
        const kids = g.userData.folder ? this.tree.childrenOf(g) : this.tree.childrenOf(g).filter((c) => !c.userData.measure);
        let i = par.children.indexOf(g);
        for (const k of kids) {
          touch(k);
          if (!g.visible) k.visible = false; // what the group hid stays hidden
          if (g.userData.locked) k.userData.locked = true; // and locked
          move(k, par, i++);
          freed.push(k);
        }
        if (!this.tree.childrenOf(g).length && !g.children.some((c) => c.userData.measure)) remove(g); // (a group that also holds dimension lines stays)
      }
    }, { select: () => freed });
    this.toast(`Ungrouped: ${freed.length} layer${freed.length === 1 ? '' : 's'}`, '', 1200);
  }

  /** Any layer locked (Layers → lock)? Remembered briefly, since area selection casts many rays. */
  hasLocks() {
    const now = performance.now();
    if (this._lockMemo && now - this._lockMemo.t < 250) return this._lockMemo.v;
    let v = false;
    for (const e of this.models.entries) e.wrapper.traverse((o) => { if (o.userData.locked) v = true; });
    this._lockMemo = { t: now, v };
    return v;
  }

  /**
   * Raycast at screen position {x, y} or the screen centre (null). { select: true }: for selecting — locked layers
   * are passed through (what is behind them is hit).
   */
  pick(pos, opts = {}) {
    const skipLocked = opts.select && this.hasLocks();
    const cam = this.viewer.camera;
    const el = this.viewer.renderer.domElement;
    const r = el.getBoundingClientRect();
    const ndc = pos ? new THREE.Vector2(((pos.x - r.left) / r.width) * 2 - 1, -((pos.y - r.top) / r.height) * 2 + 1) : new THREE.Vector2(this.viewer.centerNdcX || 0, 0);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    if (this.viewer.ortho) { // flat projection: parallel rays from the pixel, along the view
      rc.ray.origin.set(ndc.x, ndc.y, -1).unproject(cam);
      rc.ray.direction.set(0, 0, -1).transformDirection(cam.matrixWorld);
    }
    let best = null;
    if (this.collider) {
      const bt = this.collider.geometry.boundsTree;
      const hits = skipLocked ? bt.raycast(rc.ray, THREE.DoubleSide).sort((a, b) => a.distance - b.distance) : [bt.raycastFirst(rc.ray, THREE.DoubleSide)];
      for (const hit of hits) {
        if (!hit) continue;
        const obj = objectForFace(this.collider, hit.faceIndex);
        if (obj && skipLocked && isLocked(obj)) continue;
        if (obj) best = { point: hit.point.clone(), object: obj, distance: hit.distance, normal: hit.face?.normal?.clone() };
        break;
      }
    }
    // points
    const clouds = [];
    for (const e of this.models.entries) for (const p of e.pointClouds) if (isVisible(p) && !(skipLocked && isLocked(p))) clouds.push(p);
    for (const p of clouds) {
      rc.params.Points.threshold = Math.max(p.material.size * 1.5, 0.01) / this.models.scaleOf(this.models.entryOf(p));
      const hits = rc.intersectObject(p, false);
      // closest to ray, then nearest
      if (hits.length) {
        hits.sort((a, b) => a.distanceToRay - b.distanceToRay || a.distance - b.distance);
        const h = hits[0];
        if (!best || h.distance < best.distance) best = { point: h.point.clone(), object: p, distance: h.distance };
      }
    }
    return best;
  }

  update(dt) {
    if (this.painter?.active && this.painter.cloning) this.painter.updateSource(); // the clone source follows the view
    if (this.meshEdit) this.syncMeshEdit();
    if (this.vsel?.points.visible || this.vsel?.holeLines.visible) this.vsel.update();
    // walking: hold Space (or the Jump button) → fly while it is held, rising (let go: walk again, falling to the ground)
    if (!this.mode.orbit && this.models.entries.length) {
      const held = this.input.keys.has('Space') || this.input.touchHeld.jump;
      if (held && !this.mode.fly) {
        this._spaceT = (this._spaceT || 0) + dt;
        if (this._spaceT >= 0.4) { this.mode.fly = true; this._tempFly = true; this.toast(`Flying while you hold ${isTouch ? 'Jump' : 'Space'} — let go to walk`, '', 1500); this.updateHud(); }
      } else if (!held) {
        this._spaceT = 0;
        if (this._tempFly) { this._tempFly = false; this.mode.fly = false; this.toast('Walking', '', 900); this.updateHud(); }
      }
    } else { this._spaceT = 0; this._tempFly = false; }
    this.models.update(dt);
    if (settings.showFps) $('#fps').textContent = `${this.viewer.fps} fps`;
    this.measure.update();
    // hover outline in the view: under the mouse (3D view) or under the crosshair (walking), 10× a second
    this._hoverT = (this._hoverT || 0) + dt;
    if (this._hoverT > 0.1) { this._hoverT = 0; this.updateViewHover(); }
    const cam = this.viewer.camera;
    const fa = this.fovAnim;
    if (fa) {
      fa.k = Math.min(1, fa.k + dt / fa.duration);
      cam.fov = fa.f0 + (fa.f1 - fa.f0) * (1 - Math.pow(1 - fa.k, 3));
      cam.updateProjectionMatrix();
      if (fa.k >= 1 || this.mode.orbit) this.fovAnim = null;
    }
    if (this.mode.orbit) {
      const a = this.camAnim;
      if (a) {
        a.k = Math.min(1, a.k + dt / a.duration);
        const e = 1 - Math.pow(1 - a.k, 3);
        cam.position.lerpVectors(a.p0, a.p1, e);
        this.orbit.target.lerpVectors(a.t0, a.t1, e);
        if (a.k >= 1) {
          this.camAnim = null;
          if (this.orthoNext) { this.orthoDir = this.orthoNext; this.viewer.setOrtho(true, this.orbit.target); }
        }
      }
      if (a && !this.orthoNext && this.viewer.ortho) this.viewer.setOrtho(false); // another camera move
      if (!a) this.orthoNext = null;
      // orthographic while looking along the side view (zoom and pan keep it); turning away = perspective again
      if (this.viewer.ortho && !this.camAnim && this.orthoDir) {
        const dir = cam.position.clone().sub(this.orbit.target).normalize();
        if (dir.dot(this.orthoDir) < 0.99999) { this.viewer.setOrtho(false); this.orthoDir = null; }
      }
      this.moveVel?.set(0, 0, 0);
      this.orbit.update(); this.input.consumeLook(); return;
    }

    // ---- look
    const look = this.input.consumeLook();
    const sens = 0.0022 * settings.mouseSens;
    const inv = settings.invertY ? -1 : 1;
    // arrow keys turn the view at a steady rate (rad/s)
    const arrows = this.input.arrowLook();
    const turn = 2.0 * settings.mouseSens * dt;
    // look stick (landscape phones): turn rate grows with the push (squared, so small pushes are precise)
    const ls = this.input.lookJoy;
    if (ls && (ls.x || ls.y) && turn > 0) {
      const k = 2.4 * (settings.touchSens ?? 1) * dt / turn;
      arrows.x += Math.sign(ls.x) * ls.x * ls.x * k;
      arrows.y += Math.sign(ls.y) * ls.y * ls.y * k * (settings.invertY ? -1 : 1) / 0.75 * 0.6;
    }
    const gyro = this.input.gyro;
    if (gyro.active && gyro.has) {
      this.gyroYaw -= look.dx * sens + arrows.x * turn;
      const q = this.input.gyroQuaternion(new THREE.Quaternion());
      cam.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.gyroYaw)).multiply(q);
      const dir = cam.getWorldDirection(new THREE.Vector3());
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    } else {
      this.yaw -= look.dx * sens + arrows.x * turn;
      this.pitch -= look.dy * sens * inv - arrows.y * turn * 0.75;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    }

    // ---- move
    if (!this.models.entries.length) { this._jump = false; return; }
    const intent = this.input.moveIntent();
    const flying = this.mode.fly || this.mode.noclip;
    let speed = (flying ? settings.flySpeed : settings.walkSpeed) * this.speedMult * this.personScale;
    // crouch (hold C while walking): a lower eye and a shorter body for tight spaces; stand up only where there is room
    const s = this.personScale, p = this.player;
    const standH = Math.max(1.8, settings.eyeHeight + 0.1) * s;
    const crouchEye = Math.min(settings.crouchEye ?? 0.8, settings.eyeHeight);
    const crouchH = Math.max(p.radius * 2 + 0.05 * s, (crouchEye + 0.15) * s);
    if (!flying && intent.crouch) this.crouched = true;
    else if (this.crouched) {
      if (flying || !settings.collisions || !this.collider) this.crouched = false;
      else if (p.isClear(this.collider, p.feet, crouchH - p.radius, standH)) this.crouched = false; // room above the head to stand
    }
    p.height = this.crouched ? crouchH : standH;
    this.crouchK = (this.crouchK || 0) + ((this.crouched ? 1 : 0) - (this.crouchK || 0)) * (1 - Math.exp(-dt * 14));
    if (this.crouched) speed *= 0.5;
    else if (intent.sprint) speed *= settings.sprintMult;
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const move = new THREE.Vector3();
    if (flying) {
      const lookDir = new THREE.Vector3(fwd.x * Math.cos(this.pitch), Math.sin(this.pitch), fwd.z * Math.cos(this.pitch));
      move.addScaledVector(lookDir, intent.y).addScaledVector(right, intent.x);
      move.y += intent.z;
    } else {
      move.addScaledVector(fwd, intent.y).addScaledVector(right, intent.x);
    }
    if (move.lengthSq() > 1) move.normalize();
    move.multiplyScalar(speed);
    if (settings.smoothMove) {
      // ease toward the wanted velocity: quick to start, a little softer to stop
      const v = this.moveVel || (this.moveVel = new THREE.Vector3());
      const k = move.lengthSq() > 0 ? 10 : 6;
      v.lerp(move, 1 - Math.exp(-k * dt));
      if (move.lengthSq() === 0 && v.lengthSq() < 1e-4 * speed * speed) v.set(0, 0, 0);
      move.copy(v);
    } else this.moveVel?.set(0, 0, 0);
    move.multiplyScalar(dt);
    if (isTouch && !this.hintDismissed && move.lengthSq() > 0) { this.hintDismissed = true; this.updateHud(); }

    let collider = settings.collisions ? this.collider : null;
    let groundY = this.walkGroundY();
    // hold C standing still (walking, on the ground) → drop through the floor to the one below
    const still = !intent.x && !intent.y;
    if (!flying && intent.crouch && still && this.player.onGround && !this._drop && !this._dropWait) {
      this._cHoldT = (this._cHoldT || 0) + dt;
      if (this._cHoldT >= 1) { this._cHoldT = 0; this._dropWait = true; this.startDrop(); }
    } else this._cHoldT = 0;
    if (!intent.crouch) this._dropWait = false; // let go of C before the next drop
    if (this._drop) {
      if (flying) this._drop = null;
      else { collider = null; groundY = this._drop.y; move.set(0, 0, 0); this._jump = false; }
    }
    // sub-step so fast movement doesn't tunnel through thin walls
    const steps = Math.min(12, Math.max(2, Math.ceil(move.length() / (this.player.radius * 0.5))));
    const sub = move.clone().divideScalar(steps);
    const jump = this._jump && !flying && !this.crouched; this._jump = false;
    for (let i = 0; i < steps; i++) {
      this.player.step(dt / steps, sub, {
        collider, fly: flying, noclip: this.mode.noclip || (flying && intent.sprint), groundY, // flying + Shift: through walls
        jump: jump && i === 0, jumpHeight: settings.jumpHeight * this.personScale,
      });
    }
    if (this._drop && this.player.onGround) this._drop = null; // landed on the floor below
    // fell out of the world?
    if (this.groundY != null && this.player.feet.y < this.groundY - 200) { this.toast('Fell out of the world — respawning'); this.respawn(); }

    // smooth the eye over steps
    const eye = this.eyeHeight + (crouchEye * s - this.eyeHeight) * this.crouchK; // eases down / up
    const targetEye = this.player.feet.y + eye;
    if (this.eyeY == null || flying || Math.abs(targetEye - this.eyeY) > 0.6) this.eyeY = targetEye;
    else this.eyeY += (targetEye - this.eyeY) * (1 - Math.exp(-dt * 18));
    cam.position.set(this.player.feet.x, this.eyeY, this.player.feet.z);
  }
}

function hasFiles(e) { return [...(e.dataTransfer?.types || [])].includes('Files'); }
function isVisible(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }

console.info(`FreeDee v${VERSION}`);
document.getElementById('version-tag').textContent = `v${VERSION}`;
window.app = new App();

/**
 * Split dropped files into models: each zip and each top folder on its own; loose model files each on their
 * own too, with the loose files that aren't models (textures, .bin, .mtl…) going along with every one of them.
 */
function groupFiles(files) {
  const zips = [], folders = new Map(), loose = [];
  for (const f of files) {
    const parts = f.path.split('/');
    if (parts.length > 1) { const k = parts[0]; if (!folders.has(k)) folders.set(k, []); folders.get(k).push(f); }
    else if (/\.zip$/i.test(f.path)) zips.push(f);
    else loose.push(f);
  }
  const groups = [];
  const isModel = (f) => MODEL_EXTS.includes(f.path.split('.').pop().toLowerCase());
  let models = loose.filter(isModel);
  // a readme or table beside a real model isn't a point cloud of its own
  if (models.some((f) => !/\.(txt|csv)$/i.test(f.path))) models = models.filter((f) => !/\.(txt|csv)$/i.test(f.path));
  const rest = loose.filter((f) => !models.includes(f));
  const isImage = (f) => IMAGE_EXTS.includes(f.path.split('.').pop().toLowerCase());
  if (!models.length && loose.length && loose.every(isImage)) for (const m of loose) groups.push({ name: m.path, files: [m] }); // images alone: a plate each
  else if (models.length > 1) for (const m of models) groups.push({ name: m.path, files: [m, ...rest] });
  else if (loose.length) groups.push({ name: models[0]?.path || loose[0].path, files: loose });
  for (const z of zips) groups.push({ name: z.path, files: [z] });
  for (const [k, fs] of folders) groups.push({ name: k, files: fs });
  return groups.length ? groups : [{ name: files[0]?.path, files }];
}
function basename(u) { try { return decodeURIComponent(new URL(u).pathname.split('/').pop()) || u; } catch { return u; } }

/** Turn a shape's faces inside out: reverse each triangle's winding and point the normals the other way. */
function flipGeometry(g) {
  flipQuads(g);
  const idx = g.index;
  if (idx) {
    const a = idx.array;
    for (let i = 0; i + 2 < idx.count; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    idx.needsUpdate = true;
  } else { // no index: swap the 2nd and 3rd corner of each triangle in every attribute
    const swap = (attr) => {
      if (!attr || attr.isInterleavedBufferAttribute) return;
      const s = attr.itemSize, a = attr.array;
      for (let v = 0; v + 2 < attr.count; v += 3) for (let k = 0; k < s; k++) { const p = (v + 1) * s + k, q = (v + 2) * s + k, t = a[p]; a[p] = a[q]; a[q] = t; }
      attr.needsUpdate = true;
    };
    for (const k of Object.keys(g.attributes)) swap(g.attributes[k]);
    for (const list of Object.values(g.morphAttributes || {})) for (const attr of list) swap(attr);
  }
  const neg = (attr) => {
    if (!attr) return;
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, -attr.getX(i), -attr.getY(i), -attr.getZ(i));
    attr.needsUpdate = true;
  };
  neg(g.attributes.normal);
  for (const attr of g.morphAttributes?.normal || []) neg(attr);
}
