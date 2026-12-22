// Bar tooltips: the bottom bar's (and the walk bar's) buttons show a small dark label at once on hover — just the
// tool's name and its key (e.g. "Extrude  E"), no explanation. The button's long title becomes its aria-label
// (screen readers keep the explanation) and is taken off so the browser's slow tooltip never shows as well.
const BARS = '#toolbar, #walkbar';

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
    if (!b || !b.closest(BARS)) { if (cur) hide(); return; }
    if (b.title) { b.dataset.tip = b.title; if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.title); b.removeAttribute('title'); }
    if (!b.dataset.tip || b === cur) return;
    // a menu open over the button: no label on top of it
    if (b.classList.contains('menu-open')) { hide(); return; }
    cur = b;
    const { name, key } = shortTip(b.dataset.tip);
    tip.innerHTML = `<span>${name.replace(/</g, '&lt;')}</span>${key ? `<kbd>${key}</kbd>` : ''}`;
    tip.hidden = false;
    const r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(r.top - h - 8)}px)`;
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('pointerout', (e) => { if (cur && !cur.contains(e.relatedTarget)) hide(); });
  // a menu opening on hover hides the label
  new MutationObserver(() => { if (cur?.classList.contains('menu-open')) hide(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
}
