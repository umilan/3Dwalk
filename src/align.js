// Lidar → Align: place two or more scans of the same place onto each other (the first selected stays, the others
// move), so they could be merged without doubled surfaces. The search and fit run in a worker (aligncore.js);
// here: the samples, the move (one undo step, through the gizmo's commit), the distance view and the panel.
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { samplePoints } from './aligncore.js';
import { snapTransform, setWorldMatrix } from './gizmo.js';

const REF_SAMPLES = 60000, MOVE_SAMPLES = 20000;

export class Aligner {
  constructor(app) {
    this.app = app;
    this.job = null;      // { label, frac, cancelled, worker }
    this.result = null;   // { lines: [...], cloud } — after a run
    this.cloud = null;    // the distance view (points coloured by distance to the reference)
  }

  /** The layers Align moves: like the gizmo's (a whole model moves its content), with meshes inside. */
  targets(sel) {
    const out = [];
    for (const o of sel) {
      if (o.userData.measure) continue;
      const t = o.userData.entry ? o.userData.entry.inner : o;
      let has = false;
      t.traverse((x) => { if (x.isMesh && !x.userData.lookPart && !x.userData.measurePart) has = true; });
      if (has && !out.includes(t) && !out.some((u) => isInside(t, u) || isInside(u, t))) out.push(t);
    }
    return out;
  }

  rowsHtml(sel) {
    const t = this.targets(sel);
    if (this.job?.kind === 'align') {
      const j = this.job;
      return `<div class="heal-job"><div class="heal-text">${j.label}</div><div class="bar"><div class="heal-fill" style="width:${Math.round(j.frac * 100)}%"></div></div>
        <div class="btn-row"><button class="btn small" data-align-cancel>Cancel</button></div></div>`;
    }
    const res = this.result && this.result.sig === sigOf(t) ? this.result : null;
    if (!res && this.cloud) this.clearCloud(); // another selection: the distances were for the last run
    if (t.length < 2 && !res) return '';
    const name = (o) => esc(this.nameOf(o));
    return `${t.length >= 2 ? `<div class="row"><label title="The scan that stays where it is (the first selected); the others move onto it">Reference</label><span class="val sel-name-val" title="${name(t[0])}">${name(t[0])}</span></div>
      <div class="row"><label for="align-level" title="Only turn about the vertical and shift (scans from phones and lidar rigs are level). Off: also tilt">Keep level</label><input id="align-level" type="checkbox" ${settings.alignLevel !== false ? 'checked' : ''}></div>` : ''}
      ${res ? `<div class="align-res">${res.lines.map((l) => `<div class="${l.bad ? 'bad' : ''}">${l.text}</div>`).join('')}</div>` : ''}
      <div class="btn-row">${t.length >= 2 ? `<button class="btn small" data-align title="Find where the other scans lie on the first one (common surfaces), and move them there — one ⌘Z undoes">Align ${t.length - 1 > 1 ? `${t.length - 1} scans` : 'scan'}</button>` : ''}
        ${res?.cloud ? `<button class="btn small${this.cloud?.visible ? ' active' : ''}" data-align-dist title="Colour the moved scans' surface by its distance to the reference: green on it, yellow a few cm off, red far (doubled)">Distances</button>` : ''}</div>`;
  }

  bindRows(el, sel) {
    el.querySelector('#align-level')?.addEventListener('change', (e) => setSetting('alignLevel', e.target.checked));
    el.querySelector('[data-align]')?.addEventListener('click', () => this.run(this.targets(sel)));
    el.querySelector('[data-align-cancel]')?.addEventListener('click', () => this.cancel());
    el.querySelector('[data-align-dist]')?.addEventListener('click', () => { if (this.cloud) { this.cloud.visible = !this.cloud.visible; this.app.renderSelection(); } });
  }

  nameOf(o) { return this.app.models.entries.find((e) => e.inner === o)?.name || o.name || 'scan'; }

  cancel() {
    const j = this.job;
    if (!j) return;
    j.cancelled = true;
    j.worker?.terminate();
    j.reject?.(new Error('cancelled'));
  }

  progress(label, frac) {
    const j = this.job;
    if (!j) return;
    j.label = label; j.frac = frac;
    const el = document.querySelector('#design-selection .heal-job');
    if (el) { el.querySelector('.heal-text').textContent = label; el.querySelector('.heal-fill').style.width = `${Math.round(frac * 100)}%`; }
  }

  /** World-space samples of every mesh inside o. */
  samples(o, count, seed) {
    const P = [], T = [];
    let base = 0;
    o.updateWorldMatrix(true, true);
    const v = new THREE.Vector3();
    o.traverse((m) => {
      if (!m.isMesh || m.userData.lookPart || m.userData.measurePart || !m.visible) return;
      const g = m.geometry, pos = g.attributes.position;
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); P.push(v.x, v.y, v.z); }
      const n = g.index ? g.index.count : pos.count;
      for (let i = 0; i < n; i++) T.push(base + (g.index ? g.index.getX(i) : i));
      base += pos.count;
    });
    const Pf = new Float32Array(P), Tf = new Uint32Array(T);
    let area = 0;
    for (let f = 0; f < Tf.length / 3; f++) {
      const a = 3 * Tf[3 * f], b = 3 * Tf[3 * f + 1], c = 3 * Tf[3 * f + 2];
      const ux = Pf[b] - Pf[a], uy = Pf[b + 1] - Pf[a + 1], uz = Pf[b + 2] - Pf[a + 2], vx = Pf[c] - Pf[a], vy = Pf[c + 1] - Pf[a + 1], vz = Pf[c + 2] - Pf[a + 2];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    return { ...samplePoints(Pf, Tf, count, seed), area };
  }

  async run(targets) {
    const app = this.app;
    if (this.job || app.healer.job || targets.length < 2) return;
    this.job = { kind: 'align', label: 'Sampling the scans…', frac: 0, cancelled: false };
    this.clearCloud();
    this.result = null;
    app.renderSelection();
    await new Promise((r) => setTimeout(r, 0));
    const ref = targets[0], moving = targets.slice(1), states = [], lines = [], clouds = [];
    try {
      let A = this.samples(ref, REF_SAMPLES, 1);
      const spacing = Math.sqrt(A.area / Math.max(1, A.count));
      for (let k = 0; k < moving.length && !this.job.cancelled; k++) {
        const o = moving[k], pre = moving.length > 1 ? `${k + 1}/${moving.length} · ` : '';
        this.progress(`${pre}Sampling…`, k / moving.length);
        const B = this.samples(o, MOVE_SAMPLES, k + 2);
        if (!B.count || !A.count) { lines.push({ text: `${esc(this.nameOf(o))}: no surface to match`, bad: true }); continue; }
        const r = await this.work(A, B, spacing, (f) => this.progress(`${pre}Matching ${esc(this.nameOf(o))}…`, (k + f) / moving.length));
        if (!r) break;
        const pct = Math.round(100 * r.agree.agree / B.count);
        if (!r.good) {
          lines.push({ text: `${esc(this.nameOf(o))}: no confident match (${pct} % on the reference) — left where it was. Place it roughly with the gizmo and Align again`, bad: true });
          continue;
        }
        // move it: its world matrix, corrected in world space
        const D = new THREE.Matrix4().fromArray(r.M);
        const before = snapTransform(o);
        o.updateWorldMatrix(true, false);
        setWorldMatrix(o, D.clone().multiply(o.matrixWorld));
        states.push({ o, before, after: snapTransform(o) });
        const e = new THREE.Euler().setFromRotationMatrix(D), deg = Math.round(Math.hypot(e.x, e.y, e.z) * 180 / Math.PI * 10) / 10;
        // how far its middle moved
        let sx = 0, sy = 0, sz = 0;
        for (let i = 0; i < B.count; i++) { sx += r.p[3 * i] - B.p[3 * i]; sy += r.p[3 * i + 1] - B.p[3 * i + 1]; sz += r.p[3 * i + 2] - B.p[3 * i + 2]; }
        const shift = Math.hypot(sx, sy, sz) / B.count;
        lines.push({ text: `${esc(this.nameOf(o))}: ${pct} % on the reference, ${fmtLen(r.rms)} apart on average · moved ${fmtLen(shift)}, turned ${deg}°` });
        clouds.push({ p: r.p, d: r.d });
        // the next scans match onto this one too
        A = merge(A, { p: r.p, n: B.n.length ? turnNormals(B.n, D) : B.n, count: B.count });
      }
    } catch (e) {
      if (!this.job?.cancelled) { console.error('align', e); app.toast(`Align failed: ${e.message || e}`, 'error', 4000); }
    }
    const cancelled = this.job?.cancelled;
    this.job = null;
    if (states.length) app.gizmo.commit(states, 'Align');
    if (cancelled) app.toast(states.length ? 'Align cancelled (the scans matched so far stay moved)' : 'Align cancelled', '', 2000);
    else if (lines.length) {
      this.result = { sig: sigOf(targets), lines, cloud: clouds.length ? this.makeCloud(clouds) : null };
      app.toast(lines.some((l) => l.bad) ? 'Align: not every scan found its place' : `Aligned ${states.length} scan${states.length === 1 ? '' : 's'}`, lines.some((l) => l.bad) ? 'warn' : '', 3000);
    }
    app.renderSelection();
  }

  /** One scan's match in the worker. Resolves with its result, or null when cancelled. */
  work(A, B, spacing, onProgress) {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./align-worker.js', import.meta.url), { type: 'module' });
      const j = this.job;
      j.worker = w; j.reject = () => { w.terminate(); resolve(null); };
      w.onmessage = (e) => {
        const m = e.data;
        if (m.progress !== undefined) onProgress(m.progress);
        else if (m.error) { w.terminate(); reject(new Error(m.error)); }
        else if (m.done) { w.terminate(); resolve(m); }
      };
      w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'worker failed')); };
      // copies (the reference is reused for the next scan)
      w.postMessage({ A: { p: A.p.slice(), n: A.n.slice(), count: A.count }, B: { p: B.p, n: B.n, count: B.count }, spacing, level: settings.alignLevel !== false });
    });
  }

  /** Points of the moved scans, coloured by distance to the reference: green ≤ 1 cm … yellow … red ≥ 5 cm. */
  makeCloud(list) {
    const P = [], C = [], c = new THREE.Color();
    for (const { p, d } of list) for (let i = 0; i < d.length; i++) {
      if (d[i] < 0) continue; // nothing of the reference near: no colour
      const t = Math.min(1, d[i] / 0.05);
      c.setHSL((1 - t) * 0.33, 0.9, 0.5);
      P.push(p[3 * i], p[3 * i + 1], p[3 * i + 2]); C.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, vertexColors: true, depthTest: true, transparent: true, opacity: 0.95 }));
    pts.raycast = () => {};
    pts.renderOrder = 3;
    pts.visible = true;
    this.app.viewer.helpers.add(pts);
    this.cloud = pts;
    return pts;
  }

  clearCloud() {
    if (!this.cloud) return;
    this.cloud.removeFromParent();
    this.cloud.geometry.dispose(); this.cloud.material.dispose();
    this.cloud = null;
  }
}

function isInside(a, b) { for (let p = a.parent; p; p = p.parent) if (p === b) return true; return false; }
function sigOf(t) { return t.map((o) => o.uuid).join(','); }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function fmtLen(m) { return m < 0.01 ? `${(m * 1000).toFixed(1)} mm` : m < 1 ? `${(m * 100).toFixed(1)} cm` : `${m.toFixed(2)} m`; }
function merge(A, B) {
  const p = new Float32Array(A.p.length + B.p.length), n = new Float32Array(A.n.length + B.n.length);
  p.set(A.p); p.set(B.p, A.p.length); n.set(A.n); n.set(B.n, A.n.length);
  return { p, n, count: A.count + B.count, area: A.area };
}
function turnNormals(n, D) {
  const m = new THREE.Matrix3().setFromMatrix4(D), v = new THREE.Vector3(), o = new Float32Array(n.length);
  for (let i = 0; i < n.length; i += 3) { v.set(n[i], n[i + 1], n[i + 2]).applyMatrix3(m); o[i] = v.x; o[i + 1] = v.y; o[i + 2] = v.z; }
  return o;
}
