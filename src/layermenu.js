// Layers → ⋯ on a row (shows on hover, like the eye and the lock): Rename, Duplicate, Reset, Info and Delete for
// that row — a layer, a whole model, a dimension line or a note. The row is selected first (like a right-click in
// Figma), then the action runs on it; each is one ⌘Z as from anywhere else. Info opens a small card beside the
// row with what is known about it: kind, size, triangles, points, meshes, materials, the source file, its format,
// size on disk, detected units and up axis, animations, a note's text or a line's length.
import * as THREE from 'three';
import { icon } from './icons.js';
import { formatLen } from './scale.js';
import { origTransform } from './gizmo.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class LayerMenu {
  constructor(app) {
    this.app = app;
    this.menu = null;
    this.card = null;
    const list = app.tree.list;
    list.addEventListener('click', (ev) => {
      const b = ev.target.closest('.tmore');
      if (!b) return;
      ev.stopPropagation(); ev.preventDefault();
      const row = b.closest('.tnode'), o = row && app.tree.byId.get(+row.dataset.id);
      if (!o) return;
      if (this.menu?.dataset.id === String(o.id)) { this.close(); return; }
      this.open(o, b);
    }, true);
    list.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.tmore')) ev.stopPropagation(); }, true); // not a drag / select
    document.addEventListener('pointerdown', (ev) => {
      if (this.menu && !this.menu.contains(ev.target) && !ev.target.closest('.tmore')) this.close();
      if (this.card && !this.card.contains(ev.target) && !ev.target.closest('.tmore, .layer-menu')) this.closeCard();
    }, true);
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && (this.menu || this.card)) { ev.stopPropagation(); this.close(); this.closeCard(); } }, true);
  }

  /** What the row is: a whole model, a note, a dimension line or a layer of a model. */
  kind(o) { return o.userData.entry ? 'model' : o.userData.note ? 'note' : o.userData.measure ? 'measure' : o.userData.folder ? 'folder' : 'layer'; }

  /** Can Reset do anything: a model with other units / scale than found; a layer moved, turned or scaled. */
  canReset(o) {
    const e = o.userData.entry;
    if (e) return Math.abs(e.mpu - e.detected.mpu) > 1e-12 || Math.abs(e.userScale - 1) > 1e-12;
    const st = origTransform.get(o);
    return !!st && !(st.p.equals(o.position) && st.q.equals(o.quaternion) && st.s.equals(o.scale));
  }

  open(o, btn) {
    this.close();
    const app = this.app, k = this.kind(o);
    if (!app.tree.selection.includes(o) || app.tree.selection.length > 1) app.tree.setSelection([o], o);
    btn = app.tree.list.querySelector(`.tnode[data-id="${o.id}"] .tmore`) || btn; // the list was drawn again
    const items = [
      { id: 'rename', label: 'Rename', ic: 'pen', key: '⌘R', off: k === 'measure' || k === 'note' },
      { id: 'duplicate', label: 'Duplicate', ic: 'models', key: '⌘D', off: !app.dupParts([o]).length },
      { id: 'reset', label: k === 'model' ? 'Reset units & scale' : 'Reset position, rotation & scale', ic: 'reset', off: !this.canReset(o) },
      { id: 'info', label: 'Info', ic: 'help', key: '' },
      { sep: true },
      { id: 'delete', label: k === 'model' ? 'Remove model' : 'Delete', ic: 'trash', key: k === 'model' ? '' : '⌫', danger: true, off: k === 'folder' && app.tree.childrenOf(o).length > 0 },
    ];
    const m = document.createElement('div');
    m.className = 'menu layer-menu';
    m.setAttribute('role', 'menu');
    m.dataset.id = String(o.id);
    m.innerHTML = items.map((it) => it.sep ? '<div class="menu-sep"></div>'
      : `<button role="menuitem" data-item="${it.id}"${it.off ? ' disabled' : ''}${it.danger ? ' class="danger"' : ''}><span class="mi-ico">${icon(it.ic)}</span><span class="mi-label">${it.label}</span>${it.key ? `<kbd>${it.key}</kbd>` : ''}</button>`).join('');
    document.body.appendChild(m);
    const r = btn.getBoundingClientRect();
    m.style.position = 'fixed';
    m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`;
    m.style.top = `${r.bottom + 4 + m.offsetHeight > innerHeight - 8 ? r.top - m.offsetHeight - 4 : r.bottom + 4}px`;
    m.onclick = (ev) => {
      const b = ev.target.closest('[data-item]');
      if (!b || b.disabled) return;
      this.close();
      this.run(b.dataset.item, o, btn);
    };
    btn.closest('.tnode')?.classList.add('menu-open');
    this.menu = m;
    m.querySelector('button:not([disabled])')?.focus();
  }

  close() {
    if (!this.menu) return;
    this.app.tree.list.querySelector('.tnode.menu-open')?.classList.remove('menu-open');
    this.menu.remove();
    this.menu = null;
  }

  run(id, o, btn) {
    const app = this.app, e = o.userData.entry;
    if (id === 'rename') app.tree.rename(o);
    else if (id === 'duplicate') { app.tree.setSelection([o], o); app.duplicateSelected(); }
    else if (id === 'delete') { if (e) app.removeModel(e); else { app.tree.setSelection([o], o); app.deleteSelected(); } }
    else if (id === 'info') this.info(o, btn);
    else if (id === 'reset') {
      if (e) {
        const before = app.modelState(e);
        e.mpu = e.detected.mpu; app.models.setUserScale(e, 1);
        app.respawn(); app.recordModelState(e, before, 'Reset units & scale');
        app.toast('Units and scale back to the detected ones', '', 1200);
      } else {
        app.tree.setSelection([o], o);
        const g = app.gizmo, st = origTransform.get(o);
        g.begin();
        o.position.copy(st.p); o.quaternion.copy(st.q); o.scale.copy(st.s); o.updateMatrixWorld(true);
        g.end();
        app.toast('Back to where it is in the file', '', 1200);
      }
      app.renderDesign();
    }
  }

  /** The Info card: everything known about the row, beside it. */
  info(o, btn) {
    this.closeCard();
    const app = this.app, k = this.kind(o), e = o.userData.entry || app.models.entryOf(o);
    const rows = [];
    const add = (label, val) => { if (val !== '' && val != null) rows.push(`<div class="li-row"><span>${label}</span><b title="${esc(val)}">${esc(val)}</b></div>`); };
    add('Kind', { model: 'Model file', note: 'Annotation', measure: 'Measurement', folder: 'Group of models', layer: o.isMesh ? 'Mesh' : o.isPoints ? 'Point cloud' : o.isLight ? 'Light' : o.isCamera ? 'Camera' : o.children.length ? 'Group' : o.type }[k]);
    if (k === 'note') add('Text', o.userData.note.text);
    if (k === 'measure') add('Length', formatLen(app.measure.lengthOf(o)));
    if (k !== 'note' && k !== 'measure') {
      let tris = 0, verts = 0, pts = 0, meshes = 0; const mats = new Set();
      o.traverse((x) => {
        if (x.userData.measurePart || x.userData.lookPart) return;
        if (x.isMesh) { meshes++; const g = x.geometry; tris += (g.index ? g.index.count : g.attributes.position?.count || 0) / 3; verts += g.attributes.position?.count || 0; for (const m of [].concat(x.material)) if (m) mats.add(m); }
        if (x.isPoints) pts += x.geometry.attributes.position.count;
      });
      const box = new THREE.Box3();
      o.traverse((x) => { if ((x.isMesh || x.isPoints) && !x.userData.lookPart) box.expandByObject(x); });
      if (!box.isEmpty()) { const s = box.getSize(new THREE.Vector3()); add('Size', `${formatLen(s.x)} × ${formatLen(s.z)} × ${formatLen(s.y)}`); }
      if (tris) add('Triangles', Math.round(tris).toLocaleString());
      if (verts) add('Vertices', verts.toLocaleString());
      if (pts) add('Points', pts.toLocaleString());
      if (meshes > 1) add('Meshes', meshes.toLocaleString());
      if (mats.size) add('Materials', mats.size.toLocaleString());
      if (o.userData.prim) add('Shape', `${o.userData.prim[0].toUpperCase()}${o.userData.prim.slice(1)} (parametric)`);
    }
    if (k !== 'model') { const p = o.getWorldPosition(new THREE.Vector3()); add('Position', `${formatLen(p.x)}, ${formatLen(p.z)}, ${formatLen(p.y)}`); }
    if (e) {
      add(k === 'model' ? 'Source' : 'In model', e.name);
      if (k === 'model') {
        add('Format', e.formats?.join(', ').toUpperCase());
        if (e.bytes) add('File size', `${(e.bytes / 1048576).toFixed(1)} MB`);
        if (e.detected) add('Units', `1 unit = ${e.mpu >= 1 ? `${e.mpu} m` : e.mpu >= 0.01 ? `${+(e.mpu * 100).toFixed(4)} cm` : `${+(e.mpu * 1000).toFixed(4)} mm`} · ${e.detected.confidence} · ${e.detected.source}`);
        if (Math.abs(e.userScale - 1) > 1e-12) add('Scale', `×${+e.userScale.toPrecision(5)}`);
        add('Up axis', e.upAxis);
        if (e.clips?.length) add('Animations', e.clips.length);
      }
    }
    const c = document.createElement('div');
    c.className = 'layer-info';
    c.innerHTML = `<div class="li-head">${icon('help')}<b>${esc(o.userData.entry ? e.name : o.name || o.type)}</b><button class="icon-btn sm" data-close aria-label="Close">${icon('close')}</button></div>${rows.join('')}`;
    document.body.appendChild(c);
    const at = app.tree.list.querySelector(`.tnode[data-id="${o.id}"]`) || app.tree.list;
    const r = at.getBoundingClientRect(), panel = app.tree.list.getBoundingClientRect();
    c.style.left = `${Math.min(panel.right + 8, innerWidth - c.offsetWidth - 8)}px`;
    c.style.top = `${Math.max(8, Math.min(r.top - 8, innerHeight - c.offsetHeight - 8))}px`;
    c.querySelector('[data-close]').onclick = () => this.closeCard();
    this.card = c;
  }

  closeCard() { this.card?.remove(); this.card = null; }
}
