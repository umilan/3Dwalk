// Unit / size detection: file metadata first, then visual heuristics.
import * as THREE from 'three';
import { settings } from './settings.js';

export const UNITS = [
  { id: 'm', label: 'metres', mpu: 1 },
  { id: 'cm', label: 'centimetres', mpu: 0.01 },
  { id: 'mm', label: 'millimetres', mpu: 0.001 },
  { id: 'in', label: 'inches', mpu: 0.0254 },
  { id: 'ft', label: 'feet', mpu: 0.3048 },
  { id: 'dm', label: 'decimetres', mpu: 0.1 },
  { id: 'km', label: 'kilometres', mpu: 1000 },
];
// Rough prior: how often each unit occurs in files without metadata.
const UNIT_PRIOR = { m: 0, mm: 0.15, cm: 0.2, in: 0.35, ft: 0.35, dm: 0.8, km: 1.2 };

export function unitLabel(mpu) {
  const u = UNITS.find((x) => Math.abs(x.mpu - mpu) / x.mpu < 0.002);
  if (u) return `1 ${u.id}`;
  return `${+mpu.toPrecision(4)} m`;
}

/** Snap an estimate to a standard unit if close (±tol in log space). */
function snapUnit(mpu, tol = 0.3) {
  let best = null, bestErr = Infinity;
  for (const u of UNITS) {
    const err = Math.abs(Math.log(mpu / u.mpu));
    if (err < bestErr) { bestErr = err; best = u; }
  }
  return bestErr < Math.log(1 + tol) ? best : null;
}

/**
 * Snap an estimate to a standard unit, or to a power of ten (exporters often get the unit wrong by
 * exactly ×10 / ×100 / ×1000, e.g. a "metres" file that is really in centimetres).
 */
function snapMpu(est, tol = 0.35) {
  const cands = [...UNITS.map((u) => ({ mpu: u.mpu, label: u.label }))];
  for (let k = -4; k <= 4; k++) {
    const mpu = 10 ** k;
    if (!cands.some((c) => Math.abs(c.mpu - mpu) / mpu < 1e-9)) cands.push({ mpu, label: `1 unit = ${unitLabel(mpu)}` });
  }
  let best = null, bestErr = Infinity;
  for (const c of cands) {
    const err = Math.abs(Math.log(est / c.mpu));
    if (err < bestErr) { bestErr = err; best = c; }
  }
  return bestErr < Math.log(1 + tol) ? best : null;
}

// Names that only appear in buildings / architectural scenes (any language we know).
const BUILDING_WORDS = /\b(walls?|floors?|roofs?|ceiling|stairs?|steps|room|house|building|garage|terrace|balcony|facade|attic|basement|slab|beam|column|stena|steny|stěna|podlaha|strop|krov|strecha|střecha|schody|izba|pokoj|dom|dům|chata|chatka|garaz|garáž|terasa|balkon|fasada|fasáda|podkrovie|podkroví|podzemie|suteren|wand|boden|dach|decke|treppe|zimmer|haus)\b/i;

// Typical heights (metres) of named things.
const NAME_CUES = [
  [/\b(door|doors|dvere|dveře|tür)\b/i, 2.05],
  [/\b(chair|stolicka|stolička|stuhl)\b/i, 0.88],
  [/\b(table|desk|stol|stôl|tisch)\b/i, 0.75],
  [/\b(sofa|couch|gauc)\w*/i, 0.85],
  [/\b(bed|postel|posteľ)\b/i, 0.55],
  [/\b(toilet|wc)\b/i, 0.78],
  [/\b(fridge|refrigerator)\b/i, 1.8],
  [/\b(car|auto|vehicle)\b/i, 1.5],
  [/\b(person|human|man|woman|character|body|figure)\b/i, 1.75],
  [/\b(wall|walls|stena|stěna|steny|wand)\b/i, 2.7],
  [/\b(bathtub|bath|vana)\b/i, 0.58],
  [/\b(bottle|flasa|fľaša)\b/i, 0.28],
  [/\b(mug|cup|hrnek|hrnček)\b/i, 0.1],
  [/\b(window|okno|fenster)\b/i, 1.4],
];

function nameCues(root) {
  const est = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const total = new THREE.Box3().setFromObject(root);
  const totalH = total.max.y - total.min.y;
  root.traverse((o) => {
    if (!o.name || o === root) return;
    const name = o.name.replace(/[_\-.]+/g, ' ');
    for (const [re, h] of NAME_CUES) {
      if (!re.test(name)) continue;
      box.setFromObject(o);
      if (box.isEmpty()) break;
      box.getSize(size);
      // ignore degenerate matches (flat sheets) and matches spanning the whole model
      if (size.y <= 0 || size.y > totalH * 0.999 && root.children.length > 1) break;
      est.push({ mpu: h / size.y, why: `"${o.name}" ≈ ${h} m tall` });
      break;
    }
  });
  return est;
}

/** Floor-to-ceiling detection for buildings: area histogram of up/down facing triangles. */
function ceilingCue(root) {
  const bins = 512;
  const total = new THREE.Box3().setFromObject(root);
  const minY = total.min.y, range = total.max.y - minY;
  if (!(range > 0)) return null;
  const up = new Float64Array(bins), down = new Float64Array(bins);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  let budget = 2_000_000;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || budget <= 0) return;
    const pos = o.geometry.attributes.position;
    if (!pos) return;
    const idx = o.geometry.index;
    const tris = idx ? idx.count / 3 : pos.count / 3;
    const step = Math.max(1, Math.ceil(tris / budget));
    budget -= tris / step;
    const m = o.matrixWorld;
    for (let t = 0; t < tris; t += step) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(m);
      b.fromBufferAttribute(pos, i1).applyMatrix4(m);
      c.fromBufferAttribute(pos, i2).applyMatrix4(m);
      n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      const len = n.length();
      if (len === 0) continue;
      const ny = n.y / len, area = len / 2 * step;
      const bin = Math.min(bins - 1, Math.floor(((a.y + b.y + c.y) / 3 - minY) / range * bins));
      if (ny > 0.95) up[bin] += area; else if (ny < -0.95) down[bin] += area;
    }
  });
  const sum = (arr) => arr.reduce((s, v) => s + v, 0);
  const upTot = sum(up), downTot = sum(down);
  if (!upTot || !downTot) return null;
  // Faces are often single-sided or double-sided; treat both as surfaces at that height.
  const peaks = (arr, tot, frac) => {
    const out = [];
    for (let i = 0; i < bins; i++) {
      const v = arr[i] + (arr[i - 1] || 0) * 0.5 + (arr[i + 1] || 0) * 0.5;
      if (v > tot * frac && arr[i] >= (arr[i - 1] || 0) && arr[i] >= (arr[i + 1] || 0)) out.push({ y: minY + (i + 0.5) / bins * range, v });
    }
    return out;
  };
  const floors = peaks(up, upTot, 0.08), ceils = peaks(down, downTot, 0.08);
  let best = null;
  for (const f of floors) {
    const above = ceils.filter((cc) => cc.y > f.y + range * 0.03).sort((p, q) => p.y - q.y)[0];
    if (!above) continue;
    const ratio = Math.min(f.v, above.v) / Math.max(f.v, above.v);
    if (ratio < 0.25) continue; // ceiling should cover a similar area as the floor
    const score = f.v + above.v;
    if (!best || score > best.score) best = { h: above.y - f.y, score };
  }
  if (!best) return null;
  // building-like: footprint should be clearly wider than the storey height
  const w = Math.max(total.max.x - total.min.x, total.max.z - total.min.z);
  if (w < best.h * 1.8) return null;
  return { h: best.h, mpu: 2.6 / best.h };
}

/**
 * Visual evidence for the real size, independent of metadata. Returns { mpu, why, strong } or null.
 * strong = good enough to overrule metadata that said otherwise.
 */
function visualEstimate(root, maxDim) {
  const ceil = ceilingCue(root);
  if (ceil) return { mpu: ceil.mpu, why: `floor-to-ceiling height ${+ceil.h.toPrecision(3)} units ≈ 2.6 m`, strong: true };
  const names = nameCues(root);
  if (names.length >= 2) {
    const sorted = names.map((n) => n.mpu).sort((p, q) => p - q);
    const med = sorted[Math.floor(sorted.length / 2)];
    const agree = names.filter((n) => Math.abs(Math.log(n.mpu / med)) < Math.log(2)).length;
    if (agree >= 2) return { mpu: med, why: `named objects (${names.find((n) => Math.abs(Math.log(n.mpu / med)) < Math.log(2)).why}, +${agree - 1} more)`, strong: true };
  }
  // A building (named walls, floors, roof…) is somewhere between a few metres and a few hundred.
  let building = 0;
  root.traverse((o) => { if (o.name && BUILDING_WORDS.test(o.name.replace(/[_\-.]+/g, ' '))) building++; });
  if (building >= 3) return { mpu: 20 / maxDim, why: `${building} building parts (walls, floors, roof…), a building is ~5–200 m`, strong: false, range: [5, 200] };
  return null;
}

/** If the model clearly does not look its metadata size, return a corrected detection result. */
function crossCheck(root, maxDim, meta) {
  const v = visualEstimate(root, maxDim);
  if (!v) return null;
  const off = v.mpu / meta.mpu;
  if (v.range) {
    // weak cue: only act when the metadata size is far outside what a building can be
    const s = maxDim * meta.mpu;
    if (s >= v.range[0] / 3 && s <= v.range[1] * 3) return null;
  } else if (Math.abs(Math.log(off)) < Math.log(4)) {
    return null; // agrees well enough
  }
  if (!v.strong && meta.mpuConfidence === 'high' && !v.range) return null;
  // the fix is usually an exact factor of the metadata unit: ×10, ×100, ×1000, inch↔cm…
  const k = Math.round(Math.log10(off));
  let mpu = meta.mpu * 10 ** k;
  if (!v.range) { const u = snapMpu(v.mpu, 0.6); if (u && Math.abs(Math.log(u.mpu / v.mpu)) < Math.abs(Math.log(mpu / v.mpu))) mpu = u.mpu; }
  if (Math.abs(Math.log(mpu / meta.mpu)) < 1e-6) return null;
  const f = mpu / meta.mpu;
  return {
    mpu, confidence: v.strong ? 'medium' : 'low', method: 'corrected',
    source: `File said ${unitLabel(meta.mpu)} per unit, but ${v.why} → size ×${f >= 1 ? +f.toPrecision(3) : '1/' + +(1 / f).toPrecision(3)}`,
  };
}

/** Pick the unit that gives the most plausible overall size. */
function plausibility(maxDim, isPoints, hint) {
  let best = null;
  for (const u of UNITS) {
    const size = maxDim * u.mpu;
    const lo = isPoints ? 0.5 : 0.1, hi = isPoints ? 5000 : 300;
    const clamped = Math.min(hi, Math.max(lo, size));
    let prior = isPoints && u.id !== 'm' ? 0.6 : UNIT_PRIOR[u.id];
    if (hint) prior = u.id === hint ? -0.1 : u.id === 'm' ? 0.3 : prior + 0.2;
    const score = Math.abs(Math.log10(size / clamped)) + prior;
    if (!best || score < best.score) best = { u, score, size };
  }
  return best;
}

/**
 * Detect metres-per-unit for a loaded model (`root` = Y-up group in raw units).
 * `metas` = metadata objects from loaders.
 */
export function detectScale(root, metas = []) {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  let isPoints = true;
  root.traverse((o) => { if (o.isMesh) isPoints = false; });

  const meta = metas.find((m) => m && m.mpu);
  if (meta) {
    const s = maxDim * meta.mpu;
    if (s > 0.005 && s < 50_000) {
      const res = { mpu: meta.mpu, source: meta.mpuSource, confidence: meta.mpuConfidence || 'high', method: 'metadata' };
      // Real-size check: exporters often write the wrong unit. Cross-check with what the model looks like.
      const fixed = isPoints ? null : crossCheck(root, maxDim, meta);
      return fixed || res;
    }
  }

  const reasons = [];
  if (!isPoints) {
    const ceil = ceilingCue(root);
    if (ceil) {
      const u = snapUnit(ceil.mpu, 0.25) || snapMpu(ceil.mpu, 0.25);
      if (u) {
        return {
          mpu: u.mpu, confidence: 'medium', method: 'ceiling',
          source: `Floor-to-ceiling height ${+ceil.h.toPrecision(3)} units ≈ 2.6 m → ${u.label}`,
        };
      }
    }
    const names = nameCues(root);
    if (names.length) {
      const sorted = names.map((n) => n.mpu).sort((p, q) => p - q);
      const med = sorted[Math.floor(sorted.length / 2)];
      const u = snapUnit(med, 0.4) || snapMpu(med, 0.4);
      if (u) {
        const ex = names.find((n) => snapUnit(n.mpu, 0.4) === u) || names[0];
        return {
          mpu: u.mpu, confidence: names.length > 1 ? 'medium' : 'low', method: 'names',
          source: `Named objects (${ex.why}${names.length > 1 ? `, +${names.length - 1} more` : ''}) → ${u.label}`,
        };
      }
      reasons.push('name cues inconclusive');
    }
  }
  if (meta) reasons.push(`metadata said ${unitLabel(meta.mpu)} but size looked implausible`);
  const hint = metas.find((m) => m && m.unitHint)?.unitHint;
  const p = plausibility(maxDim, isPoints, hint);
  return {
    mpu: p.u.mpu, confidence: 'low', method: 'size',
    source: `No unit info; ${hint ? `typical for this format and ` : ''}${p.u.label} gives a plausible size (${formatLen(p.size)})${reasons.length ? ' — ' + reasons.join(', ') : ''}`,
  };
}

/** Guess the up axis for formats without a convention: the axis with the clearly smallest extent for wide scans. */
export function guessUpAxis(object, hint) {
  if (hint === 'Z') return 'Z';
  if (hint === 'Y' || !hint) return 'Y';
  const box = new THREE.Box3().setFromObject(object);
  const s = box.getSize(new THREE.Vector3());
  if (hint === 'Z?') {
    // STL & co: CAD tools are mostly Z-up. Keep Y only if the model is clearly "standing" in Y.
    return s.y > s.z * 1.5 && s.y > s.x ? 'Y' : 'Z';
  }
  // 'auto': scans/clouds
  const med = [s.x, s.y, s.z].sort((p, q) => p - q)[1];
  if (s.z < med * 0.35 && s.z < s.y) return 'Z';
  return 'Y';
}

export const LEN_UNITS = { mm: 0.001, cm: 0.01, m: 1 };
/** The length unit of the whole app (Settings → Display → Units, or the Transform section's switch). */
export const lenUnit = () => (LEN_UNITS[settings.units] ? settings.units : 'cm');

/** A length in metres, written in the app's unit (Settings → Units): 2 450 mm, 245 cm or 2.45 m. */
export function formatLen(m) {
  if (!Number.isFinite(m)) return '–';
  if (Math.abs(m) < 1e-9) m = 0; // rounding noise (a flat layer's thickness): 0
  const u = lenUnit(), v = m / LEN_UNITS[u], a = Math.abs(v);
  if (a > 0 && a < 0.01) return `${+v.toPrecision(2)} ${u}`; // tiny (tolerances): still readable
  if (u === 'm') return `${v.toFixed(2)} ${u}`;              // 2.45 m (to the centimetre)
  return `${u === 'mm' ? Math.round(v) : +v.toFixed(1)} ${u}`; // 2450 mm · 245 cm, 24.5 cm
}
