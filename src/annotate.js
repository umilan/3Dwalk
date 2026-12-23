// Measure → Annotation: click the model to pin a note there. A note shows as a small numbered circle that stays
// on its spot (it moves, hides and goes with the object it is on); click the circle for its board — a little square
// with the whole text, editable (up to MAX characters), with Delete. Kept with the session, one ⌘Z each.
// Each note is also a layer, like a dimension line: an empty object under the object it is pinned to (userData
// measure + note), listed in Layers as "Note 1" with the start of its text — select it there (its pin lights
// and its board opens), hide it with the eye, delete it with Delete.
import * as THREE from 'three';
import { settings } from './settings.js';
import { FAINT } from './behind.js';
import { icon } from './icons.js';
import { toolSwitchHtml, bindToolSwitch, objName } from './measure.js';

export const NOTE_MAX = 500;

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class AnnotateTool {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.notes = []; // { anchor: Object3D, local: Vector3, text, pin: HTMLElement }
    this.stage = document.getElementById('stage');
    this.board = null; // the open board: { note, el, before }
    this.box = document.getElementById('annotate-box'); // the tool's box (in the right panel: tooldock.js)
    window.addEventListener('pointerdown', (e) => { // a press outside the open board closes it
      if (this.board && !this.board.el.contains(e.target) && !e.target.closest?.('.note-pin')) {
        this.closeBoard();
        if (e.target === app.viewer.renderer.domElement) { this._swallow = true; e.stopImmediatePropagation(); e.preventDefault(); } // that click only closes it
      }
    }, true);
    for (const t of ['pointerup', 'click']) window.addEventListener(t, (e) => { if (this._swallow) { e.stopImmediatePropagation(); if (t === 'click') this._swallow = false; } }, true);
    window.addEventListener('keydown', (e) => {
      if (this.board && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.closeBoard(); }
    }, true);
  }

  setActive(on) {
    this.active = on;
    document.body.classList.toggle('tool-annotate', on);
    if (this.box) { this.box.hidden = !on; if (on) this.renderBox(); }
  }

  /** The tool's box: the Measure | Annotation switch, how to add a note, and every note with its text. */
  renderBox() {
    if (!this.box || !this.active) return;
    const tap = this.app.isTouch ? 'Tap' : 'Click';
    this.box.innerHTML = `${toolSwitchHtml('annotate')}
      <span class="tb-step">${tap} the model to pin a note${this.app.isTouch ? '' : ' · <kbd>Shift</kbd> snaps to its points'} · ${tap.toLowerCase()} a pin to edit its text</span>
      <div class="tb-list an-list"></div>
      <div class="tool-foot"><button class="btn small" data-m="close" title="Notes stay in the scene, under Layers">Done</button></div>`;
    bindToolSwitch(this.box, this.app);
    this.box.querySelector('[data-m="close"]').onclick = () => this.app.setTool(null);
    this._listSig = null;
    this.renderList();
  }

  /** The notes in the box: number, the text (its first lines), what it is pinned to; a click opens its board. */
  renderList() {
    const el = this.box?.querySelector('.an-list');
    if (!el || this.box.hidden) return;
    const open = this.board?.note, sel = this.app.tree?.selection || [];
    const live = this.notes.filter((n) => n.item.parent);
    const sig = live.map((n) => `${n.item.id}:${n.text}:${n === open}:${sel.includes(n.item)}:${objName(n.anchor)}`).join('|');
    if (sig === this._listSig) return;
    this._listSig = sig;
    el.innerHTML = live.length ? live.map((n, i) => `<button type="button" class="tb-item an-item${n === open || sel.includes(n.item) ? ' sel' : ''}" data-i="${i}" title="Open note ${this.notes.indexOf(n) + 1}">
        <span class="nb-num">${this.notes.indexOf(n) + 1}</span>
        <span class="an-body"><span class="an-text${n.text ? '' : ' muted'}">${n.text ? esc(n.text) : 'Empty — type its text'}</span><span class="tb-item-sub">on ${esc(objName(n.anchor))}</span></span></button>`).join('')
      : '<p class="muted tb-empty">No notes yet</p>';
    for (const b of el.querySelectorAll('.tb-item')) b.onclick = () => { const n = live[+b.dataset.i]; this.app.tree?.select(n.item, true); if (this.board?.note !== n) this.openBoard(n, true); };
  }

  /** A click on the model with the tool on: a new note there, its board open to type in. */
  add(hit) {
    const anchor = hit.object;
    anchor.updateMatrixWorld(true);
    const note = this.build(anchor, anchor.worldToLocal(hit.point.clone()), '');
    note.fresh = true; // an empty new note that is closed again simply goes
    this.app.tree?.revealAdded?.(note.item);
    this.app.toolDone?.();
    this.openBoard(note, true);
  }

  build(anchor, local, text) {
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'note-pin';
    pin.style.position = 'absolute';
    this.stage.appendChild(pin);
    const item = new THREE.Object3D(); // the note as a layer
    item.name = 'Note';
    item.userData.measure = true; // listed, hidden, filtered and deleted like a dimension line
    item.position.copy(local);
    item.raycast = () => {};
    anchor.add(item);
    const note = { anchor, local, text, pin, item };
    item.userData.note = note;
    pin.addEventListener('pointerdown', (e) => e.stopPropagation()); // not a click into the scene
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.board?.note === note) { this.closeBoard(); return; }
      if (note.item.parent) this.app.tree?.select(note.item, true); // its layer too (opens the board)
      if (this.board?.note !== note) this.openBoard(note);
    });
    this.notes.push(note);
    this.renumber();
    return note;
  }

  renumber() {
    this.notes.forEach((n, i) => { n.item.name = `Note ${i + 1}`; n.pin.textContent = String(i + 1); n.pin.title = n.text ? `${i + 1}. ${n.text.slice(0, 80)}${n.text.length > 80 ? '…' : ''}` : `Note ${i + 1}`; n.pin.setAttribute('aria-label', `Note ${i + 1}`); });
  }

  /** Take a note out (kept for ⌘Z) — returns the undo that puts it back. */
  detach(note) {
    const i = this.notes.indexOf(note);
    if (i < 0) return () => () => {};
    if (this.board?.note === note) this.closeBoard(true);
    this.notes.splice(i, 1);
    note.pin.remove();
    const tree = this.app.tree;
    if (tree?.selection.includes(note.item)) tree.setSelection(tree.selection.filter((o) => o !== note.item), null);
    const parent = note.item.parent;
    parent?.remove(note.item);
    this.renumber();
    tree?.render();
    this.app.session?.saveState();
    return () => { this.notes.splice(Math.min(i, this.notes.length), 0, note); this.stage.appendChild(note.pin); if (parent && !note.item.parent) parent.add(note.item); this.renumber(); this.app.tree?.render(); this.app.session?.saveState(); return () => this.detach(note); };
  }

  /** Delete key / Actions → Delete on note layers: take them out, one ⌘Z for all (returns it). */
  detachItems(items) {
    const undos = items.map((o) => o.userData.note).filter(Boolean).reverse().map((n) => this.detach(n));
    const all = (us) => () => { const rs = [...us].reverse().map((u) => u()); return all(rs); };
    return all(undos);
  }

  /** The layers' selection changed: a single selected note opens its board; pins of selected notes light. */
  selectionChanged(sel) {
    for (const n of this.notes) n.pin.classList.toggle('sel', sel.includes(n.item));
    const one = sel.length === 1 && sel[0].userData.note;
    if (one && !one.fresh && this.board?.note !== one && this.notes.includes(one)) this.openBoard(one);
  }

  openBoard(note, focus = false) {
    if (this.board?.note === note) { if (focus) this.board.el.querySelector('textarea')?.focus(); return; }
    if (this.board) this.closeBoard();
    const n = this.notes.indexOf(note) + 1;
    const el = document.createElement('div');
    el.className = 'note-board';
    el.innerHTML = `<div class="nb-head"><span class="nb-num">${n}</span><span class="nb-title">Note ${n}</span>
        <button type="button" class="icon-btn sm nb-del" title="Delete this note (⌘Z brings it back)" aria-label="Delete note">${icon('trash')}</button></div>
      <textarea maxlength="${NOTE_MAX}" placeholder="Write a note…" aria-label="Note ${n}">${esc(note.text)}</textarea>
      <div class="nb-foot"><span class="nb-count"></span><span class="nb-hint">Esc closes</span></div>`;
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('keydown', (e) => e.stopPropagation()); // typing is not a shortcut
    this.stage.appendChild(el);
    const ta = el.querySelector('textarea'), cnt = el.querySelector('.nb-count');
    const count = () => { cnt.textContent = `${ta.value.length} / ${NOTE_MAX}`; };
    count();
    ta.addEventListener('input', () => { note.text = ta.value.slice(0, NOTE_MAX); count(); this.renumber(); });
    el.querySelector('.nb-del').onclick = () => {
      const fresh = note.fresh;
      this.closeBoard(true);
      if (fresh) { this.detach(note); return; }
      const undo = this.detach(note);
      this.app.pushUndo?.({ undo: () => { const redo = undo(); this.app.toast('Note back', '', 900); return () => { redo(); return undo; }; } });
      this.app.toast('Note deleted · ⌘Z brings it back', '', 1500);
    };
    note.pin.classList.add('open');
    this.board = { note, el, before: note.text };
    this.placeBoard();
    if (focus) setTimeout(() => ta.focus(), 0);
  }

  /** Close the open board: an empty new note goes; a changed text is one ⌘Z. */
  closeBoard(silent = false) {
    const b = this.board;
    if (!b) return;
    this.board = null;
    b.el.remove();
    b.note.pin.classList.remove('open');
    const note = b.note;
    if (silent) return;
    note.text = note.text.trim();
    if (note.fresh) {
      note.fresh = false;
      if (!note.text) { this.detach(note); return; } // nothing written: no note
      const undo = () => { const redo = this.detach(note); return () => { redo(); return undo; }; };
      this.app.pushUndo?.({ undo });
      this.renumber();
      this.app.session?.saveState();
      return;
    }
    if (note.text === b.before) return;
    if (!note.text) { // emptied: the note goes
      const undo = this.detach(note);
      note.text = b.before;
      this.app.pushUndo?.({ undo });
      return;
    }
    const set = (t) => { note.text = t; this.renumber(); this.app.session?.saveState(); };
    const before = b.before, after = note.text;
    const undo = () => { set(before); this.app.toast('Note text undone', '', 900); return () => { set(after); return undo; }; };
    this.app.pushUndo?.({ undo });
    this.renumber();
    this.app.session?.saveState();
  }

  /** The board sits beside its pin, kept inside the view. */
  placeBoard() {
    const b = this.board;
    if (!b) return;
    const p = b.note.pin;
    if (p.hidden) { b.el.style.visibility = 'hidden'; return; }
    b.el.style.visibility = '';
    const W = this.stage.clientWidth, H = this.stage.clientHeight, bw = b.el.offsetWidth, bh = b.el.offsetHeight;
    const x = parseFloat(p.style.left), y = parseFloat(p.style.top);
    let left = x + 18, top = y - bh / 2;
    if (left + bw > W - 8) left = x - 18 - bw;
    top = Math.max(8, Math.min(H - bh - 8, top));
    b.el.style.left = `${Math.max(8, left)}px`; b.el.style.top = `${top}px`;
  }

  /** Saved form of a model's notes: the anchor as a child-index path from the model root, the point in its space. */
  serialize(entry) {
    const out = [];
    for (const n of this.notes) {
      if (n.fresh || !n.text || this.app.models.entryOf(n.anchor) !== entry) continue;
      const path = [];
      for (let o = n.anchor; o && o !== entry.inner; o = o.parent) path.unshift(o.parent?.children.indexOf(o));
      out.push({ path: path.join('/'), p: n.local.toArray(), text: n.text, ...(n.item.visible ? {} : { hidden: true }) });
    }
    return out;
  }

  restore(entry, list = []) {
    for (const m of list) {
      let anchor = entry.inner;
      if (m.path !== '') for (const i of m.path.split('/')) { anchor = anchor?.children[+i]; if (!anchor) break; }
      if (!anchor || !m.text) continue;
      const n = this.build(anchor, new THREE.Vector3(...m.p), String(m.text).slice(0, NOTE_MAX));
      if (m.hidden) n.item.visible = false;
      this.app.tree?.revealAdded?.(n.item, false);
    }
  }

  /** Each frame: the pins on their spots (hidden with their object, behind walls like dimension lines). */
  update() {
    const cam = this.app.viewer.camera, el = this.app.viewer.renderer.domElement, root = this.app.viewer.scene;
    const v = new THREE.Vector3();
    for (const n of this.notes) {
      let inScene = false, visible = true;
      for (let p = n.item; p; p = p.parent) { if (!p.visible) visible = false; if (p === root) inScene = true; }
      if (!inScene || !visible) { n.pin.hidden = true; continue; }
      n.anchor.updateWorldMatrix(true, false);
      const w = v.copy(n.local).applyMatrix4(n.anchor.matrixWorld);
      const mode = this.app.meshEdit && settings.behindMeasure !== 'show' ? 'faint' : settings.behindMeasure || 'hide'; // mesh edit: always seen
      const open = this.board?.note === n;
      const back = mode !== 'show' && !open && this.app.measure?.behind([w.clone()]);
      const s = w.clone().project(cam);
      if (s.z > 1 || (back && mode === 'hide')) { n.pin.hidden = true; continue; }
      n.pin.hidden = false;
      n.pin.classList.toggle('grey', !!this.app.meshEdit && !(this.app.tree?.selection || []).includes(n.item)); // mesh edit: grey until selected
      n.pin.style.opacity = back ? String(FAINT) : '';
      n.pin.style.left = `${(s.x * 0.5 + 0.5) * el.clientWidth - (this.app.viewer.underL || 0)}px`;
      n.pin.style.top = `${(-s.y * 0.5 + 0.5) * el.clientHeight}px`;
    }
    this.placeBoard();
    if (this.active && (this._lt = (this._lt || 0) + 1) % 6 === 0) this.renderList(); // (texts change while typing)
  }
}
