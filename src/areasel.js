// Area selection in mesh edit, by what is being selected (points / edges / faces), following common 3D-tool
// conventions:
// - window ('window'): whole elements inside the area — the marquee dragged left to right;
// - crossing ('cross'): anything the area touches — the marquee dragged right to left, and the brush (live, as it
//   enters an element);
// - centre ('center'): faces and edges whose middle is inside — the lasso and the polyline lasso.
// Points are always taken when they lie inside. Only what the eye can see is taken (all of it with Through walls).
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { settings } from './settings.js';
import { fkey, ekey } from './elemsel.js';

/** A test "can the eye see this point of the mesh (local x, y, z)" — null with Through walls (everything). */
export function visTest(vs, d) {
  if (settings.vselThrough) return null;
  const geom = d.geom;
  if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  const bvh = geom.userData.paintBvh, cam = vs.app.viewer.camera;
  const inv = vs.mesh.matrixWorld.clone().invert();
  const eye = cam.position.clone().applyMatrix4(inv);
  const fwd = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld).transformDirection(inv).normalize();
  if (!geom.boundingSphere) geom.computeBoundingSphere();
  const far = geom.boundingSphere.radius * 4 + eye.distanceTo(geom.boundingSphere.center);
  const ortho = !!cam.isOrthographicCamera, ray = new THREE.Ray(), p = new THREE.Vector3();
  const eps = d.edge * 0.25;
  return (x, y, z) => {
    p.set(x, y, z);
    if (ortho) { ray.direction.copy(fwd); ray.origin.copy(p).addScaledVector(fwd, -far); }
    else { ray.origin.copy(eye); ray.direction.subVectors(p, eye); }
    const dist = ortho ? far : ray.direction.length();
    if (!ortho) ray.direction.multiplyScalar(1 / dist);
    return !bvh.raycastFirst(ray, THREE.DoubleSide, 0, dist - eps - dist * 1e-5);
  };
}

/** Do segments ab and cd cross (on screen)? */
function segCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const o = (px, py, qx, qy, rx, ry) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  return o(ax, ay, bx, by, cx, cy) !== o(ax, ay, bx, by, dx, dy) && o(cx, cy, dx, dy, ax, ay) !== o(cx, cy, dx, dy, bx, by);
}

/** Is (x, y) inside the polygon (screen points)? */
export function inPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** The area as tests: inside(x, y), hits(segment) and a point of it, and its box. */
function shapeOf(s) {
  if (s.kind === 'rect') {
    const { x0, y0, x1, y1 } = s, inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const sides = [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];
    return { box: [x0, y0, x1, y1], inside, ref: [(x0 + x1) / 2, (y0 + y1) / 2],
      hits: (ax, ay, bx, by) => inside(ax, ay) || inside(bx, by) || sides.some((q) => segCross(ax, ay, bx, by, ...q)) };
  }
  if (s.kind === 'circle') {
    const { x, y, r } = s, r2 = r * r;
    return { box: [x - r, y - r, x + r, y + r], inside: (px, py) => (px - x) ** 2 + (py - y) ** 2 <= r2, ref: [x, y],
      hits: (ax, ay, bx, by) => {
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
        return (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= r2;
      } };
  }
  const P = s.pts;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && inPoly(P, x, y);
  return { box: [x0, y0, x1, y1], inside, ref: P[0],
    hits: (ax, ay, bx, by) => {
      if (inside(ax, ay) || inside(bx, by)) return true;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) if (segCross(ax, ay, bx, by, P[j][0], P[j][1], P[i][0], P[i][1])) return true;
      return false;
    } };
}

/**
 * The points (welded ids) of what the area takes, by vs.selType: points, whole edges or whole faces — with
 * .edgeKeys / .faceKeys, the edges / faces themselves (elemsel.js).
 * g: the drag ({ d, scr: { sx, sy }, vis(g) }); shape: { kind: 'rect' | 'circle' | 'poly', … }; how: window · cross · center.
 */
export function areaSelect(vs, g, shape, how) {
  const d = g.d, { sx, sy } = g.scr, S = shapeOf(shape), out = new Set();
  const type = vs.selType;
  if (type !== 'edge' && type !== 'face') {
    for (let i = 0; i < sx.length; i++) if (sx[i] === sx[i] && S.inside(sx[i], sy[i]) && g.vis(i)) out.add(i);
    return out;
  }
  // can the eye see an edge / a face (its middle — or, at a silhouette, one of its points)? kept for the drag
  const see = g.seen || (g.seen = new Map()), vt = g.vt === undefined ? (g.vt = visTest(vs, d)) : g.vt, gp = d.gp;
  const visible = (key, ids) => {
    if (!vt) return true;
    let v = see.get(key);
    if (v === undefined) {
      let x = 0, y = 0, z = 0;
      for (const i of ids) { x += gp[3 * i]; y += gp[3 * i + 1]; z += gp[3 * i + 2]; }
      const n = ids.length;
      v = vt(x / n, y / n, z / n);
      see.set(key, v);
    }
    return v;
  };
  const [bx0, by0, bx1, by1] = S.box, el = vs.elements(d);
  if (type === 'edge') {
    const E = el.edges, keys = (out.edgeKeys = []);
    for (let k = 0; k < E.length; k += 2) {
      const a = E[k], b = E[k + 1], ax = sx[a], ay = sy[a], bx = sx[b], by = sy[b];
      if (ax !== ax || bx !== bx) continue;
      if (Math.max(ax, bx) < bx0 || Math.min(ax, bx) > bx1 || Math.max(ay, by) < by0 || Math.min(ay, by) > by1) continue;
      const ok = how === 'window' ? S.inside(ax, ay) && S.inside(bx, by)
        : how === 'center' ? S.inside((ax + bx) / 2, (ay + by) / 2) : S.hits(ax, ay, bx, by);
      if (ok && visible(k, [a, b])) { out.add(a); out.add(b); keys.push(ekey(a, b)); }
    }
    return out;
  }
  const F = el.faces, keys = (out.faceKeys = []);
  for (let f = 0; f < F.length; f++) {
    const c = F[f];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx = 0, cy = 0, bad = false;
    for (const i of c) {
      const x = sx[i], y = sy[i];
      if (x !== x) { bad = true; break; }
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      cx += x; cy += y;
    }
    if (bad || x1 < bx0 || x0 > bx1 || y1 < by0 || y0 > by1) continue;
    let ok;
    if (how === 'window') ok = c.every((i) => S.inside(sx[i], sy[i]));
    else if (how === 'center') ok = S.inside(cx / c.length, cy / c.length);
    else { // touched: a corner inside, a side crossing the area's edge, or the area inside the face
      ok = false;
      for (let k = 0; k < c.length && !ok; k++) { const a = c[k], b = c[(k + 1) % c.length]; ok = S.hits(sx[a], sy[a], sx[b], sy[b]); }
      if (!ok) ok = inPoly(c.map((i) => [sx[i], sy[i]]), S.ref[0], S.ref[1]);
    }
    if (ok && visible(-1 - f, c)) { for (const i of c) out.add(i); keys.push(fkey(c)); }
  }
  return out;
}
