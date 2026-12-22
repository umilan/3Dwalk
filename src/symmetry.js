// Symmetry: the mirror plane (or point) a tool works across, and how it is shown in the view. Shared by Sculpt's
// symmetry and meant for the object Symmetry tool to come, so both look and read the same:
// - a plane is picked by an axis as the panel shows them (X, Y depth, Z up) and an offset (metres) from the world's
//   origin (0,0,0) along that axis — the plane stands square to the axis (offset 0: through 0,0,0);
// - in the view it is a see-through sheet in the axis' colour (X red, Y green, Z blue, like the gizmo) with a solid
//   outline, a little larger than the object, drawn over everything faintly and solid where it is in front;
// - a point (central symmetry, for later) shows as a small ball with three short axis lines.
// The plane lives in the object's own axes: the shown axis is the object's axis that lies closest to it, so a
// turned object mirrors along its own sides.
import * as THREE from 'three';

export const SYM_AXES = [['x', 'X', 0xff4d6a], ['y', 'Y', 0x5fd46a], ['z', 'Z', 0x4da3ff]]; // as shown: Y depth, Z up
const WORLD = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, 1), z: new THREE.Vector3(0, 1, 0) }; // shown axis → scene

/**
 * The mirror plane for object o along shown axis ax at offset (metres from the world's 0,0,0 along the axis):
 * { a: the object's axis (0 x · 1 y · 2 z), c: the plane's coordinate on it (object space), s: its sign to the shown axis }.
 */
export function symPlane(o, ax, offset = 0) {
  if (!WORLD[ax]) return null;
  o.updateWorldMatrix(true, false);
  const M = o.matrixWorld, cols = [0, 1, 2].map((i) => new THREE.Vector3().setFromMatrixColumn(M, i));
  let a = 0, best = -1;
  cols.forEach((c, i) => { const d = Math.abs(c.clone().normalize().dot(WORLD[ax])); if (d > best) { best = d; a = i; } });
  const s = Math.sign(cols[a].dot(WORLD[ax])) || 1;
  // through the world point offset·axis (0,0,0 at offset 0), in o's own space
  const inv = new THREE.Matrix4().copy(M).invert(), p = WORLD[ax].clone().multiplyScalar(offset).applyMatrix4(inv);
  return { a, s, c: p.getComponent(a) };
}

/** The point p (object space) mirrored across the plane, in place. */
export function mirrorPoint(p, sp) {
  const k = ['x', 'y', 'z'][sp.a];
  p[k] = 2 * sp.c - p[k];
  return p;
}

/** A direction (object space) mirrored, in place. */
export function mirrorDir(v, sp) {
  const k = ['x', 'y', 'z'][sp.a];
  v[k] = -v[k];
  return v;
}

/** The offset (metres) that puts the plane through the middle of o's box along the shown axis. */
export function symCentre(o, ax) {
  const g = o.geometry;
  if (!g) return 0;
  g.computeBoundingBox();
  const sp = symPlane(o, ax, 0), k = ['x', 'y', 'z'][sp.a], mid = (g.boundingBox.min[k] + g.boundingBox.max[k]) / 2;
  const c1 = symPlane(o, ax, 1).c - sp.c; // c moves linearly with the offset
  return Math.abs(c1) > 1e-12 ? (mid - sp.c) / c1 : 0;
}

/** The sheet in the view. One per user (a tool); show() each frame it should be seen, hide() otherwise. */
export class SymmetryView {
  constructor(app) {
    this.app = app;
    this.group = new THREE.Group();
    this.group.name = 'symmetry';
    this.group.visible = false;
    const fillMat = (o) => new THREE.MeshBasicMaterial({ transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false });
    this.fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), fillMat(0.16));
    this.ghost = new THREE.Mesh(this.fill.geometry, fillMat(0.06)); // the faint part behind the object
    this.ghost.material.depthTest = false;
    const sq = new THREE.BufferGeometry().setFromPoints([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
    this.edge = new THREE.LineLoop(sq, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.9, depthTest: false }));
    const cross = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.5, 0, 0), new THREE.Vector3(0.5, 0, 0), new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0, 0.5, 0)]);
    this.cross = new THREE.LineSegments(cross, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.35, depthTest: false }));
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }));
    for (const m of [this.fill, this.ghost, this.edge, this.cross, this.ball]) { m.raycast = () => {}; m.frustumCulled = false; m.renderOrder = 5; this.group.add(m); }
    app.viewer.helpers.add(this.group);
  }

  hide() { this.group.visible = false; }

  /** The plane of object o along shown axis ax at offset (metres). */
  showPlane(o, ax, offset = 0) {
    const sp = symPlane(o, ax, offset), col = SYM_AXES.find((x) => x[0] === ax)?.[2] ?? 0xffffff;
    if (!sp || !o.geometry) return this.hide();
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox, K = ['x', 'y', 'z'], u = K[(sp.a + 1) % 3], v = K[(sp.a + 2) % 3];
    // the sheet in object space: centred on the box across, at c along the axis, 15 % larger
    const ctr = new THREE.Vector3(), size = new THREE.Vector3();
    b.getCenter(ctr); b.getSize(size);
    ctr[K[sp.a]] = sp.c;
    const U = new THREE.Vector3(), V = new THREE.Vector3(), Nn = new THREE.Vector3();
    U[u] = Math.max(size[u], 1e-3) * 1.15; V[v] = Math.max(size[v], 1e-3) * 1.15; Nn[K[sp.a]] = 1;
    const L = new THREE.Matrix4().makeBasis(U, V, Nn).setPosition(ctr);
    this.group.matrixAutoUpdate = false;
    this.group.matrix.multiplyMatrices(o.matrixWorld, L);
    this.group.matrixWorldNeedsUpdate = true;
    for (const m of [this.fill, this.ghost, this.edge, this.cross]) { m.visible = true; m.material.color.setHex(col); }
    this.ball.visible = false;
    this.group.visible = true;
  }

  /** A plane of the scene: through point c, square to normal n (unit), size × size metres. */
  showWorldPlane(c, n, size, color = 0xffffff) {
    const up = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const U = new THREE.Vector3().crossVectors(up, n).normalize(), V = new THREE.Vector3().crossVectors(n, U).normalize();
    this.group.matrixAutoUpdate = false;
    this.group.matrix.makeBasis(U.multiplyScalar(size), V.multiplyScalar(size), n.clone()).setPosition(c);
    this.group.matrixWorldNeedsUpdate = true;
    for (const m of [this.fill, this.ghost, this.edge, this.cross]) { m.visible = true; m.material.color.setHex(color); }
    this.ball.visible = false;
    this.group.visible = true;
  }

  /** A mirror point (scene) — for central symmetry. */
  showPoint(p, color = 0xffffff, radius = 0.03) {
    this.group.matrixAutoUpdate = false;
    this.group.matrix.makeScale(radius, radius, radius).setPosition(p);
    this.group.matrixWorldNeedsUpdate = true;
    for (const m of [this.fill, this.ghost, this.edge, this.cross]) m.visible = false;
    this.ball.visible = true; this.ball.material.color.setHex(color);
    this.group.visible = true;
  }
}
