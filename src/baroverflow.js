// The toolbar stays one row: when its buttons do not fit (a narrow view, mesh edit's many tools), the last ones move
// into a sheet that a "…" button at the bar's end opens. The sheet lives inside #toolbar, so the buttons keep
// working as before (their menus, lit states, the rail's Tools tiles). Only a bar along the top or bottom on
// desktops and tablets — phones and side bars have their own layouts.
import { icon } from './icons.js';

/** Keep the toolbar to one row with a "…" sheet for what does not fit. */
export function initBarOverflow(app) {
  const tb = document.getElementById('toolbar');
  if (!tb) return;
  const more = document.createElement('button');
  more.type = 'button'; more.className = 'icon-btn bar-ovf-btn'; more.dataset.ovf = '1';
  more.title = 'More tools'; more.setAttribute('aria-label', 'More tools'); more.setAttribute('aria-expanded', 'false');
  more.innerHTML = icon('more') || '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  const sheet = document.createElement('div');
  sheet.className = 'bar-ovf-sheet'; sheet.hidden = true;
  let moved = []; // [element, the node it came before]
  let busy = false, sig = '';
  const open = (v) => { sheet.hidden = !v; more.classList.toggle('active', v); more.setAttribute('aria-expanded', String(v)); };
  more.addEventListener('click', (e) => { e.stopPropagation(); open(sheet.hidden); });
  sheet.addEventListener('click', (e) => { if (e.target.closest('.icon-btn, .bar-btn')) setTimeout(() => open(false), 0); }); // (a tool picked: the sheet closes; its own menu, if any, stays)
  document.addEventListener('pointerdown', (e) => { if (!sheet.hidden && !sheet.contains(e.target) && e.target !== more && !more.contains(e.target)) open(false); }, true);

  const shown = (el) => el.isConnected && getComputedStyle(el).display !== 'none' && el.offsetWidth > 0;
  const flow = () => [...tb.children].filter((el) => el !== sheet && shown(el));
  const wrapped = () => { const f = flow(); if (f.length < 2) return false; const t0 = f[0].offsetTop; return f.some((el) => Math.abs(el.offsetTop - t0) > 8); };
  const restore = () => { for (const [el, before] of moved.reverse()) tb.insertBefore(el, before?.parentNode === tb ? before : more.parentNode === tb ? more : null); moved = []; };
  const fit = () => {
    busy = true;
    try {
      open(false);
      restore();
      const b = document.body.classList, horizontal = !b.contains('sheets') && !b.contains('land') && !b.contains('bar-left') && !b.contains('bar-right');
      if (!horizontal || !wrapped()) { more.remove(); sheet.remove(); return; }
      tb.appendChild(more); tb.appendChild(sheet);
      for (let guard = 0; wrapped() && guard < 60; guard++) {
        const f = flow().filter((el) => el !== more && !el.classList.contains('bar-grip') && el.dataset.id !== 'exitMeshEdit');
        const last = f[f.length - 1];
        if (!last) break;
        moved.push([last, last.nextSibling]);
        sheet.prepend(last);
      }
      // (a separator left at the bar's end or the sheet's start: into the sheet / hidden there by CSS)
      for (let f = flow(), l = f[f.length - 2]; l && l.classList.contains('sep'); f = flow(), l = f[f.length - 2]) { moved.push([l, l.nextSibling]); sheet.prepend(l); }
    } finally { busy = false; }
  };
  const check = () => {
    if (busy) return;
    const b = document.body.className, ids = [...tb.querySelectorAll('[data-id]')].map((el) => (getComputedStyle(el).display === 'none' ? '' : el.dataset.id)).join();
    const s = `${innerWidth}|${b}|${ids}`;
    if (s === sig) return;
    sig = s; fit();
  };
  let n = 0;
  app.viewer.onUpdate?.(() => { if (n++ % 10 === 0) check(); });
  addEventListener('resize', () => { sig = ''; check(); });
}
