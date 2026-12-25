// Object tree panel: hierarchy with show/hide, search, select, isolate, fly-to.
import * as THREE from 'three';
import { followBehind } from './behind.js';
import { Outliner } from './outline.js';
import { OrientedBoxHelper } from './obb.js';
import { icon } from './icons.js';
import { formatLen } from './scale.js';
import { settings, setSetting } from './settings.js';
import { withMirrors } from './objsym.js';

/** Icon + tooltip for an object's kind (file, group/folder, mesh, points…), Figma-layers style. */
function typeIcon(o, hasKids) {
  if (o.userData.note) return ['note', 'Annotation'];
  if (o.userData.measure) return ['measure', 'Measurement'];
  if (o.userData.entry) return ['tFile', 'Model file'];
  if (o.userData.folder) return ['tFolder', 'Group of models'];
  if (o.userData.symPlane) return o.userData.symPlane.kind === 'point' ? ['mirrorPoint', 'Mirror point — move it to move the mirrored copy'] : ['mirrorPlane', 'Mirror plane — move or turn it to move the mirrored copy'];
  if (o.userData.boolLive) return ['boolean', `Boolean (${({ union: 'Union', subtract: 'Subtract', intersect: 'Intersect' })[o.userData.boolLive.op] || 'Subtract'}): shows the result of its objects — select it to change them, Apply to make it a mesh`];
  if (o.children.some((c) => c.userData.symPlane)) return ['symmetry', 'Symmetry: everything in it is shown mirrored across its Mirror plane'];
  if (o.isSkinnedMesh) return ['tSkinned', 'Skinned mesh'];
  if (o.isInstancedMesh) return ['tInstanced', `Instanced mesh ×${o.count}`];
  if (o.isMesh) return ['tMesh', 'Mesh'];
  if (o.isPoints) return ['tPoints', 'Point cloud'];
  if (o.isLine || o.isLineSegments) return ['tLine', 'Lines'];
  if (o.isLight) return ['tLight', `${o.type.replace('Light', '')} light`];
  if (o.isCamera) return ['tCamera', 'Camera'];
  if (o.isBone) return ['tBone', 'Bone'];
  if (hasKids) return ['tFolder', 'Group'];
  return ['tEmpty', 'Empty'];
}

// extra text after the name, only where it adds information
const typeLabel = (o, app) => o.userData.note ? esc(o.userData.note.text.length > 24 ? `${o.userData.note.text.slice(0, 24)}…` : o.userData.note.text) : o.userData.measure ? formatLen(app.measure.lengthOf(o)).replace(/\s*[a-zµ]+$/i, '') /* number only; the unit is on the label in the view */ : o.isInstancedMesh ? `×${o.count}`
  : o.isPoints ? `${o.geometry.attributes.position.count.toLocaleString()} pts` : '';


/** Locked: the layer or one of the layers it is in is locked (not selectable in the view). */
export function isLocked(o) {
  for (let p = o; p; p = p.parent) if (p.userData?.locked) return true;
  return false;
}

export class TreePanel {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.expanded = new WeakSet();
    this.selected = null;   // primary selection (last clicked)
    this.selection = [];    // all selected layers, in the order they were added
    this.anchor = null;     // start of a Shift+click range
    this.query = '';
    el.innerHTML = `
      <div class="tree-tools" hidden>
        <input type="search" placeholder="Search layers…" aria-label="Search layers">
        <button class="icon-btn sm" data-a="searchClose" title="Close search (Esc)" aria-label="Close search"></button>
      </div>
      <div class="search-count" aria-live="polite" hidden></div>
      <div class="tree-iso" hidden></div>
      <div class="tree" role="tree"></div>`;
    this.list = el.querySelector('.tree');
    // the eye and lock take no focus: iPad Safari scrolls a focused button back into view when its row is redrawn
    this.list.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.teye, .tlock')) ev.preventDefault(); });
    this.list.addEventListener('mousedown', (ev) => { if (ev.target.closest('.teye, .tlock')) ev.preventDefault(); });
    // Filter (funnel button → multi-select menu): All, or only measurements / cameras / lights, inside their folders
    if (settings.layersView !== undefined) { // older versions: All / Added tabs (Added = measurements only)
      if (settings.layersView === 'added') setSetting('layersFilter', 'measure');
      setSetting('layersView', undefined);
    }
    this.filter = parseFilter(settings.layersFilter);
    const head = el.closest('aside')?.querySelector('.side-subhead');
    if (head) {
      // header row: title · search · expand/collapse · filter
      head.innerHTML = `<div class="left-tabs" role="tablist"><button type="button" role="tab" data-ltab="layers" class="active" aria-selected="true" title="The model's layers (object tree)">Layers</button><button type="button" role="tab" data-ltab="materials" aria-selected="false" title="Every material in the project: click one to select its layers">Materials</button></div><div class="layer-head-btns">
        <button class="icon-btn sm" data-a="search" aria-expanded="false" title="Search layers (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'}F)">${icon('search')}</button>
        <button class="icon-btn sm layer-filter-btn" aria-haspopup="true" aria-expanded="false" title="Filter layers…">${icon('filter')}<span class="filter-count" hidden></span></button>
        <button class="icon-btn sm layer-more-btn" aria-haspopup="true" aria-expanded="false" title="More: expand / collapse all, show all layers" aria-label="More layer actions">${icon('more')}</button></div>`;
      this.filterBtn = head.querySelector('.layer-filter-btn');
      this.filterBtn.onclick = (ev) => { ev.stopPropagation(); this.showFilterMenu(!this.filterMenu); };
      this.moreBtn = head.querySelector('.layer-more-btn');
      this.moreBtn.onclick = (ev) => { ev.stopPropagation(); this.showMoreMenu(!this.moreMenu); };
    }
    this.search = el.querySelector('input');
    this.searchRow = el.querySelector('.tree-tools');
    this.searchCount = el.querySelector('.search-count');
    this.searchBtn = head?.querySelector('[data-a="search"]');
    if (this.searchBtn) this.searchBtn.onclick = () => this.openSearch(this.searchRow.hidden);
    const close = el.querySelector('[data-a="searchClose"]');
    close.innerHTML = icon('close');
    close.onclick = () => this.openSearch(false);
    this.search.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this.openSearch(false); }
    });
    // Isolated (Shift+A): the tree shows only the isolated layers, with a ".." row on top to go up a level
    this.isoBar = el.querySelector('.tree-iso');
    this.isoBar.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-a="isoExit"]')) this.showAll();
      else if (ev.target.closest('[data-a="isoUp"]')) this.isolateUp();
    });
    this.search.addEventListener('input', () => { this.query = this.search.value.trim().toLowerCase(); this.render(); });

    this.list.addEventListener('click', (ev) => {
      const row = ev.target.closest('.tnode');
      // click on the empty area below the rows: deselect
      if (!row) { if (this.selected && !ev.target.closest('.empty')) this.select(null); return; }
      const obj = this.byId.get(+row.dataset.id);
      if (!obj) return;
      // second click of a double-click: leave the selection alone (dblclick opens / fits)
      if (ev.detail > 1 && !ev.target.closest('.tcaret, .teye, .tlock')) { clearTimeout(this._deselectTimer); return; }
      if (ev.target.closest('.tcaret')) {
        if (this.expanded.has(obj)) this.expanded.delete(obj); else this.expanded.add(obj);
        this.render();
      } else if (ev.target.closest('.teye')) {
        this.setVisible(obj, !obj.visible);
      } else if (ev.target.closest('.tlock')) {
        this.setLocked(obj, !obj.userData.locked);
      } else if (ev.metaKey || ev.ctrlKey) {
        this.toggle(obj); // Cmd+click: add / remove one layer
      } else if (ev.shiftKey && this.anchor) {
        this.selectRange(obj); // Shift+click: every visible row between the last click and this one
      } else if (this.app.meshEdit && obj !== this.app.meshEdit && obj.isMesh && !obj.userData.measure && !obj.userData.note && !obj.userData.symPart) {
        this.select(obj); this.app.enterMeshEdit(obj); // mesh edit on: another mesh's row edits that mesh instead
      } else {
        clearTimeout(this._deselectTimer);
        if (obj === this.selected && this.selection.length === 1) {
          // clicking the selected row deselects it, unless it turns into a double-click (open / fit)
          this._deselectTimer = setTimeout(() => { if (this.selected === obj && this.selection.length === 1) this.select(null); }, 300);
        } else this.select(obj);
      }
    });
    // touch: a double tap on a row is a double-click (phones and tablets often send no dblclick)
    this.list.addEventListener('pointerup', (ev) => {
      if (ev.pointerType === 'mouse') return;
      const row = ev.target.closest('.tnode');
      const obj = row && this.byId.get(+row.dataset.id);
      if (!obj || ev.target.closest('.tcaret, .teye, .tlock')) return;
      const now = performance.now();
      if (this._tap && this._tap.obj === obj && now - this._tap.t < 500) {
        this._tap = null; this._tapDbl = now;
        setTimeout(() => this.openRow(obj), 0); // after the click of this tap
      } else this._tap = { obj, t: now };
    }, true); // capture: other handlers may stop the event
    this.list.addEventListener('dblclick', (ev) => {
      const row = ev.target.closest('.tnode');
      const obj = row && this.byId.get(+row.dataset.id);
      if (!obj || ev.target.closest('.tcaret, .teye, .tlock')) return;
      if (performance.now() - (this._tapDbl || 0) < 600) return; // already handled as a double tap
      if (obj.userData.symPart) return; // a mirrored copy: nothing to rename or open
      if (ev.target.closest('.tname')) { this.rename(obj); return; } // double-click the name: rename (like Figma)
      this.openRow(obj);
    });
    this._initRest(app);
  }

  /**
   * Rename a layer, a model or a group in place (double-click its name, or ⌘R): Enter or a click away keeps it,
   * Esc cancels. One ⌘Z; kept with the session.
   */
  rename(o) {
    if (!o || o.userData.measure) return;
    for (let p = this.logicalParent(o); p; p = this.logicalParent(p)) this.expanded.add(p);
    if (!this.byId?.has(o.id) || !this.list.querySelector(`.tnode[data-id="${o.id}"]`)) this.render();
    const row = this.list.querySelector(`.tnode[data-id="${o.id}"]`);
    const nameEl = row?.querySelector('.tname');
    if (!nameEl || row.querySelector('.tname-edit')) return;
    row.scrollIntoView({ block: 'nearest' });
    const old = this.nameOf(o);
    const inp = document.createElement('input');
    inp.className = 'tname-edit';
    inp.value = old;
    inp.setAttribute('aria-label', 'Layer name');
    nameEl.replaceWith(inp);
    inp.focus(); inp.select();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const v = inp.value.trim();
      if (keep && v && v !== old) this.app.renameLayer(o, v);
      else this.render();
    };
    inp.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    for (const t of ['click', 'dblclick', 'pointerdown']) inp.addEventListener(t, (ev) => ev.stopPropagation());
  }

  /** Double-click / double-tap on a row: edit a mesh · open / close a group · fit another object. */
  openRow(obj) {
    const app = this.app;
    {
      clearTimeout(this._deselectTimer);
      if (!this.selection.includes(obj)) this.select(obj);
      // a mesh (a last layer): edit it · group: open / close it · other single object: fit it in view
      if (this.editable(obj)) { app.enterMeshEdit(obj); return; }
      if (!this.query && this.childrenOf(obj).length) {
        if (this.expanded.has(obj)) this.expanded.delete(obj); else this.expanded.add(obj);
        this.render();
      } else app.fitView(obj);
    }
  }

  /** The rest of the constructor: selection boxes in the view, hover, keys. */
  _initRest(app) {

    this.highlight = new OrientedBoxHelper(0xffcc33);
    this.highlight.visible = false;
    this.highlight.material.depthTest = false;
    this.highlight.renderOrder = 999;
    app.viewer.helpers.add(followBehind(this.highlight));
    // several selected: a dashed box around all of them, and each one's own box (in the selection colour)
    this.wrapBox = new OrientedBoxHelper(0xffffff, { dashed: true });
    Object.assign(this.wrapBox, { visible: false, renderOrder: 999 });
    Object.assign(this.wrapBox.material, { depthTest: false, transparent: true, opacity: 0.85 });
    app.viewer.helpers.add(followBehind(this.wrapBox));
    this.itemBoxes = [];

    // Hovering a row outlines that layer in the view (thinner, accent colour), like Figma.
    this.hoverBox = new OrientedBoxHelper(0x4da3ff);
    this.hoverBox.visible = false;
    this.hoverBox.material.depthTest = false;
    this.hoverBox.material.transparent = true;
    this.hoverBox.material.opacity = 0.9;
    this.hoverBox.renderOrder = 998;
    app.viewer.helpers.add(followBehind(this.hoverBox));
    this.list.addEventListener('pointerover', (ev) => {
      if (ev.pointerType === 'touch') return;
      const row = ev.target.closest('.tnode');
      const o = row ? this.byId.get(+row.dataset.id) : null;
      this.setHover(o);
      if (o !== this.hoverRow) { this.hoverRow = o; this.markGroups('gh', o ? [o] : []); }
    });
    this.list.addEventListener('pointerleave', () => { this.setHover(null); this.hoverRow = null; this.markGroups('gh', []); });
    this._initDrag();
  }

  /**
   * Drag rows to reorder layers, or onto a group to put them into it (mouse and pen; like Figma). Dragging a selected
   * row moves the whole selection. A line shows where they go; a tinted row, that they go into it.
   */
  _initDrag() {
    const list = this.list;
    this.dropLine = document.createElement('div');
    this.dropLine.className = 'tree-drop-line';
    let st = null; // { id, x, y, objs, on, ghost, drop }
    const end = () => {
      if (!st) return;
      st.ghost?.remove();
      this.dropLine.remove();
      list.querySelector('.drop-into')?.classList.remove('drop-into');
      document.body.classList.remove('tree-dragging');
      clearInterval(st.scroll);
      st = null;
    };
    list.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.pointerType === 'touch' || this.query || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      const row = ev.target.closest('.tnode');
      const o = row && this.byId.get(+row.dataset.id);
      if (!o || ev.target.closest('.tcaret, .teye, .tlock, .tmore, .tname-edit') || o.userData.measure || o.userData.symPart) return;
      st = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, o, on: false };
    });
    list.addEventListener('pointermove', (ev) => {
      if (!st || ev.pointerId !== st.id) return;
      if (!st.on) {
        if (Math.hypot(ev.clientX - st.x, ev.clientY - st.y) < 4) return;
        st.top = this.isItem(st.o); // models and groups of models move among themselves
        const objs = this.selection.includes(st.o) ? (st.top ? this.app.topItems(this.selection) : this.app.movableLayers(this.selection)) : [st.o];
        if (!objs.length) { st = null; return; }
        st.objs = objs; st.on = true;
        try { list.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
        clearTimeout(this._deselectTimer);
        document.body.classList.add('tree-dragging');
        st.ghost = document.createElement('div');
        st.ghost.className = 'tree-drag-ghost';
        st.ghost.textContent = objs.length > 1 ? `${objs.length} layers` : this.nameOf(objs[0]);
        document.body.appendChild(st.ghost);
        this.setHover(null);
        // near the top / bottom edge: scroll the list
        st.scroll = setInterval(() => {
          if (!st) return;
          const r = list.getBoundingClientRect();
          const d = st.cy < r.top + 24 ? -8 : st.cy > r.bottom - 24 ? 8 : 0;
          if (d) { list.scrollTop += d; place(st.cx, st.cy); }
        }, 30);
      }
      st.cx = ev.clientX; st.cy = ev.clientY;
      st.ghost.style.translate = `${ev.clientX + 12}px ${ev.clientY + 8}px`;
      place(ev.clientX, ev.clientY);
    });
    /** Where a drop at (x, y) puts the layers: { parent, before, row, mode: 'before' | 'after' | 'into' } or null. */
    const target = (x, y) => st.top ? topTarget(x, y) : layerTarget(x, y);
    /** Models and groups of models: before / after a top-level row, or into a group of models. */
    const topTarget = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const row = el?.closest?.('.tree .tnode');
      let t = row && list.contains(row) && this.byId.get(+row.dataset.id);
      if (!t) return list.contains(el) ? { parent: null, before: null, row: null, mode: 'end' } : null;
      if (!this.isItem(t)) { // a model's own layers: not here — unless they stand at the top (an ungrouped model): next to that model
        const w = this.itemOf(t);
        if (!w?.userData.entry?.flat || t.parent !== w.userData.entry.inner) return null;
        t = w;
      }
      if (st.objs.some((o) => o === t || isAncestor(o, t))) return { bad: true, row };
      const r = row.getBoundingClientRect(), f = (y - r.top) / r.height;
      const kids = this.childrenOf(t);
      if (t.userData.folder && f > 0.25 && f < 0.75) return { parent: t, before: kids[0] || null, row, mode: 'into' };
      if (t.userData.folder && f >= 0.5 && this.expanded.has(t) && kids.length) return { parent: t, before: kids[0], row, mode: 'after' };
      const par = this.logicalParent(t);
      const sibs = [...new Set((par ? this.childrenOf(par) : this.topLevel()).map((x) => this.itemOf(x)))];
      return { parent: par, before: f < 0.5 ? t : sibs[sibs.indexOf(t) + 1] || null, row, mode: f < 0.5 ? 'before' : 'after' };
    };
    const layerTarget = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const row = el?.closest?.('.tree .tnode');
      const t = row && list.contains(row) && this.byId.get(+row.dataset.id);
      if (!t) {
        // below the last row: after the last top-level layer of the dragged layers' model
        if (!list.contains(el)) return null;
        const e = this.app.models.entryOf(st.objs[0]);
        return e ? { parent: e.wrapper, before: null, row: null, mode: 'end' } : null;
      }
      const e = this.app.models.entryOf(st.objs[0]);
      if (this.app.models.entryOf(t) !== e) return null; // only inside the same model
      if (st.objs.some((o) => o === t || isAncestor(o, t))) return { bad: true, row };
      const r = row.getBoundingClientRect(), f = (y - r.top) / r.height;
      const kids = this.childrenOf(t);
      const box = t.userData.entry || (!t.isMesh && !t.isPoints && !t.isLine && !t.isLight && !t.isCamera && !t.isBone && !t.userData.measure);
      const open = this.expanded.has(t) && kids.length;
      if (t.userData.entry) return { parent: t, before: f < 0.5 || open ? kids[0] || null : null, row, mode: 'into' };
      if (box && f > 0.25 && f < 0.75) return { parent: t, before: kids[0] || null, row, mode: 'into' };
      if (f >= 0.5 && open) return { parent: t, before: kids[0], row, mode: 'after' }; // first inside the open group
      const par = this.layerParent(t);
      const sibs = this.childrenOf(par);
      return { parent: par, before: f < 0.5 ? t : sibs[sibs.indexOf(t) + 1] || null, row, mode: f < 0.5 ? 'before' : 'after', depth: +row.dataset.depth };
    };
    const place = (x, y) => {
      const d = st.drop = target(x, y);
      list.querySelector('.drop-into')?.classList.remove('drop-into');
      this.dropLine.remove();
      document.body.classList.toggle('tree-drop-bad', !d || !!d.bad);
      if (!d || d.bad) return;
      if (d.mode === 'into') { d.row.classList.add('drop-into'); return; }
      let top, depth;
      if (d.mode === 'end') {
        const rows = list.querySelectorAll('.tnode');
        const last = rows[rows.length - 1];
        top = last ? last.offsetTop + last.offsetHeight : 0; depth = st.top ? 0 : 1;
      } else {
        top = d.row.offsetTop + (d.mode === 'before' ? 0 : d.row.offsetHeight);
        depth = d.mode === 'after' && d.parent !== this.logicalParent(this.byId.get(+d.row.dataset.id)) ? +d.row.dataset.depth + 1 : +d.row.dataset.depth;
        // after an open group's last row: the line goes after the whole block
        if (d.mode === 'after' && d.parent === this.logicalParent(this.byId.get(+d.row.dataset.id)) && this.expanded.has(this.byId.get(+d.row.dataset.id))) {
          let n = d.row.nextElementSibling;
          while (n?.classList.contains('tnode') && +n.dataset.depth > +d.row.dataset.depth) { top = n.offsetTop + n.offsetHeight; n = n.nextElementSibling; }
        }
      }
      this.dropLine.style.top = `${top - 1}px`;
      this.dropLine.style.left = `calc(${depth} * var(--tree-indent, 8px) + 24px)`;
      list.appendChild(this.dropLine);
    };
    list.addEventListener('pointerup', (ev) => {
      if (!st || ev.pointerId !== st.id) return;
      const was = st.on ? st : null;
      if (was) place(ev.clientX, ev.clientY);
      const d = was?.drop;
      end();
      if (!was) return;
      this._suppressClick = true;
      setTimeout(() => { this._suppressClick = false; }, 0);
      if (d && !d.bad) { if (was.top) this.app.moveTopItems(was.objs, d.parent, d.before); else this.app.moveLayers(was.objs, d.parent, d.before); }
    });
    list.addEventListener('pointercancel', end);
    list.addEventListener('lostpointercapture', () => { if (st?.on) end(); });
    window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && st?.on) { ev.stopPropagation(); end(); this._suppressClick = true; setTimeout(() => { this._suppressClick = false; }, 0); } }, true);
    list.addEventListener('click', (ev) => { if (this._suppressClick) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
  }

  /** Outline a layer while its row is hovered (null clears it). */
  setHover(o) {
    if (o === this.hovered) return;
    this.hovered = o || null;
    const ol = this.app.viewer.outliner;
    if (!o || this.selection.includes(o) || this.app.meshEdit) { this.hoverBox.visible = false; ol?.set(ol.sel, []); return; } // mesh edit: no boxes
    if (ol && Outliner.drawable(o)) { this.hoverBox.visible = false; ol.set(ol.sel, [o]); return; } // its outline
    ol?.set(ol.sel, []);
    this.hoverBox.visible = this.hoverBox.setObject(o); // no surface to outline: a box in its own axes
  }

  displayRoots() {
    // Show each entry; skip the internal orient/inner groups.
    return this.app.models.entries.map((e) => ({ obj: e.wrapper, children: e.inner.children }));
  }

  /** The top level of Layers: models and groups of models (⌘G on models), in their listed order. */
  topLevel() { return this.app.viewer.content.children.filter((c) => this.isItem(c)).flatMap((c) => this.rowsOf(c)); }

  /** A model ungrouped in Layers (⇧⌘G on its row) lists its layers in place of its own row. */
  rowsOf(c) { return c.userData.entry?.flat ? this.childrenOf(c) : [c]; }

  /** The row a layer goes into: its parent in Layers — for the top layers of an ungrouped model, the model itself. */
  layerParent(o) {
    const e = !o.userData.entry && !o.userData.folder && this.app.models.entryOf(o);
    return e && o.parent === e.inner ? e.wrapper : this.logicalParent(o);
  }

  /** The model or group of models a top-level row stands for (a layer of an ungrouped model: that model). */
  itemOf(o) { return !o || this.isItem(o) ? o : this.app.models.entryOf(o)?.wrapper || o; }

  /** A model's row or a group of models (above the models' own layers). */
  isItem(c) { return !!c.userData.folder || (!!c.userData.entry && this.app.models.entries.includes(c.userData.entry)); }

  childrenOf(o) {
    if (o.userData.folder) return o.children.filter((c) => this.isItem(c)).flatMap((c) => this.rowsOf(c));
    const e = o.userData.entry;
    if (e) return e.inner.children;
    const kids = o.children.filter((c) => !c.userData.measurePart && !c.userData.lookPart && !c.userData.symGhost); // a measurement's line / dots and look overlays are not layers
    const pl = kids.find((c) => c.userData.symPlane);
    if (pl && this.app.objSym) return [...kids.filter((c) => c !== pl), pl, ...this.app.objSym.copiesOf(o)]; // Symmetry: originals, the mirror, the mirrored copies
    return kids;
  }

  /**
   * Default view of a newly loaded model: open the chain of folders down to the first level
   * that holds a real object (mesh, points…), so you see parts instead of one collapsed row.
   */
  autoExpand(entry) {
    let o = entry.wrapper;
    for (let depth = 0; depth < 64; depth++) {
      const kids = this.childrenOf(o);
      if (!kids.length) return;
      this.expanded.add(o);
      if (kids.some((c) => c.isMesh || c.isPoints || c.isLine)) return; // reached real objects
      const next = kids.find((c) => this.childrenOf(c).length);
      if (!next) return;
      o = next;
    }
  }

  /** Redraw the rows, keeping the list where it was scrolled (a lock or eye tapped far down stays in sight). */
  render() {
    const top = this.list.scrollTop;
    this.renderRows();
    if (this.list.scrollTop !== top) this.list.scrollTop = top;
  }

  renderRows() {
    this.byId = new Map();
    this.rowOrder = [];
    const out = [];
    const entries = this.app.models.entries;
    this.showSearchCount(null); // set again below while searching
    this._scan = null;
    if (!entries.length) { this.isolated = null; this.renderIsoBar(null); this.list.innerHTML = `<div class="empty">${this.app.blankProject ? 'Empty — add a shape or open a file.' : 'Nothing open yet.'}</div>`; return; }
    this.autoExpanded ||= new WeakSet();
    for (const e of entries) if (!this.autoExpanded.has(e)) { this.autoExpanded.add(e); this.autoExpand(e); }
    const keep = this.filter ? this.addedSet() : null;
    this.updateTabs();
    if (keep && !keep.size) {
      this.renderIsoBar(this.isoRoots());
      this.list.innerHTML = `<div class="empty">No ${[...this.filter].map((k) => KINDS[k].plural).join(', ')} in this model.${this.filter.has('measure') ? ' Measurements you make with the measure tool (M) are listed here.' : ''}</div>`;
      return;
    }
    if (this.query) {
      // every match is counted; the first 500 are listed
      let count = 0;
      for (const e of entries) {
        e.inner.traverse((o) => {
          if (o === e.inner || o.userData.measurePart || o.userData.lookPart || (keep && !keep.has(o))) return;
          if ((o.name || '').toLowerCase().includes(this.query)) { if (count < 500) out.push(this.row(o, 0, true)); count++; }
        });
      }
      this.showSearchCount(count);
      this.list.innerHTML = out.join('') || '<div class="empty">No matches.</div>';
      return;
    }
    let budget = 3000, anyOpen = false;
    const walk = (o, depth) => {
      if (keep && !keep.has(o)) return; // Added: only measurements and the folders that hold them
      if (budget-- <= 0) return;
      out.push(this.row(o, depth, false));
      if (this.expanded.has(o)) {
        const kids = this.childrenOf(o);
        if (kids.length) anyOpen = true;
        for (const c of kids) walk(c, depth + 1);
      }
    };
    const roots = this.isoRoots();
    this.renderIsoBar(roots);
    for (const r of roots || this.topLevel()) walk(r, 0);
    this.setExpandButton(anyOpen);
    if (budget <= 0) out.push('<div class="empty">… list truncated, use search</div>');
    this.list.innerHTML = out.join('') || '<div class="empty">Empty — add a shape or open a file.</div>'; // all deleted
    this.markGroups('gs', this.selection);
    this.markChildren(this.selection);
    if (this.hoverRow) this.markGroups('gh', [this.hoverRow]);
  }

  setExpandButton(anyOpen) { this.anyOpen = anyOpen; } // (the … menu reads it)

  row(o, depth, flat) {
    this.byId.set(o.id, o);
    this.rowOrder.push(o);
    const kids = this.childrenOf(o);
    const leaf = flat || kids.length === 0;
    const open = this.expanded.has(o);
    const name = this.nameOf(o);
    const cls = ['tnode'];
    if (o.userData.folder) cls.push('tfolder');
    if (this.selection.includes(o)) cls.push('selected');
    if (!effectiveVisible(o)) cls.push('hidden-obj');
    if (o.userData.measure) cls.push('tmeasure');
    const mirrored = !!o.userData.symPart; // a mirrored copy: made from its original, not a layer of its own
    if (mirrored) cls.push('tmirrored');
    const caret = `<span class="tcaret ${leaf ? 'leaf' : ''} ${open ? 'open' : ''}">${icon('chevron')}</span>`;
    if (!o.visible) cls.push('own-hidden');
    const own = !!o.userData.locked, inLocked = !own && isLocked(o);
    if (own) cls.push('own-locked'); else if (inLocked) cls.push('in-locked');
    const lt = own ? 'Unlock — selectable in the view again' : inLocked ? 'Inside a locked layer' : 'Lock — not selectable in the view';
    const lock = `<span class="tlock" title="${lt}" role="button" aria-label="${own ? 'Unlock' : 'Lock'}" aria-pressed="${own}">${icon(own || inLocked ? 'lock' : 'unlock')}</span>`;
    const eye = `<span class="teye" title="${o.visible ? 'Hide' : 'Show'}" role="button" aria-label="${o.visible ? 'Hide' : 'Show'}">${icon(o.visible ? 'eye' : 'eyeOff')}</span>`;
    const t = typeLabel(o, this.app);
    const [ti, tt] = typeIcon(o, kids.length > 0);
    const tico = `<span class="ticon ${ti}" title="${mirrored ? `Mirrored copy of ${esc(o.userData.src?.name || 'a layer')} — shown only: it follows its original (a click selects the original)` : tt}">${icon(ti)}</span>`;
    if (mirrored) return `<div class="${cls.join(' ')}" data-id="${o.id}" data-depth="${depth}" style="padding-left:calc(${depth} * var(--tree-indent, 8px))" role="treeitem" aria-disabled="true">${caret}${tico}<span class="tname">${esc(name)}</span>${!leaf ? `<span class="ttype">${kids.length}</span>` : ''}</div>`;
    return `<div class="${cls.join(' ')}" data-id="${o.id}" data-depth="${depth}" style="padding-left:calc(${depth} * var(--tree-indent, 8px))" role="treeitem">${caret}${tico}<span class="tname">${esc(name)}</span>${t ? `<span class="ttype">${t}</span>` : ''}${!leaf && !o.userData.entry ? `<span class="ttype">${this.filter ? this.measureCount(o) : kids.length}</span>` : ''}<span class="tmore" role="button" title="More — rename, duplicate, reset, info, delete" aria-label="More actions">${icon('more')}</span>${lock}${eye}</div>`;
  }

  /** Which layers are shown (and what is isolated), for a visibility undo step. */
  visState() {
    const m = new Map();
    for (const t of this.topLevel()) t.traverse((o) => m.set(o, o.visible));
    return { m, iso: this.isolated ? [...this.isolated] : null };
  }

  /** One ⌘Z for a show / hide / isolate: before is visState() taken before the change. */
  recordVisibility(before, label) {
    if (this.app._replaying || !this.app.pushUndo) return;
    const after = this.visState();
    const sameIso = (before.iso || []).length === (after.iso || []).length && (before.iso || []).every((o, i) => after.iso[i] === o);
    if (sameIso && [...after.m].every(([o, v]) => before.m.get(o) === v)) return; // nothing changed
    const apply = (st, msg) => {
      for (const [o, v] of st.m) o.visible = v;
      this.isolated = st.iso ? [...st.iso] : null;
      this.app.onIsolationChanged?.();
      this.render();
      this.app.onVisibilityChanged();
      this.app.renderDesign?.();
      this.app.toast?.(msg, '', 1000);
    };
    const undo = () => { apply(before, `Undone: ${label}`); return () => { apply(after, `Redone: ${label}`); return undo; }; };
    this.app.pushUndo({ undo, kind: 'visibility' });
  }

  /** Lock / unlock layers: a locked layer (and everything in it) cannot be selected in the view; Layers still can. One ⌘Z. */
  setLocked(o, v) {
    const list = (Array.isArray(o) ? o : [o]).filter((x) => !!x.userData.locked !== v);
    if (!list.length) return;
    const apply = (on, msg) => {
      for (const x of list) { if (on) x.userData.locked = true; else delete x.userData.locked; }
      this.app._lockMemo = null;
      this.render();
      this.setHover(null);
      this.app.session?.saveState();
      if (msg) this.app.toast?.(msg, '', 1000);
    };
    const label = v ? 'Lock' : 'Unlock';
    apply(v, `${label === 'Lock' ? 'Locked' : 'Unlocked'}${list.length > 1 ? `: ${list.length} layers` : ''}`);
    if (!this.app._replaying && this.app.pushUndo) {
      const undo = () => { apply(!v, `Undone: ${label}`); return () => { apply(v, `Redone: ${label}`); return undo; }; };
      this.app.pushUndo({ undo, kind: 'lock' });
    }
  }

  setVisible(o, v) {
    const before = this.visState();
    for (const x of Array.isArray(o) ? o : [o]) x.visible = v;
    this.recordVisibility(before, v ? 'Show' : 'Hide');
    this.render();
    this.app.onVisibilityChanged();
    this.app.renderDesign?.();
  }

  isolate(target) {
    const before = this.visState();
    const targets = Array.isArray(target) ? target : [target];
    this.isolated = targets;
    for (const t of this.topLevel()) t.traverse((o) => { if (o.userData.folder) o.visible = true; });
    for (const e of this.app.models.entries) {
      e.wrapper.visible = true;
      e.wrapper.traverse((o) => { if (o !== e.wrapper && o !== e.orient && o !== e.inner) o.visible = false; });
    }
    // show the targets, their ancestors and their subtrees
    for (const t of targets) {
      t.traverse((o) => { o.visible = true; });
      for (let p = t; p; p = p.parent) p.visible = true;
      this.expanded.add(t); // entering a layer opens it, like opening a folder
    }
    this.recordVisibility(before, 'Isolate');
    this.app.onIsolationChanged?.();
    this.list.scrollTop = 0;
    this.render();
    this.app.onVisibilityChanged();
    this.app.renderDesign?.();
  }

  /**
   * Tint the whole group (parent row + everything listed under it) of the given layers, like Figma:
   * cls 'gh' while hovering a row, 'gs' around the selection. -top / -bot round the block's ends.
   */
  markGroups(cls, objs) {
    const rows = [...this.list.querySelectorAll('.tnode')];
    for (const r of rows) r.classList.remove(cls, `${cls}-top`, `${cls}-bot`);
    if (this.query) return; // flat search list: no groups
    const parents = new Set(objs.map((o) => this.logicalParent(o)).filter(Boolean));
    for (const par of parents) {
      const i = rows.findIndex((r) => +r.dataset.id === par.id);
      if (i < 0) continue;
      const d = +rows[i].dataset.depth;
      let j = i + 1;
      while (j < rows.length && +rows[j].dataset.depth > d) j++;
      for (let k = i; k < j; k++) rows[k].classList.add(cls);
      rows[i].classList.add(`${cls}-top`);
      rows[j - 1].classList.add(`${cls}-bot`);
    }
  }

  /** Tint the rows listed under each selected group ('gc'), a bit stronger than its parent block. */
  markChildren(objs) {
    const rows = [...this.list.querySelectorAll('.tnode')];
    for (const r of rows) r.classList.remove('gc', 'gc-bot', 'gc-head');
    if (this.query) return;
    for (const o of objs) {
      const i = rows.findIndex((r) => +r.dataset.id === o.id);
      if (i < 0) continue;
      const d = +rows[i].dataset.depth;
      let j = i + 1;
      while (j < rows.length && +rows[j].dataset.depth > d) j++;
      if (j === i + 1) continue; // closed or empty
      for (let k = i + 1; k < j; k++) rows[k].classList.add('gc');
      rows[i].classList.add('gc-head');
      rows[j - 1].classList.add('gc-bot');
    }
  }

  /** One pass over the scene: layers by kind (cached until the next render). */
  scan() {
    if (this._scan) return this._scan;
    const byKind = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []]));
    for (const e of this.app.models.entries) e.inner.traverse((o) => {
      if (o === e.inner || o.userData.measurePart || o.userData.lookPart) return;
      const k = this.kindOf(o);
      if (k) byKind[k].push(o);
    });
    return (this._scan = { byKind, counts: null });
  }

  /** The filter kind of a layer (folders and files have none: they only hold things). */
  kindOf(o) {
    const [ti] = typeIcon(o, o.children.some((c) => !c.userData.measurePart && !c.userData.lookPart));
    return ICON_KIND[ti] || null;
  }

  /** Layers that match the filter. */
  matching(kinds = this.filter) {
    if (!kinds) return [];
    const sc = this.scan();
    return [...kinds].flatMap((k) => sc.byKind[k] || []);
  }

  /** Matching layers and every layer above them (what a filtered list shows). */
  addedSet() {
    const set = new Set();
    for (const m of this.matching()) for (let o = m; o; o = o.parent) { if (set.has(o)) break; set.add(o); }
    return set;
  }

  /** Number of matching layers inside a folder (its count while filtered). */
  measureCount(o) {
    const sc = this.scan();
    if (!sc.counts) {
      sc.counts = new Map();
      for (const m of this.matching()) for (let p = m.parent; p; p = p.parent) sc.counts.set(p, (sc.counts.get(p) || 0) + 1);
    }
    return sc.counts.get(o) || 0;
  }

  /** "12 matches" under the search field (hidden without a search). */
  showSearchCount(n) {
    const c = this.searchCount;
    if (!c) return;
    c.hidden = n == null || this.searchRow.hidden;
    if (n == null) return;
    c.textContent = n ? `${n.toLocaleString()} ${n === 1 ? 'match' : 'matches'}${n > 500 ? ' · first 500 shown' : ''}${this.filter ? ' (filtered)' : ''}` : 'No matches';
    c.classList.toggle('none', !n);
  }

  /** Show the search row and focus it (Cmd/Ctrl+F or the magnifier), or hide it and clear the search. */
  openSearch(open = true) {
    this.searchRow.hidden = !open;
    if (!open) this.searchCount.hidden = true;
    this.searchBtn?.classList.toggle('active', open);
    this.searchBtn?.setAttribute('aria-expanded', String(open));
    if (open) { this.search.focus(); this.search.select(); return; }
    this.search.blur();
    if (this.search.value) { this.search.value = ''; this.query = ''; this.render(); }
  }

  /** null = All; otherwise a Set of kinds. Keeps the folders holding them open. */
  setFilter(kinds) {
    this.filter = kinds && kinds.size && kinds.size < Object.keys(KINDS).length ? new Set(kinds) : null;
    if (kinds && kinds.size === 0) this.filter = null; // nothing left ticked: back to All
    setSetting('layersFilter', this.filter ? [...this.filter].join(',') : 'all');
    for (const m of this.matching()) this.revealAdded(m, false);
    this.render();
    if (this.filterMenu) this.renderFilterMenu();
  }

  /** Open the folders above a layer so it shows in a filtered list. */
  revealAdded(item, render = true) {
    for (let p = item.parent; p; p = p.parent) { this.expanded.add(p); if (p.userData.entry) break; }
    let w = item; while (w && !w.userData.entry) w = w.parent;
    if (w) this.expanded.add(w);
    if (render) this.render();
  }

  /** Filter button: highlighted while filtered, with the number of listed layers. */
  updateTabs() {
    if (!this.filterBtn) return;
    const n = this.filter ? this.matching().length : 0;
    this.filterBtn.classList.toggle('active', !!this.filter);
    this.filterBtn.querySelector('.filter-count').hidden = !this.filter; // yellow dot on the funnel while filtered
    this.filterBtn.title = this.filter ? `Filtered: ${n.toLocaleString()} ${[...this.filter].map((k) => KINDS[k].plural).join(', ')} — click to change` : 'Filter layers…';
  }

  collapseAll() { this.expanded = new WeakSet(); this.render(); }

  /** Layers hidden by hand (eye off), not counting what isolation hides. */
  hiddenCount() {
    let n = 0;
    for (const e of this.app.models.entries) e.inner.traverse((o) => { if (o !== e.inner && !o.visible && !o.userData.measurePart && !o.userData.lookPart) n++; });
    for (const t of this.topLevel()) t.traverse((o) => { if (o.userData.folder && !o.visible) n++; });
    return n;
  }

  /** The … menu in the Layers header: expand / collapse all, show all layers (reset visibility). */
  showMoreMenu(show) {
    if (!show) {
      this.moreMenu?.remove(); this.moreMenu = null;
      this.moreBtn?.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', this._moreAway, true);
      document.removeEventListener('keydown', this._moreKey, true);
      return;
    }
    if (this.moreMenu) return;
    this.showFilterMenu(false);
    const hidden = this.isolated ? 1 : this.hiddenCount();
    const m = document.createElement('div');
    m.className = 'menu filter-menu more-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Layer actions');
    const k = (t) => (document.body.classList.contains('touch') ? '' : `<kbd>${t}</kbd>`);
    m.innerHTML = `<button role="menuitem" data-m="expand"><span class="mi-ico">${icon('expandAll')}</span><span class="mi-label">Expand all</span>${k('⌥⇧L')}</button>
      <button role="menuitem" data-m="collapse" ${this.anyOpen ? '' : 'disabled'}><span class="mi-ico">${icon('collapseAll')}</span><span class="mi-label">Collapse all</span></button>
      <div class="menu-sep"></div>
      <button role="menuitem" data-m="showAll" ${hidden ? '' : 'disabled title="Every layer is already visible"'}><span class="mi-ico">${icon('eye')}</span><span class="mi-label">Show all layers</span>${this.isolated ? '<span class="mi-count">leaves isolation</span>' : hidden ? `<span class="mi-count">${hidden} hidden</span>` : ''}</button>`;
    document.body.appendChild(m);
    this.moreMenu = m;
    this.moreBtn.setAttribute('aria-expanded', 'true');
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-m]');
      if (!b || b.disabled) return;
      this.showMoreMenu(false);
      if (b.dataset.m === 'expand') this.expandAll();
      else if (b.dataset.m === 'collapse') this.collapseAll();
      else { this.showAll(); this.app.toast?.(`All layers visible${hidden && !this.isolated ? ` (${hidden} shown again)` : ''}`, '', 1500); }
    });
    this._moreAway = (ev) => { if (!ev.target.closest('.more-menu, .layer-more-btn')) this.showMoreMenu(false); };
    this._moreKey = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); this.showMoreMenu(false); } };
    document.addEventListener('pointerdown', this._moreAway, true);
    document.addEventListener('keydown', this._moreKey, true);
    const r = this.moreBtn.getBoundingClientRect();
    m.style.top = `${r.bottom + 4}px`;
    m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
  }

  /** The filter dropdown: All on top, then each kind; ticks are multi-select and the menu stays open. */
  showFilterMenu(show) {
    if (!show) {
      this.filterMenu?.remove(); this.filterMenu = null;
      this.filterBtn?.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', this._filterAway, true);
      document.removeEventListener('keydown', this._filterKey, true);
      return;
    }
    if (this.filterMenu) return;
    this.showMoreMenu(false);
    const m = document.createElement('div');
    m.className = 'menu filter-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Filter layers');
    document.body.appendChild(m);
    this.filterMenu = m;
    this.filterBtn.setAttribute('aria-expanded', 'true');
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-k]');
      if (!b) return;
      const k = b.dataset.k;
      if (k === 'all') { this.setFilter(null); return; }
      const cur = this.filter ? new Set(this.filter) : new Set(Object.keys(KINDS)); // All = every kind ticked
      if (cur.has(k)) cur.delete(k); else cur.add(k);
      this.setFilter(cur);
    });
    this._filterAway = (ev) => { if (!ev.target.closest('.filter-menu, .layer-filter-btn')) this.showFilterMenu(false); };
    this._filterKey = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); this.showFilterMenu(false); } };
    document.addEventListener('pointerdown', this._filterAway, true);
    document.addEventListener('keydown', this._filterKey, true);
    this.renderFilterMenu();
  }

  renderFilterMenu() {
    const m = this.filterMenu;
    const tick = (on) => `<span class="mi-check">${on ? icon('check') : ''}</span>`;
    this._scan = null;
    const sc = this.scan();
    const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, sc.byKind[k].length]));
    m.innerHTML = `<button role="menuitemcheckbox" aria-checked="${!this.filter}" data-k="all">${tick(!this.filter)}<span class="mi-label">All layers</span></button>
      <div class="menu-sep"></div>
      ${Object.entries(KINDS).map(([k, d]) => {
        const on = !this.filter || this.filter.has(k);
        return `<button role="menuitemcheckbox" aria-checked="${on}" data-k="${k}" class="${k}${counts[k] ? '' : ' zero'}" title="${counts[k] ? '' : `No ${d.plural} in this model`}">${tick(on)}<span class="mi-ico">${icon(d.icon)}</span><span class="mi-label">${d.label}</span><span class="mi-count">${counts[k]}</span></button>`;
      }).join('')}`;
    const r = this.filterBtn.getBoundingClientRect();
    m.style.top = `${r.bottom + 4}px`;
    m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
  }

  /** The isolated layers that are still in the scene (null when not isolated). */
  isoRoots() {
    if (!this.isolated?.length) return null;
    const content = this.app.viewer.content;
    const alive = this.isolated.filter((o) => isAncestor(content, o) && (o.userData.folder || this.app.models.entryOf(o) && this.app.models.entries.includes(this.app.models.entryOf(o))));
    if (!alive.length) { this.isolated = null; this.app.onIsolationChanged?.(); return null; }
    return alive;
  }

  /**
   * What a click on `obj` in the view selects (Figma-style): the top group level under the file, or — when
   * something is selected — the same level as the selection. `deeper` (double-click) goes one level into the selection.
   */
  pickTarget(obj, deeper = false) {
    if (obj.userData.symPlane) return obj; // a shown mirror plane: itself
    const chain = []; // file wrapper … obj, as listed in Layers
    for (let o = obj; o; o = this.logicalParent(o)) chain.unshift(o);
    const last = chain.length - 1;
    const sel = this.selected;
    const si = sel ? chain.indexOf(sel) : -1;
    if (si >= 0) return deeper && si < last ? chain[si + 1] : sel; // inside the selection: stay, or step in
    const pi = sel ? chain.indexOf(this.logicalParent(sel)) : -1;
    if (pi >= 0 && pi < last) return chain[pi + 1]; // a sibling of the selection (same level)
    const iso = this.isoRoots();
    const ii = iso ? chain.findIndex((o) => iso.includes(o)) : -1;
    if (ii >= 0) return chain[Math.min(ii + 1, last)]; // isolated: the level just inside it
    // in a group of models (⌘G on models): the outermost group, like a top-level group in Figma
    if (chain[0] && !chain[0].userData.entry) return chain[0]; // a group of models, or a top layer of an ungrouped model
    // top: below the file, skipping wrapper groups that hold just one child
    let i = 0;
    while (i < last && this.childrenOf(chain[i]).length === 1) i++;
    return chain[Math.min(i + 1, last)];
  }

  /** Layer one level up in the tree (skips the internal groups of a file); null above a file. */
  logicalParent(o) {
    if (o.userData.entry || o.userData.folder) return o.parent?.userData.folder ? o.parent : null;
    let w = o;
    while (w && !w.userData.entry) w = w.parent;
    if (!w) return null;
    if (o.parent !== w.userData.entry.inner) return o.parent;
    return w.userData.entry.flat ? (w.parent?.userData.folder ? w.parent : null) : w; // an ungrouped model has no row of its own
  }

  /** ".." row: isolate the parent of the isolated layer(s); above the file, show everything. */
  isolateUp() {
    const roots = this.isoRoots();
    if (!roots) return;
    const parents = [...new Set(roots.map((o) => this.logicalParent(o)))];
    if (parents.length !== 1 || !parents[0]) { this.showAll(); return; }
    this.isolate(parents[0]);
    this.app.toast?.(`Isolated: ${this.nameOf(parents[0])}`, '', 1000);
  }

  nameOf(o) { return o.userData.entry ? o.userData.entry.name : (o.name || (o.userData.folder ? 'Group' : `(${o.type})`)); }

  renderIsoBar(roots) {
    const bar = this.isoBar;
    bar.hidden = !roots;
    this.el.classList.toggle('isolated', !!roots);
    if (!roots) { bar.innerHTML = ''; return; }
    // path of the (first) isolated layer, for orientation
    const path = [];
    for (let p = this.logicalParent(roots[0]); p; p = this.logicalParent(p)) path.unshift(this.nameOf(p));
    const label = roots.length > 1 ? `${roots.length} layers` : this.nameOf(roots[0]);
    bar.innerHTML = `<div class="tnode iso-up" data-a="isoUp" role="button" title="Up one level">
        <span class="tcaret">${icon('levelUp')}</span><span class="tname">..</span>
        <span class="iso-path" title="${esc([...path, label].join(' › '))}">${path.length ? `${esc(path[path.length - 1])} › ` : ''}<b>${esc(label)}</b></span>
        <button class="icon-btn sm" data-a="isoExit" title="Leave isolation — show everything (Shift+A)" aria-label="Leave isolation">${icon('close')}</button>
      </div>`;
  }

  showAll() {
    const before = this.visState();
    this.isolated = null;
    this.app.onIsolationChanged?.();
    for (const t of this.topLevel()) t.traverse((o) => { o.visible = true; });
    this.recordVisibility(before, 'Show all');
    this.render();
    this.app.onVisibilityChanged();
    this.app.renderDesign?.();
  }

  select(o, reveal = false) {
    this.setSelection(o ? [o] : [], o, reveal);
    this.anchor = o;
  }

  /** Cmd+click (tree) / Shift or Cmd+click (view): add or remove one layer. */
  toggle(o, reveal = false) {
    const list = this.selection.filter((x) => x !== o);
    if (list.length === this.selection.length) list.push(o);
    // a layer and its own ancestor or descendant are never selected together (like Figma)
    const clean = list.filter((x) => x === o || !(isAncestor(x, o) || isAncestor(o, x)));
    this.setSelection(clean, clean.includes(o) ? o : clean[clean.length - 1] || null, reveal);
    this.anchor = o;
  }

  /** Shift+click in Layers: select the rows from the anchor to `o`, as they are listed. */
  selectRange(o) {
    const a = this.rowOrder.indexOf(this.anchor), b = this.rowOrder.indexOf(o);
    if (a < 0 || b < 0) { this.select(o); return; }
    const range = this.rowOrder.slice(Math.min(a, b), Math.max(a, b) + 1);
    // drop rows whose ancestor is in the range too (selecting a folder already covers its contents)
    const clean = range.filter((x) => !range.some((y) => y !== x && isAncestor(y, x)));
    this.setSelection(clean, o);
  }

  setSelection(list, primary, reveal = false) {
    const before = this.selection, prim0 = this.selected;
    if (this.redirect) { list = [...new Set(list.map(this.redirect).filter(Boolean))]; primary = primary && this.redirect(primary); } // (a live mirror copy: its original)
    this.selection = list;
    this.selected = list.length ? (primary && list.includes(primary) ? primary : list[list.length - 1]) : null;
    this.refreshHighlight(true);
    if (this.selected && reveal) {
      for (const o of list) for (let p = o.parent; p; p = p.parent) { this.expanded.add(p); if (p.userData.entry) break; }
    }
    this.render();
    this.app.annotate?.selectionChanged(list); // a selected note: its pin lights, its board opens
    if (this.selected) this.app.onSelect?.();
    this.app.renderDesign?.();
    if (this.selected && reveal) this.list.querySelector('.tnode.selected')?.scrollIntoView({ block: 'center' });
    if (!this.app._replaying && !sameList(before, list)) this.recordSelection(before, prim0, list.slice(), this.selected);
  }

  /** A change of selection is a step of ⌘Z / ⌘⇧Z too (layers that were deleted since are left out). */
  recordSelection(a, pa, b, pb) {
    const scene = this.app.viewer.scene;
    const live = (l) => l.filter((o) => { for (let p = o; p; p = p.parent) if (p === scene) return true; return false; });
    const go = (l, p) => { const k = live(l); this.setSelection(k, k.includes(p) ? p : null, true); this.anchor = this.selected; };
    const undo = () => { go(a, pa); return () => { go(b, pb); return undo; }; };
    this.app.pushUndo({ undo, noop: () => sameList(live(a), this.selection), kind: 'selection' });
  }

  /** Bounding box of the whole selection. */
  selectionBox(list = this.selection) {
    const box = new THREE.Box3(), tmp = new THREE.Box3();
    for (const o of withMirrors(list)) { // (a Symmetry group: with its mirrored copies)
      o.updateWorldMatrix(true, true);
      o.traverse((m) => { // like setFromObject, without a Symmetry's mirror (a marker) unless it is what is selected
        if (!m.geometry?.attributes?.position || (m.userData.symPlane && m !== o)) return;
        if (m.isInstancedMesh) { m.computeBoundingBox(); tmp.copy(m.boundingBox).applyMatrix4(m.matrixWorld); } else {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        }
        if (!tmp.isEmpty()) box.union(tmp);
      });
    }
    return box;
  }

  /** Enter: select the first child of the selection (and open it). Returns false if there is none. */
  /** A mesh that can be edited: a last layer (dimension lines and notes on it don't count — they are not inside). */
  editable(o) { return !!o?.isMesh && !o.userData.symPlane && !this.childrenOf(o).some((c) => !c.userData.measure); }

  selectChild() {
    const o = this.selected;
    const kids = o ? this.childrenOf(o) : [];
    if (!kids.length) return false;
    this.expanded.add(o);
    this.select(kids[0], true);
    return true;
  }

  /** Shift+Enter: select the parent of the selection in the layer tree (up to the file row). */
  selectParent() {
    const o = this.selected;
    if (!o) return false;
    if (this.isoRoots()?.includes(o)) return false; // top of the isolated tree
    const p = this.logicalParent(o);
    if (!p) return false;
    this.select(p, true);
    return true;
  }

  /** Alt+L: fold the selected open folder with everything inside it; otherwise fold the whole tree. */
  collapse() {
    const o = this.selected;
    if (o && this.expanded.has(o) && this.childrenOf(o).length) {
      const fold = (x) => { this.expanded.delete(x); for (const c of this.childrenOf(x)) fold(c); };
      fold(o);
    } else this.expanded = new WeakSet();
    this.render();
    if (o) this.list.querySelector('.tnode.selected')?.scrollIntoView({ block: 'nearest' });
  }

  /** Alt+Shift+L: open every folder (the list is still capped for huge files; search finds the rest). */
  expandAll() {
    const open = (x) => { const k = this.childrenOf(x); if (k.length) { this.expanded.add(x); for (const c of k) open(c); } };
    for (const t of this.topLevel()) open(t);
    this.render();
    this.list.querySelector('.tnode.selected')?.scrollIntoView({ block: 'nearest' });
  }

  /** Layers on the same level as o (in the isolated tree, the isolated layers are the top level). */
  siblingsOf(o) {
    if (o.userData.entry || o.userData.folder) {
      const iso = this.isoRoots();
      if (iso?.includes(o)) return iso;
      return o.parent?.userData.folder ? this.childrenOf(o.parent) : this.topLevel();
    }
    let w = o;
    while (w && !w.userData.entry) w = w.parent;
    if (!w) return [o];
    const iso = this.isoRoots();
    return iso?.includes(o) ? iso : o === w ? this.app.models.entries.map((e) => e.wrapper)
      : o.parent === w.userData.entry.inner ? (w.userData.entry.flat ? (this.logicalParent(o) ? this.childrenOf(this.logicalParent(o)) : this.topLevel()) : this.childrenOf(w)) : o.parent.children;
  }

  /** Tab / Shift+Tab: select the next / previous layer on the same level (wraps around). */
  selectSibling(dir) {
    const o = this.selected;
    if (!o) return false;
    const sibs = this.siblingsOf(o);
    if (sibs.length < 2) return false;
    const i = sibs.indexOf(o);
    this.select(sibs[(i + dir + sibs.length) % sibs.length], true);
    return true;
  }

  /** Cmd+A: select every layer on the level of the selection; with nothing selected, the top level. Like Figma. */
  selectAllSiblings() {
    const o = this.selected;
    let list = o ? [...new Set(this.selection.flatMap((x) => this.siblingsOf(x)))]
      : this.objectsUnder(this.isoRoots() || this.topLevel()); // nothing selected: every object (not the file rows)
    if (list.some((x) => !isLocked(x))) list = list.filter((x) => !isLocked(x)); // like Figma: locked layers stay out
    if (!list.length) return 0;
    this.setSelection(list, o || list[0], true);
    this.anchor = o || list[0];
    return list.length;
  }

  /** Every visible object (a mesh, points, lines) under these layers — the outermost one where objects hold objects;
   *  no dimension lines, notes, mirrors or mirrored copies. */
  objectsUnder(roots) {
    const out = [];
    const walk = (x) => {
      if (!x.visible || x.userData.measure || x.userData.symPlane || x.userData.symPart || x.userData.boolHidden) return;
      if (x.isMesh || x.isPoints || x.isLine) { out.push(x); return; }
      for (const c of this.childrenOf(x)) walk(c);
    };
    for (const r of roots) walk(r);
    return out;
  }

  /** Select the other layers on the level of the selection (with nothing selected: every top-level layer); locked ones stay out. */
  invertSelection() {
    const o = this.selected;
    const level = o ? [...new Set(this.selection.flatMap((x) => this.siblingsOf(x)))] : this.objectsUnder(this.isoRoots() || this.topLevel()); // (nothing selected: every object)
    const list = level.filter((x) => !this.selection.includes(x) && !isLocked(x));
    if (!list.length) { this.setSelection([], null); return 0; }
    this.setSelection(list, list[0], true);
    this.anchor = list[0];
    return list.length;
  }

  refreshHighlight(force = false) {
    const h = this.hovered; this.hovered = 0; this.setHover(h); // re-measure (or hide if now selected)
    const all = this.app.meshEdit ? [] : this.selection; // mesh edit: the mesh shows its points, not a box
    const hide = (from = 0) => { for (let i = from; i < this.itemBoxes.length; i++) this.itemBoxes[i].visible = false; };
    // layers with a surface get an outline along their real edges; the rest (points, lines, empties) a box
    const ol = this.app.viewer.outliner;
    const outlined = ol ? all.filter((o) => Outliner.drawable(o)) : [];
    ol?.set(outlined, ol.hov);
    const sel = all.filter((o) => !outlined.includes(o));
    if (!sel.length) { this.highlight.visible = this.wrapBox.visible = false; hide(); this.shown = !!outlined.length; return; }
    if (!force && !this.shown) return;
    this.shown = true;
    if (sel.length === 1) { // one layer: its own (possibly turned) box
      this.highlight.visible = this.highlight.setObject(sel[0]);
      this.wrapBox.visible = false; hide();
      return;
    }
    // several: dashed box around all of them + each one's own box (up to 300, to stay fast)
    this.highlight.visible = false;
    this.wrapBox.visible = this.wrapBox.setBox(this.selectionBox(sel));
    const n = Math.min(sel.length, 300);
    for (let i = 0; i < n; i++) {
      let b = this.itemBoxes[i];
      if (!b) {
        b = this.itemBoxes[i] = new OrientedBoxHelper(0xffcc33);
        b.renderOrder = 998;
        Object.assign(b.material, { depthTest: false, transparent: true, opacity: 0.9 });
        this.app.viewer.helpers.add(followBehind(b));
      }
      b.visible = b.setObject(sel[i]);
    }
    hide(n);
  }
}

/** What the layer filter can list (besides All); folders and files only hold these. */
const KINDS = {
  mesh: { label: 'Meshes', plural: 'meshes', icon: 'tMesh' },
  instanced: { label: 'Instanced meshes', plural: 'instanced meshes', icon: 'tInstanced' },
  skinned: { label: 'Skinned meshes', plural: 'skinned meshes', icon: 'tSkinned' },
  points: { label: 'Point clouds', plural: 'point clouds', icon: 'tPoints' },
  line: { label: 'Lines', plural: 'lines', icon: 'tLine' },
  measure: { label: 'Measurements & notes', plural: 'measurements or notes', icon: 'measure' },
  camera: { label: 'Cameras', plural: 'cameras', icon: 'tCamera' },
  light: { label: 'Lights', plural: 'lights', icon: 'tLight' },
  bone: { label: 'Bones', plural: 'bones', icon: 'tBone' },
  empty: { label: 'Empties', plural: 'empties', icon: 'tEmpty' },
};
const ICON_KIND = Object.fromEntries(Object.entries(KINDS).map(([k, d]) => [d.icon, k]));

/** Saved filter: 'all' or the listed kinds, e.g. 'measure,light'. */
function parseFilter(v) {
  if (!v || v === 'all') return null;
  const set = new Set(String(v).split(',').filter((k) => KINDS[k]));
  return set.size && set.size < Object.keys(KINDS).length ? set : null;
}

function isAncestor(a, b) { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; }
function effectiveVisible(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function sameList(a, b) { return a.length === b.length && a.every((x) => b.includes(x)); }
