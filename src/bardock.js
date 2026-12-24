// The toolbar docks on any edge of the view: bottom (the desktop's default), top, left or right (tablets' default).
// Drag it by its grip (the dots at its start): it follows the pointer, the edge it would dock on lights up, and
// letting go docks it there (kept in Settings → barSide). Menus and tooltips of a bar on a side open beside it.
// Phones keep their own layout.
import { settings, setSetting, onSettingChange } from './settings.js';
import { icon } from './icons.js';

const SIDES = ['bottom', 'top', 'left', 'right'];
const DRAG = 6; // px before a press on the grip becomes a drag

/** The edge the toolbar is on now. */
export function barSide() {
  const b = document.body.classList;
  if (b.contains('sheets') || b.contains('land')) return 'bottom'; // (phones: their own places)
  if (b.contains('phone-up')) return 'top'; // (upright phones: the nav bar has the bottom)
  return SIDES.includes(settings.barSide) ? settings.barSide : b.contains('phone-up') ? 'top' : b.contains('tablet') && !b.contains('phone') ? 'right' : 'bottom'; // (phones on their side: too low for an upright bar)
}

/** Place a bar menu (or tooltip-like box) beside its button when the bar is on a side; false: not on a side. */
export function placeBeside(menu, r) {
  const side = barSide();
  if (side !== 'left' && side !== 'right') return false;
  const st = document.getElementById('stage').getBoundingClientRect(), w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.top = `${Math.max(8, Math.min(st.height - h - 8, r.top - st.top))}px`; menu.style.bottom = '';
  menu.style.left = `${side === 'left' ? r.right - st.left + 8 : r.left - st.left - w - 8}px`;
  return true;
}

export function initBarDock() {
  const tb = document.getElementById('toolbar'), stage = document.getElementById('stage');
  const grip = document.createElement('button');
  grip.type = 'button'; grip.className = 'icon-btn bar-grip'; grip.setAttribute('aria-label', 'Move the toolbar (drag it to an edge)');
  grip.dataset.tip = 'Drag to dock on another edge'; grip.innerHTML = icon('grip');
  const hint = document.createElement('div');
  hint.id = 'bar-drop'; hint.hidden = true;
  stage.appendChild(hint);
  const ensure = () => { if (tb.firstChild !== grip) tb.prepend(grip); }; // (the bar's buttons may be rebuilt)
  const sizes = () => { const r = tb.getBoundingClientRect(); document.documentElement.style.setProperty('--bar-w', `${Math.round(r.width)}px`); };
  const apply = () => { const s = barSide(); for (const x of SIDES) document.body.classList.toggle(`bar-${x}`, s === x); ensure(); sizes(); };
  new MutationObserver(ensure).observe(tb, { childList: true });
  new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ['class'] }); // (tablet / phone classes)
  new ResizeObserver(sizes).observe(tb);
  // a toolbar on the right sits below the view controls (top right corner), centred in the height left
  const mc = document.getElementById('map-ctrls');
  const ctrls = () => { const b = mc && !mc.hidden ? Math.round(mc.getBoundingClientRect().bottom - stage.getBoundingClientRect().top) : 0; document.documentElement.style.setProperty('--mc-b', `${Math.max(0, b)}px`); };
  if (mc) { new ResizeObserver(ctrls).observe(mc); window.addEventListener('resize', ctrls); ctrls(); }

  /** The edge nearest to the pointer. */
  const nearest = (x, y) => {
    const s = stage.getBoundingClientRect();
    const d = { left: (x - s.left) / s.width, right: (s.right - x) / s.width, top: (y - s.top) / s.height, bottom: (s.bottom - y) / s.height };
    return Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a), 'bottom');
  };
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const r0 = tb.getBoundingClientRect(), s0 = stage.getBoundingClientRect(), dx = e.clientX - r0.left, dy = e.clientY - r0.top;
    let moved = false, side = barSide();
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG) return;
      moved = true;
      document.body.classList.add('bar-dragging');
      Object.assign(tb.style, { left: `${ev.clientX - dx - s0.left}px`, top: `${ev.clientY - dy - s0.top}px`, right: 'auto', bottom: 'auto', transform: 'none' });
      side = nearest(ev.clientX, ev.clientY);
      hint.hidden = false; hint.dataset.side = side;
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
      document.body.classList.remove('bar-dragging');
      for (const k of ['left', 'top', 'right', 'bottom', 'transform']) tb.style[k] = '';
      hint.hidden = true;
      if (moved && ev.type === 'pointerup') setSetting('barSide', side);
      apply();
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('click', (e) => e.stopPropagation());
  onSettingChange((k) => { if (k === 'barSide' || !k) apply(); });
  apply();
  return { apply };
}
