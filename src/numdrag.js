// Number fields are also invisible sliders: press on one and drag — right or up raises the value, left or down
// lowers it (Shift ×10, Alt ×0.1); a press without a drag puts the caret in as usual. Works for every
// <input type="number"> and the text fields that hold a number with a unit (class "num" or inputmode="decimal", e.g. "12 cm").
// Each move sends "input" (the app updates live, one ⌘Z for the whole drag where the field merges its steps) and
// the release sends "change".
const DRAG_PX = 3;

/** The field's value as { n, unit } (a leading number and whatever follows it), or null. */
function read(inp) {
  const m = String(inp.value).trim().replace(',', '.').match(/^(-?\d*\.?\d+(?:e-?\d+)?)\s*(.*)$/i);
  return m ? { n: +m[1], unit: m[2] } : (inp.value === '' ? { n: 0, unit: '' } : null);
}

/** How much one pixel moves the value: the field's step, else about 1 % of it (at least 0.01). */
function stepOf(inp, n, unit) {
  const d = parseFloat(inp.dataset.dragStep);
  if (Number.isFinite(d) && d > 0) return d;
  const u = { mm: 1, cm: 0.1, m: 0.005, '°': 1, '%': 1, px: 1 }[unit.trim()];
  if (u) return u;
  const s = parseFloat(inp.step);
  if (Number.isFinite(s) && s > 0) return s;
  return Math.max(0.01, Math.abs(n) * 0.01);
}

export function initNumberDrag() {
  let st = null;
  document.addEventListener('pointerdown', (e) => {
    const inp = e.target.closest?.('input[type="number"], input.num, input[inputmode="decimal"]'); // (every number field)
    if (!inp || inp.disabled || inp.readOnly || e.button !== 0 || document.activeElement === inp) return; // editing: a normal caret
    const v = read(inp);
    if (!v) return;
    st = { inp, id: e.pointerId, x: e.clientX, y: e.clientY, v0: v.n, unit: v.unit, step: stepOf(inp, v.n, v.unit), on: false };
    e.preventDefault(); // no caret yet: a drag, or a click (then focus)
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x, dy = st.y - e.clientY;
    if (!st.on) {
      if (Math.hypot(dx, dy) < DRAG_PX) return;
      st.on = true;
      // the Transform fields scrub through their axis letter (it moves the layer live, one ⌘Z)
      const ax = st.inp.closest('.xf-field')?.querySelector('.xf-ax[data-k], .xf-ax[data-pa]'); // (and a shape's sizes)
      if (ax) { const s = st; st = null; ax.dispatchEvent(new PointerEvent('pointerdown', { pointerId: s.id, clientX: s.x, clientY: s.y, button: 0, buttons: 1, bubbles: true, cancelable: true, pointerType: e.pointerType, isPrimary: true })); return; }
      document.body.classList.add('num-dragging');
      try { st.inp.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    const k = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const dec = Math.max(0, -Math.floor(Math.log10(st.step * k)) + 0);
    let n = st.v0 + (dx + dy) * st.step * k;
    const deg = st.unit.trim() === '°' || st.inp.dataset.k === 'rot' || st.inp.dataset.tx === 'rot' || st.inp.dataset.deg != null;
    if (deg && e.shiftKey) n = Math.round((st.v0 + (dx + dy)) / 15) * 15; // an angle with Shift: whole 15° steps
    const min = parseFloat(st.inp.min), max = parseFloat(st.inp.max);
    if (Number.isFinite(min)) n = Math.max(min, n);
    if (Number.isFinite(max)) n = Math.min(max, n);
    const txt = `${+n.toFixed(Math.min(6, dec))}`;
    st.inp.value = st.unit ? `${txt} ${st.unit}` : txt;
    st.inp.dispatchEvent(new Event('input', { bubbles: true }));
  }, true);
  const end = (e) => {
    if (!st || e.pointerId !== st.id) return;
    const s = st; st = null;
    document.body.classList.remove('num-dragging');
    if (s.on) { s.inp.dispatchEvent(new Event('change', { bubbles: true })); e.preventDefault(); }
    else if (e.type === 'pointerup') { s.inp.focus(); s.inp.select?.(); }
  };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
}
