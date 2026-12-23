// Tablets: finger taps and the pencil (Apple Pencil and other pens) in the 3D view.
// - Two-finger tap: undo (⌘Z); three-finger tap: redo (⇧⌘Z) — the drawing apps' convention.
// - Pencil: turning the view by dragging is slower (Settings → Pencil drag speed), and for the first PEN_HOLD ms
//   after the tip touches the view does not turn at all — so a tap lands where it was aimed even if the tip slides a
//   little (a pencil tap may also move a bit more than a finger's before it stops being a tap: input.js).
// - Fingers as modifier keys while the pencil is down: the first finger on the screen is Shift, the second ⌘ (Ctrl).
//   Those fingers do nothing else (no turning, no zoom); pen events carry the keys, and input.keys holds them.
import { settings } from './settings.js';

const PEN_HOLD = 100;     // ms: the pencil's dead time before a drag turns the view
const TAP_MS = 300;       // a finger tap: the fingers down within this time of each other, all up within 2× it…
const TAP_MOVE = 12;      // …moving at most this many px
const MOD_KEYS = ['ShiftLeft', 'MetaLeft'];

/** Wire the tablet gestures into the app. Call before other window listeners (the gizmo's) so it sees presses first. */
export function initTablet(app) {
  const cv = app.viewer.renderer.domElement;
  const pens = new Map();      // pen pointers down: id → { t }
  const mods = [];             // modifier fingers: [{ id }] (index 0: Shift, 1: ⌘)
  const touches = new Map();   // other fingers down on the view: id → { x, y, t, moved }
  let tap = null;              // a multi-finger tap being watched: { n, t, ok }

  const modOn = (i) => mods.length > i;
  const syncKeys = () => MOD_KEYS.forEach((k, i) => { if (modOn(i)) app.input.keys.add(k); else app.input.keys.delete(k); });
  /** The pen event as if Shift / ⌘ were held. */
  const patch = (e) => {
    if (modOn(0)) Object.defineProperty(e, 'shiftKey', { value: true });
    if (modOn(1)) { Object.defineProperty(e, 'metaKey', { value: true }); Object.defineProperty(e, 'ctrlKey', { value: true }); }
  };
  const block = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
  /** Fingers already resting on the view when the pencil comes down become modifiers (their own gesture ends). */
  const adopt = () => {
    for (const [id, f] of touches) {
      if (f.moved > TAP_MOVE || mods.length >= 2) continue;
      touches.delete(id);
      mods.push({ id });
      cv.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch', bubbles: true })); // (OrbitControls and the app forget it)
    }
    tap = null;
    syncKeys();
  };

  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') {
      if (e.target !== cv) return;
      pens.set(e.pointerId, { t: performance.now() });
      adopt();
      patch(e);
      // the dead time: the view's turning speed is 0 for a moment, then the pencil's own speed
      const o = app.orbit, base = o.userData?.rotateSpeed ?? o.rotateSpeed;
      o.userData = { ...(o.userData || {}), rotateSpeed: base };
      o.rotateSpeed = 0;
      clearTimeout(app._penHold);
      app._penHold = setTimeout(() => { if (pens.size) o.rotateSpeed = base * (settings.penSens ?? 0.5); }, PEN_HOLD);
      return;
    }
    if (e.pointerType !== 'touch') return;
    if (pens.size && e.target === cv) { mods.push({ id: e.pointerId }); syncKeys(); block(e); return; } // a modifier finger
    if (e.target !== cv) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 });
    const n = touches.size;
    if (n > 1) app.input.multiTouchAt = performance.now(); // (input.js: no click from these fingers)
    if (n === 1) tap = { n: 1, t: performance.now(), ok: true };
    else if (tap?.ok && performance.now() - tap.t < TAP_MS) tap.n = n;
    else tap = null;
  }, true);

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'pen') { if (pens.has(e.pointerId)) patch(e); return; }
    if (e.pointerType !== 'touch') return;
    if (mods.some((m) => m.id === e.pointerId)) { block(e); return; }
    const f = touches.get(e.pointerId);
    if (!f) return;
    f.moved = Math.max(f.moved, Math.hypot(e.clientX - f.x, e.clientY - f.y));
    if (f.moved > TAP_MOVE && tap) tap.ok = false;
  }, true);

  const up = (e) => {
    if (e.pointerType === 'pen') {
      if (!pens.has(e.pointerId)) return;
      patch(e);
      pens.delete(e.pointerId);
      if (!pens.size) { clearTimeout(app._penHold); const o = app.orbit; o.rotateSpeed = o.userData?.rotateSpeed ?? 1; }
      return;
    }
    if (e.pointerType !== 'touch') return;
    const mi = mods.findIndex((m) => m.id === e.pointerId);
    if (mi >= 0) { mods.splice(mi, 1); syncKeys(); block(e); return; }
    if (!touches.delete(e.pointerId)) return;
    if (e.type === 'pointercancel' && !e.isTrusted) return; // (our own, from adopt)
    if (!touches.size && tap) { // the last finger of the tap is up
      const t = tap; tap = null;
      if (t.ok && t.n >= 2 && performance.now() - t.t < 2 * TAP_MS && e.type === 'pointerup') {
        if (t.n === 2) app.undoDelete(); else if (t.n === 3) app.redo();
        navigator.vibrate?.(8);
      }
    }
  };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  // the pencil lifted away from the view: no keys stay held
  window.addEventListener('blur', () => { mods.length = 0; pens.clear(); touches.clear(); syncKeys(); });
}
