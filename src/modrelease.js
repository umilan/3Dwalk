// On-screen modifier keys (Mods bar, the ⌘ button) latched like Caps Lock let go by themselves when their job is done:
// when a tool button is tapped (toolbar, its … sheet, a tool menu, the rail's Tools tiles — even the tool already on),
// when another tool is picked (keys too — mesh edit's tools as well) and when a drag in the view ends (the
// tool's task: a bevel, a move, a marquee…). A key held down with a finger stays until it is let go.
import { settings } from './settings.js';

/** Release latched mods on a tool change and at the end of a drag in the view. */
export function initModRelease(app) {
  const sig = () => `${app.tool || ''}|${app.meshEdit ? settings.meshOp || '' : ''}`;
  let last = sig();
  app.viewer.onUpdate(() => { const s = sig(); if (s !== last) { last = s; app.fab?.clear?.(); } });
  const TOOL_BTN = '#toolbar button, #rail-tools button, [id$="-menu"] button, [id$="-menu"] [role=menuitem]';
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.(TOOL_BTN);
    if (!b || b.classList.contains('bar-ovf-btn') || b.classList.contains('bar-grip') || /^(shift|alt|meta)$/.test(b.dataset.id || '') || b.closest('.rail-modbar, #fab')) return;
    setTimeout(() => app.fab?.clear?.(), 0); // (after the button's own handler has read the mods: ⇧ + a tool still works once)
  });
  const el = app.viewer.renderer.domElement;
  let down = null;
  el.addEventListener('pointerdown', (e) => { down = e.isPrimary ? { x: e.clientX, y: e.clientY, moved: false } : null; });
  addEventListener('pointermove', (e) => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) down.moved = true; });
  addEventListener('pointerup', () => {
    if (down?.moved) setTimeout(() => app.fab?.clear?.(), 0); // (after the tool's own pointerup has read the mods)
    down = null;
  });
}
