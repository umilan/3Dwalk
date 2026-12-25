// The Mods bar: Shift · Alt · Cmd as a row of keys, turned on and off by Mods in the rail (next to Keys) or, on upright
// phones, in the bottom nav. They are the Keys ring's modifier keys (fab.js: the same state and the same presses: a tap
// latches one for the next action, a second tap locks it, a third lets go; held down, it works like a held key).
// Where it sits: a footer at the bottom of the open panel (it stays while the panel scrolls); no panel open: at the
// bottom of the view, beside the rail; upright phones: across the screen, right above the open sheet or the nav.
import { settings, setSetting, onSettingChange } from './settings.js';
import { icon } from './icons.js';

const KEYS = [['shift', '⇧', 'Shift'], ['alt', '⌥', 'Alt'], ['meta', '⌘', 'Cmd']];

export function initModBar(app) {
  if (!app.fab?.bindKeys) return;
  const bar = document.createElement('div');
  bar.id = 'mod-bar'; bar.hidden = true;
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Modifier keys');
  bar.innerHTML = KEYS.map(([id, g, label]) => `<button type="button" class="fab-seg mb-key" data-id="${id}" title="${label}: tap to turn on or off (like Caps Lock), hold to use only while held"><b>${g}</b><span>${label}</span></button>`).join('');
  document.getElementById('app').appendChild(bar);
  app.fab.bindKeys(bar);

  // the switch: in the rail (after Keys), on upright phones in the nav
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'rail-modbar';
  btn.setAttribute('aria-label', 'Mods: the Shift, Alt and Cmd keys as a bar');
  btn.title = 'Mods — Shift, Alt and Cmd as a bar';
  btn.innerHTML = `<span class="rail-ic">${icon('command')}</span><span class="rail-tx">Mods</span>`;
  btn.addEventListener('click', (e) => { e.stopPropagation(); setSetting('modBar', !settings.modBar); });

  const placeBtn = () => {
    const rail = document.getElementById('side-rail');
    if (!rail) return;
    const keys = rail.querySelector('.rail-fab');
    if (keys) { if (keys.nextSibling !== btn) keys.after(btn); } // beside Keys
    else if (btn.parentNode !== rail || rail.lastChild !== btn) rail.appendChild(btn);
    btn.classList.toggle('on', !!settings.modBar);
    btn.setAttribute('aria-pressed', String(!!settings.modBar));
  };

  const panelOpen = () => (app.rightOpen ? document.getElementById('right-panel') : app.leftOpen ? document.getElementById('left-panel') : null);
  const place = () => {
    placeBtn();
    const b = document.body.classList, rail = document.getElementById('side-rail');
    const on = !!settings.modBar && b.contains('tablet') && !!rail && getComputedStyle(rail).display !== 'none'; // (where the rail / nav is)
    if (bar.hidden !== !on) { bar.hidden = !on; requestAnimationFrame(() => app.fab.sync()); } // (the Keys button follows: above it or back)
    if (!on) return;
    const p = panelOpen(), up = b.contains('phone-up') && !b.contains('sheets') && !b.contains('land');
    if (p && !up && !p.hidden) { // the open panel's footer
      if (bar.parentNode !== p || p.lastChild !== bar) p.appendChild(bar);
      bar.className = 'in-panel';
      bar.style.cssText = '';
      return;
    }
    const app0 = document.getElementById('app');
    if (bar.parentNode !== app0) app0.appendChild(bar);
    if (up) { // upright phones: across, above the sheet (or the nav)
      const nav = document.getElementById('side-rail'), top = p && !p.hidden ? p.getBoundingClientRect().top : nav ? nav.getBoundingClientRect().top : innerHeight;
      const css = `bottom: ${Math.round(innerHeight - top)}px;`;
      if (bar.style.cssText !== css || bar.className !== 'over-sheet') { bar.className = 'over-sheet'; bar.style.cssText = css; requestAnimationFrame(() => app.fab.sync()); } // (the Keys button moves up above it)
    } else { // no panel: at the bottom of the view, beside the rail
      const rail = document.getElementById('side-rail'), rr = rail && getComputedStyle(rail).display !== 'none' ? rail.getBoundingClientRect() : null;
      // above the toolbar when it runs along the bottom (phones on their side, a bar docked low)
      const tb = document.getElementById('toolbar')?.getBoundingClientRect(), low = tb && tb.height && tb.bottom > innerHeight - 24 && tb.width > tb.height ? innerHeight - tb.top + 8 : 0;
      const css = `left: ${Math.round((rr && rr.left < 4 ? rr.right : 0) + 8)}px;${low ? ` bottom: ${Math.round(low)}px;` : ''}`;
      if (bar.style.cssText !== css || bar.className !== 'floating') { bar.className = 'floating'; bar.style.cssText = css; requestAnimationFrame(() => app.fab.sync()); }
    }
  };
  app.viewer.onUpdate(place);
  onSettingChange((k) => { if (k === 'modBar' || !k) place(); });
  place();
}
