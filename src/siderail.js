// Tablets: a navigation rail on the left edge instead of the two side panels' toggles and tabs. One panel at a time
// opens beside it, on the left:
//   Menu (the app menu) · Layers (layers and materials) · Design (the selection) · Tool (the tool that is on: its
//   settings box, mesh edit's select tool) · Scene (background, lighting, effects) · Settings · Help
// Tapping the lit item again closes its panel. Tool boxes never float over the view on tablets: they are in Tool
// (CSS), which opens by itself when a tool or mesh edit starts.
import { icon } from './icons.js';

const ITEMS = [
  ['menu', 'menu', 'Menu'],
  ['layers', 'tree', 'Layers'],
  ['design', 'sliders', 'Design'],
  ['tool', 'toolbox', 'Tool'],
  ['scene', 'sun', 'Scene'],
  null,
  ['settings', 'settings', 'Settings'],
  ['help', 'help', 'Help'],
];
const PANES = ['design', 'tool', 'scene'];

export class SideRail {
  constructor(app) {
    this.app = app;
    this.pane = 'design'; // which part of the Design tab the right panel shows on tablets
    const nav = this.el = document.createElement('nav');
    nav.id = 'side-rail';
    nav.setAttribute('aria-label', 'Panels');
    nav.innerHTML = ITEMS.map((it) => (it ? `<button type="button" data-rail="${it[0]}" aria-label="${it[2]}"><span class="rail-ic">${icon(it[1])}</span><span class="rail-tx">${it[2]}</span><i class="rail-dot"></i></button>` : '<span class="rail-gap"></span>')).join('');
    document.getElementById('app').prepend(nav);
    nav.addEventListener('click', (e) => { const b = e.target.closest('[data-rail]'); if (b) this.pick(b.dataset.rail); });
    this.empty = document.createElement('p');
    this.empty.className = 'muted rail-empty';
    this.empty.textContent = 'No tool is on — pick one in the bottom bar (Select area, Measure, Paint…) or double-tap a mesh to edit it.';
    document.getElementById('tab-design').appendChild(this.empty);
    app.viewer.onUpdate(() => this.tick());
  }

  get on() { return document.body.classList.contains('tablet'); }

  /** A rail item tapped: open its panel, or close it when it is the one showing. */
  pick(id) {
    const a = this.app;
    if (id === 'menu') { this.menu(); return; }
    if (id === 'layers') { if (a.leftOpen) a.setLeft(false); else { a.setRight(false); a.setLeft(true); } return; }
    const tab = PANES.includes(id) ? 'design' : id;
    if (a.rightOpen && a.rightTab === tab && (tab !== 'design' || this.pane === id)) { a.setRight(false); return; }
    if (PANES.includes(id)) this.pane = id;
    a.setLeft(false);
    a.setRight(true, tab);
    this.sync();
  }

  /** Show a pane of Design (tablets only): 'tool' when a tool or mesh edit starts. */
  show(pane) {
    if (!this.on) return;
    this.pane = pane;
    if (!this.app.rightOpen || this.app.rightTab !== 'design') { this.app.setLeft(false); this.app.setRight(true, 'design'); }
    this.sync();
  }

  /** The app menu, next to the rail. */
  menu() {
    const a = this.app, m = document.getElementById('app-menu');
    if (!m.hidden) { a.showAppMenu(false); return; }
    a.showAppMenu(true);
    if (m.parentNode !== document.getElementById('app')) document.getElementById('app').appendChild(m);
    m.style.position = 'absolute'; m.style.left = '80px'; m.style.top = 'calc(8px + var(--safe-top))'; m.style.right = 'auto';
  }

  /** The lit item and the pane classes follow the panels. */
  sync() {
    const a = this.app, tab = document.getElementById('tab-design');
    const cur = a.leftOpen ? 'layers' : a.rightOpen ? (a.rightTab === 'design' ? this.pane : a.rightTab) : null;
    for (const b of this.el.querySelectorAll('[data-rail]')) b.classList.toggle('on', b.dataset.rail === cur);
    for (const p of PANES) tab.classList.toggle(`pane-${p}`, this.on && this.pane === p);
  }

  /** Each frame (cheap): the Tool item's dot while a tool is on, and the empty note in Tool. */
  tick() {
    if (!this.on) return;
    const a = this.app, busy = !!(a.tool || a.meshEdit);
    this.el.querySelector('[data-rail="tool"]').classList.toggle('busy', busy);
    const slot = document.getElementById('tool-slot');
    const has = busy || (slot && !slot.hidden && slot.children.length > 1);
    this.empty.hidden = !(this.pane === 'tool' && !has);
  }
}
