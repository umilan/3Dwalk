// Selection panel → Parametric shape: the sizes, segments, bevel and faces of a shape made with Add (a cube,
// sphere, …). Changing one rebuilds the mesh from its parameters; each change is one ⌘Z and kept with the session
// (the { pp: path, p: params } layer edit, replayed after the shape is added).
import * as THREE from 'three';
import { PRIMITIVES, PRIM_DEFAULTS, PRIM_FIELDS, primParams, buildPrimitive, primHasFaces, quadEdges } from './primitives.js';
import { settings, onSettingChange } from './settings.js';
import { applyLooks } from './looks.js';
import { lenUnit, LEN_UNITS } from './scale.js';
import { icon } from './icons.js';

/** The rows of each kind: [label, [[key, axis letter]…], title]. */
const ROWS = {
  cube: [['Size', [['w', 'X'], ['h', 'Y'], ['d', 'Z']], 'Width, height and depth'], ['Segments', [['sx', 'X'], ['sy', 'Y'], ['sz', 'Z']], 'Divisions along each axis'], ['Bevel', [['bevel', 'R'], ['bevelSeg', '#']], 'Rounded edges: radius (0 = sharp) and segments']],
  sphere: [['Size', [['dia', 'Ø']], 'Diameter'], ['Segments', [['seg', 'U'], ['rings', 'V']], 'Divisions around and from pole to pole', (p) => p.type === 'uv'], ['Segments', [['sub', '#']], 'Divisions of each side of the rounded cube', (p) => p.type === 'quad'], ['Detail', [['detail', '#']], 'Each step splits every triangle into four', (p) => p.type === 'ico']],
  cylinder: [['Size', [['dia', 'Ø'], ['h', 'H']], 'Diameter and height'], ['Segments', [['sides', 'S'], ['hseg', 'H']], 'Sides around and divisions of the height'], ['Bevel', [['bevel', 'R'], ['bevelSeg', '#']], 'Rounded top and bottom edges: radius (0 = sharp) and segments']],
  cone: [['Size', [['dia', 'Ø'], ['top', 'T'], ['h', 'H']], 'Base diameter, top diameter (0 = a point) and height'], ['Segments', [['sides', 'S'], ['hseg', 'H']], 'Sides around and divisions of the height']],
  pyramid: [['Size', [['w', 'W'], ['h', 'H']], 'Width of the base and height'], ['Sides', [['sides', '#']], 'Sides of the base (4 = a square pyramid)']],
  torus: [['Size', [['dia', 'Ø'], ['tube', 'T']], 'Outside diameter and the thickness of the tube'], ['Segments', [['seg', 'R'], ['tubeSeg', 'T']], 'Divisions around the ring and around the tube']],
  capsule: [['Size', [['dia', 'Ø'], ['h', 'H']], 'Diameter and total height (with the rounded ends)'], ['Segments', [['sides', 'S'], ['capSeg', 'C'], ['hseg', 'H']], 'Sides around, divisions of each rounded end and of the straight part']],
  plane: [['Size', [['w', 'X'], ['d', 'Z']], 'Width and depth (standing: height)', (p) => p.shape !== 'disc'], ['Segments', [['sx', 'X'], ['sz', 'Z']], 'Divisions along each axis', (p) => p.shape !== 'disc'],
    ['Size', [['dia', 'Ø']], 'Diameter', (p) => p.shape === 'disc'], ['Segments', [['sides', 'S'], ['rings', 'R']], 'Sides around and rings from the centre out', (p) => p.shape === 'disc']],
};

/** Choice rows (segmented) shown above the fields: [key, label, [[value, label, title]…], title]. */
const CHOICES = {
  sphere: [['type', 'Type', [['uv', 'UV', 'Rings and segments, like a globe (triangles at the poles)'], ['quad', 'Quad', 'A rounded cube: quads only, no poles'], ['ico', 'Ico', 'Even triangles (an icosphere)']], 'How the sphere is divided']],
  plane: [['shape', 'Shape', [['rect', 'Rectangle', 'A rectangle: width, depth and a grid of segments'], ['disc', 'Disc', 'A circle: diameter, sides and rings']], 'The outline of the plane'],
    ['orient', 'Facing', [['floor', 'Floor', 'Lying flat, facing up'], ['wall', 'Wall', 'Standing up on its bottom edge, facing forward (+Z)']], 'Lying or standing']],
};

const fieldOf = (kind, key) => PRIM_FIELDS[kind].find((f) => f[0] === key);
const wireCache = new WeakMap();
let wireMat = null;
const trim = (v, d) => String(+v.toFixed(d));

export class PrimPanel {
  constructor(app) { this.app = app; this.live = null; }

  /** The one selected parametric shape, or null. */
  target(sel) {
    if (sel.length !== 1) return null;
    const m = sel[0];
    return m.isMesh && PRIM_DEFAULTS[m.userData.prim] && !m.userData.lookPart ? m : null;
  }

  /** Lengths are shown in the scene's size: the shape's own size × the scale of the layers above it. */
  k(m) {
    const s = m.parent ? m.parent.getWorldScale(new THREE.Vector3()) : new THREE.Vector3(1, 1, 1);
    return (Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.z)) / 3 || 1;
  }

  panelHtml(sel) {
    const m = this.target(sel);
    if (!m) return '';
    const kind = m.userData.prim, p = primParams(kind, m.userData.primParams), u = lenUnit(), k = this.k(m);
    const label = PRIMITIVES.find((x) => x[0] === kind)[1];
    const field = (key, ax) => {
      const [, name, t, min, max, title] = fieldOf(kind, key);
      const off = (key === 'bevelSeg' && !(p.bevel > 0));
      const tip = `${name}${title ? ` — ${title}` : ''}${t === 'len' ? ` (${u}; 12cm, 0.5m work too)` : ` (${min}–${max})`}. ↑ / ↓ change it, Shift ×10${off ? ' — set a bevel first' : ''}`;
      const val = t === 'len' ? trim((p[key] * k) / LEN_UNITS[u], u === 'm' ? 4 : u === 'cm' ? 2 : 1) : p[key];
      return `<label class="xf-field" title="${tip}"><span class="xf-ax ${/^[XYZ]$/.test(ax) ? `ax-${ax.toLowerCase()}` : 'pp-ax'}" data-pa="${key}" title="Drag to change ${name.toLowerCase()}">${ax}</span><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" data-pp="${key}" value="${val}" aria-label="${name}"${off ? ' disabled' : ''}></label>`;
    };
    const rows = ROWS[kind].filter((r) => !r[3] || r[3](p)).map(([name, keys, title]) => {
      if (kind === 'plane' && p.orient === 'wall') keys = keys.map(([key, ax]) => [key, ax === 'Z' ? 'Y' : ax]);
      const unit = keys.some(([key]) => fieldOf(kind, key)[2] === 'len') ? ` <span class="xf-unit">${u}</span>` : '';
      return `<div class="xf-row pp-part"><span class="xf-label" title="${title}">${name}${unit}</span><div class="xf-fields" style="grid-template-columns:repeat(${keys.length === 1 ? 3 : keys.length},minmax(0,1fr))">${keys.map(([key, ax]) => field(key, ax)).join('')}</div></div>`;
    }).join('');
    const seg = (key, label2, opts, title) => `<div class="xf-row pp-part"><span class="xf-label" title="${title}">${label2}</span><div class="segmented small pp-seg" role="radiogroup" aria-label="${label2}">${opts.map(([v, l, t]) => `<button type="button" role="radio" aria-checked="${p[key] === v}" class="${p[key] === v ? 'active' : ''}" data-ps="${key}" data-v="${v}" title="${t}">${l}</button>`).join('')}</div></div>`;
    const type = (CHOICES[kind] || []).map((c) => seg(...c)).join('');
    const faces = primHasFaces(kind) ? seg('faces', 'Faces', [['quads', 'Quads', 'Four-sided faces (the wireframe shows no diagonals; OBJ export keeps them as quads)'], ['tris', 'Triangles', 'Every quad split into two triangles']], 'Quads or triangles') : '';
    const def = primParams(kind), same = Object.keys(def).every((x) => def[x] === p[x]);
    const edited = m.geometry.userData.editVer ? '<div class="xf-hint pp-part pp-hint">The mesh was edited: changing the shape here replaces those edits.</div>' : '';
    return `<div class="divider"></div>
      <div class="section-title pp-part">Parametric shape <span class="sec-count">${label}</span></div>
      ${type}${rows}${faces}${edited}
      <div class="xf-row pp-part pp-foot"><button type="button" class="btn small" data-pp-reset ${same ? 'disabled' : ''} title="${same ? 'The shape has its default parameters' : `Back to the default ${label.toLowerCase()}: 1 m, its default segments, no bevel`}">${icon('reset')}Reset shape</button></div>`;
  }

  bindPanel(el, sel) {
    this.watch(el);
    this.updateWire();
    const m = this.target(sel);
    if (!m) return;
    const kind = m.userData.prim;
    const cur = () => primParams(kind, m.userData.primParams);
    const read = (key, text) => {
      const [, , t] = fieldOf(kind, key);
      if (t === 'len') { const v = parseLength(text); return v == null ? null : v / this.k(m); }
      const n = Math.round(Number(String(text).trim()));
      return Number.isFinite(n) ? n : null;
    };
    const step = (key, dir, big) => {
      const [, , t, min, max] = fieldOf(kind, key), p = cur();
      if (t === 'len') { const s = (LEN_UNITS[lenUnit()] * (big ? 10 : 1)) / this.k(m); return Math.max(min, +(p[key] + dir * s).toFixed(9)); }
      return THREE.MathUtils.clamp(p[key] + dir * (big ? 10 : 1), min, max);
    };
    el.querySelectorAll('[data-pp]').forEach((inp) => {
      const key = inp.dataset.pp;
      inp.addEventListener('change', () => {
        const v = read(key, inp.value);
        if (v == null) { this.app.renderSelection(); return; }
        this.set(m, { ...cur(), [key]: v }, `Shape: ${fieldOf(kind, key)[1].toLowerCase()}`);
      });
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') inp.blur();
        else if (e.key === 'Escape') { this.app._renderSelection(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          this.set(m, { ...cur(), [key]: step(key, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey) }, `Shape: ${fieldOf(kind, key)[1].toLowerCase()}`);
        }
      });
    });
    // drag the axis letter left / right to change the value (one ⌘Z for the whole drag)
    el.querySelectorAll('[data-pa]').forEach((ax) => {
      const key = ax.dataset.pa;
      ax.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || ax.parentElement.querySelector('input')?.disabled) return;
        e.preventDefault();
        ax.setPointerCapture(e.pointerId);
        const [, , t, min, max] = fieldOf(kind, key), start = cur()[key], x0 = e.clientX;
        let moved = false;
        document.body.classList.add('xf-scrub');
        const move = (ev) => {
          const dx = ev.clientX - x0;
          if (!moved && Math.abs(dx) < 3) return;
          moved = true;
          const n = Math.round(dx / (t === 'len' ? 2 : 6)) * (ev.shiftKey ? 10 : 1);
          const v = t === 'len' ? Math.max(min, start + (n * LEN_UNITS[lenUnit()]) / this.k(m)) : THREE.MathUtils.clamp(start + n, min, max);
          if (v !== cur()[key]) this.set(m, { ...cur(), [key]: v }, null, true);
        };
        const up = () => {
          ax.removeEventListener('pointermove', move);
          ax.removeEventListener('pointerup', up);
          ax.removeEventListener('pointercancel', up);
          document.body.classList.remove('xf-scrub');
          if (this.live) this.set(m, cur(), `Shape: ${fieldOf(kind, key)[1].toLowerCase()}`);
          else if (!moved) ax.parentElement.querySelector('input')?.select();
        };
        ax.addEventListener('pointermove', move);
        ax.addEventListener('pointerup', up);
        ax.addEventListener('pointercancel', up);
      });
    });
    el.querySelectorAll('[data-ps]').forEach((b) => {
      b.onclick = () => { if (cur()[b.dataset.ps] !== b.dataset.v) this.set(m, { ...cur(), [b.dataset.ps]: b.dataset.v }, b.dataset.ps === 'faces' ? `Shape: ${b.dataset.v === 'tris' ? 'triangles' : 'quads'}` : `Shape: ${b.textContent.toLowerCase()}`); };
    });
    el.querySelector('[data-pp-reset]')?.addEventListener('click', () => this.set(m, primParams(kind), 'Shape: reset'));
  }

  /**
   * Rebuild m from params. live: while dragging (no ⌘Z step yet; the drag's end makes one). label: the ⌘Z toast.
   */
  set(m, params, label, live = false) {
    const app = this.app, e = app.models.entryOf(m);
    if (!e) return;
    if (app.meshEdit === m) app.exitMeshEdit();
    const kind = m.userData.prim, p = primParams(kind, params);
    const old = { g: m.geometry, p: m.userData.primParams };
    const g = buildPrimitive(kind, p);
    const from = this.live?.m === m ? this.live.from : old;
    if (old.g !== from.g) old.g.dispose(); // an in-between shape of a drag
    m.geometry = g;
    m.userData.primParams = p;
    if (live) { this.live = { m, from }; this.refresh(m, e, true); return; }
    this.live = null;
    const to = { g, p };
    const op = { pp: app.layerPath(e, m), p: { ...p } };
    e.deleted.push(op);
    const swap = (s, add) => {
      m.geometry = s.g;
      m.userData.primParams = s.p;
      const i = e.deleted.lastIndexOf(op);
      if (add) { if (i < 0) e.deleted.push(op); } else if (i >= 0) e.deleted.splice(i, 1);
      this.refresh(m, e);
    };
    const undo = () => { swap(from, false); if (label) app.toast(`Undone: ${label.replace(/^Shape: /, 'shape ')}`, '', 900); return () => { swap(to, true); return undo; }; };
    app.pushUndo({ undo });
    this.refresh(m, e);
  }

  refresh(m, e, live = false) {
    const app = this.app;
    m.geometry.computeBoundingSphere();
    m.geometry.computeBoundingBox();
    applyLooks(e);
    app.models.prepareObjects(e);
    app.viewer.requestRender?.();
    app.gizmo?.sync();
    this.updateWire();
    if (live) { this.syncInputs(m); return; }
    app.scheduleColliderRebuild();
    app.updateSceneExtents?.();
    app.session.saveState();
    app.renderDesign();
  }

  // ---------------------------------------------------------------- wireframe while working on the shape
  /** Hovering the section or typing in it shows the shape's wireframe (Settings → Display → Parametric shapes). */
  watch(el) {
    if (this.watched === el) return;
    this.watched = el;
    const inPart = (t) => !!(t?.closest?.('.pp-part') || t?.closest?.('.section-body')?.querySelector('[data-pp-reset]'));
    const set = (k, v) => { if (this[k] !== v) { this[k] = v; this.updateWire(); } };
    el.addEventListener('pointermove', (e) => set('hover', inPart(e.target)));
    el.addEventListener('pointerleave', () => set('hover', false));
    el.addEventListener('focusin', (e) => set('focus', inPart(e.target)));
    el.addEventListener('focusout', () => setTimeout(() => set('focus', el.contains(document.activeElement) && inPart(document.activeElement)), 0));
    onSettingChange((k) => { if (k === 'primWire') this.updateWire(); });
  }

  /** The lines to draw: the quads' edges, else every triangle's. */
  wireGeometry(g) {
    const q = quadEdges(g);
    if (q) return q;
    let w = wireCache.get(g);
    if (!w || w.userData.ver !== (g.index?.version ?? 0) + (g.userData.editVer || 0) * 1e6) {
      w?.dispose();
      w = new THREE.WireframeGeometry(g);
      w.userData.ver = (g.index?.version ?? 0) + (g.userData.editVer || 0) * 1e6;
      wireCache.set(g, w);
    }
    return w;
  }

  updateWire() {
    const app = this.app, mode = settings.primWire || 'section';
    const sel = app.tree?.selection?.length ? app.tree.selection : app.tree?.selected ? [app.tree.selected] : [];
    const m = app.models.entries.length ? this.target(sel) : null;
    const want = m && app.meshEdit !== m && mode !== 'never' && (mode === 'selected' || this.hover || this.focus);
    const w = this.wire;
    if (w && (!want || w.parent !== m || w.geometry !== this.wireGeometry(m.geometry))) { w.parent?.remove(w); this.wire = null; }
    if (want && !this.wire) {
      const line = new THREE.LineSegments(this.wireGeometry(m.geometry), (wireMat ||= new THREE.LineBasicMaterial({ color: 0x3d9bff, transparent: true, opacity: 0.9, depthWrite: false })));
      Object.assign(line.userData, { lookPart: true, noCollide: true, primWire: true });
      line.raycast = () => {};
      line.renderOrder = 2;
      m.add(line);
      this.wire = line;
    } else if (want && this.wire.parent !== m) m.add(this.wire);
    app.viewer.requestRender?.();
  }

  /** While dragging: the fields show the new values without rebuilding the panel. */
  syncInputs(m) {
    const kind = m.userData.prim, p = m.userData.primParams, u = lenUnit(), k = this.k(m);
    document.querySelectorAll('#design-selection [data-pp]').forEach((inp) => {
      const key = inp.dataset.pp, t = fieldOf(kind, key)[2];
      inp.value = t === 'len' ? trim((p[key] * k) / LEN_UNITS[u], u === 'm' ? 4 : u === 'cm' ? 2 : 1) : p[key];
    });
  }
}

/** A typed length: a bare number is in the app's unit; 12cm, 0.5 m, 45", 2ft work too. null if unreadable. */
function parseLength(t) {
  const s = String(t).trim().replace(',', '.').replace('−', '-');
  const m = s.match(/^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*(mm|cm|m|km|in|"|ft|')?$/i);
  if (!m) return null;
  const f = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 }[(m[2] || lenUnit()).toLowerCase()];
  return parseFloat(m[1]) * f;
}
