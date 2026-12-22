// Tool settings live in the right panel: while a tool with a settings box is on (Simplify, Paint, the object
// Select shapes) and the right panel shows Design, its box sits in Design under the tool's name — right under the
// selection's Transform when something is selected (Transform always comes first), else at the top;
// with the panel closed (or on another tab) it floats over the view as before. Mesh edit's points box docks
// itself (vertsel.dock) in the panel's Tools section.
const BOXES = [['simplify-box', 'Simplify'], ['paint-box', 'Paint'], ['osel-box', 'Select']];

export class ToolDock {
  constructor(app) {
    this.app = app;
    this.slot = document.createElement('div');
    this.slot.id = 'tool-slot';
    this.slot.hidden = true;
    this.slot.innerHTML = '<div class="section-title tool-slot-title"></div>';
    document.getElementById('tab-design').prepend(this.slot);
    this.homes = new Map();
    for (const [id] of BOXES) { const b = document.getElementById(id); if (b) this.homes.set(b, { parent: b.parentNode, next: b.nextSibling }); }
    app.viewer.onUpdate(() => this.update());
  }

  /** Before the Selection section is rebuilt: the slot back to the top, so it survives. */
  undock() { const t = document.getElementById('tab-design'); if (this.slot.parentNode !== t) t.prepend(this.slot); }

  /** Each frame: the box that is on moves into the panel (or back over the view). */
  update() {
    const anchor = document.getElementById('tool-slot-anchor'), home = anchor || document.getElementById('tab-design');
    if (anchor ? this.slot.parentNode !== anchor : this.slot.parentNode !== home) { if (anchor) anchor.appendChild(this.slot); else home.prepend(this.slot); }
    const a = this.app, panel = a.rightOpen && a.rightTab === 'design';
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
    const t = this.slot.firstChild;
    if (shown && t.textContent !== shown) t.textContent = shown;
  }
}
