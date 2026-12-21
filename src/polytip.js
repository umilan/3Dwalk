// Polyline lasso (objects and mesh points): when the pointer is on the first corner, a ring marks it and a small
// tip says a click there closes the loop.
let tip = null;

/** Show (on) or hide the closing tip at the first corner (x, y). */
export function polyTip(on, x, y) {
  if (!on) { if (tip) tip.hidden = true; return; }
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'poly-tip';
    tip.setAttribute('role', 'status');
    tip.textContent = 'Click to close the loop and select';
    document.body.appendChild(tip);
  }
  tip.hidden = false;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

/** A second click within 400 ms and 8 px of the last one: a double-click (pointerdown has no click count). */
export function isDoubleClick(g, x, y) {
  const now = performance.now(), l = g.lastClick;
  g.lastClick = { t: now, x, y };
  return !!l && now - l.t < 400 && Math.hypot(x - l.x, y - l.y) < 8;
}
