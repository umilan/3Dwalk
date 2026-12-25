// A click / tap on the gizmo's centre dot: a small menu beside it — Reset gizmo (pivot to the bottom centre, Global
// axes, a dragged-aside pivot dropped), Set pivot… (the gizmo hides, the pivot dots show joined by lines through the
// middle), Global / Local axes, Fit view.
import { icon } from './icons.js';
import { settings, setSetting } from './settings.js';

export function openGizmoMenu(gz, x, y) {
  closeGizmoMenu(gz);
  const app = gz.app, local = gz.space === 'local', canPivot = !gz.pts;
  const items = [
    { id: 'reset', label: 'Reset gizmo', ic: 'reset' },
    { id: 'pivot', label: 'Set pivot…', ic: 'gizmo', off: !canPivot },
    { id: 'space', label: local ? 'Global axes' : 'Local axes', ic: 'orbit', key: 'W' },
    { id: 'fit', label: 'Fit view', ic: 'fit', key: 'A' },
  ];
  const m = gz.menuEl = document.createElement('div');
  m.className = 'menu gizmo-menu'; m.setAttribute('role', 'menu');
  m.innerHTML = items.map((it) => `<button role="menuitem" data-item="${it.id}"${it.off ? ' disabled' : ''}><span class="mi-ico">${icon(it.ic)}</span><span class="mi-label">${it.label}</span>${it.key ? `<kbd>${it.key}</kbd>` : ''}</button>`).join('');
  document.body.appendChild(m);
  m.style.left = `${Math.max(8, Math.min(x + 16, innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y - m.offsetHeight / 2, innerHeight - m.offsetHeight - 8))}px`;
  m.addEventListener('click', (e) => {
    const b = e.target.closest('[data-item]');
    if (!b || b.disabled) return;
    e.stopPropagation();
    closeGizmoMenu(gz);
    const id = b.dataset.item;
    if (id === 'reset') {
      gz.custom = null; setSetting('gizmoPivot', 'bottom'); setSetting('gizmoSpace', 'world');
      gz.sync(); app.renderSelection(); app.toast('Gizmo reset — bottom centre, Global axes', '', 1100);
    } else if (id === 'pivot') gz.openPivotPick();
    else if (id === 'space') gz.setSpace(local ? 'world' : 'local');
    else if (id === 'fit') app.fitView();
  });
  gz._menuAway = (e) => { if (!m.contains(e.target)) closeGizmoMenu(gz); };
  gz._menuKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeGizmoMenu(gz); } };
  setTimeout(() => { window.addEventListener('pointerdown', gz._menuAway, true); window.addEventListener('keydown', gz._menuKey, true); }, 0);
}

export function closeGizmoMenu(gz) {
  if (!gz.menuEl) return;
  gz.menuEl.remove(); gz.menuEl = null;
  window.removeEventListener('pointerdown', gz._menuAway, true);
  window.removeEventListener('keydown', gz._menuKey, true);
}
