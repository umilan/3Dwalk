// Save as… (☰ menu, ⌘S, the header's save button): a small panel that asks what to save — the whole scene in one
// file, or one model — and in which standard format (GLB, glTF, USDZ, OBJ, STL, PLY). There is no FreeDee project
// format: a file is always one other apps open. The app's settings and the autosaved session stay in the browser.
import { settings, setSetting } from './settings.js';
import { SAVE_FORMATS, planSave } from './exporter.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Open the panel; Save runs app.saveRun(scope, ext) straight from the click (the browser's Save dialog needs that). */
export function showSavePanel(app, anchor = null) {
  const es = app.models.entries;
  if (!es.length) { app.toast('Nothing to save — open a model or add a shape first', '', 1500); return; }
  closeSavePanel();
  const model = (app.tree.selected && app.models.entryOf(app.tree.selected)) || es[0];
  const many = es.length > 1;
  let scope = many ? (settings.saveScope === 'model' ? 'model' : 'scene') : 'model';
  const srcExt = () => planSave(model).ext;
  let ext = SAVE_FORMATS.some((f) => f[0] === settings.saveFormat) ? settings.saveFormat : scope === 'model' ? srcExt() : 'glb';
  const el = document.createElement('div');
  el.id = 'save-pop';
  el.className = 'menu save-pop';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Save as');
  const draw = () => {
    el.innerHTML = `<div class="sp-title">Save as</div>
      ${many ? `<div class="segmented sp-scope" role="radiogroup" aria-label="What to save">
        <button role="radio" data-scope="scene" aria-checked="${scope === 'scene'}" class="${scope === 'scene' ? 'active' : ''}" title="Every visible model where it stands, in one file (metres)">Whole scene (${es.length})</button>
        <button role="radio" data-scope="model" aria-checked="${scope === 'model'}" class="${scope === 'model' ? 'active' : ''}" title="Only this model, in its own units and axes">${esc(model.name)}</button></div>` : ''}
      <div class="sp-formats" role="radiogroup" aria-label="Format">${SAVE_FORMATS.map(([x, l, t]) => `<button role="radio" data-ext="${x}" aria-checked="${x === ext}" class="${x === ext ? 'on' : ''}">
          <span class="sp-dot"></span><span class="sp-name">${l}</span><span class="sp-desc">${t}</span></button>`).join('')}</div>
      <div class="sp-foot"><span class="muted">Settings and the autosave stay in this browser</span>
        <button class="btn small" data-sp="cancel">Cancel</button><button class="btn small primary" data-sp="save">Save…</button></div>`;
    for (const b of el.querySelectorAll('[data-scope]')) b.onclick = () => { scope = b.dataset.scope; setSetting('saveScope', scope); draw(); };
    for (const b of el.querySelectorAll('[data-ext]')) {
      b.onclick = () => { ext = b.dataset.ext; draw(); };
      b.ondblclick = () => save();
    }
    el.querySelector('[data-sp=cancel]').onclick = closeSavePanel;
    el.querySelector('[data-sp=save]').onclick = save;
  };
  const save = () => { setSetting('saveFormat', ext); closeSavePanel(); app.saveRun(scope, ext, model); };
  draw();
  document.body.appendChild(el);
  const r = anchor?.getBoundingClientRect();
  if (r) Object.assign(el.style, { position: 'fixed', left: `${r.left}px`, top: `${r.bottom + 6}px` });
  else Object.assign(el.style, { position: 'fixed', left: '50%', top: '18%', transform: 'translateX(-50%)' });
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeSavePanel(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); save(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopImmediatePropagation();
      const i = SAVE_FORMATS.findIndex((f) => f[0] === ext), n = SAVE_FORMATS.length;
      ext = SAVE_FORMATS[(i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n][0]; draw();
    }
  };
  const away = (e) => { if (!el.contains(e.target)) closeSavePanel(); };
  window.addEventListener('keydown', key, true);
  setTimeout(() => window.addEventListener('pointerdown', away, true), 0);
  el._off = () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', away, true); };
  el.querySelector('[data-sp=save]').focus();
}

export function closeSavePanel() {
  const el = document.getElementById('save-pop');
  if (!el) return;
  el._off?.();
  el.remove();
}
