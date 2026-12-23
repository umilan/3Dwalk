// Loop selection (mesh edit): double-click an edge to take its whole edge loop — the run of edges that goes straight
// on through each point where four edges meet (quad meshes: around a cube, a cylinder, a ring of a sphere) and stops
// where it can't (a corner of three or five edges, an open border). Double-click a face to take its face loop — the
// ring of quads across the edge nearest the click and the one opposite it. Shift adds to the selection. The Loop
// button turns the selected edges into their whole loops; with only points selected it takes the loop through each
// point, and each further click turns to the next direction (where four edges meet: the two loops crossing there;
// a pole: one run across it per pair of opposite edges — a whole meridian; a corner: one run along each edge), the same way for every point (the most parallel one).

/** Points next to each point, and the faces at each point (by welded point; faces from vs.elements). */
function topo(el, gp = null) {
  const nb = new Map(), fAt = new Map();
  const add = (m, k, v) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(v); };
  for (let i = 0; i < el.edges.length; i += 2) { add(nb, el.edges[i], el.edges[i + 1]); add(nb, el.edges[i + 1], el.edges[i]); }
  el.faces.forEach((c, fi) => { for (const g of c) add(fAt, g, fi); });
  return { nb, fAt, faces: el.faces, gp }; // gp: the points' places (a pole is crossed straight)
}

/** The edge after prev→cur going straight on (cur has four edges; a pole — an even number of six or more, like a
 *  sphere's top — is crossed to the edge most opposite prev), or -1. */
function straightOn(t, prev, cur) {
  const n = t.nb.get(cur);
  if (n && t.gp && n.size >= 6 && n.size % 2 === 0) {
    const g = t.gp, v = (q) => { const x = [g[3 * q] - g[3 * cur], g[3 * q + 1] - g[3 * cur + 1], g[3 * q + 2] - g[3 * cur + 2]]; const l = Math.hypot(...x) || 1; return x.map((c) => c / l); };
    const vp = v(prev);
    let best = -1, bd = -0.5; // (must point back across: more than 120° from prev)
    for (const r of n) { if (r === prev) continue; const vr = v(r), dd = -(vr[0] * vp[0] + vr[1] * vp[1] + vr[2] * vp[2]); if (dd > bd) { bd = dd; best = r; } }
    return best;
  }
  if (!n || n.size !== 4) return -1;
  const side = new Set([prev]);
  for (const fi of t.fAt.get(cur) || []) {
    const c = t.faces[fi];
    if (!c.includes(prev)) continue;
    const k = c.indexOf(cur);
    side.add(c[(k + 1) % c.length]); side.add(c[(k + c.length - 1) % c.length]);
  }
  const rest = [...n].filter((g) => !side.has(g));
  return rest.length === 1 ? rest[0] : -1;
}

/** The points of the edge loop through edge a–b. */
export function edgeLoop(el, a, b, t = topo(el)) {
  const out = new Set([a, b]);
  for (const [p0, c0] of [[a, b], [b, a]]) {
    let prev = p0, cur = c0;
    for (let guard = 0; guard < 100000; guard++) {
      const nx = straightOn(t, prev, cur);
      if (nx < 0 || nx === p0 && cur === c0) break;
      if (out.has(nx)) { out.add(nx); break; } // round: closed
      out.add(nx); prev = cur; cur = nx;
    }
  }
  return out;
}

/** The points of the face loop through face fi, across its edge u–v (and the opposite one). Quads only. */
export function faceLoop(el, fi, u, v, t = topo(el)) {
  const out = new Set(t.faces[fi]), seen = new Set([fi]);
  const opposite = (c, a, b) => c.filter((g) => g !== a && g !== b);
  const across = (from, a, b) => { // the face on the other side of edge a–b
    for (const f of t.fAt.get(a) || []) if (f !== from && t.faces[f].includes(b)) return f;
    return -1;
  };
  const start = t.faces[fi];
  if (start.length !== 4) return out;
  const other = opposite(start, u, v);
  for (const [a0, b0] of [[u, v], other]) {
    let f = fi, a = a0, b = b0;
    for (let guard = 0; guard < 100000; guard++) {
      const nf = across(f, a, b);
      if (nf < 0 || seen.has(nf) || t.faces[nf].length !== 4) break;
      seen.add(nf);
      for (const g of t.faces[nf]) out.add(g);
      const o = opposite(t.faces[nf], a, b);
      if (o.length !== 2) break;
      f = nf; [a, b] = o;
    }
  }
  return out;
}

/** The Loop button: the selected edges (both ends selected, a real edge) grown into their loops. */
export function growToLoops(vs) {
  const d = vs.data();
  if (!d || !vs.sel) return 0;
  const el = vs.elements(d), t = topo(el, d.gp), all = new Set();
  for (let i = 0; i < el.edges.length; i += 2) {
    const a = el.edges[i], b = el.edges[i + 1];
    if (vs.sel[a] && vs.sel[b] && !(all.has(a) && all.has(b))) for (const g of edgeLoop(el, a, b, t)) all.add(g);
  }
  if (!all.size) return 0;
  vs.clickElement({ kind: 'edge', groups: [...all] }, 'add');
  return all.size;
}

/** A double-click on an edge or a face (h from vs.elementAt): its loop. x, y: the click (for a face's direction). */
export function loopAt(vs, h, x, y, op) {
  const d = vs.data();
  if (!d || !h || h.kind === 'point') return false;
  const el = vs.elements(d), t = topo(el, d.gp);
  let pts;
  if (h.kind === 'edge') pts = edgeLoop(el, h.groups[0], h.groups[1], t);
  else {
    const key = [...h.groups].sort((a, b) => a - b).join();
    const fi = el.faces.findIndex((c) => [...c].sort((a, b) => a - b).join() === key);
    if (fi < 0 || el.faces[fi].length !== 4) return false;
    // the edge of the face nearest the click
    const cam = vs.app.viewer.camera, r = vs.app.viewer.renderer.domElement.getBoundingClientRect(), M = vs.mesh.matrixWorld;
    const scr = (g) => { const p = new cam.position.constructor(d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2]).applyMatrix4(M).project(cam); return [(p.x * 0.5 + 0.5) * r.width + r.left, (-p.y * 0.5 + 0.5) * r.height + r.top]; };
    const c = el.faces[fi], s = c.map(scr);
    let best = 0, bd = Infinity;
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = s[k], [bx, by] = s[(k + 1) % 4], dx = bx - ax, dy = by - ay;
      const tt = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const dd = Math.hypot(ax + tt * dx - x, ay + tt * dy - y);
      if (dd < bd) { bd = dd; best = k; }
    }
    if (op === 'set') { // the loop runs across that edge: along the face's next side — switchable in the panel
      const a = c[(best + 1) % 4], b2 = c[(best + 2) % 4];
      if (loopButton(vs, { seeds: [...c], edir: [0, 1, 2].map((k) => d.gp[3 * b2 + k] - d.gp[3 * a + k]) })) return true;
    }
    pts = faceLoop(el, fi, c[best], c[(best + 1) % 4], t);
  }
  if (op === 'set' && h.kind === 'edge') { // along the edge, with its directions in the panel (Loop section)
    const [a, b] = h.groups;
    if (loopButton(vs, { seeds: [a, b], edir: [0, 1, 2].map((k) => d.gp[3 * b + k] - d.gp[3 * a + k]) })) return true;
  }
  vs.clickElement({ kind: h.kind, groups: [...pts] }, op);
  return true;
}

/** The loops through point p: [{ pts, dir }] — two where four edges meet (one per opposite pair), else one per edge. */
function pointOptions(el, t, gp, p) {
  const n = [...(t.nb.get(p) || [])], out = [];
  const dir = (q) => { const v = [gp[3 * q] - gp[3 * p], gp[3 * q + 1] - gp[3 * p + 1], gp[3 * q + 2] - gp[3 * p + 2]]; const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const used = new Set();
  for (const q of n) {
    if (used.has(q)) continue;
    const pts = edgeLoop(el, p, q, t);
    if (n.length === 4 && out.some((o) => o.pts.has(q))) continue; // the same loop as one already listed (its opposite edge)
    const dq = dir(q);
    if (n.length >= 6 && n.length % 2 === 0) { // a pole (sphere top): the run straight across it too — a whole meridian
      let q2 = -1, best = 2;
      for (const r of n) { if (r === q || used.has(r)) continue; const dr = dir(r), dd = dr[0] * dq[0] + dr[1] * dq[1] + dr[2] * dq[2]; if (dd < best) { best = dd; q2 = r; } }
      if (q2 >= 0) { used.add(q2); for (const g of edgeLoop(el, p, q2, t)) pts.add(g); }
    }
    used.add(q);
    out.push({ pts, dir: dq });
  }
  return out;
}

const selKey = (vs) => { const k = []; if (vs.sel) for (let i = 0; i < vs.sel.length; i++) if (vs.sel[i]) k.push(i); return k.join(); };

/** The Loop button: selected edges → their loops; only points → their loop, and again → the next direction. */
export function loopButton(vs, forced = null) {
  const d = vs.data();
  if (!d || !vs.sel) return 0;
  let cyc = forced ? null : loopLive(vs);
  if (cyc) cyc.k = (cyc.k + 1) % cyc.n; // clicked again: the next direction
  else {
    const el = vs.elements(d), t = topo(el, d.gp);
    const seeds = forced ? [...forced.seeds] : [];
    if (!forced) for (let i = 0; i < vs.sel.length; i++) if (vs.sel[i]) seeds.push(i);
    // a selected edge (faces and edges are selected as their points): the loop starts along it
    let edir = forced?.edir || null;
    for (let i = 0; i < el.edges.length && !edir; i += 2) {
      const a = el.edges[i], b = el.edges[i + 1];
      if (vs.sel[a] && vs.sel[b]) edir = [0, 1, 2].map((k) => d.gp[3 * b + k] - d.gp[3 * a + k]);
    }
    if (!seeds.length) { vs._loopCycle = null; return forced ? 0 : growToLoops(vs); }
    const opts = seeds.map((p) => pointOptions(el, t, d.gp, p)).filter((o) => o.length);
    if (!opts.length) { vs._loopCycle = null; return forced ? 0 : growToLoops(vs); }
    let k = 0;
    if (edir) { // the direction most parallel to that edge
      const L = Math.hypot(...edir) || 1;
      let bd = -1;
      opts[0].forEach((o, i) => { const dd = Math.abs(o.dir[0] * edir[0] + o.dir[1] * edir[1] + o.dir[2] * edir[2]) / L; if (dd > bd) { bd = dd; k = i; } });
    }
    const st = vs.app.undoStack || [];
    cyc = vs._loopCycle = { geom: d.geom, seeds, opts, n: opts[0].length, k, prevRec: vs._rec, below: st[st.length - 1], entry: null };
  }
  return pick(vs, cyc);
}

/** Take direction cyc.k (replacing the loop taken before from the same points: still one ⌘Z). */
function pick(vs, cyc) {
  const st = vs.app.undoStack || [];
  if (cyc.entry && st[st.length - 1] === cyc.entry) { st.pop(); vs._rec = cyc.prevRec; }
  // direction k: the first point's k-th loop; every other point its loop most parallel to it
  const ref = cyc.opts[0][cyc.k].dir, all = new Set(cyc.seeds);
  for (const o of cyc.opts) {
    let best = o[0], bd = -1;
    for (const x of o) { const dd = Math.abs(x.dir[0] * ref[0] + x.dir[1] * ref[1] + x.dir[2] * ref[2]); if (dd > bd) { bd = dd; best = x; } }
    for (const g of best.pts) all.add(g);
  }
  const n = st.length;
  vs.clickElement({ kind: 'edge', groups: [...all] }, 'set');
  cyc.entry = st.length > n ? st[st.length - 1] : cyc.entry;
  cyc.key = selKey(vs);
  vs.render();
  return all.size;
}

/** The loop through points just taken, while nothing else happened since: its directions can be switched. */
export function loopLive(vs) {
  const cyc = vs._loopCycle, d = vs.data(), st = vs.app.undoStack || [];
  if (!cyc || !d || cyc.geom !== d.geom || cyc.key !== selKey(vs)) return null;
  return st[st.length - 1] === (cyc.entry || cyc.below) ? cyc : null;
}

/** Each direction's name: the axis it mostly runs along in the scene (as shown: X, Y depth, Z up). */
function dirNames(vs, cyc) {
  const m = vs.mesh, e = m.matrixWorld.elements, seen = new Map();
  return cyc.opts[0].map((o) => {
    const [x, y, z] = o.dir, w = [e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z];
    const a = [Math.abs(w[0]), Math.abs(w[2]), Math.abs(w[1])], k = a.indexOf(Math.max(...a)), name = ['X', 'Y', 'Z'][k];
    const c = (seen.get(name) || 0) + 1; seen.set(name, c);
    return { name, n: c, cls: `ax-${name.toLowerCase()}` };
  }).map((v, i, all) => ({ ...v, label: all.filter((u) => u.name === v.name).length > 1 ? `${v.name}${v.n}` : v.name }));
}

/** The Loop section of the panel (while the loop can still be switched): its directions. */
export function loopHtml(vs) {
  const cyc = loopLive(vs);
  if (!cyc || cyc.n < 2) return '';
  const names = dirNames(vs, cyc);
  const body = cyc.n <= 4
    ? `<div class="segmented paint-mode sym-axes" role="radiogroup" aria-label="Loop direction">${names.map((v, i) => `<button role="radio" aria-checked="${i === cyc.k}" class="${i === cyc.k ? 'active' : ''} ${v.cls}" data-loopdir="${i}" title="The loop that runs mostly along ${v.name}">${v.label}</button>`).join('')}</div>`
    : `<div class="btn-group"><button class="btn small" data-loopdir="${(cyc.k + cyc.n - 1) % cyc.n}" title="The previous direction">‹</button><span class="loop-dir-n">${cyc.k + 1} / ${cyc.n} · ${names[cyc.k].name}</span><button class="btn small" data-loopdir="${(cyc.k + 1) % cyc.n}" title="The next direction">›</button></div>`;
  return `<div class="paint-row sym-row loop-row"><label title="Which way the loop through the selected points runs (Loop again: the next one)">Loop</label>${body}</div>`;
}

/** Wire the Loop section. */
export function bindLoop(vs) {
  for (const b of vs.box.querySelectorAll('[data-loopdir]')) b.onclick = () => { const cyc = loopLive(vs); if (cyc) { cyc.k = +b.dataset.loopdir; pick(vs, cyc); } };
}
