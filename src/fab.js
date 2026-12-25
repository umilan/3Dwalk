// Tablets: a floating action button (FAB) — the keys a tablet has no keyboard for, on a radial menu.
// The button floats above everything and can be dragged anywhere (its place is kept in Settings). On tablets it docks
// in the rail (siderail.js) while closed: dragged onto the rail it takes that place among the items; a tap on it there
// opens the ring beside the rail, a drag takes it out to float again. A tap opens a
// ring around it; the ring's grip in the middle still drags the whole thing, a tap on the grip closes it.
//   Undo · Redo · A (the A key: fit to view; with ⌘ select all, with ⇧ isolate) · Tab · Close
//   ⇧ Shift · ⌘ Cmd · ⌥ Alt — modifier keys that combine: like Caps Lock, a tap turns one on (it stays on) and the next
//   tap turns it off; a long press (or one used while held) works like a held key while another finger taps or drags and
//   turns off when the finger lifts. While on the
//   button shows them, pointer events and keys carry them, and input.keys holds them.
import { settings, setSetting, onSettingChange } from './settings.js';
import { icon } from './icons.js';

const R_OUT = 92, R_IN = 40;            // the ring (px)
const ROUND = 5, GAP = 4;               // segments: corner rounding (a round-joined stroke of their own colour) and the gap between them (px)
const DRAG = 6;                         // px before a press on the button / grip becomes a drag
const HOLD_MS = 350;                    // ms: a modifier pressed longer is held like a key (off when released), shorter is a tap (Caps Lock)
const ELEMS = { enter: { text: 'Enter' }, point: { icon: 'selPoint', text: 'Points' }, edge: { icon: 'selEdge', text: 'Edges' }, face: { icon: 'selFace', text: 'Faces' } };
const MODS = { shift: { key: 'Shift', code: 'ShiftLeft', glyph: '⇧', label: 'Shift' },
  meta: { key: 'Meta', code: 'MetaLeft', glyph: '⌘', label: 'Cmd' },
  alt: { key: 'Alt', code: 'AltLeft', glyph: '⌥', label: 'Alt' } };
// clockwise from the top (as in the sketch: keys on the left half, modifiers on the right)
const ITEMS = [
  { id: 'tab', text: 'Tab', glyph: '⇥', title: 'Tab key (next object / in mesh edit: the tool switch)' },
  { id: 'shift', mod: 'shift' },
  { id: 'meta', mod: 'meta' },
  { id: 'alt', mod: 'alt' },
  { id: 'elem', icon: 'selPoint', text: 'Points', title: 'Object mode: the Enter key (edit the selected mesh) · mesh edit: what a tap selects — tap to switch Points → Edges → Faces' },
  { id: 'redo', icon: 'redo', text: 'Redo', title: 'Redo (⇧⌘Z)' },
  { id: 'undo', icon: 'undo', text: 'Undo', title: 'Undo (⌘Z)' },
  { id: 'keyA', text: 'A', sub: 'Fit', big: true, title: 'The A key: fit to view · with ⌘: select all · with ⇧: isolate' },
];

/** Whether the FAB belongs on this screen: touch tablets (phones have their own bars), and the setting is on. */
const wanted = () => settings.fab !== false && document.body.classList.contains('touch')
  && !document.body.classList.contains('sheets') && !document.body.classList.contains('land');

export function initFab(app) {
  const root = document.createElement('div');
  root.id = 'fab';
  root.innerHTML = `<svg class="fab-ring" viewBox="${-R_OUT - 2} ${-R_OUT - 2} ${2 * R_OUT + 4} ${2 * R_OUT + 4}" aria-hidden="true"></svg>
    <div class="fab-labels"></div>
    <button type="button" class="fab-btn" aria-label="Actions (drag to move)" title="Actions — drag to move"><span class="fab-grip">${icon('keyboard')}</span><span class="fab-x">${icon('close')}</span><span class="fab-mods"></span></button>`;
  document.body.appendChild(root);
  const svg = root.querySelector('.fab-ring'), labels = root.querySelector('.fab-labels'), btn = root.querySelector('.fab-btn');
  const state = { shift: 0, meta: 0, alt: 0 }; // 0 off · 1 latched (one action) · 2 locked
  let open = false, lastTap = 0, openBefore = false; // (a double-tap on the button: reset its place)
  let dragging = false; // (the button follows a finger: show() leaves its place alone)
  let hideT = 0; // (closing into the rail: the ring shrinks first, then the button hides)
  const extra = []; // other holders of the modifier keys (the Mods bar, modbar.js): the same keys, the same state

  // ---- docked in the tablet rail ----
  const slot = document.createElement('button');
  slot.type = 'button'; slot.className = 'rail-fab'; slot.setAttribute('aria-label', 'Keys (tap: open · drag: take out of the rail)');
  slot.innerHTML = `<span class="rail-ic">${icon('keyboard')}</span><span class="rail-tx">Keys</span><i class="rail-mods"></i>`;
  const rail = () => (document.body.classList.contains('tablet') ? document.getElementById('side-rail') : null);
  // phones keep their own choice (by default it floats in the view's bottom-left corner); tablets dock it in the rail
  const DOCK = () => (document.body.classList.contains('phone') ? 'fabDockPhone' : 'fabDock');
  const docked = () => !!rail() && settings[DOCK()] != null;
  const keyOf = (el) => (el ? el.dataset.rail || (el.classList.contains('rail-gap') ? 'gap' : '') : '');
  const items = (r) => [...r.children].filter((c) => c !== slot);
  /** The slot into the rail, before the item with this key ('' = last). */
  const putSlot = (r, before) => { let ref = items(r).find((c) => keyOf(c) === before) || null;
    while (ref && ['menu', 'tool'].includes(ref.dataset.rail)) ref = ref.nextElementSibling === slot ? slot.nextElementSibling : ref.nextElementSibling; // (the ☰ and Tool stay on top)
    if (slot.parentNode !== r || slot.nextSibling !== ref) r.insertBefore(slot, ref); };
  /** Where a drop at height y goes: before the first item whose middle is below it. */
  const dropKey = (r, y) => keyOf(items(r).find((c) => { const b = c.getBoundingClientRect(); return y < b.top + b.height / 2; }));
  const overRail = (x, y) => { const r = rail(); if (!r) return null; const b = r.getBoundingClientRect(); return x >= b.left - 16 && x <= b.right + 16 && y >= b.top && y <= b.bottom ? r : null; };
  /** While dragging: follow the finger; over the rail, the slot shows where it would dock. */
  const dragAt = (x, y) => {
    place({ x, y });
    const r = overRail(x, y);
    root.classList.toggle('to-dock', !!r);
    if (r) { putSlot(r, dropKey(r, y)); slot.hidden = false; slot.classList.add('drop'); } else { slot.hidden = true; slot.classList.remove('drop'); }
  };
  /** The drag ends: docked in the rail at that place, or floating there. */
  const dropAt = (x, y, fromDock = false) => {
    const r = overRail(x, y);
    dragging = false; root.classList.remove('to-dock', 'dragging'); slot.classList.remove('drop');
    if (r) { open = false; setSetting(DOCK(), dropKey(r, y)); } else {
      setSetting(DOCK(), null);
      if (fromDock) open = true; // taken out of the rail: the ring opens where it is dropped
      setSetting('fabPos', { x: +(x / window.innerWidth).toFixed(4), y: +(y / window.innerHeight).toFixed(4) });
    }
    show();
  };

  // ---- the ring ----
  const n = ITEMS.length, step = 2 * Math.PI / n;
  const pt = (r, a) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  ITEMS.forEach((it, i) => {
    // the path sits ROUND inside the segment on every side; its stroke (ROUND wide each way, round joins) fills it back out
    const ro = R_OUT - ROUND, ri = R_IN + ROUND, off = (r) => (GAP / 2 + ROUND) / r;
    const o0 = (i - 0.5) * step + off(ro), o1 = (i + 0.5) * step - off(ro), i0 = (i - 0.5) * step + off(ri), i1 = (i + 0.5) * step - off(ri);
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M ${pt(ro, o0)} A ${ro} ${ro} 0 0 1 ${pt(ro, o1)} L ${pt(ri, i1)} A ${ri} ${ri} 0 0 0 ${pt(ri, i0)} Z`);
    p.dataset.id = it.id; p.classList.add('fab-seg'); if (it.mod) p.classList.add('fab-mod');
    svg.appendChild(p);
    const m = it.mod && MODS[it.mod], a = i * step, rm = (R_OUT + R_IN) / 2;
    const l = document.createElement('span');
    l.className = 'fab-label' + (it.big ? ' big' : ''); l.dataset.id = it.id;
    l.style.left = `${R_OUT + 2 + rm * Math.sin(a)}px`; l.style.top = `${R_OUT + 2 - rm * Math.cos(a)}px`;
    l.innerHTML = m ? `<b>${m.glyph}</b><small>${m.label}</small>`
      : it.icon ? `${icon(it.icon)}${it.text ? `<small>${it.text}</small>` : ''}`
        : it.glyph ? `<b>${it.glyph}</b><small>${it.text}</small>` : `<b>${it.text}</b>${it.sub ? `<small>${it.sub}</small>` : ''}`;
    p.innerHTML = `<title>${m ? `${m.label}: tap to turn on or off (like Caps Lock), hold to use only while held` : it.title}</title>`;
    labels.appendChild(l);
  });

  // ---- place ----
  const pos = () => {
    const w = window.innerWidth, h = window.innerHeight, m = open ? R_OUT + 4 : 32;
    if (docked() && slot.isConnected && !slot.hidden) { // open from the rail: the ring beside it, level with the slot
      const rb = rail().getBoundingClientRect(), sb = slot.getBoundingClientRect();
      return { x: settings.railSide === 'left' ? rb.right + R_OUT + 8 : rb.left - R_OUT - 8, y: Math.min(h - R_OUT - 8, Math.max(R_OUT + 8, sb.top + sb.height / 2)) };
    }
    let p = settings.fabPos;
    if (!p && document.body.classList.contains('phone')) { // phones, not moved yet: the view's bottom-left corner (above the nav bar and an open sheet)
      const vp = document.getElementById('viewport')?.getBoundingClientRect() || { left: 0, bottom: h };
      const nav = rail(), nb = nav && document.body.classList.contains('phone-up') ? nav.getBoundingClientRect().top : h;
      const mb = document.getElementById('mod-bar'), mbt = mb && !mb.hidden && !mb.classList.contains('in-panel') ? mb.getBoundingClientRect().top : h; // (above the Mods bar too)
      const bottom = Math.min(vp.bottom, nb, mbt), at = { x: vp.left + 16 + 24, y: bottom - 16 - 24 };
      if (open) { at.x = Math.max(at.x, vp.left + R_OUT + 8); at.y = Math.min(at.y, bottom - R_OUT - 8); }
      return at;
    }
    if (!p) { // not moved yet: the view's top-left corner, like the corner buttons (it follows the left panel)
      const st = document.getElementById('stage')?.getBoundingClientRect() || { left: 0, top: 0 };
      const at = { x: st.left + 16 + 24, y: st.top + 16 + 24 };
      if (open) { at.x = Math.max(at.x, st.left + R_OUT + 8); at.y = Math.max(at.y, st.top + R_OUT + 8); }
      return at;
    }
    return { x: Math.min(w - m, Math.max(m, p.x * w)), y: Math.min(h - m, Math.max(m, p.y * h)) };
  };
  const place = (at = pos()) => { root.style.left = `${at.x}px`; root.style.top = `${at.y}px`; };
  const show = () => {
    const dk = wanted() && docked();
    if (!dragging) { if (dk) { putSlot(rail(), settings[DOCK()]); slot.hidden = false; } else if (slot.parentNode) slot.remove(); }
    slot.classList.toggle('on', open && dk);
    // the ring grows open and shrinks closed (CSS transitions): shown from the rail, the button comes first and the
    // ring opens a frame later; closed into the rail, the ring and button shrink before the button hides
    const hide = !wanted() || (dk && !open && !dragging);
    if (!hide) {
      clearTimeout(hideT); hideT = 0; root.classList.remove('leaving');
      if (root.hidden) { root.hidden = false; root.classList.remove('open'); void root.offsetWidth; }
    } else if (!root.hidden && !hideT) {
      if (wanted() && root.classList.contains('open')) {
        root.classList.add('leaving');
        hideT = setTimeout(() => { hideT = 0; root.classList.remove('leaving'); if (!open && !dragging && docked()) root.hidden = true; else show(); }, 200);
      } else root.hidden = true;
    }
    root.classList.toggle('open', open);
    for (const k of Object.keys(MODS)) {
      for (const el of [root, ...extra].flatMap((x) => [...x.querySelectorAll(`[data-id="${k}"]`)])) { el.classList.toggle('on', state[k] > 0); el.classList.toggle('locked', state[k] === 2); }
    }
    slot.querySelector('.rail-mods').textContent = root.querySelector('.fab-mods').textContent = Object.keys(MODS).filter((k) => state[k]).map((k) => MODS[k].glyph).join('');
    root.classList.toggle('has-mods', Object.values(state).some(Boolean));
    // Points / Edges / Faces: the current kind (in mesh edit), its icon spins once at each switch
    // (in object mode the segment is the Enter key: edit the selected mesh)
    const t = app.meshEdit ? app.vsel?.selType || 'point' : 'enter', ET = ELEMS[t];
    const el = labels.querySelector('[data-id="elem"]');
    if (el && el.dataset.t !== t) { el.dataset.t = t; el.innerHTML = t === 'enter' ? '<b>⏎</b><small>Enter</small>' : `<span class="fab-turn" style="transform: rotate(${elemTurn}deg)">${icon(ET.icon)}</span><small>${ET.text}</small>`; }
    if (!dragging) place();
  };
  let elemTurn = 0;

  // ---- keys ----
  const flags = () => ({ shiftKey: !!state.shift, metaKey: !!state.meta, ctrlKey: !!state.meta, altKey: !!state.alt });
  const keyEvent = (type, key, code) => document.body.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true, ...flags() }));
  const setMod = (k, v) => {
    const was = !!state[k];
    state[k] = v; // (first: the key event carries the new state — metaKey on ⌘'s keydown)
    if (was !== !!v) keyEvent(v ? 'keydown' : 'keyup', MODS[k].key, MODS[k].code); // (input.keys, ⌘ deep select, snapping… follow)
    if (v) app.input.keys.add(MODS[k].code); else app.input.keys.delete(MODS[k].code);
  };
  /** The latched (not locked) modifiers end after one action. */
  const used = () => {
    if (held) { held.used = true; return; } // a key held down on the ring: it stays until the finger lifts
    let ch = false; for (const k of Object.keys(MODS)) if (state[k] === 1) { setMod(k, 0); ch = true; } if (ch) show();
  };
  let held = null; // a modifier segment pressed and held: { k, id, was, used }
  const press = (key, code) => { keyEvent('keydown', key, code); keyEvent('keyup', key, code); used(); };
  const act = (id) => {
    if (MODS[id]) {
      setMod(id, state[id] ? 0 : 2); // like Caps Lock: on ↔ off
    } else if (id === 'undo') app.undoDelete();
    else if (id === 'redo') app.redo();
    else if (id === 'keyA') press('a', 'KeyA');
    else if (id === 'tab') press('Tab', 'Tab');
    else if (id === 'elem') {
      if (!app.meshEdit) press('Enter', 'Enter'); // object mode: the Enter key (edit the selected mesh)
      else {
        const cur = app.vsel.selType || 'point', next = { point: 'edge', edge: 'face', face: 'point' }[cur];
        elemTurn += 360; // a full turn: it ends upright on the new kind
        app.vsel.setSelType(next);
        const t = labels.querySelector('[data-id="elem"] .fab-turn');
        if (t) t.style.transform = `rotate(${elemTurn}deg)`; // (turns, then shows the new kind)
        setTimeout(show, 180);
      }
    }
    show();
  };

  // ---- dragging the button / the grip, taps ----
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY, at: pos() };
    let moved = false;
    try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < DRAG) return;
      moved = true; dragging = true; root.classList.add('dragging');
      dragAt(start.at.x + dx, start.at.y + dy);
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      btn.removeEventListener('pointermove', move); btn.removeEventListener('pointerup', up); btn.removeEventListener('pointercancel', up);
      root.classList.remove('dragging');
      if (moved) dropAt(parseFloat(root.style.left), parseFloat(root.style.top)); else if (ev.type === 'pointerup') {
        const now = performance.now();
        if (now - lastTap < 350) { // a double-tap: back to its first place (the view's top-left corner), as it was
          lastTap = 0; open = openBefore; setSetting('fabPos', null); if (rail()) setSetting(DOCK(), DOCK() === 'fabDock' ? 'menu' : null);
          show(); app.toast(docked() ? 'Keyboard button back in the rail' : 'Keyboard button back in its corner', '', 1200); return;
        }
        lastTap = now; openBefore = open;
        open = !open; show();
      }
    };
    btn.addEventListener('pointermove', move); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up);
  });
  // the slot in the rail: a tap opens the ring beside it, a drag takes the button out (window listeners: the slot moves)
  slot.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX, sy = e.clientY; let moved = false;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG) return;
      if (!moved) { moved = true; open = false; dragging = true; root.classList.remove('open'); root.classList.add('dragging'); root.hidden = false; }
      dragAt(ev.clientX, ev.clientY);
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
      if (moved) dropAt(ev.clientX, ev.clientY, true);
      else if (ev.type === 'pointerup') {
        if (document.body.classList.contains('phone-up')) { // upright phones: no room beside the nav bar — a tap takes it out of the nav and opens it above
          const sb = slot.getBoundingClientRect(), nb = rail().getBoundingClientRect();
          const x = Math.min(window.innerWidth - R_OUT - 8, Math.max(R_OUT + 8, sb.left + sb.width / 2)), y = nb.top - R_OUT - 16;
          setSetting(DOCK(), null);
          setSetting('fabPos', { x: +(x / window.innerWidth).toFixed(4), y: +(y / window.innerHeight).toFixed(4) });
          open = true; show(); return;
        }
        open = !open; show();
      }
    };
    window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
  });
  slot.addEventListener('click', (e) => e.stopPropagation());
  let downAt = 0, touchAt = 0;
  svg.addEventListener('pointerdown', (e) => segDown(e));
  // a second finger while another drags (a gizmo handle…): iPad Safari can leave out that finger's pointerdown — its
  // touchstart always reaches the ring, so it presses the key then (and its touchend lets it go)
  svg.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (performance.now() - downAt < 80) return; // (the pointerdown came: done)
    for (const t of e.changedTouches) {
      const el = document.elementFromPoint(t.clientX, t.clientY) || e.target;
      segDown({ target: el, pointerId: `t${t.identifier}`, preventDefault() {}, stopPropagation() {} }, true);
    }
  }, { passive: false });
  svg.addEventListener('touchend', (e) => { for (const t of e.changedTouches) release({ pointerId: `t${t.identifier}` }); });
  // and if even that never comes (iPad Safari can send a second finger's events to the element the first finger is on):
  // every touch event of the window lists all fingers — a new one on a key presses it, and it lets go once it's gone
  const seen = new Set(), seg0 = (t) => { const el = document.elementFromPoint(t.clientX, t.clientY); return el && (root.contains(el) || extra.some((x) => x.contains(el))) ? el.closest('.fab-seg') : null; };
  const scan = (e) => {
    if ((root.hidden || !root.classList.contains('open')) && !extra.some((x) => !x.hidden && x.isConnected)) { seen.clear(); return; }
    const now = new Set();
    for (const t of e.touches) {
      now.add(t.identifier);
      if (seen.has(t.identifier)) continue;
      seen.add(t.identifier);
      const sg = seg0(t);
      if (sg && !(held && held.id === `t${t.identifier}`) && performance.now() - downAt > 80) {
        segDown({ target: sg, pointerId: `t${t.identifier}`, preventDefault() {}, stopPropagation() {} }, true);
        downAt = performance.now(); // (its own pointerdown / touchstart, if they come after all: already done)
      }
    }
    for (const id of [...seen]) if (!now.has(id)) { seen.delete(id); release({ pointerId: `t${id}` }); }
  };
  for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(t, scan, { capture: true, passive: true });
  svg.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) release({ pointerId: `t${t.identifier}` }); });
  /** A press on the ring: a key (undo, Fit…) does its thing; a modifier is held while the finger stays, a tap cycles it. */
  function segDown(e, fromTouch = false) {
    if (!fromTouch && performance.now() - touchAt < 120) { // (the touch fallback already pressed it: this finger's own pointerdown, late)
      e.preventDefault(); e.stopPropagation(); if (held && String(held.id).startsWith('t')) { held.tid = held.id; held.id = e.pointerId; } return;
    }
    if (fromTouch) touchAt = performance.now();
    if (!fromTouch) downAt = performance.now();
    const seg = e.target.closest?.('.fab-seg');
    e.preventDefault(); e.stopPropagation();
    if (!seg) return;
    const id = seg.dataset.id;
    seg.classList.add('pressed'); setTimeout(() => seg.classList.remove('pressed'), 140); navigator.vibrate?.(6);
    if (!MODS[id]) { act(id); return; }
    // a modifier: held down like a key while the finger stays (another finger works the view); a tap cycles it
    held = { k: id, id: e.pointerId, was: state[id], used: false, t0: performance.now() };
    if (!state[id]) { setMod(id, 2); show(); } // (on while pressed; a tap keeps it on)
  }
  const release = (e) => {
    if (!held || (e.pointerId !== held.id && e.pointerId !== held.tid)) return;
    const h = held; held = null;
    if (h.used || performance.now() - h.t0 > HOLD_MS) setMod(h.k, 0); // a long press (or used while held): off as the finger lifts
    else setMod(h.k, h.was ? 0 : 2); // a tap: like Caps Lock, on ↔ off
    show();
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  for (const t of ['click', 'dblclick', 'pointerup']) root.addEventListener(t, (e) => e.stopPropagation());

  // ---- the modifiers on everything else ----
  const inFab = (e) => e.target instanceof Node && (root.contains(e.target) || slot.contains(e.target) || extra.some((x) => x.contains(e.target)));
  const patch = (e) => {
    if (inFab(e) || !Object.values(state).some(Boolean)) return;
    if (state.shift) Object.defineProperty(e, 'shiftKey', { value: true });
    if (state.meta) { Object.defineProperty(e, 'metaKey', { value: true }); Object.defineProperty(e, 'ctrlKey', { value: true }); }
    if (state.alt) Object.defineProperty(e, 'altKey', { value: true });
  };
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'click', 'dblclick', 'mousedown', 'mouseup']) window.addEventListener(t, patch, true);
  // one action done: a press away from the FAB that ends (after its click has been handled)
  window.addEventListener('pointerup', (e) => { if (!inFab(e)) setTimeout(used, 0); }, true); // (capture: the gizmo stops its pointerup; the timeout lets the click be handled first)

  const mo = new MutationObserver(show);
  mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', show);
  // phones: the view grows and shrinks with a sheet — the button in its corner follows (not once it was moved)
  { const vp = document.getElementById('viewport');
    if (vp && window.ResizeObserver) new ResizeObserver(() => { if (!dragging && !settings.fabPos && !docked() && document.body.classList.contains('phone')) place(); }).observe(vp); }
  onSettingChange((k) => { if (k === 'fab' || !k) show(); });
  /** Another element with the modifier keys (buttons with class fab-seg and data-id shift / meta / alt): pressed like the ring's. */
  const bindKeys = (el) => {
    extra.push(el);
    el.addEventListener('pointerdown', (e) => segDown(e));
    el.addEventListener('touchstart', (e) => {
      if (performance.now() - downAt < 80) return;
      for (const t of e.changedTouches) {
        const at = document.elementFromPoint(t.clientX, t.clientY) || e.target;
        if (at.closest?.('.fab-seg')) { e.preventDefault(); segDown({ target: at, pointerId: `t${t.identifier}`, preventDefault() {}, stopPropagation() {} }, true); }
      }
    }, { passive: false });
    el.addEventListener('touchend', (e) => { for (const t of e.changedTouches) release({ pointerId: `t${t.identifier}` }); });
    for (const t of ['click', 'dblclick', 'pointerup']) el.addEventListener(t, (e) => e.stopPropagation());
    show();
  };
  /** Let go of every modifier that is on (a tap away from everything); true if one was. Not one held down by a finger. */
  const clear = () => { let ch = false; for (const k of Object.keys(MODS)) if (state[k] && held?.k !== k) { setMod(k, 0); ch = true; } if (ch) show(); return ch; };
  app.fab = { open: (v = true) => { open = v; show(); }, act, state, sync: () => show(), bindKeys, slot, clear };
  show();
}
