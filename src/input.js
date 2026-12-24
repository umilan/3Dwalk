// Keyboard, mouse (pointer lock + drag), touch joystick/buttons and gyroscope look.
import * as THREE from 'three';
import { settings } from './settings.js';

const zee = new THREE.Vector3(0, 0, 1);
const euler = new THREE.Euler();
const q0 = new THREE.Quaternion();
const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90° around X

export class Input extends EventTarget {
  constructor(canvas, touchRoot) {
    super();
    this.canvas = canvas;
    this.keys = new Set();
    this.look = { dx: 0, dy: 0 };      // accumulated look delta in "mouse pixels"
    this.joy = new THREE.Vector2();      // joystick -1..1 (x right, y forward)
    this.touchHeld = { up: false, down: false, jump: false };
    this.runToggle = false;
    this.locked = false;
    this.toolActive = false;             // when true, clicks go to the tool instead of pointer-lock
    this.gyro = { active: false, alpha: 0, beta: 0, gamma: 0, screen: 0, has: false };

    this._initKeyboard();
    this._initPointer();
    this._initTouch(touchRoot);
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // ---------------- keyboard ----------------
  _initKeyboard() {
    const isTyping = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
    window.addEventListener('keydown', (e) => {
      // Cmd+\ (Ctrl+\ on Windows/Linux) shows/hides the panels, like Figma — works even while typing
      if (e.code === 'Backslash' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'togglePanels');
        return;
      }
      // Cmd+' (Ctrl+') shows/hides the ground grid
      if (e.code === 'Quote' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'grid');
        return;
      }
      // Cmd+Shift+H (Ctrl+Shift+H) hides / shows the selected object, like Figma
      if (e.code === 'KeyH' && e.shiftKey && (e.metaKey || e.ctrlKey) && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'toggleSelVisible');
        return;
      }
      // Cmd+F (Ctrl+F): jump to the layer search (instead of the browser's find) — works even while typing
      if (e.code === 'KeyF' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'findLayer');
        return;
      }
      // Cmd+S: save the edited model; Cmd+Z: undo the last delete (not while typing)
      // Cmd+Shift+Z (Ctrl+Y): redo
      if (((e.code === 'KeyZ' && e.shiftKey) || (e.code === 'KeyY' && e.ctrlKey && !e.shiftKey)) && (e.metaKey || e.ctrlKey) && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'redo');
        return;
      }
      if ((e.code === 'KeyS' || e.code === 'KeyZ') && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', e.code === 'KeyS' ? 'save' : 'undo');
        return;
      }
      // Mesh edit: ⌘+ / ⌘− (Ctrl) grow / shrink the selection (instead of the browser's zoom)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code) && document.body.classList.contains('mesh-edit') && !isTyping(e)) {
        e.preventDefault();
        this.emit('action', e.code === 'Equal' || e.code === 'NumpadAdd' ? 'growSel' : 'shrinkSel');
        return;
      }
      // Cmd+, (Ctrl+,): the app's Settings (again: close them), like a Mac app's preferences — also while typing
      if (e.code === 'Comma' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'settings');
        return;
      }
      // Cmd+D (Ctrl+D): duplicate the selection (not the browser's bookmark)
      if (e.code === 'KeyD' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'duplicate');
        return;
      }
      // Cmd+R (Ctrl+R): rename the selected layer (not the browser's reload), like Figma
      if (e.code === 'KeyR' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'rename');
        return;
      }
      // Cmd+G (Ctrl+G): group the selection · Shift+Cmd+G: ungroup (not the browser's find next)
      if (e.code === 'KeyG' && (e.metaKey || e.ctrlKey) && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', e.shiftKey ? 'ungroup' : 'group');
        return;
      }
      // Shift+Cmd+L (Shift+Ctrl+L): lock / unlock the selection, like Figma
      if (e.code === 'KeyL' && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'lockSel');
        return;
      }
      // Cmd+B (Ctrl+B) in mesh edit: bevel the selected edges
      if (e.code === 'KeyB' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isTyping(e) && document.body.classList.contains('mesh-edit')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'bevel');
        return;
      }
      // Cmd+A (Ctrl+A): select all layers on the level of the selection (not the page text)
      if (e.code === 'KeyA' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'selectAllLayers');
        return;
      }
      // Cmd+I (Ctrl+I): invert the selection (layers; in mesh edit, points)
      if (e.code === 'KeyI' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isTyping(e)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'invertSel');
        return;
      }
      if (isTyping(e) || e.ctrlKey && e.code !== 'ControlLeft' || e.metaKey) return;
      const code = e.code;
      // § (the key left of 1 on ISO keyboards): cycle the views front · top · left · right · back · your own; Shift+§ goes back
      if (e.key === '§' || e.key === '±' || code === 'IntlBackslash') {
        e.preventDefault();
        if (!e.repeat) this.emit('action', e.shiftKey ? 'viewPrev' : 'viewNext');
        return;
      }
      // walking: 1–9 pick the walk bar's tools (the same again: no tool)
      if (!e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey && /^(Digit|Numpad)[1-9]$/.test(code) && document.body.classList.contains('walking')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', `walkTool${code.slice(-1)}`);
        return;
      }
      // Alt+1 / 2 / 3: left panel tabs · Alt+7 / 8 / 9: right panel tabs (by key position: Alt+digit types ¡ ™ £… on a Mac)
      if (e.altKey && !e.shiftKey && /^(Digit|Numpad)[1-9]$/.test(code)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', `panelTab${code.slice(-1)}`);
        return;
      }
      // Shift+M: Measure · Shift+L: polyline lasso · Shift+P: the right panel (M / L / P select with a marquee / lasso / brush)
      if (e.shiftKey && !e.altKey && /^Key[MLP]$/.test(code)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', { KeyM: 'oselMarquee', KeyL: 'oselLasso', KeyP: 'oselBrush' }[code]);
        return;
      }
      // E / I in mesh edit: extrude / inset the selection
      if (code === 'KeyI' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && document.body.classList.contains('mesh-edit')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'insetTool');
        return;
      }
      if (code === 'KeyS' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && document.body.classList.contains('mesh-edit')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'sculptTool');
        return;
      }
      if (code === 'KeyD' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && document.body.classList.contains('mesh-edit')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'drawTool');
        return;
      }
      if (code === 'KeyE' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && document.body.classList.contains('mesh-edit')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', 'extrudeTool');
        return;
      }
      // 1 / 2 / 3 in mesh edit: select points / edges / faces
      if (!e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && /^(Digit|Numpad)[123]$/.test(code) && document.body.classList.contains('mesh-edit')) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', ['selPoint', 'selEdge', 'selFace'][+code.slice(-1) - 1]);
        return;
      }
      // Shift+1 / 2: orbit (3D view) / walk (flying: hold Space while walking)
      if (e.shiftKey && /^(Digit|Numpad)[12]$/.test(code)) {
        e.preventDefault();
        if (!e.repeat) this.emit('action', ['modeOrbit', 'modeWalk'][+code.slice(-1) - 1]);
        return;
      }
      if (!e.repeat) {
        if (code === 'Space' && this.orbitView) {
          // 3D view: hold Space to pan with the left mouse button (like Figma); no jump / fly toggle
          this.emit('spacePan', true);
        } else if (code === 'Space') {
          this.emit('action', 'jump'); // jump (flying: up). hold it to fly; a double Space switched fly mode by accident
        }
        const map = { KeyN: 'toggleNoclip', KeyO: 'toggleOrbit', KeyR: 'respawn', KeyT: 'tree',
          KeyM: 'measure', KeyH: 'help', KeyG: 'grid', Escape: 'escape', Backquote: 'settings',
          KeyP: 'props', KeyL: 'lassoKey', KeyX: 'xrayKey', Backslash: 'togglePanels', KeyV: 'selectTool', KeyI: 'pickMaterial', KeyB: 'paintTool', Backspace: 'backspace', Delete: 'deleteKey' };
        if (code === 'KeyB' && e.shiftKey) this.emit('action', 'simplifyTool');
        else if (code === 'KeyZ' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && document.body.classList.contains('mesh-edit')) this.emit('action', 'simplifyTool'); // Z: Simplify · Refine
        else if (code === 'KeyV' && e.shiftKey) this.emit('action', 'vselTool');
        else if (map[code] && !(code === 'KeyL' && e.altKey)) this.emit('action', map[code]);
        if (code === 'KeyF' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) this.emit('action', 'walkKey'); // F: walk mode on / off
        if (code === 'KeyA') this.emit('action', e.shiftKey ? 'isolateKey' : 'fitKey');
        if (code === 'KeyW' && !e.metaKey && !e.ctrlKey && !e.altKey && this.orbitView) this.emit('action', e.shiftKey ? 'gizmoPivotKey' : 'gizmoSpaceKey'); // W: Global ↔ Local · Shift+W: next pivot
        // Alt+L: collapse the selected folder (or the whole tree) · Alt+Shift+L: expand all — like Figma
        if (code === 'KeyL' && e.altKey) { e.preventDefault(); this.emit('action', e.shiftKey ? 'expandLayers' : 'collapseLayers'); }
        // Tab / Shift+Tab: next / previous sibling layer (only with a selection, so Tab still moves focus otherwise)
        if (code === 'Tab' && !e.altKey && this.hasSelection?.() && !e.target?.closest?.('#right-panel, .menu, dialog')) { // in the panel Tab moves between its fields
          e.preventDefault();
          this.emit('action', e.shiftKey ? 'selectPrevSibling' : 'selectNextSibling');
        }
        // Enter: into the selected group (first child) · Shift+Enter: up to the parent — like Figma
        if ((code === 'Enter' || code === 'NumpadEnter') && !e.target.closest?.('button, a, [role="button"]')) {
          e.preventDefault();
          this.emit('action', e.shiftKey ? 'selectParent' : 'selectChild');
        }
        if (code === 'Equal' || code === 'NumpadAdd') this.emit('action', 'speedUp');
        if (code === 'Minus' || code === 'NumpadSubtract') this.emit('action', 'speedDown');
      }
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) e.preventDefault();
      this.keys.add(code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.emit('spacePan', false);
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.emit('spacePan', false); });
  }

  // ---------------- mouse / pointer ----------------
  _initPointer() {
    const c = this.canvas;
    let drag = null;
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && this.locked) {
        if (e.button === 0) this.emit('click', { center: true });
        return;
      }
      if (drag) return; // one look pointer at a time
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: 0, type: e.pointerType, button: e.button };
      try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    c.addEventListener('pointermove', (e) => {
      if (this.locked && e.pointerType === 'mouse') {
        this.look.dx += e.movementX; this.look.dy += e.movementY;
        return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      const k = drag.type === 'mouse' ? 1 : 1.6 * settings.touchSens * (drag.type === 'pen' ? settings.penSens ?? 0.5 : 1);
      this.look.dx += dx * k; this.look.dy += dy * k;
      this.emit('drag');
    });
    const end = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const isClick = drag.moved < (drag.type === 'pen' ? 16 : 8) && performance.now() - drag.t < 500 // (a pencil tap may slide a little more)
        && !(drag.type === 'touch' && this.multiTouchAt > drag.t); // (a two- / three-finger tap is undo / redo, not a click)
      const info = { x: e.clientX, y: e.clientY, type: drag.type, button: drag.button, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey || e.ctrlKey };
      drag = null;
      if (isClick && e.type === 'pointerup') this.emit('click', info);
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    // Trackpads send many small wheel events: accumulate and emit one step per ~100 px of scrolling.
    let wheelAcc = 0, wheelTime = 0;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      // trackpad pinch arrives as a wheel event with ctrlKey (Chrome, Firefox, Edge)
      if (e.ctrlKey) { this.emit('pinch', Math.exp(-e.deltaY * 0.01)); return; }
      const now = performance.now();
      if (now - wheelTime > 400) wheelAcc = 0;
      wheelTime = now;
      wheelAcc += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
      if (Math.abs(wheelAcc) >= 100) { this.emit('wheel', Math.sign(wheelAcc)); wheelAcc = 0; }
    }, { passive: false });

    // Safari sends its own gesture events for trackpad pinch
    let gestureScale = 1;
    c.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureScale = e.scale || 1; });
    c.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const s = e.scale || 1;
      // a second finger while steering with the joystick is not a pinch
      if (this.joyActive) { gestureScale = s; return; }
      this.emit('pinch', s / gestureScale);
      gestureScale = s;
    });
    c.addEventListener('gestureend', (e) => e.preventDefault());
    // iOS ignores user-scalable=no: stop two-finger page zoom everywhere (joystick + look finger)
    document.addEventListener('gesturestart', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === c;
      // a lock asked for while walking can arrive after the switch to the 3D view: give the mouse back
      if (this.locked && this.orbitView) { this.exitLock(); return; }
      this.emit('lock', this.locked);
      if (was && !this.locked && !this._selfExit) this.emit('lockLost');
      this._selfExit = false;
    });
  }

  requestLock() {
    if (!this.canvas.requestPointerLock) return;
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: false });
      if (p && p.catch) p.catch(() => {});
    } catch { /* not allowed (iframe etc.) — drag look still works */ }
  }
  exitLock() { if (document.pointerLockElement) { this._selfExit = true; document.exitPointerLock(); } }

  // ---------------- touch ----------------
  _initTouch(root) {
    if (!root) return;
    // Sticks: #joystick moves (this.joy); #look-stick (landscape phones) turns the view (this.lookJoy)
    this.lookJoy = new THREE.Vector2();
    const active = new Set();
    const stick = (el, vec) => {
      if (!el) return;
      const knob = el.querySelector('.stick-knob');
      let jid = null, cx = 0, cy = 0;
      const R = 48;
      const setKnob = (x, y) => { knob.style.transform = `translate(${x}px, ${y}px)`; };
      const move = (e) => {
        if (e.pointerId !== jid) return;
        let dx = e.clientX - cx, dy = e.clientY - cy;
        const d = Math.hypot(dx, dy);
        if (d > R) { dx *= R / d; dy *= R / d; }
        setKnob(dx, dy);
        vec.set(dx / R, -dy / R);
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        jid = e.pointerId; active.add(el); this.joyActive = true;
        try { el.setPointerCapture(jid); } catch { /* synthetic or already released */ }
        const r = el.getBoundingClientRect();
        cx = r.left + r.width / 2; cy = r.top + r.height / 2;
        move(e);
      });
      el.addEventListener('pointermove', move);
      const up = (e) => { if (e.pointerId !== jid) return; jid = null; active.delete(el); this.joyActive = active.size > 0; setKnob(0, 0); vec.set(0, 0); };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    stick(root.querySelector('#joystick'), this.joy);
    stick(root.querySelector('#look-stick'), this.lookJoy);

    for (const b of root.querySelectorAll('.tbtn')) {
      const act = b.dataset.act;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); b.classList.add('pressed');
        if (act === 'up' || act === 'down') this.touchHeld[act] = true;
        else if (act === 'jump') { this.touchHeld.jump = true; this.emit('action', 'jump'); }
        else if (act === 'noclip') this.emit('action', 'toggleNoclip');
        else if (act === 'run') { this.runToggle = !this.runToggle; b.classList.toggle('on', this.runToggle); }
      });
      // iOS asks for motion permission only from a click (a full tap), not from pointerdown
      if (act === 'gyro') b.addEventListener('click', () => this.emit('action', 'toggleGyro'));
      const rel = () => { b.classList.remove('pressed'); if (act === 'up' || act === 'down' || act === 'jump') this.touchHeld[act] = false; };
      b.addEventListener('pointerup', rel); b.addEventListener('pointercancel', rel); b.addEventListener('pointerleave', rel);
    }
  }

  // ---------------- gyroscope ----------------
  async enableGyro() {
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) throw new Error('This device has no orientation sensor');
    if (typeof DOE.requestPermission === 'function') {
      const res = await DOE.requestPermission();
      if (res !== 'granted') throw new Error('Motion permission denied');
    }
    if (!this._onOrient) {
      this._onOrient = (e) => {
        if (e.alpha == null) return;
        this.gyro.alpha = e.alpha; this.gyro.beta = e.beta; this.gyro.gamma = e.gamma; this.gyro.has = true;
      };
      this._onScreen = () => { this.gyro.screen = screen.orientation?.angle ?? window.orientation ?? 0; };
      window.addEventListener('deviceorientation', this._onOrient);
      window.addEventListener('orientationchange', this._onScreen);
      screen.orientation?.addEventListener?.('change', this._onScreen);
      this._onScreen();
    }
    this.gyro.active = true;
  }
  disableGyro() { this.gyro.active = false; this.gyro.has = false; }

  /** The screen's turn (0, 90, 180, 270), read fresh each frame: a rotation event can be missed (iPad), so it is checked
      against the window's shape — on a portrait-first device (phones, iPads) a wide window is turned 90 or 270. */
  screenAngle() {
    let a = typeof window.orientation === 'number' ? window.orientation : (screen.orientation?.angle ?? this.gyro.screen ?? 0);
    a = ((a % 360) + 360) % 360;
    const wide = innerWidth > innerHeight;
    if (wide !== (a % 180 !== 0)) a = wide ? (a === 180 ? 270 : 90) : (a === 270 ? 180 : 0);
    return a;
  }

  /** Device orientation as a camera quaternion (world: Y up). */
  gyroQuaternion(out) {
    const { alpha, beta, gamma } = this.gyro;
    const orient = this.screenAngle();
    const d = THREE.MathUtils.DEG2RAD;
    euler.set(beta * d, alpha * d, -gamma * d, 'YXZ');
    out.setFromEuler(euler);
    out.multiply(q1);
    out.multiply(q0.setFromAxisAngle(zee, -orient * d));
    return out;
  }

  /** Arrow-key look: -1..1 per axis (x: right, y: up). */
  arrowLook() {
    const k = this.keys;
    return {
      x: (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0),
      y: (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0),
    };
  }

  consumeLook() { const l = { ...this.look }; this.look.dx = 0; this.look.dy = 0; return l; }

  /** Movement intent: x = strafe right, y = forward, z = up. */
  moveIntent() {
    const k = this.keys;
    let x = 0, y = 0, z = 0;
    if (k.has('KeyW')) y += 1;
    if (k.has('KeyS')) y -= 1;
    if (k.has('KeyD')) x += 1;
    if (k.has('KeyA')) x -= 1;
    if (k.has('Space') || k.has('KeyE') || this.touchHeld.up || this.touchHeld.jump) z += 1;
    if (k.has('KeyC') || k.has('KeyQ') || k.has('ControlLeft') || this.touchHeld.down) z -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    { // joystick sensitivity: scale the push; capped at full speed
      const js = settings.joySens ?? 1, jl = Math.hypot(this.joy.x, this.joy.y) * js, k = jl > 1 ? js / jl : js;
      x += this.joy.x * k; y += this.joy.y * k;
    }
    const l2 = Math.hypot(x, y);
    if (l2 > 1) { x /= l2; y /= l2; }
    const sprint = k.has('ShiftLeft') || k.has('ShiftRight') || this.runToggle;
    const crouch = k.has('KeyC') || this.touchHeld.down; // walking: crouch (flying: C goes down)
    return { x, y, z, sprint, crouch };
  }
}
