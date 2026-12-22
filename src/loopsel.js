// Loop selection (mesh edit): double-click an edge to take its whole edge loop — the run of edges that goes straight
// on through each point where four edges meet (quad meshes: around a cube, a cylinder, a ring of a sphere) and stops
// where it can't (a corner of three or five edges, an open border). Double-click a face to take its face loop — the
// ring of quads across the edge nearest the click and the one opposite it. Shift adds to the selection. The Loop
// button turns the selected edges into their whole loops.

/** Points next to each point, and the faces at each point (by welded point; faces from vs.elements). */
function topo(el) {
  const nb = new Map(), fAt = new Map();
  const add = (m, k, v) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(v); };
  for (let i = 0; i < el.edges.length; i += 2) { add(nb, el.edges[i], el.edges[i + 1]); add(nb, el.edges[i + 1], el.edges[i]); }
  el.faces.forEach((c, fi) => { for (const g of c) add(fAt, g, fi); });
  return { nb, fAt, faces: el.faces };
}

/** The edge after prev→cur going straight on (cur has four edges), or -1. */
function straightOn(t, prev, cur) {
  const n = t.nb.get(cur);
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
  const el = vs.elements(d), t = topo(el), all = new Set();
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
  const el = vs.elements(d), t = topo(el);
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
    pts = faceLoop(el, fi, c[best], c[(best + 1) % 4], t);
  }
  vs.clickElement({ kind: h.kind, groups: [...pts] }, op);
  return true;
}
