// Mesh edit: the Material pane shows how the edited mesh looks while editing (the mesh's own material comes back
// when editing ends) — the surfaces' style (normals, clay, x-ray, its own material), how see-through they are, the
// wireframe's strength, whether lines behind other faces show, and the facing contrast (what is turned away dims).
// All are settings (Settings → Mesh edit has Surfaces and Facing contrast too).
import { settings, setSetting, onSettingChange, DEFAULTS } from './settings.js';

const STYLES = [['normals', 'Normals'], ['clay', 'Clay'], ['xray', 'X-ray'], ['material', 'Own']];

/** The Edit view box in the Material pane (while a mesh is edited). */
export function initEditLook(app) {
  const box = document.createElement('div');
  box.id = 'edit-look';
  box.hidden = true;
  document.getElementById('tab-design').appendChild(box);
  const row = (key, label, min, max, step, unit, title) => `<div class="row" title="${title}"><label for="el-${key}">${label}</label>${app.sliderField(`el-${key}`, { min, max, step, value: settings[key], def: DEFAULTS[key], unit })}</div>`;
  const FILL = { clay: '#b8bcc2', xray: '#dfe6ef' }; // (the styles' own colours; Own: the material's)
  let self = false; // (a change from this box: no rebuilding it — a slider being dragged stays)
  const set = (k, v) => { self = true; try { setSetting(k, v); } finally { self = false; } };
  const fillNow = () => settings.editFill || FILL[settings.editSurface] || '#' + ([app._editMat?.orig].flat()[0]?.color?.getHexString?.() || 'cccccc');
  const render = () => {
    const st = settings.editSurface, fill = st !== 'normals';
    box.innerHTML = `
      <div class="section-title">Edit view</div>
      <p class="muted el-note">How the mesh shows while you edit it — its own material comes back when you finish (× in the bottom bar).</p>
      <div class="el-label">Surfaces</div>
      <div class="segmented small el-seg" role="radiogroup" aria-label="Surfaces">${STYLES.map(([v, n]) => `<button type="button" data-style="${v}" class="${st === v ? 'active' : ''}" aria-pressed="${st === v}">${n}</button>`).join('')}</div>
      ${fill ? `<div class="row"><label for="el-fill">Fill</label><span class="bg-ctrl">${settings.editFill ? '<button type="button" class="icon-btn el-fill-reset" title="Back to the style\'s own colour">↺</button>' : ''}${app.colorTile('el-fill', fillNow(), 'Fill colour')}</span></div><div class="cp-pop" data-for="el-fill" hidden></div>` : ''}
      ${row('editOpacity', 'Opacity', 5, 100, 5, '%', 'How solid the surfaces are: low shows what lies behind them')}
      ${row('editWireOpacity', 'Wires', 0, 200, 10, '%', 'How strong the wireframe lines are (100 %: as it adapts to the zoom)')}
      <div class="row"><label for="el-behind">Wires behind walls</label><input id="el-behind" type="checkbox" ${settings.editWiresBehind ? 'checked' : ''}></div>
      ${row('editFacing', 'Dimming', 0, 200, 5, '%', 'Faces and lines turned to you show stronger; past 100 % what is turned away fades out — at 200 % it is gone')}`;
    for (const k of ['editOpacity', 'editWireOpacity', 'editFacing']) app.bindSliderField(box, `el-${k}`, (v) => set(k, v));
    box.querySelector('#el-behind').addEventListener('change', (e) => set('editWiresBehind', e.target.checked));
    box.querySelectorAll('[data-style]').forEach((b) => b.addEventListener('click', () => setSetting('editSurface', b.dataset.style)));
    if (fill) app.bindColorTile(box, 'el-fill', { value: fillNow(), def: FILL[st] || fillNow(), label: 'Fill colour', onInput: (hex) => set('editFill', hex), rerender: render });
    box.querySelector('.el-fill-reset')?.addEventListener('click', () => setSetting('editFill', ''));
  };
  onSettingChange((k) => {
    if (k && !/^edit(Surface|Opacity|WireOpacity|WiresBehind|Facing|Fill)$/.test(k)) return;
    app.syncEditXray?.();
    if (!self) render();
  });
  render();
  // shown with the Material pane while a mesh is edited
  app.viewer.onUpdate?.(() => {
    const on = !!app.meshEdit && document.getElementById('tab-design')?.classList.contains('pane-material');
    if (box.hidden === on) box.hidden = !on;
  });
}
