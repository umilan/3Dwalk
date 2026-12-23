// Collision world (BVH over all visible geometry) and a capsule character controller.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

/**
 * Build one merged, world-space triangle soup from visible meshes plus extra ground meshes for point clouds.
 * Keeps vertex ranges so a hit can be traced back to its source object.
 */
export function buildCollider(root, extraGeoms = [], maxTris = 12_000_000) {
  root.updateMatrixWorld(true);
  const parts = [];
  let vCount = 0, iCount = 0;
  const addPart = (object, pos, index, matrix) => {
    const tris = index ? index.count / 3 : pos.count / 3;
    if (iCount / 3 + tris > maxTris) return false;
    parts.push({ object, pos, index, matrix, vStart: vCount });
    vCount += pos.count; iCount += tris * 3;
    return true;
  };
  let truncated = false;
  root.traverseVisible((o) => {
    if (truncated || !o.isMesh || o.userData.noCollide || o.userData.boolHidden) return; // (an object of a live Boolean: its result stands in)
    const g = o.geometry;
    const pos = g?.attributes?.position;
    if (!pos || pos.count < 3) return;
    if (o.isInstancedMesh) {
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, _m);
        if (!addPart(o, pos, g.index, new THREE.Matrix4().multiplyMatrices(o.matrixWorld, _m))) { truncated = true; return; }
      }
    } else if (!addPart(o, pos, g.index, o.matrixWorld)) truncated = true;
  });
  for (const g of extraGeoms) addPart(null, g.attributes.position, g.index, new THREE.Matrix4());
  if (!iCount) return null;

  const positions = new Float32Array(vCount * 3);
  const index = new Uint32Array(iCount);
  let ip = 0;
  for (const p of parts) {
    const { pos, index: idx, matrix, vStart } = p;
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      positions[(vStart + i) * 3] = _v.x; positions[(vStart + i) * 3 + 1] = _v.y; positions[(vStart + i) * 3 + 2] = _v.z;
    }
    if (idx) for (let i = 0; i < idx.count; i++) index[ip++] = vStart + idx.getX(i);
    else for (let i = 0; i < pos.count - (pos.count % 3); i++) index[ip++] = vStart + i;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(new THREE.BufferAttribute(index.subarray(0, ip), 1));
  geom.boundsTree = new MeshBVH(geom, { maxLeafSize: 16 });
  const collider = new THREE.Mesh(geom);
  collider.userData.parts = parts.map((p) => ({ object: p.object, vStart: p.vStart }));
  collider.userData.truncated = truncated;
  collider.userData.triangles = ip / 3;
  return collider;
}

/** Map a hit's face back to the source object. */
export function objectForFace(collider, faceIndex) {
  const vi = collider.geometry.index.getX(faceIndex * 3);
  const parts = collider.userData.parts;
  let lo = 0, hi = parts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (parts[mid].vStart <= vi) lo = mid; else hi = mid - 1;
  }
  return parts[lo]?.object || null;
}

/**
 * Estimate a ground heightfield from a point cloud (world space, Y up).
 * Each cell takes a robust low height (3rd lowest point), holes are filled from neighbours.
 */
export function groundFromPoints(points, cellHint) {
  points.updateMatrixWorld(true);
  const pos = points.geometry.attributes.position;
  const box = new THREE.Box3().setFromObject(points);
  const size = box.getSize(new THREE.Vector3());
  const area = size.x * size.z;
  const n = pos.count;
  let cell = Math.max(cellHint || 0, Math.sqrt(area / Math.max(1, n)) * 6, 0.25);
  let nx = Math.ceil(size.x / cell) + 1, nz = Math.ceil(size.z / cell) + 1;
  while (nx * nz > 400_000) { cell *= 1.5; nx = Math.ceil(size.x / cell) + 1; nz = Math.ceil(size.z / cell) + 1; }
  const K = 3;
  const lows = new Float32Array(nx * nz * K).fill(Infinity);
  const m = points.matrixWorld;
  const step = Math.max(1, Math.floor(n / 4_000_000));
  for (let i = 0; i < n; i += step) {
    _v.fromBufferAttribute(pos, i).applyMatrix4(m);
    const cx = Math.floor((_v.x - box.min.x) / cell), cz = Math.floor((_v.z - box.min.z) / cell);
    const o = (cz * nx + cx) * K;
    const y = _v.y;
    if (y < lows[o + K - 1]) {
      let j = K - 1;
      while (j > 0 && lows[o + j - 1] > y) { lows[o + j] = lows[o + j - 1]; j--; }
      lows[o + j] = y;
    }
  }
  const h = new Float32Array(nx * nz).fill(NaN);
  for (let c = 0; c < nx * nz; c++) {
    const o = c * K;
    if (lows[o] === Infinity) continue;
    h[c] = Number.isFinite(lows[o + K - 1]) ? lows[o + K - 1] : lows[o];
  }
  // fill holes by dilation
  for (let iter = 0; iter < 6; iter++) {
    const src = h.slice();
    let filled = 0;
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const c = z * nx + x;
      if (!Number.isNaN(src[c])) continue;
      let s = 0, k = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, zz = z + dz;
        if (xx < 0 || zz < 0 || xx >= nx || zz >= nz) continue;
        const v = src[zz * nx + xx];
        if (!Number.isNaN(v)) { s += v; k++; }
      }
      if (k >= 2) { h[c] = s / k; filled++; }
    }
    if (!filled) break;
  }
  const verts = new Float32Array(nx * nz * 3);
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const c = z * nx + x;
    verts[c * 3] = box.min.x + (x + 0.5) * cell;
    verts[c * 3 + 1] = Number.isNaN(h[c]) ? box.min.y : h[c];
    verts[c * 3 + 2] = box.min.z + (z + 0.5) * cell;
  }
  const idx = [];
  for (let z = 0; z < nz - 1; z++) for (let x = 0; x < nx - 1; x++) {
    const a = z * nx + x, b = a + 1, c = a + nx, d = c + 1;
    if (Number.isNaN(h[a]) || Number.isNaN(h[b]) || Number.isNaN(h[c]) || Number.isNaN(h[d])) continue;
    idx.push(a, c, b, b, c, d);
  }
  if (!idx.length) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geom.setIndex(idx);
  return geom;
}

// ---------------------------------------------------------------------------
// Character controller
// ---------------------------------------------------------------------------
const tmpSeg = new THREE.Line3();
const tmpBox = new THREE.Box3();
const triPt = new THREE.Vector3(), capPt = new THREE.Vector3();
const delta = new THREE.Vector3();
const probeRay = new THREE.Ray();
const _p = new THREE.Vector3();

export class Player {
  constructor() {
    this.feet = new THREE.Vector3();     // bottom of the capsule
    this.velocity = new THREE.Vector3(); // vertical motion + jumps
    this.radius = 0.3;
    this.height = 1.8;
    this.onGround = false;
    this.groundTime = 0;                 // for coyote time
    this.stepHeight = 0.4;
    this.gravity = 50;
  }

  /**
   * Push the capsule (bottom at `feet`) out of geometry; corrected feet position goes to `out`.
   * `lift` raises the bottom of the capsule (used to ignore small steps while moving sideways).
   */
  resolve(collider, feet, out, lift = 0) {
    const r = this.radius;
    tmpSeg.start.set(feet.x, feet.y + lift + r, feet.z);
    tmpSeg.end.set(feet.x, feet.y + Math.max(this.height - r, lift + r), feet.z);
    if (collider) {
      for (let pass = 0; pass < 3; pass++) {
        tmpBox.makeEmpty();
        tmpBox.expandByPoint(tmpSeg.start); tmpBox.expandByPoint(tmpSeg.end);
        tmpBox.min.addScalar(-r); tmpBox.max.addScalar(r);
        let hit = false;
        collider.geometry.boundsTree.shapecast({
          intersectsBounds: (box) => box.intersectsBox(tmpBox),
          intersectsTriangle: (tri) => {
            const dist = tri.closestPointToSegment(tmpSeg, triPt, capPt);
            if (dist < r - 1e-5) {
              const depth = r - dist;
              const dir = capPt.sub(triPt);
              if (dir.lengthSq() < 1e-12) dir.copy(tri.getNormal(triPt));
              dir.normalize();
              tmpSeg.start.addScaledVector(dir, depth);
              tmpSeg.end.addScaledVector(dir, depth);
              hit = true;
            }
          },
        });
        if (!hit) break;
      }
    }
    out.set(tmpSeg.start.x, tmpSeg.start.y - r - lift, tmpSeg.start.z);
    return out;
  }

  /** Is the capsule free of geometry between heights y0 and y1 above `feet`? (room to stand up) */
  isClear(collider, feet, y0, y1) {
    if (!collider) return true;
    const r = this.radius;
    tmpSeg.start.set(feet.x, feet.y + Math.max(y0, r), feet.z);
    tmpSeg.end.set(feet.x, feet.y + Math.max(y1 - r, y0, r), feet.z);
    tmpBox.makeEmpty(); tmpBox.expandByPoint(tmpSeg.start); tmpBox.expandByPoint(tmpSeg.end);
    tmpBox.min.addScalar(-r); tmpBox.max.addScalar(r);
    return !collider.geometry.boundsTree.shapecast({
      intersectsBounds: (box) => box.intersectsBox(tmpBox),
      intersectsTriangle: (tri) => tri.closestPointToSegment(tmpSeg, triPt, capPt) < r * 0.95,
    });
  }

  /** Height of the walkable floor under `feet` (searching from `above` metres higher), or null. */
  probeFloor(collider, feet, above, below) {
    if (!collider) return null;
    probeRay.origin.set(feet.x, feet.y + above, feet.z);
    probeRay.direction.set(0, -1, 0);
    const hit = collider.geometry.boundsTree.raycastFirst(probeRay, THREE.DoubleSide, 0, above + below);
    if (!hit || (hit.face && Math.abs(hit.face.normal.y) < 0.6)) return null;
    return hit.point.y;
  }

  /** Highest floor under the capsule footprint (centre + 4 points near the rim). */
  probeFloorArea(collider, feet, above, below) {
    const k = this.radius * 0.75;
    let best = null;
    for (const [dx, dz] of [[0, 0], [k, 0], [-k, 0], [0, k], [0, -k]]) {
      _p.set(feet.x + dx, feet.y, feet.z + dz);
      const y = this.probeFloor(collider, _p, above, below);
      if (y != null && (best == null || y > best)) best = y;
    }
    return best;
  }

  /**
   * Advance the simulation by one sub-step.
   * @param move desired displacement (horizontal when walking, 3D when flying), metres
   * @param opts {collider, fly, noclip, groundY (number|null), jump, jumpHeight}
   */
  step(dt, move, opts) {
    const { collider, fly, noclip, groundY } = opts;
    if (noclip) {
      this.feet.add(move);
      this.velocity.set(0, 0, 0);
      this.onGround = false;
      return;
    }
    if (fly) {
      this.velocity.set(0, 0, 0);
      this.resolve(collider, _v.copy(this.feet).add(move), this.feet);
      if (groundY != null && this.feet.y < groundY) this.feet.y = groundY;
      this.onGround = false;
      return;
    }

    // --- walking
    if (opts.jump && (this.onGround || this.groundTime < 0.12)) {
      this.velocity.y = Math.sqrt(2 * this.gravity * (opts.jumpHeight ?? 1.0));
      this.onGround = false; this.groundTime = 1;
    }
    this.velocity.y = Math.max(this.velocity.y - this.gravity * dt, -60);
    const wasGround = this.onGround;
    const lift = wasGround ? this.stepHeight : 0;

    // 1) horizontal move with the capsule bottom lifted, so low steps don't block
    _v.set(this.feet.x + move.x, this.feet.y, this.feet.z + move.z);
    this.resolve(collider, _v, delta, lift);
    this.feet.x = delta.x; this.feet.z = delta.z;
    if (!wasGround) this.feet.y = delta.y;

    // 2) floor probe under the capsule: climb steps, stick to the floor when walking down stairs
    let grounded = false;
    if (wasGround && this.velocity.y <= 0) {
      const floorY = this.probeFloorArea(collider, this.feet, this.stepHeight + 0.05, this.stepHeight + 0.05);
      if (floorY != null) {
        const dy = floorY - this.feet.y;
        if (dy > -this.stepHeight - 0.05 && dy <= this.stepHeight + 0.01) {
          this.feet.y = floorY; grounded = true; this.velocity.y = 0;
        }
      }
    }

    // 3) vertical move + full capsule resolve
    const vy = this.velocity.y;
    this.feet.y += vy * dt;
    const before = this.feet.y;
    this.resolve(collider, this.feet, this.feet);
    const pushedUp = this.feet.y - before > 1e-4;
    const pushedDown = before - this.feet.y > 1e-4;
    if (pushedUp && vy <= 0) grounded = true;

    if (groundY != null && this.feet.y <= groundY) { this.feet.y = groundY; grounded = true; }

    if (grounded) {
      this.velocity.y = 0;
      this.onGround = true; this.groundTime = 0;
    } else {
      if (pushedDown && this.velocity.y > 0) this.velocity.y = 0; // bumped the ceiling
      this.onGround = false; this.groundTime += dt;
    }
  }

  /** Teleport, clearing motion. */
  place(p) { this.feet.copy(p); this.velocity.set(0, 0, 0); this.onGround = false; }
}

/**
 * Find a good spawn point: inside buildings on the lowest covered floor, on top of terrains, or outside small objects.
 * `fits(feet)` tells whether the player capsule fits there; `preferInside` spawns in the middle of open scans.
 */
export function findSpawn(collider, box, groundY, { fits = () => true, preferInside = false } = {}) {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const horiz = Math.max(size.x, size.z);
  const outside = () => {
    const d = Math.max(3, horiz * 0.75 + 2);
    const p = new THREE.Vector3(center.x, groundY ?? box.min.y, box.max.z + d);
    return { feet: p, lookAt: new THREE.Vector3(center.x, (groundY ?? box.min.y) + Math.min(size.y * 0.4, 1.6), center.z), inside: false };
  };
  if (!collider) return outside();

  const ray = new THREE.Ray();
  // spiral of sample points around the centre
  const offsets = [[0, 0]];
  for (const r of [0.08, 0.16, 0.25, 0.35]) for (let k = 0; k < 8; k++) offsets.push([Math.cos(k * Math.PI / 4) * r, Math.sin(k * Math.PI / 4) * r]);
  for (const [ox, oz] of offsets) {
    const x = center.x + ox * size.x, z = center.z + oz * size.z;
    ray.origin.set(x, box.max.y + 1, z);
    ray.direction.set(0, -1, 0);
    const hits = collider.geometry.boundsTree.raycast(ray, THREE.DoubleSide)
      .sort((a, b) => a.distance - b.distance);
    if (!hits.length) continue;
    // Walk hits from top to bottom; keep the lowest floor with >= 2 m headroom.
    let best = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const n = h.face?.normal;
      if (n && Math.abs(n.y) < 0.7) continue;
      const y = h.point.y;
      const above = i > 0 ? hits[i - 1].point.y : Infinity;
      if (above - y >= 2.0) best = { y, covered: i > 0 };
    }
    if (!best) continue;
    const feet = new THREE.Vector3(x, best.y + 0.05, z);
    if (!fits(feet)) continue;
    if (best.covered || horiz > 25 || preferInside || (horiz > 8 && size.y < horiz * 0.5)) return { feet, lookAt: null, inside: best.covered };
    break;
  }
  return outside();
}
