// Lidar → Align: place two or more scans of the same place onto each other (the first selected stays, the others
// move), so they could be merged without doubled surfaces. The search and fit run in a worker (aligncore.js);
// here: the samples, the move (one undo step, through the gizmo's commit), the distance view and the panel.
import * as THREE from 'three';
import { followBehind } from './behind.js';
import { settings, setSetting } from './settings.js';
import { samplePoints, distances } from './aligncore.js';
import { snapTransform, setWorldMatrix } from './gizmo.js';

const REF_SAMPLES = 60000, MOVE_SAMPLES = 20000;

export class Aligner {
  constructor(app) {
    this.app = app;
    this.job = null;      // { label, frac, cancelled, worker }
    this.result = null;   // after a run: { sig, rows: [{ o, cands, chosen, base, state, B, err }], A0, spacing }
    this.cloud = null;    // the distance view (points coloured by distance to the reference)
    this.refId = null;    // the reference the user chose (uuid); default: the first selected
    this.pairs = [];      // point pairs: { ref: { o, local }, mov: { o, local } } (local: in the layer's own space)
    this.pending = null;  // the first click of a pair: { o, local, side: 'ref' | 'mov' }
    this.picking = false;
    this.markers = new THREE.Group();
    this.markers.name = 'align-pairs';
    app.viewer.helpers.add(this.markers);
    app.viewer.onUpdate(() => this.updateMarkers());
    const el = app.viewer.renderer.domElement;
    window.addEventListener('pointerdown', (e) => {
      this.down = this.picking && e.target === el && e.button === 0 && !e.metaKey && !app.spacePan ? { x: e.clientX, y: e.clientY } : null;
    }, { capture: true });
    window.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || !this.picking || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return; // a drag turns the view
      this.pickedAt = performance.now();
      this.pick(e);
    }, { capture: true });
    window.addEventListener('keydown', (e) => {
      if (!this.picking || e.target.closest?.('input, select, textarea')) return;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.setPicking(false); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.stopPropagation(); e.preventDefault(); this.undoPick(); }
    }, { capture: true });
  }

  /** A click that placed a pair point (the app's click handling leaves the selection alone). */
  get tookClick() { return this.pickedAt && performance.now() - this.pickedAt < 400; }

  /** The layers Align moves: like the gizmo's (a whole model moves its content), with meshes inside;
   *  the reference first. */
  targets(sel) {
    const out = [];
    for (const o of sel) {
      if (o.userData.measure) continue;
      const t = o.userData.entry ? o.userData.entry.inner : o;
      let has = false;
      t.traverse((x) => { if (x.isMesh && !x.userData.lookPart && !x.userData.measurePart) has = true; });
      if (has && !out.includes(t) && !out.some((u) => isInside(t, u) || isInside(u, t))) out.push(t);
    }
    const i = out.findIndex((o) => o.uuid === this.refId);
    if (i > 0) out.unshift(...out.splice(i, 1));
    return out;
  }

  nameOf(o) { return this.app.models.entries.find((e) => e.inner === o)?.name || o.name || 'scan'; }

  /** Pairs between the reference and one of the others (turned round if the reference changed sides). */
  pairsFor(t) {
    const ref = t[0];
    for (const p of this.pairs) if (p.mov.o === ref) [p.ref, p.mov] = [p.mov, p.ref];
    return this.pairs.filter((p) => p.ref.o === ref && t.includes(p.mov.o));
  }

  // ---------------------------------------------------------------- panel
  rowsHtml(sel) {
    const t = this.targets(sel);
    this.current = t;
    if (this.job?.kind === 'align') {
      const j = this.job;
      return `<div class="heal-job"><div class="heal-text">${j.label}</div><div class="bar"><div class="heal-fill" style="width:${Math.round(j.frac * 100)}%"></div></div>
        <div class="btn-row"><button class="btn small" data-align-cancel>Cancel</button></div></div>`;
    }
    const res = this.result && this.result.sig === sigOf(t) ? this.result : null;
    if (!res && this.cloud) this.clearCloud(); // another selection: the distances were for the last run
    if (t.length < 2) { if (this.picking) this.setPicking(false, false); return ''; }
    const name = (o) => esc(this.nameOf(o));
    const pairs = this.pairsFor(t);
    const opt = (v, cur, label) => `<option value="${v}"${String(cur) === String(v) ? ' selected' : ''}>${label}</option>`;
    const tol = settings.alignTol || 0, startMode = settings.alignStart || 'auto';
    const other = this.pending ? (this.pending.side === 'ref' ? (t.length > 2 ? 'one of the other scans' : name(t[1])) : name(t[0])) : '';
    const resRows = res ? res.rows.map((r, ri) => `<div class="align-scan"><div class="align-scan-name">${name(r.o)}</div>
        ${r.note ? `<div class="align-note${r.bad ? ' bad' : ''}">${r.note}</div>` : ''}
        ${r.cands.length ? r.cands.map((c, ci) => `<button class="align-cand${ci === r.chosen ? ' active' : ''}${c.good ? '' : ' weak'}" data-cand="${ri},${ci}" title="${ci === r.chosen ? 'Applied' : 'Use this placement instead'}">
          <span class="align-cand-dot"></span><span class="align-cand-text">${esc(c.from)} · ${Math.round(100 * c.agree.agree / r.B.count)} % on the reference${isFinite(c.rms) ? ` · ${fmtLen(c.rms)} apart` : ''}${c.agree.conflict ? ` · ${Math.round(100 * c.agree.conflict / r.B.count)} % cutting through` : ''}</span></button>`).join('') : ''}
</div>`).join('') : '';
    return `<div class="row"><label for="align-ref" title="The scan that stays where it is; the others move onto it">Reference</label>
        <select id="align-ref" class="align-sel">${t.map((o) => opt(o.uuid, t[0].uuid, name(o))).join('')}</select></div>
      <div class="row"><label for="align-level" title="Only turn about the vertical and shift (scans from phones and lidar rigs are level). Off: also tilt">Keep level</label><input id="align-level" type="checkbox" ${settings.alignLevel !== false ? 'checked' : ''}></div>
      <div class="row"><label for="align-start" title="Auto: refine where the scan is if it already lies roughly in place, else try every turn. Where it is: only refine. Search all turns: also try every turn and offer the best placements to choose from">Start from</label>
        <select id="align-start" class="align-sel">${opt('auto', startMode, 'Auto')}${opt('current', startMode, 'Where it is')}${opt('search', startMode, 'Search all turns')}</select></div>
      <div class="row"><label for="align-tol" title="How far apart two surfaces may be and still count as the same surface. Larger catches scans that are further off; smaller ignores things that changed between the scans">Match within</label>
        <select id="align-tol" class="align-sel">${[[0, 'Auto'], [0.01, '1 cm'], [0.02, '2 cm'], [0.05, '5 cm'], [0.1, '10 cm'], [0.25, '25 cm'], [0.5, '50 cm']].map(([v, l]) => opt(v, tol, l)).join('')}</select></div>
      <div class="row"><label title="Spots that must end up in the same place: click one on a scan, then the same spot on the other">Point pairs${pairs.length ? ` (${pairs.length})` : ''}</label>
        <button class="btn small${this.picking ? ' active' : ''}" data-align-pick title="Mark spots that are the same place in both scans (a corner, a post, a stone). Esc ends, Backspace removes the last">${this.picking ? 'Done' : pairs.length ? 'Add…' : 'Pick…'}</button></div>
      ${pairs.length ? `<div class="align-pairs">${pairs.map((p, i) => `<div class="align-pair"><span class="align-pn">${i + 1}</span><span class="align-pair-text">${name(p.mov.o)}</span>
        <span class="align-pair-err" title="How far apart the two points are now">${fmtLen(this.pairGap(p))}</span><button class="align-pair-del" data-pair-del="${this.pairs.indexOf(p)}" title="Remove this pair" aria-label="Remove this pair">×</button></div>`).join('')}</div>` : ''}
      ${this.picking ? `<div class="align-hint">${this.pending ? `Now click the same spot on ${other} — the click reaches it even behind the other scan.` : 'Click a spot on one scan, then the same spot on the other. 1 pair shifts, 2 also turn, 3+ also tilt (Keep level off). Esc ends.'}</div>` : ''}
      ${pairs.length ? `<div class="row"><label for="align-surf" title="On: the pairs bring the scan close, then the surfaces fit it exactly (the pairs keep pulling). Off: only the pairs">Fit surfaces too</label><input id="align-surf" type="checkbox" ${settings.alignSurfaces !== false ? 'checked' : ''}></div>` : ''}
      ${resRows ? `<div class="align-res">${resRows}</div>` : ''}
      <div class="btn-row"><button class="btn small primary" data-align title="${res ? 'Fit again with the options and pairs as they are now, from where the scans are now' : 'Move the other scans onto the reference'} — one ⌘Z undoes">${res ? 'Recalculate' : `Align ${t.length - 1 > 1 ? `${t.length - 1} scans` : 'scan'}`}</button>
        ${res && this.cloud ? `<button class="btn small${this.cloud.visible ? ' active' : ''}" data-align-dist title="Colour the moved scans' surface by its distance to the reference: green on it, yellow a few cm off, red far (doubled)">Distances</button>` : ''}
        ${pairs.length ? '<button class="btn small" data-pairs-clear title="Remove all point pairs">Clear pairs</button>' : ''}</div>`;
  }

  bindRows(el, sel) {
    const app = this.app, rerender = () => app.renderSelection();
    this.rebuildMarkers();
    el.querySelector('#align-ref')?.addEventListener('change', (e) => { this.refId = e.target.value; this.pending = null; this.rebuildMarkers(); rerender(); });
    el.querySelector('#align-level')?.addEventListener('change', (e) => setSetting('alignLevel', e.target.checked));
    el.querySelector('#align-start')?.addEventListener('change', (e) => setSetting('alignStart', e.target.value));
    el.querySelector('#align-tol')?.addEventListener('change', (e) => setSetting('alignTol', +e.target.value));
    el.querySelector('#align-surf')?.addEventListener('change', (e) => setSetting('alignSurfaces', e.target.checked));
    el.querySelector('[data-align]')?.addEventListener('click', () => { this.setPicking(false, false); this.run(this.targets(sel)); });
    el.querySelector('[data-align-cancel]')?.addEventListener('click', () => this.cancel());
    el.querySelector('[data-align-pick]')?.addEventListener('click', () => this.setPicking(!this.picking));
    el.querySelector('[data-pairs-clear]')?.addEventListener('click', () => { this.pairs = []; this.pending = null; this.rebuildMarkers(); rerender(); });
    el.querySelectorAll('[data-pair-del]').forEach((b) => b.addEventListener('click', () => { this.pairs.splice(+b.dataset.pairDel, 1); this.rebuildMarkers(); rerender(); }));
    el.querySelectorAll('[data-cand]').forEach((b) => b.addEventListener('click', () => { const [ri, ci] = b.dataset.cand.split(',').map(Number); this.choose(ri, ci); }));
    el.querySelector('[data-align-dist]')?.addEventListener('click', () => { if (this.cloud) { this.cloud.visible = !this.cloud.visible; rerender(); } });
  }

  // ---------------------------------------------------------------- point pairs
  setPicking(on, render = true) {
    this.picking = !!on;
    if (!on) this.pending = null;
    document.body.classList.toggle('align-pick', this.picking);
    this.app.gizmo?.sync();
    this.rebuildMarkers();
    if (render) this.app.renderSelection();
  }

  undoPick() {
    if (this.pending) this.pending = null;
    else this.pairs.pop();
    this.rebuildMarkers();
    this.app.renderSelection();
  }

  pick(e) {
    const app = this.app, t = this.current || [];
    if (t.length < 2) return;
    const g = app.gizmo, ray = g.ray(e); // the same ray as the gizmo's (also in the flat views)
    const rc = new THREE.Raycaster(ray.origin, ray.direction);
    const meshes = [];
    for (const o of t) o.traverse((m) => { if (m.isMesh && !m.userData.lookPart && !m.userData.measurePart && visibleUp(m)) meshes.push(m); });
    const hits = rc.intersectObjects(meshes, false);
    const ownerOf = (m) => t.find((o) => o === m || isInside(m, o));
    const want = this.pending ? (this.pending.side === 'ref' ? 'mov' : 'ref') : null;
    // the second click: the first hit on the other side (it may lie behind the first scan's surface)
    const h = hits.find((x) => { const o = ownerOf(x.object); return o && (!want || (want === 'ref') === (o === t[0])); });
    if (!h) { app.toast(want ? 'Click on the other scan' : 'Click on one of the scans', 'warn', 1500); return; }
    const o = ownerOf(h.object), side = o === t[0] ? 'ref' : 'mov';
    const pt = { o, local: o.worldToLocal(h.point.clone()), side };
    if (!this.pending) this.pending = pt;
    else {
      const a = this.pending.side === 'ref' ? this.pending : pt, b = this.pending.side === 'ref' ? pt : this.pending;
      this.pairs.push({ ref: { o: a.o, local: a.local }, mov: { o: b.o, local: b.local } });
      this.pending = null;
    }
    this.rebuildMarkers();
    app.renderSelection();
  }

  pairGap(p) { return worldOf(p.ref).distanceTo(worldOf(p.mov)); }

  rebuildMarkers() {
    const g = this.markers;
    for (const c of [...g.children]) { c.removeFromParent(); c.material?.map?.dispose(); c.material?.dispose(); c.geometry?.dispose(); }
    const t = this.current || [];
    const list = t.length >= 2 ? this.pairsFor(t) : [];
    this.shown = [];
    list.forEach((p, i) => {
      const a = sprite(String(i + 1), '#4da3ff'), b = sprite(String(i + 1), '#ff9f43');
      g.add(a, b);
      this.shown.push({ a, b, p });
    });
    if (this.pending && t.includes(this.pending.o)) {
      const s = sprite(String(list.length + 1), this.pending.side === 'ref' ? '#4da3ff' : '#ff9f43');
      g.add(s);
      this.shown.push({ a: s, pend: this.pending });
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(list.length * 6), 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffd84d, depthTest: false, transparent: true, opacity: 0.9 }));
    lines.renderOrder = 10; lines.frustumCulled = false; lines.raycast = () => {};
    g.add(followBehind(lines));
    this.pairLines = lines;
    this.updateMarkers();
  }

  updateMarkers() {
    if (!this.shown?.length) { this.markers.visible = false; return; }
    this.markers.visible = true;
    const pos = this.pairLines?.geometry.attributes.position;
    let k = 0;
    for (const s of this.shown) {
      if (s.pend) { s.a.position.copy(worldOf(s.pend)); continue; }
      const A = worldOf(s.p.ref), B = worldOf(s.p.mov);
      s.a.position.copy(A); s.b.position.copy(B);
      if (pos) { pos.setXYZ(k++, A.x, A.y, A.z); pos.setXYZ(k++, B.x, B.y, B.z); }
    }
    if (pos) pos.needsUpdate = true;
  }

  // ---------------------------------------------------------------- the run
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
    const ref = targets[0], moving = targets.slice(1), states = [], rows = [];
    let A0 = null, spacing = 0;
    try {
      let A = A0 = this.samples(ref, REF_SAMPLES, 1);
      spacing = Math.sqrt(A.area / Math.max(1, A.count));
      const allPairs = this.pairsFor(targets);
      for (let k = 0; k < moving.length && !this.job.cancelled; k++) {
        const o = moving[k], pre = moving.length > 1 ? `${k + 1}/${moving.length} · ` : '';
        this.progress(`${pre}Sampling…`, k / moving.length);
        const B = this.samples(o, MOVE_SAMPLES, k + 2);
        o.updateWorldMatrix(true, false);
        const row = { o, B, base: o.matrixWorld.clone(), cands: [], chosen: -1, state: null };
        rows.push(row);
        if (!B.count || !A.count) { row.note = 'No surface to match'; row.bad = true; continue; }
        const pairs = allPairs.filter((p) => p.mov.o === o).map((p) => ({ a: worldOf(p.ref).toArray(), b: worldOf(p.mov).toArray() }));
        const r = await this.work(A, B, spacing, pairs, (f) => this.progress(`${pre}Matching ${esc(this.nameOf(o))}…`, (k + f) / moving.length));
        if (!r) break;
        row.cands = r.cands;
        if (!r.cands[0].good) {
          row.note = 'No confident match — it stays where it was. Try a placement below, add point pairs, or Start from: Search all turns.';
          row.bad = true;
          continue;
        }
        this.applyCand(row, 0);
        states.push(row.state);
        // the next scans match onto this one too
        A = merge(A, { p: r.p, n: turnNormals(B.n, new THREE.Matrix4().fromArray(r.cands[0].M)), count: B.count });
      }
    } catch (e) {
      if (!this.job?.cancelled) { console.error('align', e); app.toast(`Align failed: ${e.message || e}`, 'error', 4000); }
    }
    const cancelled = this.job?.cancelled;
    this.job = null;
    if (states.length) app.gizmo.commit(states, 'Align');
    if (cancelled) app.toast(states.length ? 'Align cancelled (the scans matched so far stay moved)' : 'Align cancelled', '', 2000);
    else if (rows.length) {
      this.result = { sig: sigOf(targets), rows, A0, spacing };
      this.refreshCloud();
      const bad = rows.some((r) => r.bad);
      app.toast(bad ? 'Align: not every scan found its place — choose below' : `Aligned ${states.length} scan${states.length === 1 ? '' : 's'}`, bad ? 'warn' : '', 3000);
    }
    this.rebuildMarkers();
    app.renderSelection();
  }

  /** Put a row's scan where candidate ci says (from where it was before the run). */
  applyCand(row, ci) {
    const o = row.o, D = new THREE.Matrix4().fromArray(row.cands[ci].M);
    if (!row.state) row.state = { o, before: snapTransform(o), after: null };
    setWorldMatrix(o, D.multiply(row.base));
    row.state.after = snapTransform(o);
    row.chosen = ci;
  }

  /** The user picks another candidate: it is applied (the same undo step as the run's, or a new one). */
  choose(ri, ci) {
    const res = this.result, row = res?.rows[ri];
    if (!row || !row.cands[ci] || ci === row.chosen) return;
    const fresh = !row.state;
    this.applyCand(row, ci);
    row.note = row.bad ? '' : row.note;
    row.bad = false;
    if (fresh) this.app.gizmo.commit([row.state], 'Align');
    else this.app.onTransformed(true);
    this.refreshCloud();
    this.app.renderSelection();
  }

  /** The distance view for the result's applied placements. */
  refreshCloud() {
    const res = this.result;
    const was = this.cloud ? this.cloud.visible : true;
    this.clearCloud();
    if (!res) return;
    const list = [];
    for (const r of res.rows) if (r.chosen >= 0) list.push(distances(res.A0, r.B, r.cands[r.chosen].M, res.spacing * 12));
    if (list.length) { this.makeCloud(list); this.cloud.visible = was; }
  }

  /** One scan's match in the worker. Resolves with its result, or null when cancelled. */
  work(A, B, spacing, pairs, onProgress) {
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
      w.postMessage({
        A: { p: A.p.slice(), n: A.n.slice(), count: A.count }, B: { p: B.p.slice(), n: B.n.slice(), count: B.count }, spacing, pairs,
        level: settings.alignLevel !== false, surfaces: settings.alignSurfaces !== false, tol: settings.alignTol || 0, start: settings.alignStart || 'auto',
      });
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
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, depthTest: true, transparent: true, opacity: 0.95 }));
    pts.raycast = () => {};
    pts.renderOrder = 3;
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

/** A numbered dot that keeps its size on screen and shows through everything. */
function sprite(text, color) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const x = cv.getContext('2d');
  x.fillStyle = color; x.strokeStyle = '#fff'; x.lineWidth = 5;
  x.beginPath(); x.arc(32, 32, 26, 0, Math.PI * 2); x.fill(); x.stroke();
  x.fillStyle = '#fff'; x.font = 'bold 30px Inter, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 32, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true }));
  s.scale.setScalar(0.04);
  s.renderOrder = 11;
  s.raycast = () => {};
  followBehind(s);
  return s;
}
function worldOf(pt) { pt.o.updateWorldMatrix(true, false); return pt.o.localToWorld(pt.local.clone()); }
function visibleUp(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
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
