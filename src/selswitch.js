// Small choices as switches: any <select> in the app with 2–4 options (no groups) is shown as a segmented switch
// instead — icons where every option has a clear one (Lighting: sun, lamp, moon, white), words otherwise
// (Units mm · cm · m, Show · Faint · Hide…). The select stays in the page, hidden, and gets the change event, so
// the code that reads it works as before. Each button tells its full name at once on hover (bartip.js, data-qtip).
import { icon } from './icons.js';

const ICONS = { day: 'sun', studio: 'lamp', night: 'moon', white: 'square' }; // option value → icon
const SHORT = { mm: 'mm', cm: 'cm', m: 'm' };

function convert(sel) {
  if (sel.dataset.switched || sel.multiple || sel.querySelector('optgroup') || sel.closest('[data-keep-select]')) return;
  const opts = [...sel.options];
  if (opts.length < 2 || opts.length > 4) return;
  sel.dataset.switched = '1';
  const useIcons = opts.every((o) => ICONS[o.value]);
  const sw = document.createElement('div');
  sw.className = `segmented sel-switch${useIcons ? ' icons' : ''}`;
  sw.setAttribute('role', 'radiogroup');
  const label = sel.id && document.querySelector(`label[for="${sel.id}"]`);
  sw.setAttribute('aria-label', sel.getAttribute('aria-label') || label?.textContent.trim() || 'Choice');
  const words = (o) => SHORT[o.value] || o.text.replace(/\s*\(.*\)\s*$/, '');
  sw.innerHTML = opts.map((o) => `<button type="button" role="radio" data-v="${o.value.replace(/"/g, '&quot;')}" data-qtip="${o.text.replace(/"/g, '&quot;')}" aria-label="${o.text.replace(/"/g, '&quot;')}">${useIcons ? icon(ICONS[o.value]) : words(o).replace(/</g, '&lt;')}</button>`).join('');
  const sync = () => { for (const b of sw.children) { const on = b.dataset.v === sel.value; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); } };
  sw.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.dataset.v === sel.value) return;
    sel.value = b.dataset.v;
    sync();
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  sel.addEventListener('change', sync);
  sel.hidden = true;
  sel.after(sw);
  sync();
}

/** Turn every small select into a switch, now and whenever one appears. */
export function initSelectSwitches() {
  const scan = (root) => { if (root.querySelectorAll) for (const s of root.querySelectorAll('select')) convert(s); };
  scan(document);
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.tagName === 'SELECT') convert(n); else scan(n); } })
    .observe(document.body, { childList: true, subtree: true });
}
