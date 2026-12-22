// Duplicate a layer (⌘D): a copy of o and everything inside it, put right after o under the same parent.
// The copy has its own shapes (geometry), so editing one does not change the other, and shares the materials
// (they stay linked). Looks, adjustments and names come along; the app's own parts (look overlays, dimension
// lines) do not — applyLooks makes the overlays again.

import { cloneGeom } from './meshsave.js';

const SKIP = (o) => o.userData.lookPart || o.userData.measure || o.userData.measurePart;

/** A copy of the layer's own data (objects such as the file's material stay shared, plain values are copied). */
function copyData(ud) {
  const out = { ...ud };
  if (ud.look) out.look = { ...ud.look };
  if (ud.matAdj) out.matAdj = { ...ud.matAdj };
  if (ud.primParams) out.primParams = { ...ud.primParams };
  delete out.label; delete out.entry;
  return out;
}

/** Copy o (with its children) and insert the copy right after it; returns the copy, or null. */
export function duplicateNode(o) {
  const parent = o.parent;
  if (!parent) return null;
  // Object3D.clone copies userData through JSON, which breaks materials kept there: copy it ourselves
  const saved = [];
  o.traverse((x) => { saved.push([x, x.userData]); x.userData = {}; });
  let c;
  try { c = o.clone(true); } finally { for (const [x, ud] of saved) x.userData = ud; }
  const geos = new Map(), drop = [];
  const walk = (src, cp) => {
    cp.userData = copyData(src.userData);
    if (SKIP(src)) { drop.push(cp); return; }
    if (cp.geometry) {
      if (!geos.has(src.geometry)) geos.set(src.geometry, cloneGeom(src.geometry));
      cp.geometry = geos.get(src.geometry);
    }
    if (src.isMesh && 'origMaterial' in src.userData) cp.material = src.userData.origMaterial; // the look is applied again
    src.children.forEach((k, i) => { if (cp.children[i]) walk(k, cp.children[i]); });
  };
  walk(o, c);
  for (const x of drop) x.parent?.remove(x);
  parent.add(c);
  parent.children.splice(parent.children.indexOf(c), 1);
  parent.children.splice(parent.children.indexOf(o) + 1, 0, c);
  return c;
}
