// Object tree panel: hierarchy with show/hide, search, select, isolate, fly-to.
import * as THREE from 'three';
import { icon } from './icons.js';

const typeLabel = (o) => o.isSkinnedMesh ? 'skinned' : o.isInstancedMesh ? `instanced ×${o.count}` : o.isMesh ? 'mesh'
  : o.isPoints ? `points ${o.geometry.attributes.position.count.toLocaleString()}` : o.isLight ? 'light' : o.isCamera ? 'camera' : '';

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
        <button class="btn small" data-a="expand" title="Expand all top levels">Expand</button>
      </div>
      <div class="tree" role="tree"></div>
      <div class="tree-actions">
        <button class="btn small" data-a="fly">Fly to</button>
        <button class="btn small" data-a="isolate">Isolate</button>
        <button class="btn small" data-a="hide">Hide</button>
        <button class="btn small" data-a="showall">Show all</button>
      </div>`;
    this.list = el.querySelector('.tree');
    this.search = el.querySelector('input');
    this.search.addEventListener('input', () => { this.query = this.search.value.trim().toLowerCase(); this.render(); });
    el.querySelector('[data-a="expand"]').onclick = () => {
      const walk = (o, d) => { if (d > 3) return; this.expanded.add(o); for (const c of this.childrenOf(o)) walk(c, d + 1); };
      for (const e of app.models.entries) walk(e.wrapper, 0);
      this.render();
    };
    el.querySelector('[data-a="fly"]').onclick = () => this.selected && app.flyTo(this.selected);
    el.querySelector('[data-a="isolate"]').onclick = () => this.selected && this.isolate(this.selected);
    el.querySelector('[data-a="hide"]').onclick = () => this.selected && this.setVisible(this.selected, false);
    el.querySelector('[data-a="showall"]').onclick = () => this.showAll();

    this.list.addEventListener('click', (ev) => {
      const row = ev.target.closest('.tnode');
      if (!row) return;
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

  render() {
    this.byId = new Map();
    const out = [];
    const entries = this.app.models.entries;
    if (!entries.length) { this.list.innerHTML = '<div class="empty">No model loaded.</div>'; return; }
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
    let budget = 3000;
    const walk = (o, depth) => {
      if (budget-- <= 0) return;
      out.push(this.row(o, depth, false));
      if (this.expanded.has(o)) for (const c of this.childrenOf(o)) walk(c, depth + 1);
    };
    for (const e of entries) walk(e.wrapper, 0);
    if (budget <= 0) out.push('<div class="empty">… list truncated, use search</div>');
    this.list.innerHTML = out.join('');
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
    const caret = `<span class="tcaret ${leaf ? 'leaf' : ''}">${open ? '▾' : '▸'}</span>`;
    const eye = `<span class="teye" title="${o.visible ? 'Hide' : 'Show'}">${icon(o.visible ? 'eye' : 'eyeOff')}</span>`;
    const t = typeLabel(o);
    return `<div class="${cls.join(' ')}" data-id="${o.id}" style="padding-left:${depth * 16}px" role="treeitem">${caret}${eye}<span class="tname">${esc(name)}</span>${t ? `<span class="ttype">${t}</span>` : ''}${!leaf && !o.userData.entry ? `<span class="ttype">${kids.length}</span>` : ''}</div>`;
  }

  setVisible(o, v) {
    o.visible = v;
    this.render();
    this.app.onVisibilityChanged();
  }

  isolate(target) {
    for (const e of this.app.models.entries) {
      e.wrapper.visible = true;
      e.wrapper.traverse((o) => { if (o !== e.wrapper && o !== e.orient && o !== e.inner) o.visible = false; });
    }
    // show the target, its ancestors and its subtree
    target.traverse((o) => { o.visible = true; });
    for (let p = target; p; p = p.parent) p.visible = true;
    this.render();
    this.app.onVisibilityChanged();
  }

  showAll() {
    for (const e of this.app.models.entries) e.wrapper.traverse((o) => { o.visible = true; });
    this.render();
    this.app.onVisibilityChanged();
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
    if (o && reveal) this.list.querySelector('.tnode.selected')?.scrollIntoView({ block: 'center' });
  }

  refreshHighlight() {
    if (this.selected && this.highlight.visible) this.highlight.box.setFromObject(this.selected);
  }
}

function effectiveVisible(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
