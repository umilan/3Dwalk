// Inline colour picker (lives in the panel, no system popup): saturation/brightness area, hue slider,
// eyedropper (where the browser has one), swatch and hex field. Double-click the swatch to reset.
import { icon } from './icons.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}

/**
 * Build a picker inside `root`. opts: { value, def, label, onInput(hex) while dragging/typing, onChange(hex) when done }.
 * Returns { set(hex) }.
 */
export function colorPicker(root, { value = '#ffffff', def = null, label = 'Colour', onInput = () => {}, onChange = () => {} } = {}) {
  root.classList.add('cpick');
  root.innerHTML = `
    <div class="cp-sv" tabindex="0" role="slider" aria-label="${label}: saturation and brightness"><div class="cp-sv-white"></div><div class="cp-sv-black"></div><div class="cp-thumb"></div></div>
    <div class="cp-row">
      <div class="cp-hue" tabindex="0" role="slider" aria-label="${label}: hue" aria-valuemin="0" aria-valuemax="360"><div class="cp-thumb"></div></div>
    </div>
    <div class="cp-row"><label class="cp-hex-label" title="${def ? 'Double-click to reset' : ''}">Hex</label><input class="cp-hex" type="text" spellcheck="false" maxlength="7" aria-label="${label} hex value">${window.EyeDropper ? `<button type="button" class="icon-btn sm cp-drop" title="Pick a colour from the screen">${icon('eyedropper')}</button>` : ''}</div>`;
  // (no swatch of its own: the field that opened the picker shows the colour)
  const sv = root.querySelector('.cp-sv'), svThumb = sv.querySelector('.cp-thumb');
  const hue = root.querySelector('.cp-hue'), hueThumb = hue.querySelector('.cp-thumb');
  const sw = root.querySelector('.cp-hex-label'), hex = root.querySelector('.cp-hex');
  let [h, s, v] = rgbToHsv(...(hexToRgb(value) || [255, 255, 255]));
  let last = null;

  const current = () => rgbToHex(...hsvToRgb(h, s, v));
  const paint = (typing = false) => {
    const c = current();
    sv.style.background = `hsl(${h} 100% 50%)`;
    svThumb.style.left = `${s * 100}%`; svThumb.style.top = `${(1 - v) * 100}%`; svThumb.style.background = c;
    hueThumb.style.left = `${(h / 360) * 100}%`; hueThumb.style.background = `hsl(${h} 100% 50%)`;
    hue.setAttribute('aria-valuenow', Math.round(h));
    if (!typing) hex.value = c;
  };
  // throttle live updates to one per frame
  let raf = 0;
  const emit = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const c = current(); if (c !== last) { last = c; onInput(c); } }); };
  const done = () => { cancelAnimationFrame(raf); raf = 0; const c = current(); if (c !== last) { last = c; onInput(c); } onChange(c); };

  const drag = (el, move) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); el.focus();
      el.setPointerCapture(e.pointerId);
      const at = (ev) => { const r = el.getBoundingClientRect(); move(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)); paint(); emit(); };
      at(e);
      const mv = (ev) => at(ev);
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); done(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  };
  drag(sv, (x, y) => { s = x; v = 1 - y; });
  drag(hue, (x) => { h = Math.min(359.9, x * 360); });

  // arrow keys nudge (Shift: bigger steps)
  const keys = (el, fn) => el.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    fn(d[0] * (e.shiftKey ? 10 : 1), d[1] * (e.shiftKey ? 10 : 1));
    paint(); done();
  });
  keys(sv, (dx, dy) => { s = clamp(s + dx / 100, 0, 1); v = clamp(v - dy / 100, 0, 1); });
  keys(hue, (dx) => { h = clamp(h + dx, 0, 359.9); });

  const setHex = (c, notify) => {
    const rgb = hexToRgb(c);
    if (!rgb) return false;
    const [nh, ns, nv] = rgbToHsv(...rgb);
    if (ns > 0 && nv > 0) h = nh; // keep the hue for greys and black
    s = ns; v = nv;
    return true;
  };
  hex.addEventListener('input', () => { if (/^#?[0-9a-f]{6}$/i.test(hex.value.trim()) && setHex(hex.value)) { paint(true); emit(); } });
  hex.addEventListener('change', () => { if (setHex(hex.value)) done(); paint(); });
  hex.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') hex.blur(); });
  if (def) sw.addEventListener('dblclick', () => { setHex(def); paint(); done(); });
  root.querySelector('.cp-drop')?.addEventListener('click', async () => {
    try { const r = await new window.EyeDropper().open(); if (setHex(r.sRGBHex)) { paint(); done(); } } catch { /* cancelled */ }
  });

  last = current();
  paint();
  return { set(c) { if (setHex(c)) { last = current(); paint(); } } };
}
