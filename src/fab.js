// Tablets: a floating action button (FAB) — the keys a tablet has no keyboard for, on a radial menu.
// The button floats above everything and can be dragged anywhere (its place is kept in Settings). A tap opens a
// ring around it; the ring's grip in the middle still drags the whole thing, a tap on the grip closes it.
//   Undo · Redo · A (the A key: fit to view; with ⌘ select all, with ⇧ isolate) · Tab · Close
//   ⇧ Shift · ⌘ Cmd · ⌥ Alt — modifier keys that combine: a tap latches one for the next action (a tap or drag in
//   the view, a click in a panel, or A / Tab here), a second tap locks it (a quick double-tap), a third turns it off;
//   pressed and held, one works like a held key while another finger taps or drags (released with the finger). While latched the
//   button shows them, pointer events and keys carry them, and input.keys holds them.
import { settings, setSetting, onSettingChange } from './settings.js';
import { icon } from './icons.js';

const R_OUT = 92, R_IN = 40;            // the ring (px)
const ROUND = 5, GAP = 4;               // segments: corner rounding (a round-joined stroke of their own colour) and the gap between them (px)
const DRAG = 6;                         // px before a press on the button / grip becomes a drag
const ELEMS = { point: { icon: 'selPoint', text: 'Points' }, edge: { icon: 'selEdge', text: 'Edges' }, face: { icon: 'selFace', text: 'Faces' } };
const MODS = { shift: { key: 'Shift', code: 'ShiftLeft', glyph: '⇧', label: 'Shift' },
  meta: { key: 'Meta', code: 'MetaLeft', glyph: '⌘', label: 'Cmd' },
  alt: { key: 'Alt', code: 'AltLeft', glyph: '⌥', label: 'Alt' } };
// clockwise from the top (as in the sketch: keys on the left half, modifiers on the right)
const ITEMS = [
  { id: 'tab', text: 'Tab', glyph: '⇥', title: 'Tab key (next object / in mesh edit: the tool switch)' },
  { id: 'shift', mod: 'shift' },
  { id: 'meta', mod: 'meta' },
  { id: 'alt', mod: 'alt' },
  { id: 'elem', icon: 'selPoint', text: 'Points', title: 'Mesh edit: what a tap selects — tap to switch Points → Edges → Faces' },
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
    p.innerHTML = `<title>${m ? `${m.label}: tap for the next action, tap again to lock, a third time to release` : it.title}</title>`;
    labels.appendChild(l);
  });

  // ---- place ----
  const pos = () => {
    const w = window.innerWidth, h = window.innerHeight, m = open ? R_OUT + 4 : 32;
    let p = settings.fabPos;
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
    root.hidden = !wanted();
    root.classList.toggle('open', open);
    for (const k of Object.keys(MODS)) {
      for (const el of root.querySelectorAll(`[data-id="${k}"]`)) { el.classList.toggle('on', state[k] > 0); el.classList.toggle('locked', state[k] === 2); }
    }
    root.querySelector('.fab-mods').textContent = Object.keys(MODS).filter((k) => state[k]).map((k) => MODS[k].glyph).join('');
    root.classList.toggle('has-mods', Object.values(state).some(Boolean));
    // Points / Edges / Faces: the current kind (in mesh edit), its icon spins once at each switch
    const t = app.meshEdit ? app.vsel?.selType || 'point' : 'point', ET = ELEMS[t];
    const el = labels.querySelector('[data-id="elem"]'), seg = svg.querySelector('[data-id="elem"]');
    if (el && el.dataset.t !== t) { el.dataset.t = t; el.innerHTML = `<span class="fab-turn" style="transform: rotate(${elemTurn}deg)">${icon(ET.icon)}</span><small>${ET.text}</small>`; }
    el?.classList.toggle('off', !app.meshEdit); seg?.classList.toggle('off', !app.meshEdit);
    place();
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
      setMod(id, (state[id] + 1) % 3); // off → latched (one action) → locked → off
    } else if (id === 'undo') app.undoDelete();
    else if (id === 'redo') app.redo();
    else if (id === 'keyA') press('a', 'KeyA');
    else if (id === 'tab') press('Tab', 'Tab');
    else if (id === 'elem') {
      if (!app.meshEdit) app.toast('Points / Edges / Faces: in mesh edit (double-tap a mesh)', '', 1600);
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
      moved = true; root.classList.add('dragging');
      place({ x: start.at.x + dx, y: start.at.y + dy });
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      btn.removeEventListener('pointermove', move); btn.removeEventListener('pointerup', up); btn.removeEventListener('pointercancel', up);
      root.classList.remove('dragging');
      if (moved) {
        const cx = parseFloat(root.style.left), cy = parseFloat(root.style.top);
        setSetting('fabPos', { x: +(cx / window.innerWidth).toFixed(4), y: +(cy / window.innerHeight).toFixed(4) });
        show();
      } else if (ev.type === 'pointerup') {
        const now = performance.now();
        if (now - lastTap < 350) { // a double-tap: back to its first place (the view's top-left corner), as it was
          lastTap = 0; open = openBefore; setSetting('fabPos', null); show(); app.toast('Keyboard button back in its corner', '', 1200); return;
        }
        lastTap = now; openBefore = open;
        open = !open; show();
      }
    };
    btn.addEventListener('pointermove', move); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up);
  });
  svg.addEventListener('pointerdown', (e) => {
    const seg = e.target.closest?.('.fab-seg');
    e.preventDefault(); e.stopPropagation();
    if (!seg) return;
    const id = seg.dataset.id;
    seg.classList.add('pressed'); setTimeout(() => seg.classList.remove('pressed'), 140); navigator.vibrate?.(6);
    if (!MODS[id]) { act(id); return; }
    // a modifier: held down like a key while the finger stays (another finger works the view); a tap cycles it
    held = { k: id, id: e.pointerId, was: state[id], used: false };
    if (!state[id]) { setMod(id, 1); show(); }
  });
  const release = (e) => {
    if (!held || e.pointerId !== held.id) return;
    const h = held; held = null;
    if (h.used) setMod(h.k, h.was === 2 ? 2 : 0); // used while held: back as it was (a locked key stays locked)
    else setMod(h.k, [1, 2, 0][h.was]); // a tap: off → latched (next action) → locked → off
    show();
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  for (const t of ['click', 'dblclick', 'pointerup']) root.addEventListener(t, (e) => e.stopPropagation());

  // ---- the modifiers on everything else ----
  const inFab = (e) => e.target instanceof Node && root.contains(e.target);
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
  onSettingChange((k) => { if (k === 'fab' || !k) show(); });
  app.fab = { open: (v = true) => { open = v; show(); }, act, state, sync: () => show() };
  show();
}
