// Phones (tight screens): the view controls (zoom in / out, fit, walk) are not a bar over the view but a dropdown under
// one button at the end of the toolbar. The bar itself (#map-ctrls) is reused: it is shown beside that button.
import { icon } from './icons.js';

/** Add the toolbar's view button on phones and show #map-ctrls as its dropdown. */
export function initViewDrop(app) {
  const tb = document.getElementById('toolbar'), mc = document.getElementById('map-ctrls'), body = document.body;
  if (!tb || !mc) return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'icon-btn view-drop';
  btn.title = 'View: zoom, fit, walk'; btn.setAttribute('aria-label', btn.title); btn.setAttribute('aria-haspopup', 'true');
  btn.innerHTML = icon('viewCtrls');
  const phone = () => body.classList.contains('phone') || body.classList.contains('phone-up');
  /** Keep the button at the toolbar's end (the bar's buttons may be rebuilt). */
  const ensure = () => { if (tb.lastElementChild !== btn) tb.appendChild(btn); };
  /** Open or close the dropdown, placed under the button (toolbar on top) or above it (toolbar at the bottom). */
  const show = (on) => {
    body.classList.toggle('view-drop-open', on);
    btn.classList.toggle('active', on); btn.setAttribute('aria-expanded', String(on));
    if (!on) { mc.style.removeProperty('top'); mc.style.removeProperty('bottom'); mc.style.removeProperty('right'); return; }
    const r = btn.getBoundingClientRect(), below = r.top < innerHeight / 2;
    mc.style.right = `${Math.max(8, innerWidth - r.right)}px`;
    if (below) { mc.style.top = `${r.bottom + 8}px`; mc.style.bottom = 'auto'; } else { mc.style.bottom = `${innerHeight - r.top + 8}px`; mc.style.top = 'auto'; }
  };
  btn.onclick = (e) => { e.stopPropagation(); show(!body.classList.contains('view-drop-open')); };
  // a press outside closes it; fit and walk close it too (zoom stays open for another press)
  document.addEventListener('pointerdown', (e) => { if (body.classList.contains('view-drop-open') && !e.target.closest('#map-ctrls, .view-drop')) show(false); }, true);
  mc.addEventListener('click', (e) => { if (e.target.closest('[data-id="fitView"], [data-id="pegman"]')) show(false); });
  const sync = () => { ensure(); if (!phone() && body.classList.contains('view-drop-open')) show(false); };
  new MutationObserver(ensure).observe(tb, { childList: true });
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', () => show(false));
  sync();
}
