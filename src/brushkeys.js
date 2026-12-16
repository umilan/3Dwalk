// Keys shared by the brushes (Paint, Simplify): [ / ] change the brush size, holding Alt arms the picker
// (Paint: colour or clone source · Simplify: spacing) — like Photoshop.
import { settings, setSetting } from './settings.js';

const typing = (e) => e.target.closest?.('input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable="true"]');

/** tool: { active, alt, render(), updateRing() } · sizeKey: its size setting · [min, max]: the slider's range. */
export function bindBrushKeys(tool, sizeKey, min, max, { alt = true } = {}) {
  const setAlt = (on) => {
    on = !!on && tool.active && alt;
    if (tool.alt === on) return;
    tool.alt = on;
    document.body.classList.toggle('brush-alt', on);
    if (tool.active) { tool.render(); tool.updateRing(); }
  };
  window.addEventListener('keydown', (e) => {
    if (!tool.active) return;
    if (e.key === 'Alt') { if (alt) { e.preventDefault(); setAlt(true); } return; } // (also keeps Windows from focusing the menu bar)
    if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && !typing(e) && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const s = +settings[sizeKey], dir = e.code === 'BracketRight' ? 1 : -1;
      // ~15% a press, at least 1 px: fine control on small brushes, quick on large ones
      const n = Math.max(min, Math.min(max, Math.round(dir > 0 ? Math.max(s + 1, s * 1.15) : Math.min(s - 1, s / 1.15))));
      if (n === s) return;
      setSetting(sizeKey, n);
      tool.render(); tool.updateRing();
    }
  });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') setAlt(false); });
  window.addEventListener('blur', () => setAlt(false));
  // a press tells whether Alt is still down (its keyup may have gone to another window)
  window.addEventListener('pointermove', (e) => { if (alt && tool.alt !== (e.altKey && tool.active)) setAlt(e.altKey); }, true);
  return setAlt;
}
