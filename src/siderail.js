// Tablets: a navigation rail on the right edge (or the left: Settings → Phones → Panel rail) instead of the two side panels' toggles and tabs. One panel at a time
// opens beside it, on the left (sliding in):
//   (the app menu is the heading's ☰: the heading — ☰ · FreeDee · undo · redo · save · open — is a bar across the
//   top of the rail and the open panel) · Layers (layers and materials) · Object (the selection and
//   its transform) · Material (the selection's material) · Tool (the tool that is on: the other tools of its toolbar
//   menu on top, then its settings box; mesh edit's select tool) · Scene (background, lighting, effects) ·
//   Settings · Help
// Tapping the lit item again closes its panel. A pane with nothing to show says why. Tool boxes never float over the
// view on tablets: they are in Tool (CSS), which opens by itself when a tool or mesh edit starts.
import { icon } from './icons.js';
import { settings, onSettingChange } from './settings.js';

const ITEMS = [
  ['menu', 'menu', 'Menu'],
  ['tool', 'toolbox', 'Tool'],
  ['layers', 'tree', 'Layers'],
  ['design', 'gizmo', 'Object'],
  ['material', 'palette', 'Material'],
  ['scene', 'sun', 'Scene'],
  null,
  ['settings', 'settings', 'Settings'],
  ['help', 'help', 'Help'],
];
const PANES = ['design', 'material', 'tool', 'scene']; // the parts of the Design tab
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));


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
    // why a pane is empty
    this.empty = document.createElement('p');
    this.empty.className = 'muted rail-empty';
    this.empty.hidden = true;
    document.getElementById('tab-design').appendChild(this.empty);
    // Tool: the other tools of the active tool's toolbar menu (Select · Marquee · Lasso… / Distance · Annotation)
    this.tools = document.createElement('div');
    this.tools.id = 'rail-tools';
    this.tools.hidden = true;
    document.getElementById('tab-design').prepend(this.tools); // (inside the pane's scrolling body: the tiles scroll with the rest)
    // Tool, on top: the toolbar's tools as tiles (the toolbar stays too) — a tap is a tap on the toolbar's button
    this.bar = document.createElement('div');
    this.bar.id = 'rail-bar-tools'; this.bar.hidden = true;
    this.tools.before(this.bar);
    // mesh edit: Elements (Points · Edges · Faces) — under the Select tiles
    this.elems = document.createElement('div');
    this.elems.id = 'rail-elems'; this.elems.hidden = true;
    this.tools.after(this.elems);
    const barClick = (e) => {
      const b = e.target.closest('[data-bar]'), id = b?.dataset.bar, a = this.app;
      const o = b && document.querySelector(`#toolbar [data-id="${id}"]`);
      if (!o || o.disabled) return;
      // a tool with a menu (Select, Selection, Add, Measure, Boolean): its items drop down under the tile — not the toolbar's menu
      if (a.toolMenus?.[id]) { a.showToolMenu?.(id, false); this.menuPick = this.menuPick === id ? null : id; this.barSig = this.toolSig = null; this.renderTools(true); return; }
      const elem = ['selPoint', 'selEdge', 'selFace'].includes(id); // (Points · Edges · Faces: the palette stays as it is)
      if (!elem) { this.menuPick = null; this.fold(false); }
      this.barSig = this.toolSig = null;
      o.click();
      if (!a.toolMenus?.[id] && !['exitMeshEdit', 'objEdit', 'selPoint', 'selEdge', 'selFace'].includes(id)) this.fold(true); // (a final tool — Bevel, Extrude, Draw…: the palette folds to “Tools · Bevel”, its settings show)
    };
    this.bar.addEventListener('click', barClick); this.elems.addEventListener('click', barClick);
    const unfold = (e) => { if (e.target.closest('.rail-tools-title')) { e.stopPropagation(); const sec = e.currentTarget; this.fold(!sec.classList.contains('folded'), sec); } }; // (each title folds and unfolds its own tiles)
    this.bar.addEventListener('click', unfold, true); this.tools.addEventListener('click', unfold, true);
    this.tools.addEventListener('click', (e) => {
      const b = e.target.closest('[data-item]');
      if (!b || !this.toolMenu) return;
      const m = this.toolMenu;
      this.app.toolMenus[m].pick(b.dataset.item);
      this.menuPick = null; this.toolSig = null; this.renderTools(true); // (picked: the dropdown closes)
      if (m !== 'add') this.fold(true, this.bar); // (a third-level tool: Tools folds to its title — the tool's settings show below)
      if (m === 'add' && document.body.classList.contains('phone-up')) { this.menuPick = null; this.app.setRight(false); } // (upright phones: the sheet goes, the new shape shows)
    });
    document.addEventListener('click', (e) => { if (e.target.closest?.('.tool-head .rt-close')) { e.stopPropagation(); this.app.setTool(null); this.fold(false); } }, true); // (the tool's ×: back to Select)
    document.addEventListener('pointerdown', (e) => {
      if (!this.menuPick || this.tools.contains(e.target) || e.target.closest?.(`[data-bar="${this.menuPick}"]`)) return;
      this.menuPick = null; this.toolSig = this.barSig = null; this.renderTools(this.app.rightOpen && this.pane === 'tool');
    }, true);
    this.head = document.createElement('div'); // tablets: the app heading across the rail and the open panel
    this.head.id = 'rail-head';
    document.getElementById('app').appendChild(this.head);
    this.frame = 0;
    const side = () => document.body.classList.toggle('rail-right', settings.railSide !== 'left'); // (Settings → Phones → Panel rail)
    side(); onSettingChange((k) => { if (k === 'railSide' || !k) { side(); window.dispatchEvent(new Event('resize')); } });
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
    // upright phones: the panel is a sheet over the view — a tool needs the view, so the sheet closes (Tool in the nav opens it)
    // …unless the sheet is open already (a tool picked in it, e.g. Measure → Distance): it stays, with the new tool's settings
    if (pane === 'tool' && document.body.classList.contains('phone-up')) { if (!(this.app.rightOpen && this.app.rightTab === 'design')) { this.app.setLeft(false); this.app.setRight(false); } this.sync(); return; }
    if (!this.app.rightOpen || this.app.rightTab !== 'design') { this.app.setLeft(false); this.app.setRight(true, 'design'); }
    this.sync();
  }

  /** Tablets: the Layers panel's file bar (☰ · FreeDee · undo · redo · save · open) in the heading bar on top; elsewhere back in its panel. */
  placeHead() {
    const bar = document.querySelector('.file-bar');
    if (!bar) return;
    const menu = document.getElementById('app-menu'), app = document.getElementById('app'), left = document.getElementById('left-panel');
    if (this.on && bar.parentNode !== this.head) { this.head.appendChild(bar); app.appendChild(menu); } // (the menu too: it opens with every panel closed)
    else if (!this.on && bar.parentNode === this.head) { left.prepend(bar); bar.after(menu); }
  }

  /** Upright phones: the pane's first section heading is the sheet's heading (the pane's name, with the section's count and buttons). */
  sheetHeadSoon() {
    if (!this.headObs) {
      this.headObs = new MutationObserver(() => this.sheetHeadSoon());
      this.headObs.observe(document.getElementById('tab-design'), { childList: true, subtree: true });
    }
    if (this.headRaf) return;
    this.headRaf = requestAnimationFrame(() => { this.headRaf = 0; this.sheetHead(); });
  }

  /** (see sheetHeadSoon) */
  sheetHead() {
    const tab = document.getElementById('tab-design');
    const phone = this.on && document.body.classList.contains('phone-up') && tab.classList.contains('active');
    const first = phone ? [...tab.querySelectorAll('.section-title[data-fold]')].find((h) => h.getClientRects().length) : null;
    // Tool: a tool's own heading (Measure, Draw… with its ×) is the sheet's header when no tiles sit above it — one row, not two
    const isTool = !!first && (first.matches('.tool-close, .tool-slot-title, .tool-head') || !!first.querySelector('.sec-close')); // (Measure, Cut…: named by itself, in any pane)
    const barFolded = phone && this.pane === 'tool' && this.bar.classList.contains('folded');
    const toolHead = isTool && (this.pane !== 'tool' || barFolded || !this.bar.getClientRects().length);
    // folded tiles above a tool (Cut…): hidden, the tool's heading is the one header; the tool gone → the tiles again
    const under = toolHead && barFolded;
    if (under) this.barUnder = true; else if (this.barUnder) { this.barUnder = false; if (phone && this.pane === 'tool' && !isTool) this.fold(false); }
    tab.classList.toggle('bar-under-head', under);
    const want = phone && (['design', 'material', 'scene'].includes(this.pane) || toolHead) ? first : null;
    for (const h of tab.querySelectorAll('.section-title.sheet-head')) if (h !== want) h.classList.remove('sheet-head');
    if (!want) return;
    want.classList.add('sheet-head');
    const lab = want.querySelector('.sec-label');
    const name = toolHead ? [...lab.childNodes].filter((n) => n.nodeType === 3 || !n.matches?.('button, .sec-close, .sec-more, .sec-acts, .sec-count, kbd')).map((n) => n.textContent).join('').trim() // (its own name: Measure)
      : (ITEMS.find((it) => it?.[0] === this.pane) || [])[2] || '';
    if (lab && lab.dataset.title !== name) lab.dataset.title = name;
  }

  /** A newer version is out: a dot on Menu. */
  newer() { this.el.querySelector('[data-rail="menu"]').classList.add('busy', 'update'); } // (red, as the menu's Reload)

  /** The app menu, next to the rail. */
  menu() {
    const a = this.app, m = document.getElementById('app-menu');
    if (!m.hidden) { a.showAppMenu(false); return; }
    a.showAppMenu(true);
    if (m.parentNode !== document.getElementById('app')) document.getElementById('app').appendChild(m);
    const right = settings.railSide !== 'left';
    if (document.body.classList.contains('phone-up')) { m.removeAttribute('style'); return; } // (upright phones: above the nav, from the stylesheet)
    m.style.position = 'absolute'; m.style.left = right ? 'auto' : '80px'; m.style.right = right ? '80px' : 'auto'; m.style.top = 'calc(8px + var(--safe-top))';
  }

  /** The lit item and the pane classes follow the panels; a pane switch fades its content in. */
  sync() {
    const a = this.app, tab = document.getElementById('tab-design');
    const cur = a.leftOpen ? 'layers' : a.rightOpen ? (a.rightTab === 'design' ? this.pane : a.rightTab) : null;
    for (const b of this.el.querySelectorAll('[data-rail]')) b.classList.toggle('on', b.dataset.rail === cur);
    for (const p of PANES) tab.classList.toggle(`pane-${p}`, this.on && this.pane === p);
    document.body.classList.toggle('rail-open', this.on && !!cur); // (the heading spans the rail and the open panel)
    const tt = document.querySelector('#right-panel .sheet-title-tx'); // (upright phones: the sheet's heading)
    if (tt && cur && cur !== 'layers') tt.textContent = (ITEMS.find((it) => it?.[0] === cur) || [])[2] || '';
    this.sheetHeadSoon();
    this.placeHead();
    if (this.on && cur !== this.shown) {
      if (PANES.includes(cur) && PANES.includes(this.shown)) { tab.classList.remove('pane-anim'); void tab.offsetWidth; tab.classList.add('pane-anim'); }
      this.shown = cur;
      this.toolSig = null; this.frame = 0;
    }
  }

  /** Tool: the toolbar menu of the tool that is on (none in mesh edit: its select box has the same switch). */
  renderTools(showing) {
    const a = this.app;
    if (this.menuPick && (['meSelOps', 'mePick'].includes(this.menuPick) ? !a.meshEdit : !!a.meshEdit)) this.menuPick = null; // (the mode changed: its menu goes)
    this.renderBar(showing);
    let id = null;
    if (showing && this.menuPick && a.mode?.orbit && a.toolMenus?.[this.menuPick]) id = this.menuPick; // (only the menu opened from its tile: a dropdown)
    const tm = id && a.toolMenus?.[id], adj = id === 'meSelOps' ? a.vsel?.adjustPart?.()?.id : null;
    const items = tm ? tm.items().map((it) => (adj && it.id === adj ? { ...it, on: true } : it)) : []; // (Selection: the action whose settings show is lit)
    const sig = `${id}|${items.map((i) => `${i.id}${i.on ? '+' : ''}${i.off ? '-' : ''}`).join(',')}`;
    if (sig === this.toolSig) { this.placeDrop(); return; }
    this.toolSig = sig; this.toolMenu = id;
    this.tools.hidden = !tm;
    this.tools.classList.toggle('drop', !!tm);
    if (!tm) return;
    this.tools.innerHTML = `<div class="rail-tools-title">${esc(tm.title)}</div><div class="rail-tools-grid">${items.filter((it) => !it.sep).map((it) => (it.sep ? '<span class="rail-tools-sep"></span>'
      : `<button type="button" data-item="${it.id}" class="${it.on ? 'on' : ''}"${it.off ? ' disabled' : ''} title="${esc(it.title || it.label)}">${it.ic ? icon(it.ic) : ''}<span>${esc(it.label.replace(/^Polyline lasso$/, 'Polyline'))}</span></button>`)).join('')}</div>`;
    this.placeDrop();
  }

  /** The open menu's dropdown: under its tile, across the panel's width (fixed, so it floats over the tiles below). */
  placeDrop() {
    if (this.tools.hidden || !this.menuPick) return;
    const t = this.bar.querySelector(`[data-bar="${this.menuPick}"]`), g = this.bar.querySelector('.rail-tools-grid');
    if (!t || !g || this.bar.classList.contains('folded')) { this.menuPick = null; this.toolSig = null; this.tools.hidden = true; return; }
    const tr = t.getBoundingClientRect(), gr = g.getBoundingClientRect(), op = this.tools.offsetParent, o = op?.getBoundingClientRect() || { left: 0, top: 0 }; // (placed in its container: the pane's animation makes it the frame)
    const css = `top:${Math.round(tr.bottom + 6 - o.top + (op?.scrollTop || 0))}px;left:${Math.round(gr.left + 8 - o.left)}px;width:${Math.round(gr.width - 16)}px;max-height:${Math.max(120, innerHeight - tr.bottom - 24)}px`;
    if (this.tools.style.cssText !== css) this.tools.style.cssText = css;
  }

  /** The tool section's heading names the tool that is on (Bevel B) instead of “Select tool”; its own name row hides. */
  toolHead(showing) {
    const pane = document.getElementById('tab-design'), heads = pane ? [...pane.querySelectorAll('.tool-head')] : [];
    const name = showing ? pane.querySelector('.vsel-op-name') : null, opOn = document.querySelector('#toolbar :is([data-id^="op"], [data-id="simplify"]):is(.on, .active)'), html = name && opOn && !name.closest('[hidden]') ? name.innerHTML : null; // (a mesh tool is on: Bevel, Extrude…)
    pane?.classList.toggle('op-in-head', !!html);
    const adj = showing && !opOn && pane?.querySelector('#me-adjust-slot'), adjOn = !!(adj && !adj.hidden && adj.children.length);
    pane?.classList.toggle('adj-only', adjOn); // (Grow, Loop… open: Through walls is not theirs)
    // Points · Edges · Faces: at the end of the tool's options (Select tool · Bevel…); with none showing, under the tiles
    const body = showing && !adjOn ? heads.find((h) => h.getClientRects().length)?.nextElementSibling : null, home = body?.classList.contains('section-body') ? body.querySelector(':scope > #me-points-slot') || body : null; // (mesh edit: inside the points slot — the pane shows only it)
    const before = home?.querySelector('#vsel-box > .sel-mod'); // (before Through walls: what a tap selects first, then how)
    if (before) { if (before.previousElementSibling !== this.elems) before.before(this.elems); }
    else if (home) { if (this.elems.parentNode !== home || home.lastElementChild !== this.elems) home.appendChild(this.elems); }
    else if (this.elems.previousElementSibling !== this.tools) this.tools.after(this.elems);
    for (const h of heads) {
      if (h.dataset.orig == null) h.dataset.orig = h.innerHTML;
      const want = html ? `<span class="vsel-op-name">${html}</span><button type="button" class="icon-btn sm rt-close" title="Turn the tool off (back to Select)" aria-label="Turn the tool off">${icon('close')}</button>` : h.dataset.orig;
      if (h.dataset.shown !== want) { h.dataset.shown = want; h.innerHTML = want; } // (compared with what was put in: the browser writes SVG back differently)
    }
  }

  /** Fold the Tool pane's tile sections to their titles (a tool picked inside a menu) or show them again. */
  fold(v, el = null) {
    for (const x of el ? [el] : [this.bar, this.tools]) x.classList.toggle('folded', !!v); // (one section — its title tapped — or both)
    this.folded = this.bar.classList.contains('folded') || this.tools.classList.contains('folded');
  }

  /** Tool, on top: tiles for the toolbar's buttons (its menus and tools), lit like them; rebuilt only when they change. */
  renderBar(showing) {
    const bs = showing ? [...document.querySelectorAll('#toolbar > .icon-btn[data-id], #toolbar > .bar-ovf-sheet > .icon-btn[data-id]')].filter((b) => getComputedStyle(b).display !== 'none') : [];
    const sig = bs.map((b) => `${b.dataset.id}${b.classList.contains('active') || b.classList.contains('on') ? '+' : ''}${b.disabled ? '-' : ''}${b.dataset.shown || ''}`).join(',');
    if (sig + this.menuPick === this.barSig) return;
    this.barSig = sig + this.menuPick;
    this.bar.hidden = !bs.length;
    const name = (b) => (b.title || '').split(/ \(| —|:/)[0].replace(/^Polyline lasso$/, 'Polyline').replace(/^Edit mesh$/, 'Edit');
    const ELEM = ['selPoint', 'selEdge', 'selFace']; // (mesh edit: what a click selects — its own section)
    const grid = (list) => `<div class="rail-tools-grid">${list.map((b) => `<button type="button" data-bar="${b.dataset.id}" class="${b.classList.contains('active') || b.classList.contains('on') ? 'on' : ''}${this.app.toolMenus?.[b.dataset.id] ? ' has-menu' : ''}${this.menuPick === b.dataset.id ? ' menu-open' : ''}"${b.disabled ? ' disabled' : ''} title="${esc(b.title)}">${b.innerHTML.replace(/<i[^>]*class="[^"]*caret[^"]*"[^>]*><\/i>/g, '')}<span>${esc(name(b))}</span></button>`).join('')}</div>`;
    const main = bs.filter((b) => !ELEM.includes(b.dataset.id)), elems = bs.filter((b) => ELEM.includes(b.dataset.id));
    const litB0 = main.find((b) => b.classList.contains('active') || b.classList.contains('on'));
    const litB = litB0;
    if (litB?.dataset.id !== this.litBar) { this.litBar = litB?.dataset.id; if (!litB || this.app.toolMenus?.[litB.dataset.id]) this.fold(false); } // (back on a tool with a menu — Select: the tiles show)
    this.bar.innerHTML = main.length ? `<div class="rail-tools-title" role="button" tabindex="0">${icon('chevron')}Tools<span class="rt-pick">${litB ? ` · ${esc(name(litB))}` : ''}</span></div>${grid(main)}` : '';
    this.elems.hidden = !elems.length; // (Points · Edges · Faces: one compact switch — never folded)
    this.elems.innerHTML = elems.length ? `<div class="segmented small rail-elems-seg" role="radiogroup" aria-label="Select">${elems.map((b) => `<button type="button" data-bar="${b.dataset.id}" class="${b.classList.contains('active') || b.classList.contains('on') ? 'active' : ''}" title="${esc(b.title)}">${b.innerHTML.replace(/<i[^>]*class="[^"]*caret[^"]*"[^>]*><\/i>/g, '')}<span>${esc(name(b))}</span></button>`).join('')}</div>` : '';
  }

  /** Why the pane is empty ('' when it is not). */
  why() {
    const a = this.app, models = a.models.entries.length, sel = a.tree?.selection?.length || 0;
    const none = 'Nothing is open yet — open a file (Menu) or add a shape (the cube in the bottom bar).';
    if (this.pane === 'design') return models && !sel ? 'Nothing is selected — tap an object in the view or in Layers to see its size, place and shape here.' : '';
    if (this.pane === 'material') {
      if (!models) return none;
      if (!sel) return 'Nothing is selected — tap an object to see and change its material.';
      if (a.meshEdit) return ''; // (the Edit view shows instead: editlook.js)
      return document.querySelector('#design-selection .mat-head') ? '' : 'The selection has no material — notes, dimension lines and mirrors have none.';
    }
    if (this.pane === 'tool') {
      const slot = document.getElementById('tool-slot');
      const has = a.meshEdit || !this.tools.hidden || !this.bar.hidden || (slot && !slot.hidden && slot.children.length > 1);
      return has ? '' : !a.mode?.orbit ? 'Walking — the tools work in the 3D view (leave walking with the × in the bar).' : 'No tool is on — pick one in the bottom bar (Select area, Measure, Paint…) or double-tap a mesh to edit it.';
    }
    if (this.pane === 'scene') return models ? '' : `${none} The scene settings (background, lighting, effects) belong to it.`;
    return '';
  }

  /** Each frame (the panel's parts a few times a second): the Tool dot, the tool row, the empty note. */
  tick() {
    if (!this.on) { if (this.head.firstChild) this.placeHead(); return; }
    if (!this.head.firstChild) { this.placeHead(); this.sync(); }
    const a = this.app, busy = !!(a.tool || a.meshEdit) && !(a.rightOpen && a.rightTab === 'design' && this.pane === 'tool'); // (a tool is on — not said while its own pane shows)
    this.el.querySelector('[data-rail="tool"]').classList.toggle('busy', busy);
    // the Tool item shows the active tool's icon (the lit toolbar button's: Select, Lasso, Measure…; none lit: the toolbox)
    const lit = document.querySelector('#toolbar > .icon-btn[data-id].active, #toolbar > .icon-btn[data-id].on, #toolbar > .bar-ovf-sheet > .icon-btn[data-id].active, #toolbar > .bar-ovf-sheet > .icon-btn[data-id].on');
    const ic = lit?.querySelector('svg')?.outerHTML || icon('toolbox');
    if (ic !== this.toolIc) { this.toolIc = ic; this.el.querySelector('[data-rail="tool"] .rail-ic').innerHTML = ic; }
    if (this.frame++ % 8) return;
    const open = a.rightOpen && a.rightTab === 'design';
    this.renderTools(open && this.pane === 'tool');
    this.toolHead(open && this.pane === 'tool');
    const t = open ? this.why() : '';
    if (this.empty.textContent !== t) this.empty.textContent = t;
    this.empty.hidden = !t;
  }
}
