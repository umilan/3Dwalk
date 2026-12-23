// Slider fields (Settings, Scene, Walk, Material → Adjust): a slider with an editable number field beside it, and
// its unit shown with the row's label (like "Position cm"). Typing a number and pressing Enter (or leaving the field)
// moves the slider — its own listeners then do the rest, exactly as a drag would; ↑ / ↓ step it (Shift: ×10).

/** The markup: the slider, its number field (id-num) and the unit (moved to the label by initSliderFields). */
export function sliderFieldHtml(id, { min, max, step, value, def, unit = '', attrs = '' }) {
  const v = +(+value).toFixed(6);
  return `<span class="slider-field" data-unit="${unit}">
      <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-default="${def}" ${attrs}>
      <input id="${id}-num" class="sf-num" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="${v}" data-default="${def}" aria-label="Value${unit ? ` (${unit})` : ''}"></span>`;
}

/** Wire every slider field in the page, now and later: typed values, ↑ / ↓, and the unit beside the label. */
export function initSliderFields(root = document.body) {
  const apply = (n) => {
    const r = document.getElementById(n.id.slice(0, -4));
    if (!r) return;
    const v = parseFloat(String(n.value).replace(',', '.').replace('−', '-'));
    if (!Number.isFinite(v)) { n.value = r.value; return; }
    r.value = String(Math.min(+r.max, Math.max(+r.min, v)));
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
    n.value = r.value; // (kept within the slider's range)
  };
  root.addEventListener('change', (e) => { if (e.target.classList?.contains('sf-num')) apply(e.target); });
  root.addEventListener('keydown', (e) => {
    const n = e.target;
    if (!n.classList?.contains('sf-num')) return;
    if (e.key === 'Enter') { e.preventDefault(); apply(n); n.select(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const r = document.getElementById(n.id.slice(0, -4));
      const st = +r.step || 1, cur = parseFloat(String(n.value).replace(',', '.')) || +r.value;
      const d = st * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1), dec = Math.max(0, -Math.floor(Math.log10(st) + 1e-9));
      n.value = (+(cur + d).toFixed(dec)).toString();
      apply(n);
    } else if (e.key === 'Escape') { const r = document.getElementById(n.id.slice(0, -4)); if (r) n.value = r.value; n.blur(); }
  });
  // the unit next to the row's label
  const units = () => {
    for (const f of root.querySelectorAll('.slider-field[data-unit]:not([data-unit-done])')) {
      f.dataset.unitDone = '1';
      const u = f.dataset.unit, r = f.querySelector('input[type=range]');
      const lab = r && root.querySelector(`label[for="${r.id}"]`);
      if (u && lab && !lab.querySelector('.xf-unit')) lab.insertAdjacentHTML('beforeend', ` <span class="xf-unit">${u}</span>`);
    }
  };
  new MutationObserver(units).observe(root, { childList: true, subtree: true });
  units();
}
