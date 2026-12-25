// Tool settings live in the right panel: while a tool with a settings box is on (Simplify, Paint, the object
// Select shapes) and the right panel shows Design, its box sits in Design under the tool's name — right under the
// selection's Transform when something is selected (Transform always comes first), else at the top;
// with the panel closed (or on another tab) it floats over the view as before. Mesh edit's points box docks
// itself (vertsel.dock) in the panel's Tools section.
// Paint, Measure and Annotation show alone: the Design tab holds only their box while they are on (ONLY).
import { icon } from './icons.js';

const BOXES = [['simplify-box', 'Simplify'], ['paint-box', 'Paint'], ['measure-box', 'Measure'], ['annotate-box', 'Annotation'], ['osel-box', 'Select']];
const ONLY = new Set(['paint-box', 'measure-box', 'annotate-box']);

export class ToolDock {
  constructor(app) {
    this.app = app;
    this.slot = document.createElement('div');
    this.slot.id = 'tool-slot';
    this.slot.hidden = true;
    this.slot.innerHTML = `<div class="section-title tool-slot-title"><span class="tool-slot-name"></span><button type="button" class="icon-btn tool-slot-close" title="Close the tool (Esc)" aria-label="Close the tool">${icon('close')}</button></div>`;
    // × : what the box's Done did (its own close button, hidden while docked)
    this.closeBtn = this.slot.querySelector('.tool-slot-close');
    this.closeBtn.addEventListener('click', (e) => {
      e.stopPropagation(); // (not a fold of the heading)
      for (const b of this.slot.querySelectorAll('.tool-box.docked, .docked')) { const c = b.querySelector('[data-m="close"], [data-p="close"], [data-p="done"]'); if (c) { c.click(); return; } }
    });
    document.getElementById('tab-design').prepend(this.slot);
    this.homes = new Map();
    for (const [id] of BOXES) { const b = document.getElementById(id); if (b) this.homes.set(b, { parent: b.parentNode, next: b.nextSibling }); }
    app.viewer.onUpdate(() => this.update());
  }

  /** Before the Selection section is rebuilt: the slot back to the top, so it survives. */
  undock() { const t = document.getElementById('tab-design'); if (this.slot.parentNode !== t) t.prepend(this.slot); }

  /** Each frame: the box that is on moves into the panel (or back over the view). */
  update() {
    const a = this.app, panel = a.rightOpen && a.rightTab === 'design', tab = document.getElementById('tab-design');
    const only = panel && BOXES.some(([id]) => ONLY.has(id) && document.getElementById(id) && !document.getElementById(id).hidden);
    const anchor = only ? null : document.getElementById('tool-slot-anchor'), home = anchor || tab;
    if (anchor ? this.slot.parentNode !== anchor : this.slot.parentNode !== home || home.firstChild !== this.slot) { if (anchor) anchor.appendChild(this.slot); else home.prepend(this.slot); }
    tab.classList.toggle('tool-only', only); // (the rest of Design is hidden: CSS)
    let shown = null;
    for (const [id, name] of BOXES) {
      const b = document.getElementById(id);
      if (!b) continue;
      const want = panel && !b.hidden;
      if (want && !shown) shown = name;
      if (want && b.parentNode !== this.slot) { this.slot.appendChild(b); b.classList.add('docked'); document.documentElement.style.setProperty('--toolbox-h', '0px'); }
      else if (!want && b.parentNode === this.slot) { const h = this.homes.get(b); h.parent.insertBefore(b, h.next); b.classList.remove('docked'); }
    }
    this.slot.hidden = !shown;
    const head = this.slot.firstChild;
    if (this.closeBtn.parentNode !== head || head.lastChild !== this.closeBtn) head.appendChild(this.closeBtn); // (the fold wraps the name: the × stays last, at the right)
    const t = this.slot.querySelector('.tool-slot-name');
    if (shown && t.textContent !== shown) t.textContent = shown;
  }
}
