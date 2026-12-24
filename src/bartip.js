// Bar tooltips: the bottom bar's (and the walk bar's) buttons show a small dark label at once on hover — just the
// tool's name and its key (e.g. "Extrude  E"), no explanation. The button's long title becomes its aria-label
// (screen readers keep the explanation) and is taken off so the browser's slow tooltip never shows as well.
const BARS = '#toolbar, #walkbar, #map-ctrls';
const HINT = new Set(['pegman']); // these keep their explanation as a second line

/** "Extrude (E) — drag …" → { name: 'Extrude', key: 'E' }. */
export function shortTip(title) {
  let head = title.split(' — ')[0].split(' · ')[0].split(';')[0].trim();
  let key = '';
  const m = head.match(/\(([^)]*)\)\s*$/);
  if (m) {
    head = head.slice(0, m.index).trim();
    key = m[1].split(',')[0].trim().replace(/Shift\+/g, '⇧').replace(/Ctrl\+|Cmd\+/g, '⌘');
    if (/\s/.test(key) && !/^⌘|^⇧/.test(key)) key = ''; // not a key, a remark
  }
  if (!key) { // the key at the very end instead ("Fit to view — the selection, or everything (A)")
    const t = title.trim().match(/\(([^()]*)\)$/);
    const k = t && t[1].split(',')[0].trim().replace(/Shift\+/g, '⇧').replace(/Ctrl\+|Cmd\+/g, '⌘');
    if (k && k.length <= 6 && !/\s/.test(k.replace(/^[⌘⇧]+/, ''))) key = k;
  }
  return { name: head, key };
}

export function initBarTips() {
  const tip = document.createElement('div');
  tip.className = 'bar-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.appendChild(tip);
  let cur = null;
  const hide = () => { tip.hidden = true; cur = null; };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    const b = e.target.closest?.('button');
    if (b?.dataset.qtip) { // a switch's button anywhere (selswitch.js): its full name, at once
      if (b === cur) return;
      cur = b;
      tip.textContent = b.dataset.qtip;
      tip.hidden = false;
      const r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.transform = `translate(${Math.round(Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8))}px, ${Math.round(r.top - h - 6)}px)`;
      return;
    }
    if (!b || !b.closest(BARS)) { if (cur) hide(); return; }
    if (b.title) { b.dataset.tip = b.title; if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.title); b.removeAttribute('title'); }
    if (!b.dataset.tip || b === cur) return;
    // a menu open over the button: no label on top of it
    if (b.classList.contains('menu-open')) { hide(); return; }
    cur = b;
    const { name, key } = shortTip(b.dataset.tip);
    const hint = HINT.has(b.dataset.id) ? b.dataset.tip.split(' — ')[1] : '';
    tip.innerHTML = `<span>${name.replace(/</g, '&lt;')}</span>${key ? `<kbd>${key}</kbd>` : ''}${hint ? `<small>${hint.replace(/</g, '&lt;')}</small>` : ''}`;
    tip.hidden = false;
    const r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
    const bar = b.closest('#toolbar') && document.body.classList, onSide = bar && (bar.contains('bar-left') || bar.contains('bar-right'));
    const side = b.closest('#map-ctrls') || (bar && bar.contains('bar-right')); // the view controls (top right), a toolbar on the right: to their left
    if (onSide && !side) tip.style.transform = `translate(${Math.round(r.right + 8)}px, ${Math.round(r.top + r.height / 2 - h / 2)}px)`; // toolbar on the left: to its right
    else if (bar && bar.contains('bar-top')) tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(r.bottom + 8)}px)`; // on top: below
    else if (side) tip.style.transform = `translate(${Math.round(r.left - w - 8)}px, ${Math.round(r.top + r.height / 2 - h / 2)}px)`;
    else tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(r.top - h - 8)}px)`;
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('pointerout', (e) => { if (cur && !cur.contains(e.relatedTarget)) hide(); });
  // a menu opening on hover hides the label
  new MutationObserver(() => { if (cur?.classList.contains('menu-open')) hide(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
}
