// Object tree panel: hierarchy with show/hide, search, select, isolate, fly-to.
import * as THREE from 'three';
import { icon } from './icons.js';

/** Icon + tooltip for an object's kind (file, group/folder, mesh, points…), Figma-layers style. */
function typeIcon(o, hasKids) {
  if (o.userData.entry) return ['tFile', 'Model file'];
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
const typeLabel = (o) => o.isInstancedMesh ? `×${o.count}`
  : o.isPoints ? `${o.geometry.attributes.position.count.toLocaleString()} pts` : '';

export class TreePanel {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.expanded = new WeakSet();
    this.selected = null;
    this.query = '';
    el.innerHTML = `
      <div class="tree-tools">
        <input type="search" placeholder="Search objects…" aria-label="Search objects">
        <button class="icon-btn sm" data-a="expand"></button>
      </div>
      <div class="tree" role="tree"></div>`;
    this.list = el.querySelector('.tree');
    this.search = el.querySelector('input');
    this.search.addEventListener('input', () => { this.query = this.search.value.trim().toLowerCase(); this.render(); });
    // Expand the top levels, or (when something is open) collapse everything
    this.expandBtn = el.querySelector('[data-a="expand"]');
    this.expandBtn.onclick = () => {
      if (this.anyOpen) this.expanded = new WeakSet();
      else {
        const walk = (o, d) => { if (d > 3) return; this.expanded.add(o); for (const c of this.childrenOf(o)) walk(c, d + 1); };
        for (const e of app.models.entries) walk(e.wrapper, 0);
      }
      this.render();
    };
    this.setExpandButton(false);

    this.list.addEventListener('click', (ev) => {
      const row = ev.target.closest('.tnode');
      // click on the empty area below the rows: deselect
      if (!row) { if (this.selected && !ev.target.closest('.empty')) this.select(null); return; }
      const obj = this.byId.get(+row.dataset.id);
      if (!obj) return;
      if (ev.target.closest('.tcaret')) {
        if (this.expanded.has(obj)) this.expanded.delete(obj); else this.expanded.add(obj);
        this.render();
      } else if (ev.target.closest('.teye')) {
        this.setVisible(obj, !obj.visible);
      } else {
        this.select(obj === this.selected ? null : obj);
      }
    });
    this.list.addEventListener('dblclick', (ev) => {
      const row = ev.target.closest('.tnode');
      const obj = row && this.byId.get(+row.dataset.id);
      if (obj) app.flyTo(obj);
    });

    this.highlight = new THREE.Box3Helper(new THREE.Box3(), 0xffcc33);
    this.highlight.visible = false;
    this.highlight.material.depthTest = false;
    this.highlight.renderOrder = 999;
    app.viewer.helpers.add(this.highlight);
  }

  displayRoots() {
    // Show each entry; skip the internal orient/inner groups.
    return this.app.models.entries.map((e) => ({ obj: e.wrapper, children: e.inner.children }));
  }

  childrenOf(o) {
    const e = o.userData.entry;
    return e ? e.inner.children : o.children;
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

  render() {
    this.byId = new Map();
    const out = [];
    const entries = this.app.models.entries;
    if (!entries.length) { this.list.innerHTML = '<div class="empty">No model loaded.</div>'; return; }
    this.autoExpanded ||= new WeakSet();
    for (const e of entries) if (!this.autoExpanded.has(e)) { this.autoExpanded.add(e); this.autoExpand(e); }
    if (this.query) {
      let count = 0;
      for (const e of entries) {
        e.inner.traverse((o) => {
          if (count > 500 || o === e.inner) return;
          if ((o.name || '').toLowerCase().includes(this.query)) { out.push(this.row(o, 0, true)); count++; }
        });
      }
      this.list.innerHTML = out.join('') || '<div class="empty">No matches.</div>';
      return;
    }
    let budget = 3000, anyOpen = false;
    const walk = (o, depth) => {
      if (budget-- <= 0) return;
      out.push(this.row(o, depth, false));
      if (this.expanded.has(o)) {
        const kids = this.childrenOf(o);
        if (kids.length) anyOpen = true;
        for (const c of kids) walk(c, depth + 1);
      }
    };
    for (const e of entries) walk(e.wrapper, 0);
    this.setExpandButton(anyOpen);
    if (budget <= 0) out.push('<div class="empty">… list truncated, use search</div>');
    this.list.innerHTML = out.join('');
  }

  setExpandButton(anyOpen) {
    this.anyOpen = anyOpen;
    const b = this.expandBtn, t = anyOpen ? 'Collapse all' : 'Expand the top levels';
    b.innerHTML = icon(anyOpen ? 'collapseAll' : 'expandAll');
    b.title = t; b.setAttribute('aria-label', t);
  }

  row(o, depth, flat) {
    this.byId.set(o.id, o);
    const kids = this.childrenOf(o);
    const leaf = flat || kids.length === 0;
    const open = this.expanded.has(o);
    const name = o.userData.entry ? o.userData.entry.name : (o.name || `(${o.type})`);
    const cls = ['tnode'];
    if (o === this.selected) cls.push('selected');
    if (!effectiveVisible(o)) cls.push('hidden-obj');
    const caret = `<span class="tcaret ${leaf ? 'leaf' : ''} ${open ? 'open' : ''}">${icon('chevron')}</span>`;
    if (!o.visible) cls.push('own-hidden');
    const eye = `<span class="teye" title="${o.visible ? 'Hide' : 'Show'}" role="button" aria-label="${o.visible ? 'Hide' : 'Show'}">${icon(o.visible ? 'eye' : 'eyeOff')}</span>`;
    const t = typeLabel(o);
    const [ti, tt] = typeIcon(o, kids.length > 0);
    const tico = `<span class="ticon ${ti}" title="${tt}">${icon(ti)}</span>`;
    return `<div class="${cls.join(' ')}" data-id="${o.id}" style="padding-left:calc(${depth} * var(--tree-indent, 8px))" role="treeitem">${caret}${tico}<span class="tname">${esc(name)}</span>${t ? `<span class="ttype">${t}</span>` : ''}${!leaf && !o.userData.entry ? `<span class="ttype">${kids.length}</span>` : ''}${eye}</div>`;
  }

  setVisible(o, v) {
    o.visible = v;
    this.render();
    this.app.onVisibilityChanged();
    this.app.renderDesign?.();
  }

  isolate(target) {
    this.isolated = target;
    for (const e of this.app.models.entries) {
      e.wrapper.visible = true;
      e.wrapper.traverse((o) => { if (o !== e.wrapper && o !== e.orient && o !== e.inner) o.visible = false; });
    }
    // show the target, its ancestors and its subtree
    target.traverse((o) => { o.visible = true; });
    for (let p = target; p; p = p.parent) p.visible = true;
    this.render();
    this.app.onVisibilityChanged();
    this.app.renderDesign?.();
  }

  showAll() {
    this.isolated = null;
    for (const e of this.app.models.entries) e.wrapper.traverse((o) => { o.visible = true; });
    this.render();
    this.app.onVisibilityChanged();
    this.app.renderDesign?.();
  }

  select(o, reveal = false) {
    this.selected = o;
    if (o) {
      this.highlight.box.setFromObject(o);
      this.highlight.visible = !this.highlight.box.isEmpty();
      if (reveal) {
        for (let p = o.parent; p; p = p.parent) { this.expanded.add(p); if (p.userData.entry) break; }
      }
    } else this.highlight.visible = false;
    this.render();
    this.app.renderDesign?.();
    if (o && reveal) this.list.querySelector('.tnode.selected')?.scrollIntoView({ block: 'center' });
  }

  /** Enter: select the first child of the selection (and open it). Returns false if there is none. */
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
    let w = o;
    while (w && !w.userData.entry) w = w.parent;
    if (!w || w === o) return false;
    this.select(o.parent === w.userData.entry.inner ? w : o.parent, true);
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
    for (const e of this.app.models.entries) open(e.wrapper);
    this.render();
    this.list.querySelector('.tnode.selected')?.scrollIntoView({ block: 'nearest' });
  }

  /** Tab / Shift+Tab: select the next / previous layer on the same level (wraps around). */
  selectSibling(dir) {
    const o = this.selected;
    if (!o) return false;
    let w = o;
    while (w && !w.userData.entry) w = w.parent;
    if (!w) return false;
    const sibs = o === w ? this.app.models.entries.map((e) => e.wrapper)
      : o.parent === w.userData.entry.inner ? this.childrenOf(w) : o.parent.children;
    if (sibs.length < 2) return false;
    const i = sibs.indexOf(o);
    this.select(sibs[(i + dir + sibs.length) % sibs.length], true);
    return true;
  }

  refreshHighlight() {
    if (this.selected && this.highlight.visible) this.highlight.box.setFromObject(this.selected);
  }
}

function effectiveVisible(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
