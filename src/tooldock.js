// Tool settings live in the right panel: while a tool with a settings box is on (Simplify, Paint, the object
// Select shapes) and the right panel shows Design, its box sits at the top of Design under the tool's name;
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

  /** Each frame: the box that is on moves into the panel (or back over the view). */
  update() {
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
