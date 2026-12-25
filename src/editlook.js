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
  const render = () => {
    const own = settings.editSurface === 'material';
    box.innerHTML = `
      <div class="section-title">Edit view</div>
      <p class="muted el-note">How the mesh shows while you edit it — its own material comes back when you finish (× in the bottom bar).</p>
      <div class="el-label">Surfaces</div>
      <div class="segmented small el-seg" role="radiogroup" aria-label="Surfaces">${STYLES.map(([v, n]) => `<button type="button" data-style="${v}" class="${settings.editSurface === v ? 'active' : ''}" aria-pressed="${settings.editSurface === v}">${n}</button>`).join('')}</div>
      ${own ? '' : row('editOpacity', 'Opacity', 5, 100, 5, '%', 'How solid the surfaces are: low shows what lies behind them')}
      ${row('editWireOpacity', 'Wires', 0, 200, 10, '%', 'How strong the wireframe lines are (100 %: as it adapts to the zoom)')}
      <div class="row"><label for="el-behind">Wires behind walls</label><input id="el-behind" type="checkbox" ${settings.editWiresBehind ? 'checked' : ''}></div>
      ${row('editFacing', 'Dimming', 0, 200, 5, '%', 'Faces and lines turned to you show stronger; past 100 % what is turned away fades out — at 200 % it is gone')}`;
    for (const k of ['editOpacity', 'editWireOpacity', 'editFacing']) if (box.querySelector(`#el-${k}`)) app.bindSliderField(box, `el-${k}`, (v) => setSetting(k, v));
    box.querySelector('#el-behind').addEventListener('change', (e) => setSetting('editWiresBehind', e.target.checked));
    box.querySelectorAll('[data-style]').forEach((b) => b.addEventListener('click', () => setSetting('editSurface', b.dataset.style)));
  };
  onSettingChange((k) => { if (!k || /^edit(Surface|Opacity|WireOpacity|WiresBehind|Facing)$/.test(k)) { if (!box.contains(document.activeElement) || k === 'editSurface') render(); app.syncEditXray?.(); } });
  render();
  // shown with the Material pane while a mesh is edited
  app.viewer.onUpdate?.(() => {
    const on = !!app.meshEdit && document.getElementById('tab-design')?.classList.contains('pane-material');
    if (box.hidden === on) box.hidden = !on;
  });
}
