// What markers do where a surface stands in front of them (Settings → Display → Behind walls):
// 'show' — drawn on top of everything (as before), 'faint' — see-through behind surfaces, full where seen,
// 'hide' — only where seen. Markers follow the setting from the next frame on, no re-build needed.
import * as THREE from 'three';
import { settings } from './settings.js';

export const BEHIND_MODES = [['show', 'Show'], ['faint', 'Faint'], ['hide', 'Hide']];
export const FAINT = 0.3;

const drawable = (o) => o.isMesh || o.isLine || o.isPoints || o.isSprite;

/** Let root (and every marker part inside it) follow settings[key]; call once when the marker is made. */
export function followBehind(root, key = 'behindMarkers') {
  root.traverse((o) => {
    if (!drawable(o) || o.userData.behindTwin || o.userData.behindKey) return;
    o.userData.behindKey = key;
    const prev = o.onBeforeRender;
    o.onBeforeRender = function (...a) { sync(this); prev.apply(this, a); };
  });
  return root;
}

function sync(o) {
  const mode = settings[o.userData.behindKey] || 'show';
  if (o.userData.behindMode === mode) return;
  o.userData.behindMode = mode;
  for (const m of [o.material].flat()) {
    if (!m) continue;
    if (m.userData.baseOpacity == null) m.userData.baseOpacity = m.opacity;
    m.depthTest = mode === 'hide';
    m.transparent = true;
    m.opacity = m.userData.baseOpacity * (mode === 'faint' ? FAINT : 1);
    m.needsUpdate = true;
  }
  // faint: the full-strength copy, drawn only where nothing is in front
  let twin = o.children.find((c) => c.userData.behindTwin);
  if (mode === 'faint' && !twin) o.add((twin = makeTwin(o)));
  if (twin) twin.visible = mode === 'faint';
}

function makeTwin(o) {
  const mat = (m) => { const c = m.clone(); c.depthTest = true; c.opacity = m.userData.baseOpacity ?? 1; c.userData = {}; return c; };
  const ms = Array.isArray(o.material) ? o.material.map(mat) : mat(o.material);
  const Kind = o.isSprite ? null : o.isLineSegments ? THREE.LineSegments : o.isLineLoop ? THREE.LineLoop : o.isLine ? THREE.Line
    : o.isPoints ? THREE.Points : THREE.Mesh; // the base class (subclasses such as box helpers take other arguments)
  const t = o.isSprite ? new THREE.Sprite(ms) : new Kind(o.geometry, ms);
  t.userData.behindTwin = true;
  t.renderOrder = o.renderOrder + 1;
  t.frustumCulled = false;
  t.raycast = () => {};
  return t;
}
