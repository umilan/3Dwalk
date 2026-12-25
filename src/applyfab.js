// A floating Apply in the 3D view: tools that end with Apply (Cut, live Boolean, the mesh adjust settings) also show it over
// the canvas, tooltip-style, so it can be hit without opening or scrolling the panel. It presses the panel's own button.

/** Watch the panel for a tool's Apply button and mirror it in the view. */
export function initApplyFab() {
  const stage = document.getElementById('stage'), panel = document.getElementById('right-panel');
  if (!stage || !panel) return;
  const pill = document.createElement('div');
  pill.id = 'apply-fab'; pill.hidden = true;
  pill.innerHTML = '<button type="button" class="btn primary"></button>';
  stage.appendChild(pill);
  const b = pill.firstChild;
  let src = null, raf = 0;
  /** The panel's Apply now (the first one, of the tool that is on). */
  const find = () => panel.querySelector('.vs-apply button.btn.primary');
  const sync = () => {
    raf = 0;
    src = find();
    pill.hidden = !src;
    if (!src) return;
    const label = [...src.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() || 'Apply';
    if (b.textContent !== label) b.textContent = label;
    b.disabled = src.disabled;
    b.title = src.title || '';
  };
  const soon = () => { if (!raf) raf = requestAnimationFrame(sync); };
  new MutationObserver(soon).observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  b.addEventListener('click', (e) => { e.stopPropagation(); if (src?.isConnected && !src.disabled) src.click(); soon(); });
  for (const t of ['pointerdown', 'pointerup']) pill.addEventListener(t, (e) => e.stopPropagation()); // (not a tap on the model)
  sync();
}
