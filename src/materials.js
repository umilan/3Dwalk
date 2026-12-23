// Materials tab (left panel, beside Layers): every material the open models use, one row each, like a list of
// variables. Rows group what looks the same (the same key as Select same material: texture image, else colour and
// kind of shading, or the look). A click selects every layer with that material; Shift / ⌘ adds or removes it.
// Rows of the materials in the current selection show as selected.
import { lookInfo, effectiveLook, copySource } from './looks.js';
import { settings, setSetting } from './settings.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isMesh = (m) => m.isMesh && !m.userData.lookPart && !m.userData.measurePart && !m.userData.symPlane;
const thumbs = new WeakMap(); // texture image → data URL

/** A small picture of a texture (null when it can't be drawn, e.g. compressed). */
export function thumbOf(tex) {
  const img = tex?.source?.data ?? tex?.image;
  if (!img || typeof img !== 'object') return null;
  if (thumbs.has(img)) return thumbs.get(img);
  let url = null;
  try {
    const w = img.width || img.videoWidth, h = img.height || img.videoHeight;
    if (w && h && (img instanceof HTMLImageElement || img instanceof HTMLCanvasElement || img instanceof ImageBitmap || (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas))) {
      const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
      c.getContext('2d').drawImage(img, 0, 0, 32, 32);
      url = c.toDataURL();
    }
  } catch { /* tainted or unreadable */ }
  thumbs.set(img, url);
  return url;
}

export class MaterialsPanel {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.rows = [];       // [{ key, name, meshes, swatch, sub }]
    this.dirty = true;
    el.innerHTML = `<div class="mat-head" role="toolbar" aria-label="Sort materials">
        <span class="mat-head-label">Sort</span>
        <button type="button" class="mat-sort mat-sort-name" data-sort="name">Name</button>
        <button type="button" class="mat-sort mat-sort-type" data-sort="type">Type</button>
        <button type="button" class="mat-sort mat-sort-count" data-sort="count" title="Objects using the material">Used</button>
      </div><div class="mat-list" role="listbox" aria-multiselectable="true" aria-label="Materials"></div>`;
    this.list = el.querySelector('.mat-list');
    // a column header sorts by it; again: the other way round
    el.querySelector('.mat-head').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-sort]');
      if (!b) return;
      const by = b.dataset.sort;
      setSetting('matSortDir', settings.matSort === by ? -settings.matSortDir : by === 'count' ? -1 : 1); // most used first
      setSetting('matSort', by);
      this.sortRows();
      this.render();
    });
    // double-click a name to rename the material
    this.list.addEventListener('dblclick', (ev) => {
      const name = ev.target.closest('.mat-name'), row = name?.closest('.mat-row');
      if (row) this.rename(row, this.rows[+row.dataset.i]);
    });
    this.list.addEventListener('click', (ev) => {
      if (ev.target.closest('.mat-rename')) return;
      const row = ev.target.closest('.mat-row');
      if (row) this.pick(this.rows[+row.dataset.i], ev.shiftKey || ev.metaKey || ev.ctrlKey);
    });
    // pointing at a row outlines its objects in the view (like hovering a layer)
    this.list.addEventListener('pointerover', (ev) => {
      const row = ev.target.closest('.mat-row');
      this.hover(row ? this.rows[+row.dataset.i] : null);
    });
    this.list.addEventListener('pointerleave', () => this.hover(null));
  }

  get shown() { return !this.el.closest('section')?.hidden; }

  /** Something changed (models, looks, materials): rebuild the list the next time it shows. */
  invalidate() { this.dirty = true; if (this.shown) this.schedule(); }

  schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
  }

  /** Collect the materials of every open model (one row per look-alike group). */
  collect() {
    const app = this.app, byKey = new Map();
    for (const e of app.models.entries) e.inner.traverse((m) => {
      if (!isMesh(m)) return;
      let mats = [m.userData.origMaterial ?? m.material].flat();
      const look = effectiveLook(m);
      if (look.mode === 'copy') { const s = copySource(look); if (s) mats = [s.userData.origMaterial ?? s.material].flat(); } // what it shows
      app.materialKeys(m).forEach((k, i) => {
        let r = byKey.get(k);
        if (!r) byKey.set(k, (r = { key: k, meshes: new Set(), mat: mats[i] ?? mats[0], mesh: m }));
        r.meshes.add(m);
      });
    });
    const rows = [...byKey.values()].map((r) => {
      const [kind, a, b] = r.key.split('|');
      const m = r.mat?.userData?.dimOf ?? r.mat;
      let name = m?.name || '', swatch = '', sub = '';
      const type = kind === 'look' ? 'Look' : kind === 'tex' ? 'Texture' : m?.vertexColors ? 'Vertex colours' : 'Colour';
      if (kind === 'look') { name = lookInfo(a).label; swatch = b || '#9aa0a8'; sub = 'Look'; }
      else if (kind === 'tex') { const t = thumbOf(m?.map); swatch = t ? `url(${t})` : '#6b7280'; name ||= m?.map?.name || 'Texture'; sub = 'Texture'; }
      else { swatch = m?.color ? `#${m.color.getHexString()}` : '#ffffff'; sub = m?.vertexColors ? 'Vertex colours' : a === 'flat' ? 'Flat colour' : name ? swatch : ''; name ||= swatch; }
      const own = r.key.indexOf('|n:');
      if (own >= 0) name = r.key.slice(own + 3); // a material of its own (unlinked), with its own name
      if (kind !== 'look' && m?.transparent && (m.opacity ?? 1) < 1) sub = [sub, `${Math.round(m.opacity * 100)} %`].filter(Boolean).join(' · ');
      return { key: r.key, name, meshes: [...r.meshes], swatch, sub, type };
    });
    return this.sortRows(rows);
  }

  /** Order the rows as the header says: by name, type (then name) or number of objects (then name). */
  sortRows(rows = this.rows) {
    const by = settings.matSort, dir = settings.matSortDir === -1 ? -1 : 1;
    const name = (x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' });
    const cmp = by === 'count' ? (x, y) => (x.meshes.length - y.meshes.length) * dir || name(x, y)
      : by === 'type' ? (x, y) => x.type.localeCompare(y.type) * dir || name(x, y)
      : (x, y) => name(x, y) * dir;
    return rows.sort(cmp);
  }

  /** Rename a material in place: Enter or leaving the field keeps it, Esc cancels, empty goes back to the file's name. */
  rename(rowEl, r) {
    if (!r || rowEl.querySelector('.mat-rename')) return;
    const nameEl = rowEl.querySelector('.mat-name');
    const input = Object.assign(document.createElement('input'), { type: 'text', className: 'mat-rename', value: r.name, spellcheck: false });
    input.setAttribute('aria-label', 'Material name');
    nameEl.replaceWith(input);
    input.focus(); input.select();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      input.replaceWith(nameEl);
      if (keep && v !== r.name) this.app.renameMaterial(r, v);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing is not a shortcut
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('dblclick', (e) => e.stopPropagation());
  }

  /** Every material row, up to date (also while the tab is closed). */
  rowsNow() {
    if (this.dirty) { this.rows = this.collect(); this.dirty = false; }
    return this.rows;
  }

  /** The material keys of the selection (default: the current one) and everything inside it. */
  selectedKeys(sel = this.app.tree.selection) {
    const keys = new Set();
    for (const o of sel) o.traverse((m) => { if (isMesh(m)) for (const k of this.app.materialKeys(m)) keys.add(k); });
    return keys;
  }

  render() {
    if (this.dirty) { this.rows = this.collect(); this.dirty = false; }
    this.el.querySelectorAll('.mat-sort').forEach((b) => {
      const on = b.dataset.sort === settings.matSort, up = settings.matSortDir !== -1;
      b.classList.toggle('active', on);
      b.dataset.dir = on ? (up ? 'up' : 'down') : '';
      b.setAttribute('aria-pressed', on);
      b.title = `${b.dataset.sort === 'count' ? 'Sort by how many objects use it' : `Sort by ${b.dataset.sort}`}${on ? ' — click again to reverse' : ''}`;
    });
    if (this.list.querySelector('.mat-rename')) return; // don't pull the field away while typing
    if (!this.rows.length) { this.list.innerHTML = `<div class="empty">${this.app.models.entries.length ? 'No materials (points or lines only).' : 'Nothing open yet.'}</div>`; return; }
    const sel = this.selectedKeys();
    this.list.innerHTML = this.rows.map((r, i) => {
      const on = sel.has(r.key), n = r.meshes.length;
      const bg = r.swatch.startsWith('url(') ? `background-image:${r.swatch}` : `background:${r.swatch}`;
      return `<div class="mat-row${on ? ' selected' : ''}" role="option" aria-selected="${on}" data-i="${i}" title="${esc(r.name)} — ${n} object${n === 1 ? '' : 's'}. Click: select them · Shift / ⌘: add or remove">
        <span class="mat-swatch" style="${bg}"></span>
        <span class="mat-name" title="Double-click to rename">${esc(r.name)}</span>
        <span class="mat-sub">${esc(r.sub)}</span>
        <span class="mat-count">${n}</span></div>`;
    }).join('');
  }

  /** The selection changed: mark the rows of the selected materials (the list itself stays). */
  syncSelected() {
    if (!this.shown) return;
    if (this.dirty) { this.schedule(); return; }
    const sel = this.selectedKeys();
    this.list.querySelectorAll('.mat-row').forEach((row) => {
      const on = sel.has(this.rows[+row.dataset.i]?.key);
      row.classList.toggle('selected', on);
      row.setAttribute('aria-selected', on);
    });
  }

  /** Select every layer with this material (add: add it to the selection, or take it away when all are in). */
  pick(r, add) {
    if (!r) return;
    const tree = this.app.tree, live = r.meshes.filter((m) => this.app.models.entryOf(m));
    let list = live;
    if (add) {
      const cur = tree.selection.slice(), has = live.every((m) => cur.includes(m));
      list = has ? cur.filter((m) => !live.includes(m)) : [...cur, ...live.filter((m) => !cur.includes(m))];
    }
    tree.setSelection(list, list.includes(tree.selected) ? tree.selected : list[0] || null, true);
    this.syncSelected();
  }

  hover(r) {
    const ol = this.app.viewer.outliner;
    if (!ol) return;
    ol.set(ol.sel, r ? r.meshes : []);
  }
}
