// One small gizmo for the selected layers, at the centre of the selection and always the same size on
// screen: arrows move along an axis, the plates inside the arcs move in a plane, the dot moves in the
// screen's plane, the grey plates on the axes scale along them, the grey cubes where the arcs meet scale all three in
// proportion, the arcs (and their triangles) rotate. It opens towards the camera
// (the octant you look into), in world (Global) or the layer's own (Local) axes. The Transform section of the right panel shows and edits the same values.
// Every change is one undo step (⌘Z / ⌘⇧Z).
import { icon } from './icons.js';
import * as THREE from 'three';
import { viewClip } from './primhandles.js';
import { mirrorMove } from './meshsym.js';
import { settings, setSetting } from './settings.js';
import { objectForFace } from './physics.js';
import { formatLen, lenUnit, LEN_UNITS } from './scale.js';
import { pointDirs, islands, extrude } from './meshops.js';
import { withMirrors } from './objsym.js';
import { placeFaces, placeOnFace } from './faceplace.js';
import { snapTarget, weldOnto } from './pointweld.js';
import { openGizmoMenu, closeGizmoMenu } from './gizmomenu.js';
import { applyCustom, followCustom, startPivotEdit, pivotDragMove, endPivotEdit } from './pivotedit.js';

const DEG = 180 / Math.PI;
/** Where the gizmo can sit (Pivot in the panel, Shift+W steps through them in this order). */
const PIVOTS = [['center', 'Centre of the box'], ['bottom', 'Bottom centre (floor)'], ['top', 'Top centre'],
  ['left', 'Left (−X)'], ['right', 'Right (+X)'], ['front', 'Front (+Y)'], ['back', 'Back (−Y)'],
  ['origin', 'Layer origin (its 0, 0, 0)'], ['world', 'Scene origin (0, 0, 0)']];
const PIVOT_LINES = ['left', 'right', 'front', 'back', 'bottom', 'top'].map((s) => ['center', s]); // (Set pivot…: spokes from the middle — opposite ones make lines through it)
const PREC = { pos: 2, rot: 1, scale: 3 }; // decimals shown: centimetres, tenths of a degree
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _w = new THREE.Matrix4();

const snap = (o) => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
const put = (o, st) => { o.position.copy(st.p); o.quaternion.copy(st.q); o.scale.copy(st.s); o.updateMatrixWorld(true); };
/** Each moved layer's transform from the file (before the first move), for Reset. */
const ORIG = new WeakMap();
const origOf = (o) => ORIG.get(o) || snap(o);
const same = (a, b) => a.p.equals(b.p) && a.q.equals(b.q) && a.s.equals(b.s);
/** A number for a field: no -0, at most 4 decimals, no trailing zeros. */
const num = (v, d = 3) => { const r = +v.toFixed(d); return Object.is(r, -0) ? 0 : r; };

// ------------------------------------------------------------------ the gizmo's look (1 unit = gizmoSize px)
const AX = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const COL = [0xff4d6a, 0x4da3ff, 0x5fd46a];      // shown as X red, Z (up) blue, Y (depth) green
const GREY = 0xd5d9de, EDGE = 0x5d646e, HOT = 0xffd84d; // handles, their outline, hovered / dragged
const LINE = 0.009;                               // line radius (about 2 px wide)
const ARC_R = 0.76, CUBE_AT = 0.5, PLATE_AT = 0.6, TRI_AT = 0.86, TIP = 1.09; // (on each axis: plate · cube · cone's middle evenly apart, 0.26)
// which handle wins where pickers overlap (first = strongest)
const PRIORITY = ['free', 'scale', 'scale2', 'plane', 'move', 'rotate'];

const mat = (color, lit = false) => {
  const m = lit ? new THREE.MeshLambertMaterial({ color, emissive: 0x3a3f46 }) : new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  Object.assign(m, { depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false });
  return m;
};
const HS = 0.08; // the handles' common size (a scale plate's / square's side, a triangle about as big, a cube a little less)
const PICK = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
const upTo = (dir) => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

/** A quarter circle from axis i to axis j (in the positive octant). */
class QuarterArc extends THREE.Curve {
  constructor(i, j, r, t0 = 0, t1 = 1) { super(); Object.assign(this, { i, j, r, t0, t1 }); }
  getPoint(t, out = new THREE.Vector3()) {
    const a = (this.t0 + (this.t1 - this.t0) * t) * Math.PI / 2;
    return out.copy(AX[this.i]).multiplyScalar(Math.cos(a) * this.r).addScaledVector(AX[this.j], Math.sin(a) * this.r);
  }
}

/** A flat polygon (points in gizmo space) with a thin outline. */
function plate(pts, color, edge = EDGE, cols = null) {
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  g.setIndex(pts.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  // cols: a colour per corner (a gradient between two axes' colours); the material's own colour white, so hover can
  // switch them off and show its yellow (see setHover)
  // cols: [colour a, colour b, t per corner (0: a … 1: b)] — a sharp split in the middle, not an even fade
  if (cols) g.setAttribute('gt', new THREE.Float32BufferAttribute(cols[2], 1));
  const m = new THREE.Mesh(g, mat(cols ? 0xffffff : color));
  if (cols) {
    const u = { ga: { value: new THREE.Color(cols[0]) }, gb: { value: new THREE.Color(cols[1]) }, gOn: { value: 1 } };
    Object.assign(m.material.userData, { grad: u });
    m.material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader.replace('void main() {', 'attribute float gt;\nvarying float vGt;\nvoid main() {\n  vGt = gt;');
      sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 ga;\nuniform vec3 gb;\nuniform float gOn;\nvarying float vGt;\nvoid main() {')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( mix( diffuse, mix( ga, gb, smoothstep( 0.4, 0.6, vGt ) ), gOn ), opacity );');
    };
    m.material.customProgramCacheKey = () => 'gizmo-grad';
  }
  const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: edge, depthTest: false, depthWrite: false, transparent: true, fog: false }));
  m.add(line);
  return m;
}

/**
 * A box's outline with only its front edges: each edge knows its two faces' normals and is drawn when one of them
 * faces the camera (the gizmo draws over everything, so the back edges would show through and the cube look hollow).
 */
function frontEdges(boxGeom) {
  const g = new THREE.EdgesGeometry(boxGeom), pos = g.attributes.position, n1 = [], n2 = [];
  for (let i = 0; i < pos.count; i += 2) {
    const m = [0, 1, 2].map((k) => (pos.array[i * 3 + k] + pos.array[i * 3 + 3 + k]) / 2); // the edge's middle: off-centre on two axes
    const ax = [0, 1, 2].filter((k) => Math.abs(m[k]) > 1e-6), v = (k) => [0, 1, 2].map((j) => (j === k ? Math.sign(m[k]) : 0));
    const a = v(ax[0]), b = v(ax[1] ?? ax[0]);
    n1.push(...a, ...a); n2.push(...b, ...b);
  }
  g.setAttribute('n1', new THREE.Float32BufferAttribute(n1, 3));
  g.setAttribute('n2', new THREE.Float32BufferAttribute(n2, 3));
  const m = new THREE.LineBasicMaterial({ color: EDGE, depthTest: false, depthWrite: false, transparent: true, fog: false });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('void main() {', 'attribute vec3 n1;\nattribute vec3 n2;\nvarying float vFront;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vec3 toEye = isOrthographic ? vec3(0.0, 0.0, 1.0) : -mvPosition.xyz;\n  vFront = max(dot(normalMatrix * n1, toEye), dot(normalMatrix * n2, toEye));');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'varying float vFront;\nvoid main() {\n  if (vFront < 0.0) discard;');
  };
  m.customProgramCacheKey = () => 'gizmo-front-edges';
  return new THREE.LineSegments(g, m);
}

/** The hover guides (see Gizmo.showGuides): a circle of the arcs' radius and a long line, both around +Y. */
function buildGuides() {
  const m = () => new THREE.LineBasicMaterial({ color: HOT, opacity: 0.8, depthTest: false, depthWrite: false, transparent: true, fog: false, toneMapped: false });
  const pts = [];
  for (let i = 0; i < 96; i++) { const t = (i / 96) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(t) * ARC_R, 0, Math.sin(t) * ARC_R)); }
  const circle = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), m());
  // the axis line, in two pieces: a rotation's leaves out the part inside the arcs (centre to the handles); its length and gap: set every frame
  const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0)]), m());
  const group = new THREE.Group();
  for (const o of [circle, line]) { o.visible = false; o.renderOrder = 1000; o.frustumCulled = false; group.add(o); }
  return { group, circle, line };
}

/** Build every handle: { kind, axis, vis (Object3D), pick (Object3D), mats, base colours }. */
function buildHandles() {
  const hs = [];
  const add = (kind, axis, vis, pick, order, extra = {}) => {
    const mats = [];
    vis.traverse((o) => { if (o.isMesh) { mats.push(o.material); o.renderOrder = order; } else if (o.isLine) o.renderOrder = order + 1; });
    hs.push({ kind, axis, vis, pick, mats, base: mats.map((m) => m.color.getHex()), ...extra });
  };
  for (let i = 0; i < 3; i++) {
    const q = upTo(AX[i]);
    // move: a line with a cone at the tip
    const mv = new THREE.Group();
    // the shaft starts at the scale cube: the middle stays clear for the dot
    const s0 = CUBE_AT + 0.0425, sl = TIP - 0.13 - s0;
    const line = new THREE.Mesh(new THREE.CylinderGeometry(LINE, LINE, sl, 6).translate(0, s0 + sl / 2, 0), mat(COL[i]));
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 20).translate(0, TIP - 0.07, 0), mat(COL[i], true));
    mv.add(line, cone); mv.quaternion.copy(q);
    const mp = new THREE.Mesh(new THREE.BoxGeometry(0.11, TIP - s0, 0.11).translate(0, (TIP + s0) / 2, 0), PICK); mp.quaternion.copy(q);
    add('move', i, mv, mp, 1001);
    // scale along this axis: a small grey plate across the axis
    const o = AX[(i + 1) % 3], t = AX[(i + 2) % 3], pc = AX[i].clone().multiplyScalar(CUBE_AT), pw = HS / 2;
    const pl = plate([pc.clone().addScaledVector(o, -pw).addScaledVector(t, -pw), pc.clone().addScaledVector(o, pw).addScaledVector(t, -pw),
      pc.clone().addScaledVector(o, pw).addScaledVector(t, pw), pc.clone().addScaledVector(o, -pw).addScaledVector(t, pw)], COL[i]);
    const pp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.15), PICK); pp.position.copy(pc);
    add('scale', i, pl, pp, 1003);
    // scale all three in proportion: a grey cube where the rotation arcs meet on the axis
    const cube = new THREE.Mesh(new THREE.BoxGeometry(HS * 0.9, HS * 0.9, HS * 0.9), mat(GREY, true)); // (a little under HS: a box reads bigger than a flat square)
    cube.add(frontEdges(cube.geometry));
    cube.position.copy(AX[i]).multiplyScalar(ARC_R); cube.quaternion.copy(q);
    const cp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), PICK); cp.position.copy(cube.position);
    add('scale', i, cube, cp, 1003, { uni: true });
  }
  for (let k = 0; k < 3; k++) {
    const i = (k + 1) % 3, j = (k + 2) % 3;
    const b = AX[i].clone().add(AX[j]).normalize(), u = AX[j].clone().sub(AX[i]).normalize();
    // rotate (about axis k): the arc between the other two axes (grab it anywhere but its ends)
    const rv = new THREE.Group();
    rv.add(new THREE.Mesh(new THREE.TubeGeometry(new QuarterArc(i, j, ARC_R), 32, LINE, 6), mat(COL[k])));
    const rp = new THREE.Mesh(new THREE.TubeGeometry(new QuarterArc(i, j, ARC_R, 0.1, 0.9), 16, 0.055, 6), PICK);
    add('rotate', k, rv, rp, 1001);
    // scale along i and j: the small square inside the arc
    const c = b.clone().multiplyScalar(PLATE_AT), w = HS / 2;
    const corner = (su, sb) => c.clone().addScaledVector(u, su * w).addScaledVector(b, sb * w);
    const sq = plate([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], GREY, EDGE, [COL[i], COL[j], [0, 1, 1, 0]]); // (−u: axis i's side, +u: j's)
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.15), PICK); sp.position.copy(c);
    add('scale2', k, sq, sp, 1002);
    // move in the plane of i and j: the triangle outside the arc
    const tri = (r, hw, l) => [b.clone().multiplyScalar(r + l), b.clone().multiplyScalar(r).addScaledVector(u, hw), b.clone().multiplyScalar(r).addScaledVector(u, -hw)];
    const tv = plate(tri(TRI_AT, HS * 0.6, HS * 1.05), GREY, EDGE, [COL[i], COL[j], [0.5, 1, 0]]); // (tip in the middle, the base from i to j)
    const tp = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.17), PICK); tp.position.copy(b).multiplyScalar(TRI_AT + 0.05);
    add('plane', k, tv, tp, 1002);
  }
  // free move (in the screen's plane): the dot in the middle
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.032, 16, 12), mat(GREY, true));
  add('free', -1, dot, new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), PICK), 1004);
  return hs;
}

/** Smart Shift (moves): the steps it picks from, and how many pixels a step is at least on screen. */
const SMART_STEPS = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
const SMART_PX = 25;

export class Gizmo {
  constructor(app) {
    this.app = app;
    const v = app.viewer;
    this.el = v.renderer.domElement;
    this.proxy = new THREE.Object3D(); // the pivot: position + orientation of the gizmo
    this.root = new THREE.Group();
    this.root.name = 'gizmo';
    this.root.visible = false;
    this.handles = buildHandles();
    for (const h of this.handles) { this.root.add(h.vis, h.pick); }
    this.guides = buildGuides();
    this.root.add(this.guides.group);
    v.helpers.add(this.root);
    v.overlays?.add(this.root);
    v.updaters.push(() => this.update());
    this.objs = [];
    this.pressAt = 0;
    this.rc = new THREE.Raycaster();
    this.sign = [1, 1, 1];
    // pointer: on the window, before OrbitControls and the app's own input see it
    window.addEventListener('pointermove', (e) => this.onMove(e), { capture: true });
    window.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true });
    window.addEventListener('contextmenu', (e) => { if (performance.now() - (this._noMenu || 0) < 3000) { this._noMenu = 0; e.preventDefault(); e.stopPropagation(); } }, { capture: true }); // after a right-drag on the gizmo
    window.addEventListener('pointerup', (e) => this.onUp(e), { capture: true });
    window.addEventListener('pointercancel', (e) => this.onUp(e, true), { capture: true });
    for (const t of ['keydown', 'keyup']) window.addEventListener(t, (e) => this.modKey(e), { capture: true }); // ⇧ ⌘ ⌥ pressed / let go mid-drag
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.drag) { e.stopPropagation(); e.preventDefault(); this.onUp(e, true); } }, { capture: true });
    // arrow keys: nudge the selection along the gizmo axes nearest to screen right / up (Shift: × the Shift step)
    window.addEventListener('keydown', (e) => {
      const scale = (e.metaKey || e.ctrlKey) && e.shiftKey; // ⌘⇧ + arrows: scale along that axis
      if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key) || ((e.metaKey || e.ctrlKey) && !scale) || e.altKey || this.drag) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
      if (!this.root.visible || !this.usable || (!this.objs.length && !this.pts)) return;
      e.preventDefault();
      const sx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, sy = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
      this.nudge(sx, sy, e.shiftKey && !scale, scale);
    });
  }

  /** The press that just ended was on the gizmo (its click must not select or deselect). */
  get tookClick() { return this.pressAt > 0; }

  get space() { return settings.gizmoSpace === 'local' ? 'local' : 'world'; }

  /** The objects the selection moves: a whole model moves its content (the app keeps its own units and axes above). */
  targets() {
    if (this.override) return [this.override]; // something else to place (Texture projection's projector)
    const out = [];
    if (this.app.meshEdit) return out; // editing a mesh: the gizmo takes its selected points (pointsCtx)
    for (const o of this.app.tree?.selection || []) {
      if (o.userData.measure) continue;
      const t = o.userData.entry ? o.userData.entry.inner : o;
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  }

  /** Where it can be used: the 3D view with Select, not while editing a mesh. */
  get usable() {
    const a = this.app;
    if (!a.mode.orbit || a.matPick || a.pegman?.armed || a.aligner?.picking) return false;
    return a.meshEdit ? !a.tool || a.tool === 'vsel' : !a.tool || a.tool === 'pick'; // a Modeling tool: a drag on the selection is the tool's
  }

  /** Mesh edit: the selected points of the edited mesh ({ mesh, v, d }) or null. */
  pointsCtx() {
    const a = this.app, v = a.vsel;
    if (!a.meshEdit || v.mesh !== a.meshEdit || !v.sel || !v.count) return null;
    const d = v.data();
    return d && v.sel ? { mesh: a.meshEdit, v, d } : null;
  }

  /** Follow the selection, the mode and the settings (cheap: call it after any of them changes). */
  sync() {
    if (this.drag) return;
    const on = settings.gizmo !== false && this.usable;
    this.objs = on ? this.targets() : [];
    this.pts = on ? this.pointsCtx() : null;
    this.root.visible = (this.objs.length > 0 || !!this.pts) && !this.pickEl && !this.app.primHandles?.drag && !this.app.primHandles?.sizing; // (Set pivot…, the sizing view: hidden)
    if (!this.root.visible) { this.setHover(null); if (this.pickEl && this.objs.length) this.place(); return; }
    this.place();
  }

  /** The pivot: the centre of the selection's box, turned like the (first) layer in Local. */
  place() {
    const p = this.proxy;
    if (this.pts) {
      if (this.space === 'local') pointsFrame(this.pts, p.quaternion); else p.quaternion.identity();
      pointsPivot(this.pts, p.quaternion, p.position);
    } else {
      if (!this.objs.length) return;
      this.frameQuat(this.objs, p.quaternion);
      pivotOf(this.objs, p.quaternion, p.position);
    }
    applyCustom(this); // a pivot moved or turned by right-dragging (pivotedit.js)
    p.updateMatrixWorld(true);
  }

  /** The gizmo's axes: the scene's (Global) or the first layer's (Local). */
  frameQuat(objs, out = new THREE.Quaternion()) {
    if (this.space === 'local' && objs[0]) return objs[0].getWorldQuaternion(out);
    return out.identity();
  }

  /** Towards the camera from the pivot (flat side views: straight back along the view). */
  toCam(out = new THREE.Vector3()) {
    const cam = this.app.viewer.camera;
    if (this.app.viewer.ortho) return out.set(0, 0, 1).transformDirection(cam.matrixWorld);
    return out.copy(cam.position).sub(this.proxy.position).normalize();
  }

  axis(i, out = new THREE.Vector3()) { return out.copy(AX[i]).applyQuaternion(this.proxy.quaternion); }

  /** Every frame: the same size on screen, opened towards the camera, handles seen edge-on hidden. */
  update() {
    if (!this.root.visible) return;
    const cam = this.app.viewer.camera, P = this.proxy.position;
    const d = this.app.viewer.ortho && this.app.viewer.orthoTarget ? cam.position.distanceTo(this.app.viewer.orthoTarget)
      : Math.max(_v.copy(P).sub(cam.position).dot(cam.getWorldDirection(_v2)), 1e-4);
    const h = cam.view?.enabled ? cam.view.fullHeight : this.el.clientHeight || 600;
    const k = (2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / h) * (settings.gizmoSize || 100) * (document.body.classList.contains('phone') ? 0.5 : 1); // (phones: half size — a small screen)
    const tc = this.toCam(new THREE.Vector3());
    const dots = [0, 1, 2].map((i) => this.axis(i).dot(tc));
    if (!this.drag) this.sign = dots.map((x, i) => (Math.abs(x) < 0.02 ? this.sign[i] : x >= 0 ? 1 : -1)); // keep it still while dragging
    this.root.position.copy(P);
    this.root.quaternion.copy(this.proxy.quaternion);
    this.root.scale.set(this.sign[0] * k, this.sign[1] * k, this.sign[2] * k);
    { const L = (0.9 * d) / k, g = this.guides.circle.visible ? ARC_R : 0, P = this.guides.line.geometry.attributes.position; // (a rotation: no line inside the arcs)
      if (P.getY(3) !== L || P.getY(2) !== g) { P.setY(0, -L); P.setY(1, -g); P.setY(2, g); P.setY(3, L); P.needsUpdate = true; this.guides.line.geometry.computeBoundingSphere(); } } // the axis guide: past the screen's edges, its ends still in front of the camera
    for (const hd of this.handles) {
      let on = true;
      if (hd.kind === 'move' || hd.kind === 'scale') on = Math.abs(dots[hd.axis]) < 0.97; // pointing at you
      else if (hd.kind === 'plane' || hd.kind === 'scale2' || hd.kind === 'rotate') on = Math.abs(dots[hd.axis]) > 0.12; // seen edge-on
      if (this.drag) on = on || hd === this.drag.h;
      hd.vis.visible = on; hd.on = on;
    }
  }

  ray(e) {
    const cam = this.app.viewer.camera, r = this.el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.rc.setFromCamera(ndc, cam);
    if (this.app.viewer.ortho) {
      this.rc.ray.origin.set(ndc.x, ndc.y, -1).unproject(cam);
      this.rc.ray.direction.set(0, 0, -1).transformDirection(cam.matrixWorld);
    }
    return this.rc.ray;
  }

  /** The handle under the pointer (by PRIORITY), or null. */
  hit(e) {
    if (!this.root.visible || e.target !== this.el) return null;
    this.update();
    this.root.updateMatrixWorld(true);
    this.ray(e);
    let best = null;
    for (const h of this.handles) {
      if (!h.on) continue;
      const hits = this.rc.intersectObject(h.pick, true);
      if (!hits.length) continue;
      const rank = PRIORITY.indexOf(h.kind);
      if (!best || rank < best.rank || (rank === best.rank && hits[0].distance < best.dist)) best = { h, rank, dist: hits[0].distance };
    }
    return best?.h || null;
  }

  /** Is a part of the gizmo at this point of the screen? (The shape's size handles keep out from under it.) */
  covers(x, y) {
    if (!this.root.visible || !this.objs.length) return false;
    this.ray({ clientX: x, clientY: y });
    return this.handles.some((h) => h.on && this.rc.intersectObject(h.pick, true).length > 0);
  }

  setHover(h) {
    if (h === this.hover) return;
    this.hover = h;
    this.showGuides(h);
    for (const hd of this.handles) hd.mats.forEach((m, i) => {
      m.color.setHex(hd === h ? HOT : hd.base[i]);
      if (m.userData.grad) m.userData.grad.gOn.value = hd === h ? 0 : 1; // (a gradient: off while hot)
    });
    document.body.classList.toggle('gizmo-hover', !!h);
  }

  /** Guides for the hovered / dragged handle: a rotation arc → its whole circle and the axis it turns about; a move
   *  arrow → the line it moves along. */
  showGuides(h) {
    const G = this.guides, rot = h?.kind === 'rotate', mv = h?.kind === 'move';
    G.circle.visible = rot;
    G.line.visible = rot || mv;
    if (!rot && !mv) return;
    const q = upTo(AX[h.axis]); // the guides are built around +Y
    G.line.quaternion.copy(q);
    G.circle.quaternion.copy(q);
  }

  screen(p) {
    const r = this.el.getBoundingClientRect(), s = p.clone().project(this.app.viewer.camera);
    return new THREE.Vector2(r.left + (s.x + 1) / 2 * r.width, r.top + (1 - s.y) / 2 * r.height);
  }

  /** Where the pointer's ray meets the plane through the pivot with normal n (null if it misses). */
  onPlane(e, n) {
    const ray = this.ray(e), pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, this.drag?.P0 || this.proxy.position);
    return ray.intersectPlane(pl, new THREE.Vector3());
  }

  /**
   * A modifier key pressed or let go while dragging (a real key, or the tablet's keyboard button): the drag is worked
   * out again at the pointer's last place with the keys as they are now — Shift's steps, ⌘'s proportion, Alt's snapping
   * apply without moving. Alt on a move also makes the copy now (the originals go back where they were and the copies
   * move on), and letting go of Alt takes the copies back (the originals move again) — like Figma.
   */
  modKey(e) {
    const d = this.drag;
    if (!d || d.pivot || !['Shift', 'Alt', 'Meta', 'Control'].includes(e.key) || !d.last) return;
    const k = { shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey };
    const sig = `${+k.shiftKey}${+k.altKey}${+k.metaKey}${+k.ctrlKey}`;
    if (sig === d.mods) return; // (a held key repeats)
    d.mods = sig;
    if (e.key === 'Alt') e.preventDefault(); // (Windows: not the menu bar)
    const moveKind = d.h.kind === 'move' || d.h.kind === 'plane' || d.h.kind === 'free';
    if (moveKind && !d.pts && !this.app.meshEdit) {
      if (k.altKey && !d.dup) { // copies now: made where the dragged ones started, and they take over the drag
        const cur = d.start.map((st) => snap(st.o));
        for (const st of d.start) put(st.o, st.before);
        const dup = this.app.duplicateSelected({ quiet: true }); // (selects the copies; sync() waits for the drag's end, so objs is set here)
        if (dup) { this.objs = this.targets(); d.dup = dup; d.start = this.objs.map((o) => ({ o, w: o.matrixWorld.clone(), before: snap(o) })); }
        else d.start.forEach((st, i) => put(st.o, cur[i])); // (nothing to copy: as it was)
      } else if (!k.altKey && d.dup) { // no copies after all: the originals move again
        for (const st of d.start) put(st.o, st.before);
        const stack = this.app.undoStack || [];
        if (stack[stack.length - 1] === d.dup) stack.pop();
        d.dup.take(); d.dup = null;
        this.objs = this.targets();
        d.start = this.objs.map((o) => ({ o, w: o.matrixWorld.clone(), before: snap(o) }));
      }
    }
    const l = d.last;
    this.dragMove({ clientX: l.clientX, clientY: l.clientY, pointerId: l.pointerId, pointerType: l.pointerType, button: l.button, buttons: l.buttons,
      target: l.target, ...k, preventDefault() {}, stopPropagation() {} });
  }

  onMove(e) {
    if (this.drag) {
      if (e.pointerId !== this.drag.id) return;
      e.stopPropagation(); e.preventDefault();
      this.drag.last = e; // (a modifier key pressed later re-runs the drag from here: modKey)
      this.dragMove(e);
      return;
    }
    if (e.buttons || e.pointerType === 'touch') return;
    this.setHover(this.hit(e));
  }

  onDown(e) {
    this.pressAt = 0;
    if (e.target !== this.el || (e.button !== 0 && e.button !== 2) || this.app.spacePan || this.drag) return; // Space: the view
    const h = this.hit(e);
    if (!h || (e.metaKey && !(e.button === 0 && (h.kind === 'scale' || h.kind === 'scale2')))) return; // ⌘: the view — but ⌘ on a scale cube / square keeps the aspect ratio
    if (e.button === 2) { // right-drag: the pivot itself — the dot moves it (snapping to points), an arc turns its axes
      if (!startPivotEdit(this, e, h)) return;
      e.stopPropagation(); e.preventDefault();
      this.setHover(h);
      try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      document.body.classList.add('gizmo-drag');
      this.app.orbit.enabled = false;
      return;
    }
    e.stopPropagation(); e.preventDefault(); // OrbitControls and the app don't see this press
    this.pressAt = performance.now();
    this.setHover(h);
    try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    // mesh edit: Alt + a move arrow extrudes the selection along that arrow (dragged like the arrow)
    if (e.altKey && this.pts && this.app.meshEdit && h.kind === 'move') {
      const n = this.axis(h.axis);
      extrude(this.app, 'extrude', e, { axis: { o: this.proxy.position.clone(), n }, dir: n, onEnd: () => { this.setHover(null); this.sync(); } });
      return;
    }
    // Alt + a move handle: duplicate the selection first and move the copies (like Figma); one ⌘Z for both
    let dup = null;
    if (e.altKey && !this.pts && !this.app.meshEdit && (h.kind === 'move' || h.kind === 'plane' || h.kind === 'free')) {
      dup = this.app.duplicateSelected({ quiet: true }) || null;
      if (dup) this.sync();
    }
    const P0 = this.proxy.position.clone(), q0 = this.proxy.quaternion.clone();
    const d = this.drag = { h, id: e.pointerId, P0, q0, x0: e.clientX, y0: e.clientY, moved: false, dup, shift: e.shiftKey, cmd: e.metaKey || e.ctrlKey,
      start: this.objs.map((o) => ({ o, w: o.matrixWorld.clone(), before: snap(o) })), pts: this.pts ? this.startPoints() : null, last: e };
    const tc = this.toCam();
    if (h.kind === 'move' || h.kind === 'plane' || h.kind === 'scale' || h.kind === 'scale2') d.size0 = this.sizeAlong(q0); // for the readout
    if (h.kind === 'move') {
      d.A = this.axis(h.axis);
      d.n = tc.clone().addScaledVector(d.A, -tc.dot(d.A));
      if (d.n.lengthSq() < 1e-6) d.n = new THREE.Vector3(0, 1, 0).cross(d.A);
      d.n.normalize();
    } else if (h.kind === 'plane') d.n = this.axis(h.axis);
    else if (h.kind === 'free') d.n = tc.clone();
    if (d.n) d.X0 = this.onPlane(e, d.n);
    if (h.kind === 'free' && !this.pts) d.pf = placeFaces(this.objs, P0); // face placing (faceplace.js): a face of its box laid on the surface
    d.ps = this.screen(P0);
    if (h.kind === 'rotate') {
      d.K = this.axis(h.axis);
      d.a = Math.atan2(e.clientY - d.ps.y, e.clientX - d.ps.x); d.angle = 0;
      d.sgn = d.K.dot(tc) >= 0 ? 1 : -1;
    }
    if (h.kind === 'scale') {
      d.A = this.axis(h.axis);
      // outwards = from the pivot towards the handle itself, on screen (the gizmo can be flipped to face the camera:
      // the axis then points away from the handle, and dragging out would shrink)
      d.dir = this.screen(h.pick.getWorldPosition(new THREE.Vector3())).sub(d.ps);
      if (d.dir.lengthSq() < 1) d.dir = this.screen(P0.clone().add(d.A)).sub(d.ps); // (pointing at you: along the axis)
      d.dir.normalize();
      d.s0 = Math.max(new THREE.Vector2(e.clientX, e.clientY).sub(d.ps).dot(d.dir), 8);
    }
    if (h.kind === 'scale2') { // outwards = from the pivot towards the square, on screen
      d.dir = this.screen(h.pick.getWorldPosition(new THREE.Vector3())).sub(d.ps).normalize();
      d.s0 = Math.max(new THREE.Vector2(e.clientX, e.clientY).sub(d.ps).dot(d.dir), 8);
    }
    document.body.classList.add('gizmo-drag');
    this.app.orbit.enabled = false;
  }

  dragMove(e) {
    if (this.drag.pivot) { pivotDragMove(this, e); return; }
    const d = this.drag, h = d.h, P = d.P0;
    let D = null, tip = null; // tip: [label, value] pairs for the little readout by the pointer
    // mesh edit, the centre dot: near another point the pivot snaps onto it, and the drop welds them (pointweld.js)
    const wt = h.kind === 'free' && d.pts && !e.altKey ? snapTarget(this.app, e, d.pts) : null;
    d.weldTo = wt ? wt.g : null;
    const surf = !wt && h.kind === 'free' && !e.altKey ? this.surfaceAt(e) : null;
    if (wt) {
      const delta = wt.world.clone().sub(P);
      D = new THREE.Matrix4().makeTranslation(delta.x, delta.y, delta.z);
      this.proxy.position.copy(wt.world);
      tip = [['', d.pts.groups.length === 1 ? 'Weld onto this point' : 'Pivot on this point'], ['Δ', fmtLen(delta.length(), false)]];
    } else if (surf && d.pf) { // face placing: the face of the selection's box that turns least lies on the surface under the pointer
      const T = surf.p;
      if (e.shiftKey) { // Shift: on the grid along the surface (the axis across it keeps the surface's height)
        const step = this.dragStep();
        let across = 0, best = -1;
        for (let i = 0; i < 3; i++) { const dd = Math.abs(AX[i].dot(surf.n)); if (dd > best) { best = dd; across = i; } }
        for (let i = 0; i < 3; i++) if (i !== across) T.setComponent(i, Math.round(T.getComponent(i) / step) * step);
      }
      const r = placeOnFace(d.pf, T, surf.n);
      D = r.D;
      this.proxy.position.copy(P).applyMatrix4(D);
      this.proxy.quaternion.copy(r.R).multiply(d.q0);
      const turn = 2 * Math.acos(Math.min(1, Math.abs(r.R.w))) * 180 / Math.PI;
      tip = [['', 'Face placing'], ['Δ', fmtLen(this.proxy.position.distanceTo(P), false)]];
      if (turn > 0.05) tip.push(['∠', `${turn.toFixed(1)}°`]);
    } else if (surf) { // the dot (points): put the pivot on the surface under the pointer, its side of the box facing into it
      const side = sideDir(d.q0);
      const R = new THREE.Quaternion();
      if (side) R.setFromUnitVectors(side, surf.n.clone().negate());
      const T = surf.p;
      if (e.shiftKey) { // Shift: on the grid along the surface (the axis across it keeps the surface's height)
        const step = this.dragStep();
        let across = 0, best = -1;
        for (let i = 0; i < 3; i++) { const dd = Math.abs(AX[i].dot(surf.n)); if (dd > best) { best = dd; across = i; } }
        for (let i = 0; i < 3; i++) if (i !== across) T.setComponent(i, Math.round(T.getComponent(i) / step) * step);
      }
      D = new THREE.Matrix4().makeTranslation(T.x, T.y, T.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(R))
        .multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
      this.proxy.position.copy(T);
      this.proxy.quaternion.copy(R).multiply(d.q0);
      const turn = 2 * Math.acos(Math.min(1, Math.abs(R.w))) * 180 / Math.PI;
      tip = [['', 'On surface'], ['Δ', fmtLen(T.distanceTo(P), false)]];
      if (turn > 0.05) tip.push(['∠', `${turn.toFixed(1)}°`]);
    } else if (h.kind === 'move' || h.kind === 'plane' || h.kind === 'free') {
      const X = this.onPlane(e, d.n);
      if (!X || !d.X0) return;
      const delta = X.sub(d.X0);
      if (h.kind === 'move') { const along = delta.dot(d.A); delta.copy(d.A).multiplyScalar(along); } // only along the axis
      if (e.shiftKey) { // Shift: the pivot lands on the grid — whole steps of 1 cm × the Shift multiplier (Settings) along the gizmo's axes
        const step = this.dragStep(), out = new THREE.Vector3();
        for (let i = 0; i < 3; i++) {
          if ((h.kind === 'move' && i !== h.axis) || (h.kind === 'plane' && i === h.axis)) continue; // stay on the axis / in the plane
          const a = this.axis(i), p0 = P.dot(a);
          out.addScaledVector(a, Math.round((p0 + delta.dot(a)) / step) * step - p0);
        }
        delta.copy(out);
      }
      D = new THREE.Matrix4().makeTranslation(delta.x, delta.y, delta.z);
      this.proxy.position.copy(P).add(delta);
      const axes = h.kind === 'move' ? [h.axis] : h.kind === 'plane' ? [0, 1, 2].filter((i) => i !== h.axis) : [0, 1, 2];
      tip = axes.map((i) => [AXN[i], fmtLen(delta.dot(this.axis(i)))]);
      if (e.shiftKey) tip.push(['⇧', `steps of ${fmtLen(this.dragStep(), false)}`]); // (Smart: it depends on the zoom)
      if (d.size0) tip.push(['Size', sizeText(d.size0)]);
    } else if (h.kind === 'rotate') {
      const a = Math.atan2(e.clientY - d.ps.y, e.clientX - d.ps.x);
      let da = a - d.a; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      d.a = a; d.angle += da;
      let th = -d.angle * d.sgn; // screen y points down: clockwise on screen
      if (e.shiftKey) { const st = ROT_SNAP * Math.PI / 180; th = Math.round(th / st) * st; } // Shift: 15° steps (30, 45, 90 …)
      d.th = th;
      tip = [[AXN[h.axis], `${th >= 0 ? '+' : '−'}${Math.abs(th * 180 / Math.PI).toFixed(1)}°`]];
      const R = new THREE.Matrix4().makeRotationAxis(d.K, th);
      D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(R).multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
      this.proxy.quaternion.setFromAxisAngle(d.K, th).multiply(d.q0);
    } else if (h.kind === 'scale' || h.kind === 'scale2') {
      const s = new THREE.Vector2(e.clientX, e.clientY).sub(d.ps).dot(d.dir);
      let f = THREE.MathUtils.clamp(s / d.s0, 0.001, 1000);
      const uni = e.metaKey || e.ctrlKey || !!h.uni; // the cube where the arcs meet, or ⌘ (Ctrl): all three in proportion (1:1:1), keeping the aspect ratio
      if (e.shiftKey) { // Shift: the new size of the dragged axis in whole Shift steps (as a move's: Smart Shift follows the zoom)
        const ax = h.kind === 'scale' ? h.axis : [0, 1, 2].find((i) => i !== h.axis), s0 = d.size0?.getComponent(ax);
        if (s0 > 1e-9) { const st = this.dragStep(); f = Math.max(Math.round((s0 * f) / st), 1) * st / s0; }
        else { const st = 0.01 * (settings.shiftMult || 10); f = Math.max(Math.round(f / st) * st, st); } // (no size: steps of the factor)
      }
      let v;
      if (uni) v = new THREE.Vector3(f, f, f);
      else if (h.kind === 'scale') v = new THREE.Vector3(1, 1, 1).setComponent(h.axis, f);
      else v = new THREE.Vector3(f, f, f).setComponent(h.axis, 1); // the square: the two axes of its plane
      const pc = (f - 1) * 100;
      const which = uni ? 'XYZ' : h.kind === 'scale' ? AXN[h.axis] : AXN.filter((_, i) => i !== h.axis).join('');
      // the new size along each scaled axis, then the factor and its %
      const scaled = [0, 2, 1].filter((i) => which.includes(AXN[i]));
      tip = d.size0 ? scaled.map((i) => [AXN[i], formatLen(d.size0.getComponent(i) * v.getComponent(i))]) : [];
      tip.push([d.size0 ? '' : which, `×${f.toFixed(f < 10 ? 3 : 1)} (${pc >= 0 ? '+' : '−'}${Math.abs(pc).toFixed(1)} %)`]);
      if (e.shiftKey && d.size0) tip.push(['⇧', `steps of ${fmtLen(this.dragStep(), false)}`]);
      const R = new THREE.Matrix4().makeRotationFromQuaternion(d.q0);
      D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(R).multiply(new THREE.Matrix4().makeScale(v.x, v.y, v.z))
        .multiply(R.clone().invert()).multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
    }
    if (!D) return;
    d.moved = true;
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 3) d.far = true; // a real drag, not a click's jitter
    if (tip) this.showTip(e, tip);
    if (d.pts) { this.movePoints(d.pts, D); this.syncInputs(); return; }
    for (const st of d.start) setWorld(st.o, _m2.multiplyMatrices(D, st.w));
    this.app.onTransformed(false);
  }

  /** The Shift step of a move while dragging: worked out once at the press (so it doesn't change mid-drag). */
  dragStep() {
    const d = this.drag;
    if (!d) return this.shiftStep();
    if (d.step == null) d.step = this.shiftStep(d.P0);
    return d.step;
  }

  /**
   * The Shift step of a move (m). Plain: 1 cm × the Shift multiplier. Smart Shift (Settings): it follows the zoom —
   * the smallest of a ruler's steps (1 · 2 · 5, from 0.5 mm to 1 km) that is at least
   * about 25 px on screen where the gizmo is. Close up on a detail: 5 mm; a room: 50 cm or 1 m; a whole floor
   * plan: 5–10 m.
   */
  shiftStep(at = this.proxy.position) {
    if (!settings.shiftSmart) return 0.01 * (settings.shiftMult || 10);
    const cam = this.app.viewer.camera;
    const d = this.app.viewer.ortho && this.app.viewer.orthoTarget ? cam.position.distanceTo(this.app.viewer.orthoTarget)
      : Math.max(_v.copy(at).sub(cam.position).dot(cam.getWorldDirection(_v2)), 1e-4);
    const h = cam.view?.enabled ? cam.view.fullHeight : this.el.clientHeight || 600;
    const perPx = 2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / h; // metres a pixel covers there
    const want = perPx * SMART_PX;
    for (const s of SMART_STEPS) if (s >= want) return s;
    return SMART_STEPS[SMART_STEPS.length - 1];
  }

  /** The selection's size along the gizmo's axes (a Vector3 in its frame: x, up, depth), or null. */
  sizeAlong(q = this.proxy.quaternion) {
    if (this.pts) { const b = pointsBox(this.pts, q, this.pts.v.sel); return b.isEmpty() ? null : b.getSize(new THREE.Vector3()); }
    return this.objs.length ? sizeOf(this.objs, q) : null;
  }

  /** The readout by the pointer while dragging: which axis, and by how much (since the press). */
  showTip(e, items) {
    let el = this.tipEl;
    if (!el) { el = this.tipEl = document.createElement('div'); el.className = 'gizmo-tip'; document.body.appendChild(el); }
    const local = this.space === 'local' && !this.drag?.pts ? '<span class="gt-note">local</span>' : '';
    el.innerHTML = items.map(([k, v]) => `<span class="gt-item">${k ? `<b class="gt-ax ${/^[XYZ]+$/.test(k) ? `gt-${k.length === 1 ? k.toLowerCase() : 'all'}` : ''}">${k}</b>` : ''}${v}</span>`).join('') + local;
    el.hidden = false;
    const w = el.offsetWidth, hgt = el.offsetHeight;
    let x = e.clientX + 16, y = e.clientY + 20;
    if (x + w > innerWidth - 8) x = e.clientX - 16 - w;
    if (y + hgt > innerHeight - 8) y = e.clientY - 20 - hgt;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  hideTip() { if (this.tipEl) this.tipEl.hidden = true; }

  /**
   * After a click on a handle: the readout as a small form — type the distance (m, cm, mm, in, ft), angle (°)
   * or scale factor (× or %) and press Enter; Esc or a click elsewhere closes it. One undo step.
   */
  openEdit(h, x, y, uniform = false) {
    this.closeEdit();
    const kind = h.kind, all = uniform && (kind === 'scale' || kind === 'scale2');
    const axes = all ? [0, 2, 1] : kind === 'move' || kind === 'rotate' || kind === 'scale' ? [h.axis]
      : kind === 'plane' || kind === 'scale2' ? [0, 2, 1].filter((i) => i !== h.axis) : [0, 2, 1];
    const len = kind === 'move' || kind === 'plane' || kind === 'free';
    const unit = len ? 'm' : kind === 'rotate' ? '°' : '×';
    const el = this.editEl = document.createElement('form');
    el.className = 'gizmo-tip gizmo-edit';
    const fields = kind === 'scale2' || all ? [axes.map((i) => AXN[i]).join('')] : axes.map((i) => AXN[i]);
    const title = { move: 'Move', plane: 'Move', free: 'Move', rotate: 'Rotate', scale: 'Scale', scale2: 'Scale' }[kind];
    const size0 = unit !== '°' ? this.sizeAlong() : null;
    const inp = (attrs, ph, label) => `<input ${attrs} inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="${ph}" aria-label="${label}">`;
    const axCls = (k) => `gt-ax gt-${k.length === 1 ? k.toLowerCase() : 'all'}`;
    // scale: each axis (or group) as a % paired with the new size in the app's unit — edit either, the other follows
    el.innerHTML = `<span class="gt-note">${title}</span>` + (unit === '×' ? fields.map((k, fi) => `<span class="gt-group"><b class="${axCls(k)}">${k}</b>`
      + `<label class="gt-item">${inp(`data-pc="${fi}" value="100"`, '100', `${title} ${k} in %`)}<span class="gt-unit">%</span></label>`
      + (k.length > 1 ? `<button type="button" class="gt-link on" data-link="${fi}" aria-pressed="true" title="Linked: the sizes keep their proportions — click to type each one on its own" aria-label="Keep proportions">${icon('link')}</button>` : '')
      + k.split('').map((c) => { const i = AXN.indexOf(c), s = size0?.getComponent(i) || 0;
        return `<label class="gt-item gt-len" title="The new ${c} size">${k.length > 1 ? `<span class="gt-sub">${c}</span>` : ''}${inp(`data-len="${fi}" data-i="${i}" value="${s ? fmtSize(s) : ''}"${s ? '' : ' disabled'}`, s ? fmtSize(s) : '—', `${title} ${c} size`)}<span class="gt-unit">${sizeUnit()}</span></label>`; }).join('')
      + '</span>').join('')
      : fields.map((k) => `<label class="gt-item"><b class="${axCls(k)}">${k}</b>`
      + inp(`data-ax="${k}"`, '0', `${title} ${k}`)
      + `<span class="gt-unit">${unit === 'm' ? sizeUnit() : unit}</span></label>`).join('')
      + (size0 ? `<span class="gt-note" title="The selection's size (X × Y × Z)">Size ${sizeText(size0)}</span>` : ''))
      + (this.space === 'local' && !this.app.meshEdit ? '<span class="gt-note">local</span>' : '')
      + '<button type="submit" class="gt-ok" title="Apply (Enter)" aria-label="Apply">↵</button>';
    document.body.appendChild(el);
    const w = el.offsetWidth, hh = el.offsetHeight;
    let px = x + 16, py = y + 20;
    if (px + w > innerWidth - 8) px = x - 16 - w;
    if (py + hh > innerHeight - 8) py = y - 20 - hh;
    el.style.transform = `translate(${Math.round(Math.max(8, px))}px, ${Math.round(Math.max(8, py))}px)`;
    const inputs = [...el.querySelectorAll('input')];
    // scale: the factor of each field (exact, from whichever input was typed in last), the other inputs kept in step
    const facs = fields.map(() => 1), free = fields.map(() => false), perAx = [1, 1, 1]; // free: the link is off (each axis on its own)
    const syncScale = (src) => {
      const fi = +(src.dataset.pc ?? src.dataset.len), lens = inputs.filter((x) => x.dataset.len === String(fi));
      if (free[fi]) { // unlinked: only this axis changes
        if (src.dataset.len != null) { const L = parseLength(src.value), s = size0?.getComponent(+src.dataset.i); if (L != null && L > 0 && s) perAx[+src.dataset.i] = L / s; }
        return;
      }
      let f = null;
      if (src.dataset.pc != null) f = src.value.trim() ? parseFactor(`${src.value.trim().replace(/%$/, '')}%`) : 1;
      else { const L = parseLength(src.value), s = size0?.getComponent(+src.dataset.i); if (L != null && L > 0 && s) f = L / s; }
      if (f == null) return;
      facs[fi] = f;
      for (const x of inputs) {
        if (x === src) continue;
        if (x.dataset.pc === String(fi)) x.value = String(+(f * 100).toFixed(2));
        else if (lens.includes(x) && size0) x.value = fmtSize(size0.getComponent(+x.dataset.i) * f);
        x.classList.remove('bad');
      }
    };
    if (unit === '×') for (const i of inputs) i.addEventListener('input', () => syncScale(i));
    for (const b of el.querySelectorAll('.gt-link')) b.addEventListener('click', () => { // the link: proportional sizes, or each on its own
      const fi = +b.dataset.link, on = free[fi];
      free[fi] = !on;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.innerHTML = icon(on ? 'link' : 'unlink');
      b.title = on ? 'Linked: the sizes keep their proportions — click to type each one on its own' : 'Not linked: type each size on its own — click to keep the proportions';
      const pcIn = inputs.find((x) => x.dataset.pc === String(fi)), lens = inputs.filter((x) => x.dataset.len === String(fi));
      if (on) { pcIn.disabled = false; pcIn.value = String(+(facs[fi] * 100).toFixed(2)); syncScale(pcIn); } // linked again: the % sets them all
      else { pcIn.disabled = true; for (const x of lens) perAx[+x.dataset.i] = facs[fi]; (lens.find((x) => !x.disabled) || pcIn).focus(); }
    });
    inputs[0].focus();
    inputs[0].select?.();
    el.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing here is not a shortcut
      if (e.key === 'Escape') { e.preventDefault(); this.closeEdit(); }
      else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.tagName === 'INPUT') {
        e.preventDefault(); // ↑ / ↓: one step (1 cm, 1°, 1 %) · Shift: 10
        const n = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1), t = e.target;
        if (t.dataset.pc != null) t.value = stepValue(`${t.value.trim().replace(/%$/, '') || '100'}%`, '×', n).replace(/\s*%$/, ''); // 1 % steps
        else if (t.dataset.len != null) t.value = stepValue(t.value, 'm', n);
        else t.value = unit === '°' && e.shiftKey ? snapDeg(t.value, e.key === 'ArrowUp' ? 1 : -1) // Shift: to the next 15°
          : stepValue(t.value, unit, n);
        t.classList.remove('bad');
        if (unit === '×') syncScale(t);
      }
    });
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      let vals;
      if (unit === '×') { // the factors kept in step; a % that can't be read is marked
        const bad = inputs.find((i) => (i.dataset.pc != null ? (i.value.trim() && parseFactor(`${i.value.trim().replace(/%$/, '')}%`) == null)
          : !i.disabled && i.value.trim() && !(parseLength(i.value) > 0)));
        if (bad) { bad.classList.add('bad'); return; }
        vals = free.some(Boolean) && fields.length === 1 && free[0] ? axes.map((i) => perAx[i]) : facs;
      } else {
        vals = inputs.map((i) => (unit === 'm' ? parseLength(i.value) : parseNum(i.value)));
        if (vals.some((v) => v == null)) { inputs[vals.findIndex((v) => v == null)].classList.add('bad'); return; }
      }
      this.closeEdit();
      this.applyTyped(kind, h.axis, axes, vals, title);
    });
    for (const i of inputs) i.addEventListener('input', () => i.classList.remove('bad'));
    this._editAway = (e) => { if (!el.contains(e.target)) this.closeEdit(); };
    setTimeout(() => window.addEventListener('pointerdown', this._editAway, true), 0);
  }

  closeEdit() {
    if (!this.editEl) return;
    this.editEl.remove(); this.editEl = null;
    window.removeEventListener('pointerdown', this._editAway, true);
  }

  /**
   * Arrow keys: move by 1 cm (Shift: × the Shift step) along the gizmo axis that points most nearly along the
   * screen's right (←/→) or up (↑/↓) — the other one of the two for up / down. Presses in a row are one undo step.
   */
  nudge(sx, sy, big, scale = false) {
    this.sync();
    const cam = this.app.viewer.camera;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const pick = (dir, skip) => {
      let best = -1, bd = -1;
      for (let i = 0; i < 3; i++) { if (i === skip) continue; const dd = Math.abs(this.axis(i).dot(dir)); if (dd > bd) { bd = dd; best = i; } }
      return best;
    };
    const ax = pick(right, -1), ay = pick(up, ax);
    const i = sx ? ax : ay, dir = sx ? right : up, k = sx || sy;
    const a = this.axis(i), sign = Math.sign(a.dot(dir)) || 1;
    let step = 0.01 * (big ? settings.shiftMult || 10 : 1) * k * sign;
    if (big && !scale) { // Shift: to the next whole step on the grid along that axis
      const st = this.shiftStep(), p0 = this.proxy.position.dot(a), dir = k * sign;
      const t = dir > 0 ? (Math.floor(p0 / st + 1e-6) + 1) * st : (Math.ceil(p0 / st - 1e-6) - 1) * st;
      step = t - p0;
    }
    let D, f = 1;
    if (scale) { // 1 % bigger (→ / ↑) or smaller (← / ↓) along that axis, around the pivot
      f = k > 0 ? 1.01 : 1 / 1.01;
      const P = this.proxy.position, R = new THREE.Matrix4().makeRotationFromQuaternion(this.proxy.quaternion);
      const v = new THREE.Vector3(1, 1, 1).setComponent(i, f);
      D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(R).multiply(new THREE.Matrix4().makeScale(v.x, v.y, v.z))
        .multiply(R.clone().invert()).multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
    } else D = new THREE.Matrix4().makeTranslation(a.x * step, a.y * step, a.z * step);
    // presses in a row (same selection, at most 1.5 s apart) add up into one undo step
    const now = performance.now(), n = this._nudge;
    const key = (scale ? 's:' : 'm:') + (this.pts ? `pts:${this.pts.mesh.uuid}:${this.pts.v.count}` : this.objs.map((o) => o.uuid).join(','));
    const cont = n && n.key === key && now - n.t < 1500 && this.app.undoStack?.[this.app.undoStack.length - 1] === n.entry;
    if (this.pts) {
      const ps = this.startPoints();
      this.movePoints(ps, D);
      this.finishPoints(ps, scale ? 'Scale points' : 'Move points', false);
      this._nudge = { key, t: now, entry: this.app.undoStack?.[this.app.undoStack.length - 1], total: (cont ? n.total : new THREE.Vector3()).addScaledVector(a, step), fac: (cont ? n.fac : new THREE.Vector3(1, 1, 1)) };
    } else if (cont) {
      for (const st of n.states) { setWorld(st.o, _m2.multiplyMatrices(D, st.o.matrixWorld)); st.after = snap(st.o); }
      this.app.onTransformed(true);
      n.t = now; n.total.addScaledVector(a, step);
    } else {
      const states = this.objs.map((o) => ({ o, w: o.matrixWorld.clone(), before: snap(o) }));
      for (const st of states) { setWorld(st.o, _m2.multiplyMatrices(D, st.w)); st.after = snap(st.o); }
      this.commit(states, scale ? 'Scale' : 'Move');
      this._nudge = { key, t: now, states, entry: this.app.undoStack?.[this.app.undoStack.length - 1], total: new THREE.Vector3().addScaledVector(a, step), fac: new THREE.Vector3(1, 1, 1) };
    }
    if (scale) this._nudge.fac.setComponent(i, this._nudge.fac.getComponent(i) * f);
    this.sync();
    // the readout by the gizmo: the axes and how much in this run of presses (distance, or scale factor)
    const at = this.screen(this.proxy.position);
    let items;
    if (scale) {
      const fac = this._nudge.fac;
      items = [0, 1, 2].filter((j) => Math.abs(fac.getComponent(j) - 1) > 1e-6).map((j) => {
        const pc = (fac.getComponent(j) - 1) * 100;
        return [AXN[j], `×${fac.getComponent(j).toFixed(3)} (${pc >= 0 ? '+' : '−'}${Math.abs(pc).toFixed(1)} %)`];
      });
    } else {
      const tot = this._nudge.total;
      items = [0, 1, 2].map((j) => [AXN[j], tot.dot(this.axis(j))]).filter(([, v]) => Math.abs(v) > 1e-6).map(([l, v]) => [l, fmtLen(v)]);
    }
    this.showTip({ clientX: at.x + 24, clientY: at.y + 8 }, items.length ? items : [[AXN[i], scale ? '×1.000' : fmtLen(0)]]);
    clearTimeout(this._nudgeTip);
    this._nudgeTip = setTimeout(() => this.hideTip(), 1200);
  }

  /** Move / turn / scale the selection (or the selected points) by typed amounts: one undo step. */
  applyTyped(kind, axis, axes, vals, what) {
    this.sync();
    const P = this.proxy.position.clone(), q = this.proxy.quaternion.clone();
    let D;
    if (kind === 'rotate') {
      const K = this.axis(axis), th = vals[0] * Math.PI / 180;
      D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(new THREE.Matrix4().makeRotationAxis(K, th)).multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
    } else if (kind === 'scale' || kind === 'scale2') {
      const v = new THREE.Vector3(1, 1, 1); // one factor for all the axes, or one per axis (the form's link off)
      axes.forEach((i, k) => v.setComponent(i, Math.max(vals.length === axes.length ? vals[k] : vals[0], 0.001)));
      const R = new THREE.Matrix4().makeRotationFromQuaternion(q);
      D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(R).multiply(new THREE.Matrix4().makeScale(v.x, v.y, v.z))
        .multiply(R.clone().invert()).multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
    } else {
      const delta = new THREE.Vector3();
      axes.forEach((i, k) => delta.addScaledVector(this.axis(i), vals[k]));
      D = new THREE.Matrix4().makeTranslation(delta.x, delta.y, delta.z);
    }
    if (this.pts) {
      const ps = this.startPoints();
      this.movePoints(ps, D);
      this.finishPoints(ps, `${what} points`, false);
    } else {
      const start = this.objs.map((o) => ({ o, w: o.matrixWorld.clone(), before: snap(o) }));
      for (const st of start) setWorld(st.o, _m2.multiplyMatrices(D, st.w));
      for (const st of start) st.after = snap(st.o);
      this.commit(start, what);
    }
    this.sync();
  }

  /** The dot's drag: the nearest surface under the pointer that isn't the selection itself (or the ground), or null. */
  surfaceAt(e) {
    const app = this.app, ray = this.ray(e), col = app.collider;
    const mine = (o) => { for (let p = o; p; p = p.parent) if (this.objs.includes(p)) return true; return false; };
    let best = null;
    if (col && !this.pts) {
      const hits = col.geometry.boundsTree.raycast(ray, THREE.DoubleSide).sort((a, b) => a.distance - b.distance);
      for (const hh of hits) {
        const o = objectForFace(col, hh.faceIndex);
        if (o && (mine(o) || !visible(o))) continue;
        const n = hh.face.normal.clone().transformDirection(col.matrixWorld);
        if (n.dot(ray.direction) > 0) n.negate(); // the side facing the camera
        best = { p: hh.point.clone(), n, t: hh.distance };
        break;
      }
    } else if (this.pts) { // mesh edit: other meshes in the scene (the edited mesh's own points are moving)
      const list = [];
      app.viewer.scene.traverse((o) => { if (o.isMesh && o !== this.pts.mesh && visible(o) && !o.userData.measurePart && !o.userData.lookPart && o.geometry?.attributes?.position) list.push(o); });
      const hit = this.rc.intersectObjects(list, false).find((x) => x.face);
      if (hit) {
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        if (n.dot(ray.direction) > 0) n.negate();
        best = { p: hit.point.clone(), n, t: hit.distance };
      }
    }
    const gy = app.walkGroundY?.();
    if (gy != null && ray.direction.y < -1e-4) { // the ground plane, when nearer
      const t = (gy - ray.origin.y) / ray.direction.y;
      if (t > 0 && (!best || t < best.t)) best = { p: ray.at(t, new THREE.Vector3()), n: new THREE.Vector3(0, 1, 0), t };
    }
    return best;
  }

  onUp(e, cancel = false) {
    const d = this.drag;
    if (!d || (e.pointerId != null && e.pointerId !== d.id)) return;
    e.stopPropagation?.();
    this.drag = null;
    this.hideTip();
    document.body.classList.remove('gizmo-drag');
    this.app.orbit.enabled = this.app.mode.orbit;
    try { this.el.releasePointerCapture(d.id); } catch { /* ignore */ }
    if (d.pivot) { endPivotEdit(this, d, cancel); this.setHover(null); return; }
    if (!cancel) followCustom(this); // a moved / turned pivot goes along with the selection
    const what = { move: 'Move', plane: 'Move', free: 'Move', rotate: 'Rotate', scale: 'Scale', scale2: 'Scale' }[d.h.kind];
    if (d.dup && (cancel || !d.far)) { // Alt-click without a drag (or Esc): no copies after all
      for (const st of d.start) put(st.o, st.before);
      const stack = this.app.undoStack || [];
      if (stack[stack.length - 1] === d.dup) stack.pop();
      d.dup.take();
      this.sync();
      return;
    }
    // a click on a handle (no drag): type how much instead — on the centre ball: pick the pivot among balls
    if (!cancel && !d.moved) setTimeout(() => (d.h.kind === 'free' ? openGizmoMenu(this, d.x0, d.y0) : this.openEdit(d.h, d.x0, d.y0, d.cmd || !!d.h.uni)), 0); // ⌘+click on a scale cube / square: one factor for X, Y and Z
    if (d.pts) {
      const weld = !cancel && d.moved && d.weldTo != null;
      const gone = weld ? weldOnto(d.pts, d.weldTo) : 0;
      this.finishPoints(d.pts, weld ? 'Weld points' : `${what} points`, cancel || !d.moved);
      if (weld && d.pts.groups.length === 1) this.app.toast(`Welded onto the point${gone ? ` · −${gone} triangle${gone > 1 ? 's' : ''}` : ''} · ⌘Z undoes`, '', 1600);
      this.sync(); return;
    }
    if (cancel) { for (const st of d.start) put(st.o, st.before); this.app.onTransformed(true); this.sync(); return; }
    for (const st of d.start) st.after = snap(st.o);
    this.commit(d.start, what);
    if (d.dup) { // the copy and its move: one undo step
      const stack = this.app.undoStack || [], i = stack.indexOf(d.dup);
      if (i >= 0 && i === stack.length - 2) {
        const move = stack.pop(); stack.pop();
        const pair = (top, below) => () => { const rt = top(), rb = below(); return () => { const ub = rb(), ut = rt(); return pair(ut, ub); }; };
        stack.push({ undo: pair(move.undo, d.dup.undo) });
      }
      const n = d.start.length;
      this.app.toast(`${n > 1 ? `${n} copies` : 'Copy'} made (Alt) — ⌘Z to undo`, '', 1200);
    }
    this.sync();
  }

  // ------------------------------------------------------------------ mesh edit: moving the selected points

  /** Before a drag or a field edit: the selected points as they are (and a snapshot for undo). */
  startPoints(norm = this.space === 'local') {
    const { mesh, v, d } = this.pts;
    const geom = d.geom, groups = [];
    for (let g = 0; g < d.ng; g++) if (v.sel[g]) groups.push(g);
    const gp0 = new Float32Array(groups.length * 3);
    groups.forEach((g, k) => { gp0[3 * k] = d.gp[3 * g]; gp0[3 * k + 1] = d.gp[3 * g + 1]; gp0[3 * k + 2] = d.gp[3 * g + 2]; });
    const selVerts = v.selectedVerts(d);
    // the selected vertices and the ones sharing a triangle with them (their normals change too)
    const near = new Set(selVerts), I = geom.index.array, nI = geom.index.count;
    for (let i = 0; i + 2 < nI; i += 3) {
      const a = I[i], b = I[i + 1], c = I[i + 2];
      if (v.sel[d.gid[a]] || v.sel[d.gid[b]] || v.sel[d.gid[c]]) { near.add(a); near.add(b); near.add(c); }
    }
    mesh.updateWorldMatrix(true, false);
    const ps = { mesh, v, d, geom, groups, gp0, selVerts, near, snap: v.snapshot(geom, [...near]),
      M: mesh.matrixWorld.clone(), Minv: mesh.matrixWorld.clone().invert() };
    if (norm) ps.norm = this.normInfo(ps);
    return ps;
  }

  /**
   * Local axes in mesh edit: along the normals. Each point's own direction out of the surface (moving along the
   * gizmo's Y), and the selection's separate pieces, each with its own centre and axes (moving across, turning,
   * scaling) — one face of a cube and the opposite one both go out, each grows around its own middle.
   */
  normInfo(ps) {
    const { mesh, v, d, groups, M } = ps, k = new Map(groups.map((g, i) => [g, i]));
    const want = new Uint8Array(d.ng); for (const g of groups) want[g] = 1;
    const dirs = pointDirs(v, d, M, want);
    const G0 = new THREE.Matrix4().compose(this.proxy.position, this.proxy.quaternion, new THREE.Vector3(1, 1, 1));
    const isl = islands(v, d).map((list) => {
      const mask = new Uint8Array(d.ng); for (const g of list) mask[g] = 1;
      const ctx = { mesh, v, d };
      const Q = list.length > 1 ? pointsFrame(ctx, new THREE.Quaternion(), mask) : this.proxy.quaternion.clone();
      const c = pointsPivot(ctx, Q, new THREE.Vector3(), 'center', mask);
      return { ks: list.map((g) => k.get(g)), Q, c, X: new THREE.Vector3(1, 0, 0).applyQuaternion(Q), Z: new THREE.Vector3(0, 0, 1).applyQuaternion(Q) };
    });
    return { G0, G0inv: G0.clone().invert(), isl, dirs: Float32Array.from(groups.flatMap((g) => [dirs[3 * g], dirs[3 * g + 1], dirs[3 * g + 2]])) };
  }

  /** Put the points at D × where they started (D in world space), live: positions, overlays, the cache. */
  movePoints(ps, D) {
    const { d, geom, groups, gp0, v } = ps, pos = geom.attributes.position, P = d.P;
    const L = new THREE.Matrix4().multiplyMatrices(ps.Minv, D).multiply(ps.M), q = new THREE.Vector3();
    const out = ps.norm ? this.normPlace(ps, D) : null;
    const Q = out || new Float32Array(gp0.length);
    if (!out) groups.forEach((g, k) => { q.set(gp0[3 * k], gp0[3 * k + 1], gp0[3 * k + 2]).applyMatrix4(L).toArray(Q, 3 * k); });
    mirrorMove(v, d, groups, gp0, Q); // Symmetry: the − side follows its twins, mirrored
    groups.forEach((g, k) => {
      q.fromArray(Q, 3 * k);
      d.gp[3 * g] = q.x; d.gp[3 * g + 1] = q.y; d.gp[3 * g + 2] = q.z;
      for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) {
        const vi = d.gItems[j];
        pos.setXYZ(vi, q.x, q.y, q.z);
        P[3 * vi] = q.x; P[3 * vi + 1] = q.y; P[3 * vi + 2] = q.z;
      }
    });
    pos.needsUpdate = true;
    // the points are still the same points (welded the same way): keep the cache valid for the new version
    d.sig = `${geom.userData.editVer || 0}:${pos.version}:${geom.index.count}:${pos.count}`;
    v.showPoints();
  }

  /** Local in mesh edit: where each point goes for D (the gizmo's move / turn / scale), piece by piece, in the mesh's space. */
  normPlace(ps, D) {
    const { gp0, M, Minv, norm } = ps, out = new Float32Array(gp0.length);
    const X = new THREE.Matrix4().multiplyMatrices(norm.G0inv, D).multiply(norm.G0), e = X.elements;
    const pure = Math.abs(e[0] - 1) + Math.abs(e[5] - 1) + Math.abs(e[10] - 1) + Math.abs(e[1]) + Math.abs(e[2]) + Math.abs(e[4]) + Math.abs(e[6]) + Math.abs(e[8]) + Math.abs(e[9]) < 1e-9;
    const p = new THREE.Vector3(), off = new THREE.Vector3(), Di = new THREE.Matrix4(), R = new THREE.Matrix4();
    for (const I of norm.isl) {
      if (pure) off.set(0, 0, 0).addScaledVector(I.X, e[12]).addScaledVector(I.Z, e[14]);
      else {
        R.makeRotationFromQuaternion(I.Q);
        Di.makeTranslation(I.c.x, I.c.y, I.c.z).multiply(R).multiply(X).multiply(R.clone().invert()).multiply(new THREE.Matrix4().makeTranslation(-I.c.x, -I.c.y, -I.c.z));
      }
      for (const k of I.ks) {
        p.fromArray(gp0, 3 * k).applyMatrix4(M);
        if (pure) { // across: the piece's own X / Z; along Y: each point out along its own normal
          p.add(off);
          p.x += norm.dirs[3 * k] * e[13]; p.y += norm.dirs[3 * k + 1] * e[13]; p.z += norm.dirs[3 * k + 2] * e[13];
        } else p.applyMatrix4(Di);
        p.applyMatrix4(Minv);
        out[3 * k] = p.x; out[3 * k + 1] = p.y; out[3 * k + 2] = p.z;
      }
    }
    return out;
  }

  /** After the drag: normals, bounds, collider and one undo step (or back where they were when cancelled). */
  finishPoints(ps, label, cancel) {
    const { v, geom } = ps;
    if (cancel) { this.movePoints(ps, new THREE.Matrix4()); this.syncInputs(); return; }
    v.smoothNormals(geom, ps.near);
    v.changed(geom);
    v.pushUndo(geom, ps.snap, ps.selVerts, label);
    v.selectVerts(ps.selVerts); // the cache is rebuilt for the edited mesh: select the same points again
    this.syncInputs();
  }

  /** One undo step for the states (each {o, before, after}); nothing if nothing changed. */
  commit(states, what = 'Transform') {
    const ch = states.filter((s) => s.after && !same(s.before, s.after));
    if (!ch.length) { this.app.onTransformed(true); return; }
    if (ch[0].o.userData.onCommit) { ch[0].o.userData.onCommit(what); this.app.onTransformed(true); return; } // it keeps its own history
    for (const s of ch) {
      if (!ORIG.has(s.o)) ORIG.set(s.o, s.before);
      s.o.userData.moved = !same(s.after, ORIG.get(s.o)); // back as in the file: nothing to remember
    }
    const app = this.app;
    const apply = (k) => { for (const s of ch) put(s.o, s[k]); app.onTransformed(true); this.sync(); };
    const undo = () => { apply('before'); app.toast(`Undo ${what.toLowerCase()}`, '', 900); return () => { apply('after'); return undo; }; };
    app.pushUndo({ undo });
    app.onTransformed(true);
  }

  // ------------------------------------------------------------------ the Transform section (right panel)

  /** The values the fields show: {pos, rot (degrees), scale} or null. Multi: the centre only. */
  values() {
    const pts = this.app.meshEdit ? this.pointsCtx() : null;
    if (pts) {
      const q = this.space === 'local' ? pointsFrame(pts) : new THREE.Quaternion();
      const centre = pointsPivot(pts, q);
      return { multi: true, points: pts.v.count, centre, pos: centre.clone(), rot: new THREE.Vector3(), scale: new THREE.Vector3(1, 1, 1) };
    }
    const t = this.targets();
    if (!t.length) return null;
    const o = t[0];
    const centre = pivotOf(t, this.frameQuat(t)); // the pivot: where the gizmo is (Pivot in the panel)
    const local = this.space === 'local';
    let pos;
    if (t.length > 1 || !local) pos = centre;
    else pos = o.getWorldPosition(new THREE.Vector3()); // its origin in the scene: 0, 0, 0 is the grid's centre
    const e = new THREE.Euler().setFromQuaternion(local ? o.quaternion : o.getWorldQuaternion(new THREE.Quaternion()));
    return { multi: t.length > 1, mirror: t.every((x) => x.userData.symPlane), centre, pos, size: sizeOf(t, this.frameQuat(t)), rot: new THREE.Vector3(e.x * DEG, e.y * DEG, e.z * DEG), scale: o.scale.clone() };
  }

  /** shape: the Parametric shape's rows (primpanel.js) — they take the place of Size (the same sizes, from its parameters). */
  panelHtml(shape = '') {
    const v = this.values();
    if (!v) return '';
    const local = this.space === 'local';
    const field = (kind, ax, val, unit, title) => `<label class="xf-field" title="${title}"><span class="xf-ax ax-${NM[ax].toLowerCase()}" data-k="${kind}" data-a="${ax}" title="Drag to change ${NM[ax]}">${NM[ax]}</span><input type="number" step="any" data-k="${kind}" data-a="${ax}" data-drag-step="${kind === 'scale' ? 0.01 : 1}" value="${kind === 'pos' ? posIn(val[ax]) : num(val[ax], PREC[kind])}" aria-label="${title} ${NM[ax]}"></label>`;
    const KEY = { pos: 'p', rot: 'q', scale: 's' }, NAME = { pos: 'position', rot: 'rotation', scale: 'scale' };
    const tg = this.targets();
    const reset = (kind) => {
      const ch = tg.some((o) => !o[{ pos: 'position', rot: 'quaternion', scale: 'scale' }[kind]].equals(origOf(o)[KEY[kind]]));
      return `<button type="button" class="icon-btn xf-reset" data-reset="${kind}" ${ch ? '' : 'disabled'} title="${ch ? `Reset ${NAME[kind]}: back to the file's` : `The ${NAME[kind]} is as in the file`}">${icon('reset')}</button>`;
    };
    const row = (kind, label, val, unit, title, extra = v.points ? '' : reset(kind)) => // unit: in the label's tooltip
      `<div class="xf-row"><span class="xf-label" title="${title}">${label} <span class="xf-unit">${unit}</span></span><div class="xf-fields">${SHOW.map((a) => field(kind, a, val, unit, title)).join('')}</div>${extra}</div>`;
    const pu = sizeUnit();
    const posTitle = v.points ? `The centre of the selected points, in the scene (${pu})` : v.multi || !local ? `The pivot (see Pivot) in the scene (${pu})` : `Origin of the layer in the scene — 0, 0, 0 is the centre of the grid (${pu})`;
    const pv = settings.gizmoPivot || 'bottom';
    const opt = (id, label) => `<option value="${id}"${pv === id ? ' selected' : ''}>${label}</option>`;
    const pivotRow = `<div class="xf-row"><span class="xf-label" title="Where the gizmo sits; turning and scaling happen around it. Box points follow the axes (Global / Local). Shift+W: the next one">Pivot</span>
      <select class="xf-pivot" data-pivot aria-label="Pivot">
        ${PIVOTS.slice(0, 3).map((x) => opt(...x)).join('')}
        <optgroup label="Sides">${PIVOTS.slice(3, 7).map((x) => opt(...x)).join('')}</optgroup>
        <optgroup label="Origins">${PIVOTS.slice(7).map((x) => opt(...x)).join('')}</optgroup>
      </select></div>`;
    return `<div class="divider"></div>
      <div class="section-title">Transform</div>
      <div class="xf-head">
        <div class="segmented small xf-space" role="radiogroup" aria-label="Axes">
          <button type="button" data-sp="world" class="${local ? '' : 'active'}" title="Global: the scene's axes, Z up (W switches)">Global</button>
          <button type="button" data-sp="local" class="${local ? 'active' : ''}" title="Local: the layer's own axes (W switches)">Local</button>
        </div>
        <button type="button" class="icon-btn xf-gz${settings.gizmo !== false ? ' active' : ''}" data-gz title="${settings.gizmo !== false ? 'Hide' : 'Show'} the gizmo in the view">${icon('gizmo')}</button>
      </div>
      ${v.points || v.mirror ? '' : pivotRow}
      ${row('pos', 'Position', v.pos, sizeUnit(), posTitle)}
      ${v.points ? '' : v.multi ? '<div class="xf-hint">Rotate and scale several layers with the gizmo</div>' : `
      ${row('rot', 'Rotation', v.rot, '°', local ? 'Rotation in its parent (degrees, XYZ order)' : 'Rotation in the scene (degrees, XYZ order)')}
      ${row('scale', 'Scale', v.scale, '×', 'Scale factor of the layer (1 = as in the file)')}`}
      ${v.points ? '' : this.sizeRow(v, local, !!shape)}${shape}`;
  }

  /** Transform → Size: the real size of the selection along the axes (Global: the scene's, Local: its own). */
  sizeRow(v, local, unitsOnly = false) {
    const u = sizeUnit(), lock = !!settings.sizeLock;
    const title = `${v.multi ? 'Size of the selection' : 'Size of the layer'} along the ${local ? 'layer\'s own' : 'scene\'s'} axes — type a size to scale it (a number is in ${u}; 120cm, 1.2m, 45" work too). ↑ / ↓: 1 ${u}, Shift ×10`;
    const field = (ax) => `<label class="xf-field xf-size" title="${title}"><span class="xf-ax ax-${NM[ax].toLowerCase()}" data-k="size" data-a="${ax}" title="Drag to change ${NM[ax]}">${NM[ax]}</span><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" data-k="size" data-a="${ax}" value="${fmtSize(v.size[ax])}" aria-label="Size ${NM[ax]} in ${u}"></label>`;
    return `${unitsOnly ? '' : `<div class="xf-row"><span class="xf-label" title="${title}">Size <span class="xf-unit">${u}</span></span><div class="xf-fields">${SHOW.map(field).join('')}</div>
      <button type="button" class="icon-btn xf-reset xf-lock${lock ? ' active' : ''}" data-size-lock aria-pressed="${lock}" title="${lock ? 'Proportions locked: one size changes the others with it — click to unlock' : 'Lock proportions: one size changes the others with it'}">${icon(lock ? 'lock' : 'unlock')}</button></div>`}
      <div class="xf-row"><span class="xf-label" title="Units for lengths in the whole app: sizes, positions, dimension lines, readouts (also in Settings → Display)">Units</span>
        <div class="segmented small xf-units" role="radiogroup" aria-label="Units">${SIZE_UNITS.map((x) => `<button type="button" role="radio" aria-checked="${x === u}" class="${x === u ? 'active' : ''}" data-units="${x}" title="${{ mm: 'Millimetres', cm: 'Centimetres', m: 'Metres' }[x]} — everywhere in the app">${x}</button>`).join('')}</div></div>`;
  }

  bindPanel(el) {
    el.querySelectorAll('[data-sp]').forEach((b) => { b.onclick = () => this.setSpace(b.dataset.sp); });
    el.querySelector('[data-gz]')?.addEventListener('click', () => this.toggle());
    el.querySelector('[data-pivot]')?.addEventListener('change', (e) => { setSetting('gizmoPivot', e.target.value); this.sync(); this.app.renderSelection(); });
    el.querySelectorAll('[data-reset]').forEach((b) => { b.onclick = () => this.resetPart(b.dataset.reset); });
    el.querySelectorAll('[data-units]').forEach((b) => { b.onclick = () => { setSetting('units', b.dataset.units); this.app.toast(`Units: ${b.dataset.units} (whole app)`, '', 900); }; });
    el.querySelector('[data-size-lock]')?.addEventListener('click', () => { setSetting('sizeLock', !settings.sizeLock); this.app.renderSelection(); });
    el.querySelectorAll('.xf-size input').forEach((inp) => {
      inp.addEventListener('change', () => {
        const val = parseLength(inp.value);
        if (val == null || !(val > 0)) { this.syncInputs(); return; }
        this.begin();
        this.setField('size', inp.dataset.a, val);
        this.end();
        this.app.renderSelection(); // with the lock the other two change too
      });
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') inp.blur();
        else if (e.key === 'Escape') { this.syncInputs(true); inp.blur(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { // a step of the shown unit (Shift ×10)
          e.preventDefault();
          const cur = parseLength(inp.value);
          if (cur == null) return;
          const step = UNIT_M[sizeUnit()] * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
          const nv = Math.max(UNIT_M[sizeUnit()] / 10, cur + step);
          this.begin(); this.setField('size', inp.dataset.a, nv); this.end();
          inp.value = fmtSize(nv);
          this.syncInputs();
        }
      });
    });
    el.querySelectorAll('.xf-field:not(.xf-size) input[data-k]').forEach((inp) => {
      inp.addEventListener('change', () => {
        let val = parseFloat(String(inp.value).replace(',', '.'));
        if (!Number.isFinite(val)) { this.syncInputs(); return; }
        if (inp.dataset.k === 'pos') val *= UNIT_M[sizeUnit()];
        this.begin();
        this.setField(inp.dataset.k, inp.dataset.a, val);
        this.end();
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') inp.blur();
        else if (inp.dataset.k === 'rot' && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { // Shift+↑ / ↓: the next 15°
          e.preventDefault();
          inp.value = snapDeg(inp.value, e.key === 'ArrowUp' ? 1 : -1);
          inp.dispatchEvent(new Event('change'));
        }
        e.stopPropagation();
      });
    });
    // drag the axis letter (like Figma): position 1 cm / rotation 1° / scale 1 % a pixel; Shift × the Shift multiplier
    el.querySelectorAll('.xf-ax[data-k]').forEach((ax) => {
      ax.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const inp = ax.parentElement.querySelector('input');
        const k = ax.dataset.k, a = ax.dataset.a;
        const v0 = this.values();
        if (!v0) return;
        if (k === 'size' && !(v0.size[a] > 0)) return;
        const start = v0[k][a], x0 = e.clientX;
        this.begin();
        ax.setPointerCapture(e.pointerId);
        document.body.classList.add('xf-scrub');
        const move = (ev) => {
          const step = (k === 'size' ? UNIT_M[sizeUnit()] : k === 'pos' ? unitStep() : { rot: 1, scale: 0.01 }[k]) * (ev.shiftKey ? settings.shiftMult || 10 : 1);
          let val = start + Math.round(ev.clientX - x0) * step;
          if (k === 'rot' && ev.shiftKey) val = Math.round((start + (ev.clientX - x0)) / ROT_SNAP) * ROT_SNAP; // Shift: whole 15° steps
          if (k === 'scale' || k === 'size') val = Math.max(val, k === 'size' ? UNIT_M[sizeUnit()] / 10 : 1e-4);
          this.setField(k, a, val);
          inp.value = k === 'size' ? fmtSize(val) : k === 'pos' ? posIn(val) : num(val, PREC[k]);
          if (k === 'size') this.syncInputs();
        };
        const stop = () => {
          ax.removeEventListener('pointermove', move); ax.removeEventListener('pointerup', stop); ax.removeEventListener('pointercancel', stop);
          document.body.classList.remove('xf-scrub');
          this.end();
        };
        ax.addEventListener('pointermove', move); ax.addEventListener('pointerup', stop); ax.addEventListener('pointercancel', stop);
      });
    });
  }

  /** Put the current values in the fields (while dragging the gizmo; not the one being typed in). */
  syncInputs(all = false) {
    const el = document.querySelector('#design-selection');
    const v = this.values();
    if (!el || !v) return;
    for (const inp of el.querySelectorAll('.xf-field input')) {
      if (inp === document.activeElement && !all) continue;
      const val = v[inp.dataset.k]?.[inp.dataset.a];
      if (val != null) inp.value = inp.dataset.k === 'size' ? fmtSize(val) : inp.dataset.k === 'pos' ? posIn(val) : num(val, PREC[inp.dataset.k]);
    }
  }

  begin() {
    this.editPts = this.app.meshEdit && (this.pts = this.pointsCtx()) ? this.startPoints(false) : null; // the fields: the scene's axes
    if (this.editPts) this.editPivot0 = this.values().pos.clone();
    this.edit = this.targets().map((o) => ({ o, before: snap(o) }));
  }

  end() {
    if (this.editPts) { const ps = this.editPts; this.editPts = null; this.finishPoints(ps, 'Move points', false); this.sync(); return; }
    const st = this.edit || [];
    this.edit = null;
    for (const s of st) s.after = snap(s.o);
    this.commit(st);
    this.syncInputs();
  }

  /** A field changed: kind pos / rot / scale, axis x / y / z. Turns and sizes keep the selection's centre in place. */
  setField(kind, axis, val) {
    if (this.editPts) { // mesh edit: the points move so that their pivot gets the value (one axis per edit)
      if (kind !== 'pos') return;
      const p0 = this.editPivot0, dd = new THREE.Vector3();
      dd[axis] = val - p0[axis];
      this.movePoints(this.editPts, new THREE.Matrix4().makeTranslation(dd.x, dd.y, dd.z));
      this.place();
      return;
    }
    const t = this.targets();
    const v = this.values();
    if (!t.length || !v) return;
    const local = this.space === 'local';
    if (kind === 'size') { // scale along the frame's axis (all three with the lock) about the pivot
      const old = v.size[axis];
      if (!(old > 1e-9) || !(val > 0)) return;
      const f = val / old, s = new THREE.Vector3(1, 1, 1);
      if (settings.sizeLock) s.setScalar(f); else s[axis] = f;
      const q = this.frameQuat(t), c = v.centre;
      const M = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q))
        .multiply(new THREE.Matrix4().makeScale(s.x, s.y, s.z))
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(q.clone().invert()))
        .multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
      for (const o of t) setWorld(o, _m2.multiplyMatrices(M, o.matrixWorld));
      this.app.onTransformed(false);
      this.place();
      return;
    }
    if (kind === 'pos') {
      {
        const d = _v.set(0, 0, 0); d[axis] = val - v.pos[axis];
        _m.makeTranslation(d.x, d.y, d.z);
        for (const o of t) setWorld(o, _m2.multiplyMatrices(_m, o.matrixWorld));
      }
    } else {
      const o = t[0], c = v.centre;
      const cl = o.worldToLocal(c.clone()); // the centre stays where it is
      if (kind === 'rot') {
        const r = v.rot.clone(); r[axis] = val;
        _q.setFromEuler(new THREE.Euler(r.x / DEG, r.y / DEG, r.z / DEG));
        if (local) o.quaternion.copy(_q);
        else { // the turn in the scene → the turn in its parent
          const pq = o.parent ? o.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
          o.quaternion.copy(pq.invert().multiply(_q));
        }
      } else {
        o.scale[axis] = val;
      }
      o.updateMatrixWorld(true);
      const nc = o.localToWorld(cl);
      if (o.parent) {
        const a = o.parent.worldToLocal(c.clone()), b = o.parent.worldToLocal(nc.clone());
        o.position.add(a.sub(b));
      } else o.position.add(_v2.copy(c).sub(nc));
      o.updateMatrixWorld(true);
    }
    this.app.onTransformed(false);
    this.place();
  }

  /** Reset: position, rotation or scale of the selected layers back to the file's (one undo step). */
  resetPart(kind) {
    const prop = { pos: 'position', rot: 'quaternion', scale: 'scale' }[kind], key = { pos: 'p', rot: 'q', scale: 's' }[kind];
    this.begin();
    for (const o of this.targets()) { o[prop].copy(origOf(o)[key]); o.updateMatrixWorld(true); }
    this.end();
    this.app.toast(`${{ pos: 'Position', rot: 'Rotation', scale: 'Scale' }[kind]} reset`, '', 900);
  }

  /**
   * Click on the centre ball: a ball at every place the pivot can be (box centre, bottom, top, the four sides, the
   * layer's and the scene's origin); hover one for its name, click it to put the pivot there. Esc / a click away closes.
   */
  openPivotPick() {
    this.closePivotPick();
    if (!this.root.visible || this.pts || this.targets().every((o) => o.userData.symPlane)) return; // mesh edit: always the centre of the points; a mirror: its middle
    const el = this.pickEl = document.createElement('div');
    el.className = 'pivot-pick';
    const cur = settings.gizmoPivot || 'bottom';
    // lines joining the opposite dots (left–right, front–back, top–bottom): they cross in the middle
    const AXC = { left: 0, right: 0, bottom: 1, top: 1, front: 2, back: 2 }; // (a spoke in its axis's colour)
    const lines = PIVOT_LINES.map(([a, b]) => `<line class="ax${AXC[b]}" data-a="${a}" data-b="${b}"/>`).join('');
    el.innerHTML = PIVOTS.map(([id, label]) => `<button type="button" class="pv-ball${id === cur ? ' on' : ''}" data-pv="${id}" aria-label="Pivot: ${label}" data-label="${label}${id === cur ? ' — now' : ''}"></button>`).join('')
      + `<svg class="pv-lines"><g class="pv-box">${'<line/>'.repeat(12)}</g>${lines}</svg>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pv]');
      if (!b) return;
      e.stopPropagation();
      const id = b.dataset.pv, label = PIVOTS.find((x) => x[0] === id)[1];
      this.closePivotPick();
      setSetting('gizmoPivot', id);
      this.sync();
      this.app.renderSelection();
      this.app.toast(`Pivot: ${label}`, '', 1000);
    });
    // a click away closes it; a drag (orbit, pan, pinch) or the wheel moves the view and it stays open
    this._pickAway = (e) => { if (!el.contains(e.target)) this._pickDown = { x: e.clientX, y: e.clientY, n: (this._pickDown?.n || 0) + 1, multi: (this._pickDown?.n || 0) > 0 }; };
    this._pickUp = (e) => {
      const d = this._pickDown; if (!d) return;
      if (--d.n > 0) { d.multi = true; return; }
      this._pickDown = null;
      if (!d.multi && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && !el.contains(e.target)) this.closePivotPick();
    };
    setTimeout(() => window.addEventListener('pointerup', this._pickUp, true), 0);
    this._pickKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.closePivotPick(); } };
    setTimeout(() => { window.addEventListener('pointerdown', this._pickAway, true); window.addEventListener('keydown', this._pickKey, true); }, 0);
    this.root.visible = false; this.setHover(null); // the gizmo hides while the dots show
    this.updatePivotPick();
  }

  closePivotPick() {
    if (!this.pickEl) return;
    this.pickEl.remove(); this.pickEl = null;
    this.sync(); // (the gizmo back)
    window.removeEventListener('pointerdown', this._pickAway, true);
    window.removeEventListener('pointerup', this._pickUp, true);
    window.removeEventListener('keydown', this._pickKey, true);
    this._pickDown = null;
  }

  /** Every frame while open: the balls follow the view (and the selection). */
  updatePivotPick() {
    const el = this.pickEl;
    if (!el) return;
    if (!this.objs.length || this.drag) { this.closePivotPick(); return; }
    el.style.clipPath = viewClip(this.app.viewer.renderer.domElement); // (the dots and lines stay off the panels)
    const q = this.proxy.quaternion, cam = this.app.viewer.camera, r = this.el.getBoundingClientRect();
    const placed = [], at = {}, W = {};
    for (const b of el.querySelectorAll('.pv-ball')) {
      const p = this.pts ? pointsPivot(this.pts, q, new THREE.Vector3(), b.dataset.pv) : pivotOf(this.objs, q, new THREE.Vector3(), b.dataset.pv);
      W[b.dataset.pv] = p;
      const s = p.clone().project(cam);
      if (s.z > 1 || s.z < -1) { b.hidden = true; continue; } // behind the camera
      let x = r.left + (s.x + 1) / 2 * r.width, y = r.top + (1 - s.y) / 2 * r.height;
      // the same spot as another ball (e.g. the origin on the bottom): set it a little aside
      for (let k = 0; k < 4 && placed.some(([px, py]) => Math.hypot(px - x, py - y) < 12); k++) { x += 14; y += 10; }
      placed.push([x, y]); at[b.dataset.pv] = [x, y];
      const off = x < r.left - 8 || x > r.right + 8 || y < r.top - 8 || y > r.bottom + 8;
      b.hidden = off;
      b.style.translate = `${Math.round(x)}px ${Math.round(y)}px`; // (not transform: the hover scale would scale the offset too)
    }
    // the sides facing away from the camera: their dot and spoke dimmed
    const C = W.center, camP = cam.getWorldPosition(new THREE.Vector3()), away = {};
    for (const b of el.querySelectorAll('.pv-ball')) {
      const P = W[b.dataset.pv], n = P && C ? P.clone().sub(C) : null;
      away[b.dataset.pv] = !!n && n.lengthSq() > 1e-12 && PIVOT_LINES.some(([, s]) => s === b.dataset.pv) && n.dot(camP.clone().sub(P)) < 0;
      b.classList.toggle('away', away[b.dataset.pv]);
    }
    // the bounding box: its corners from the side dots (centre + one offset per axis), its 12 edges
    const box = el.querySelectorAll('.pv-box line'), ax = [['left', 'right'], ['bottom', 'top'], ['back', 'front']];
    const ok = C && ax.every((pr) => pr.every((k) => W[k]));
    if (ok) {
      const corner = (bits) => { const v = C.clone(); ax.forEach((pr, i) => v.add(W[pr[(bits >> i) & 1]].clone().sub(C))); const s = v.project(cam); return s.z > 1 || s.z < -1 ? null : [r.left + (s.x + 1) / 2 * r.width, r.top + (1 - s.y) / 2 * r.height]; };
      const cs = Array.from({ length: 8 }, (_, i) => corner(i)), edges = [];
      for (let a = 0; a < 8; a++) for (let i = 0; i < 3; i++) if (!(a & (1 << i))) edges.push([a, a | (1 << i)]);
      edges.forEach(([a, b], n) => { const A = cs[a], B = cs[b], ln = box[n]; ln.style.display = A && B ? '' : 'none'; if (A && B) { ln.setAttribute('x1', A[0]); ln.setAttribute('y1', A[1]); ln.setAttribute('x2', B[0]); ln.setAttribute('y2', B[1]); } });
    } else box.forEach((ln) => { ln.style.display = 'none'; });
    for (const ln of el.querySelectorAll('.pv-lines > line')) {
      ln.classList.toggle('away', !!away[ln.dataset.b]);
      const A = at[ln.dataset.a], B = at[ln.dataset.b];
      ln.style.display = A && B ? '' : 'none';
      if (A && B) { ln.setAttribute('x1', A[0]); ln.setAttribute('y1', A[1]); ln.setAttribute('x2', B[0]); ln.setAttribute('y2', B[1]); }
    }
  }

  /** Shift+W: the next pivot (the order of the Pivot list). */
  nextPivot() {
    if (this.pts) return; // mesh edit: always the centre of the points
    const i = PIVOTS.findIndex(([id]) => id === (settings.gizmoPivot || 'bottom'));
    const [id, label] = PIVOTS[(i + 1) % PIVOTS.length];
    setSetting('gizmoPivot', id);
    this.sync();
    this.app.renderSelection();
    this.app.toast(`Pivot: ${label} (Shift+W)`, '', 1000);
  }

  setSpace(sp) {
    setSetting('gizmoSpace', sp === 'local' ? 'local' : 'world');
    this.sync();
    this.app.renderSelection();
    this.app.toast(sp === 'local' ? 'Local axes — the layer\'s own (W)' : 'Global axes — the scene\'s (W)', '', 1000);
  }

  toggle() {
    setSetting('gizmo', settings.gizmo === false);
    this.sync();
    this.app.renderSelection();
    this.app.toast(settings.gizmo !== false ? 'Gizmo on' : 'Gizmo off', '', 900);
  }
}

/** Give o this world matrix (through its parent; a shear, from scaling a turned layer per axis, is dropped). */
export { snap as snapTransform, setWorld as setWorldMatrix };
/** A moved layer's transform from the file (for Reset), read / replaced when the layer changes parent; null clears it. */
export const origTransform = { get: (o) => ORIG.get(o) || null, set: (o, v) => { if (v) ORIG.set(o, v); else ORIG.delete(o); } };
function setWorld(o, w) {
  if (o.parent) { o.parent.updateMatrixWorld(); _w.copy(o.parent.matrixWorld).invert().multiply(w); } else _w.copy(w);
  _w.decompose(o.position, o.quaternion, o.scale);
  o.updateMatrixWorld(true);
}

/**
 * The pivot of objs (world point, into out): a point of their box measured along the axes q (Global: the
 * scene's, Local: the first layer's), the first layer's origin, or the scene's origin — settings.gizmoPivot.
 */
export function pivotOf(objs, q, out = new THREE.Vector3(), mode = settings.gizmoPivot || 'bottom') {
  if (objs.length && objs.every((o) => o.userData.symPlane)) mode = 'origin'; // a mirror plane / point: always its middle (where it mirrors)
  if (mode === 'world') return out.set(0, 0, 0);
  if (mode === 'origin') return objs[0].getWorldPosition(out);
  const inv = q.clone().invert(), box = new THREE.Box3(), c = new THREE.Vector3();
  for (const o of withMirrors(objs)) { // (a Symmetry group: with its mirrored copies)
    o.updateWorldMatrix(true, true);
    o.traverse((m) => {
      const g = m.geometry;
      if (!g?.attributes?.position || m.userData.measurePart || m.userData.lookPart || (m.userData.symPlane && m !== o)) return; // (a Symmetry's mirror is a marker, not part of its box)
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox;
      if (b.isEmpty()) return;
      for (let i = 0; i < 8; i++) {
        c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld).applyQuaternion(inv);
        box.expandByPoint(c);
      }
    });
  }
  if (box.isEmpty()) return objs[0].getWorldPosition(out);
  box.getCenter(out);
  if (mode === 'bottom') out.y = box.min.y;
  else if (mode === 'top') out.y = box.max.y;
  else if (mode === 'left') out.x = box.min.x;
  else if (mode === 'right') out.x = box.max.x;
  else if (mode === 'front') out.z = box.max.z;
  else if (mode === 'back') out.z = box.min.z;
  return out.applyQuaternion(q);
}

/** The pivot of the selected points (mesh edit), like pivotOf: a point of their box along q, or an origin. */
/** The selected points' box in the frame turned by q. */
function pointsBox({ mesh, d }, q, sel) {
  mesh.updateWorldMatrix(true, false);
  const inv = q.clone().invert(), box = new THREE.Box3(), c = new THREE.Vector3(), M = mesh.matrixWorld;
  for (let g = 0; g < d.ng; g++) {
    if (!sel[g]) continue;
    box.expandByPoint(c.set(d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2]).applyMatrix4(M).applyQuaternion(inv));
  }
  return box;
}

function pointsPivot({ mesh, v, d }, q, out = new THREE.Vector3(), mode = 'center', sel = v.sel) { // mesh edit: always the centre
  if (mode === 'world') return out.set(0, 0, 0);
  mesh.updateWorldMatrix(true, false);
  if (mode === 'origin') return mesh.getWorldPosition(out);
  const box = pointsBox({ mesh, d }, q, sel);
  if (box.isEmpty()) return mesh.getWorldPosition(out);
  box.getCenter(out);
  if (mode === 'bottom') out.y = box.min.y;
  else if (mode === 'top') out.y = box.max.y;
  else if (mode === 'left') out.x = box.min.x;
  else if (mode === 'right') out.x = box.max.x;
  else if (mode === 'front') out.z = box.max.z;
  else if (mode === 'back') out.z = box.min.z;
  return out.applyQuaternion(q);
}

/**
 * Local axes for the selected points (mesh edit): Y along their normal — the selected faces' (area-weighted),
 * else the faces touching the points — X along the edge (two points) or the mesh's X laid onto the plane.
 */
function pointsFrame({ mesh, v, d }, out = new THREE.Quaternion(), mask = v.sel) {
  mesh.updateWorldMatrix(true, false);
  const M = mesh.matrixWorld, gp = d.gp, gid = d.gid, I = d.geom.index?.array, nI = I ? d.geom.index.count : d.geom.attributes.position.count;
  const P = (g, o) => o.set(gp[3 * g], gp[3 * g + 1], gp[3 * g + 2]).applyMatrix4(M);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), full = new THREE.Vector3(), touch = new THREE.Vector3();
  for (let i = 0; i + 2 < nI; i += 3) {
    const ga = gid[I ? I[i] : i], gb = gid[I ? I[i + 1] : i + 1], gc = gid[I ? I[i + 2] : i + 2];
    const na = mask[ga] ? 1 : 0, nb = mask[gb] ? 1 : 0, nc = mask[gc] ? 1 : 0;
    if (!(na | nb | nc)) continue;
    P(ga, a); P(gb, b); P(gc, c);
    b.sub(a); c.sub(a); b.cross(c); // twice the area, along the normal
    if (na & nb & nc) full.add(b); else touch.add(b);
  }
  const n = full.lengthSq() > 1e-20 ? full : touch;
  if (n.lengthSq() < 1e-20) return mesh.getWorldQuaternion(out);
  n.normalize();
  const sel = [];
  for (let g = 0; g < d.ng && sel.length < 3; g++) if (mask[g]) sel.push(g);
  const x = new THREE.Vector3();
  if (sel.length === 2) P(sel[1], x).sub(P(sel[0], a)); // an edge: X along it
  const flat = () => x.addScaledVector(n, -x.dot(n)).lengthSq() < 1e-12;
  if (sel.length !== 2 || flat()) { x.set(1, 0, 0).transformDirection(M); if (flat()) { x.set(0, 0, 1).transformDirection(M); flat(); } }
  x.normalize();
  const z = new THREE.Vector3().crossVectors(x, n);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, z));
}

/** The size (metres) of objs' box along the axes q, as a vector (x, y, z). */
function sizeOf(objs, q) {
  const inv = q.clone().invert(), box = new THREE.Box3(), c = new THREE.Vector3();
  for (const o of withMirrors(objs)) { // (a Symmetry group: with its mirrored copies)
    o.updateWorldMatrix(true, true);
    o.traverse((m) => {
      const g = m.geometry;
      if (!g?.attributes?.position || m.userData.measurePart || m.userData.lookPart || (m.userData.symPlane && m !== o)) return; // (a Symmetry's mirror is a marker, not part of its box)
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox;
      if (b.isEmpty()) return;
      for (let i = 0; i < 8; i++) box.expandByPoint(c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld).applyQuaternion(inv));
    });
  }
  return box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
}

const SIZE_UNITS = ['mm', 'cm', 'm'], UNIT_M = LEN_UNITS;
const sizeUnit = lenUnit;
const POS_DEC = { mm: 0, cm: 1, m: 3 };
/** A position (metres) in the app's unit, for a number field. */
const posIn = (m) => num(m / UNIT_M[sizeUnit()], POS_DEC[sizeUnit()]);
/** A field step of one unit (in metres; 1 cm when the unit is m). */
const unitStep = () => (sizeUnit() === 'm' ? 0.01 : UNIT_M[sizeUnit()]);
/** A size in metres, in the chosen unit, without the unit (mm whole, cm to 0.1, m to 1 mm); the user's decimal mark. */
function fmtSize(m) {
  const u = sizeUnit(), d = { mm: 0, cm: 1, m: 3 }[u];
  const r = +(m / UNIT_M[u]).toFixed(d);
  return (Object.is(r, -0) ? 0 : r).toLocaleString(undefined, { maximumFractionDigits: d, useGrouping: false });
}



// ------------------------------------------------------------------ remembered between sessions

/** The moved layers of a model as [path from its content ('' = all of it), position, quaternion, scale]. */
export function movedPaths(entry) {
  const out = [];
  const walk = (o, path) => {
    if (o.userData.moved) out.push([path.join('/'), o.position.toArray(), o.quaternion.toArray(), o.scale.toArray()]);
    o.children.forEach((c, i) => { if (!c.userData.measure && !c.userData.lookPart) walk(c, [...path, i]); });
  };
  walk(entry.inner, []);
  return out;
}

/** Put moved layers back where they were (after the deleted ones are taken out, as when they were saved). */
export function applyMovedPaths(entry, list = []) {
  for (const [path, p, q, s] of list || []) {
    let o = entry.inner;
    for (const i of path ? path.split('/') : []) { o = o?.children[+i]; }
    if (!o) continue;
    if (!ORIG.has(o)) ORIG.set(o, snap(o)); // as in the file, for Reset
    o.position.fromArray(p); o.quaternion.fromArray(q); o.scale.fromArray(s);
    o.userData.moved = true;
    o.updateMatrixWorld(true);
  }
}

/** The outward direction of the box side the pivot sits on (Pivot: bottom, top, a side), in world, or null. */
function sideDir(q) {
  const v = { bottom: [0, -1, 0], top: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], front: [0, 0, 1], back: [0, 0, -1] }[settings.gizmoPivot || 'bottom'];
  return v ? new THREE.Vector3(...v).applyQuaternion(q) : null;
}

function visible(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }

const AXN = ['X', 'Z', 'Y']; // the names shown: up (the scene's y) is Z, depth (its z) is Y — Z up, as in CAD
const SHOW = ['x', 'z', 'y'], NM = { x: 'X', y: 'Z', z: 'Y' }; // the panel's order: X, Y (depth), Z (up) last
/** A size for the readout: X × Y × Z (the names shown, Z up), the unit written once. */
function sizeText(s) {
  return `${[0, 2, 1].map((i) => fmtSize(s.getComponent(i))).join(' × ')} ${sizeUnit()}`;
}

/** A length for the readout: signed (+ / −) unless sign is false. */
function fmtLen(m, sign = true) { const t = formatLen(Math.abs(m)); return sign ? `${m < -5e-7 ? '−' : '+'}${t}` : t; }

/** A typed length in metres: a number with an optional unit (mm, cm, m, km, in / ", ft / '); null if unreadable. */
export function parseLength(t) {
  const m = String(t).trim().replace(',', '.').replace('−', '-').match(/^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*(mm|cm|m|km|in|"|ft|')?$/i);
  if (!String(t).trim()) return 0;
  if (!m) return null;
  const k = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 }[(m[2] || sizeUnit()).toLowerCase()]; // a bare number: the app's unit
  return parseFloat(m[1]) * k;
}
/** A typed number (degrees), empty = 0; null if unreadable. */
function parseNum(t) {
  const v = String(t).trim().replace(',', '.').replace('−', '-').replace(/°$/, '');
  if (!v) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
/** A typed scale: 1.5, ×1.5, 150 % (empty = 1); null if unreadable or not above 0. */
function parseFactor(t) {
  let v = String(t).trim().replace(',', '.').replace(/^[×x*]\s*/i, '');
  if (!v) return 1;
  const pc = /%$/.test(v);
  const n = Number(v.replace(/%$/, '').trim());
  if (!Number.isFinite(n)) return null;
  const f = pc ? n / 100 : n;
  return f > 0 ? f : null;
}

/**
 * ↑ / ↓ in a typed field: change the number by n steps, keeping what was typed after it. A step is one of the
 * unit written (mm, cm, in), 1 cm in metres, 1° for angles, 1 % for a factor (0.01, or 1 when written as %).
 */
const ROT_SNAP = 15; // Shift with rotation: 15° steps, so 45 and 90 are easy to reach

/** The next multiple of 15° above (dir 1) or below (-1) the number in text, as text. */
function snapDeg(text, dir) {
  const v = parseFloat(String(text).replace(',', '.').replace('−', '-')) || 0;
  return String(dir > 0 ? (Math.floor(v / ROT_SNAP + 1e-6) + 1) * ROT_SNAP : (Math.ceil(v / ROT_SNAP - 1e-6) - 1) * ROT_SNAP);
}

function stepValue(text, unit, n) {
  const t = String(text).trim().replace(',', '.').replace('−', '-');
  const m = t.match(/^([-+]?\d*\.?\d*)\s*(.*)$/);
  const num = m && m[1] && m[1] !== '-' && m[1] !== '+' && m[1] !== '.' ? parseFloat(m[1]) : (unit === '×' ? 1 : 0);
  const suffix = m ? m[2] : '';
  const sx = suffix.toLowerCase();
  let step;
  if (unit === 'm') step = { mm: 1, cm: 1, in: 1, '"': 1, ft: 0.1, "'": 0.1, km: 0.001, m: 0.01 }[sx] ?? (sizeUnit() === 'm' ? 0.01 : 1);
  else if (unit === '°') step = 1;
  else step = sx === '%' ? 1 : 0.01;
  const dec = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9), (m?.[1]?.split('.')[1] || '').length);
  let v = num + n * step;
  if (unit === '×' && v <= 0) v = step; // a factor stays above 0
  const out = v.toFixed(dec).replace(/^-0(\.0+)?$/, '0$1');
  return out + suffix;
}
