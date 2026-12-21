---
name: freedee-headless-test
description: Check a change to the FreeDee app in headless Chromium with Playwright — start a static server, load the demo or a test model, drive window.app, find gizmo handles, use file choosers, and take screenshots. Use before shipping any FreeDee change.
---

# Testing FreeDee headless

The app has no test runner. Each change is checked by a short Playwright script that drives `window.app`.

## Server

Serve the repo root; keep it running in the background for the whole session (one-off `nohup` servers may be killed between commands):

```bash
cd <repo> && python3 -m http.server 8123
```

## Browser

WebGL needs SwiftShader in a headless container:

```js
import { createRequire } from 'module'; const require = createRequire('<dir with node_modules>/');
const { chromium } = require('playwright');
const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } }); // deviceScaleFactor: 2 for screenshots a person sees
p.on('pageerror', (e) => console.log('ERR', e.message));
p.on('console', (m) => { if (m.type() === 'error') console.log('CERR', m.text()); });
await p.goto('http://localhost:8123/'); await p.waitForFunction(() => window.app);
await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForFunction(() => window.app);
await p.evaluate(() => app.loadDemo());
await p.waitForFunction(() => app.models.entries.length >= 1 && !app.busy && app.collider, null, { timeout: 90000 });
await p.waitForTimeout(800);
```

Write the script into a scratch directory, not the repo, and run node from the repo (screenshots with relative paths land in the cwd — use absolute paths).

## Useful moves

- **Select something:** `const h = app.pick({ x: 600, y: 395 }); app.tree.select(h.object.parent);` (the demo house is at the centre of the default view).
- **Settings:** `const s = await import('/src/settings.js'); s.settings.key = value;` (or `s.setSetting`). Settings live in localStorage under `3dwalk.settings.v1`.
- **Undo / redo:** `app.undoDelete()`, `app.redo()`; print the state before and after each.
- **Gizmo handle on screen:** scan the canvas with `app.gizmo.hit({ target: el, clientX: x, clientY: y })` and match `h.kind` (`move`, `plane`, `free`, `rotate`, `scale`, `scale2`) and `h.axis`; then drag with `p.mouse` (move in 6 steps). Hold modifiers with `p.keyboard.down('Shift')`.
- **File chooser:** `const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => app.replaceTexture([M]))]); await fc.setFiles('/abs/red.png');`
- **Panel controls:** set a range input's value and `dispatchEvent(new Event('input'))`; checkboxes with `.click()` or `change`; `app.renderSelection()` / `app.renderSettings()` re-render the panels.
- **Camera:** set `app.viewer.camera.position`, `lookAt`, and `app.orbit.target` (the 3D view orbits around it), then wait a frame.
- **Screenshot around a point:** project it with `v.project(app.viewer.camera)` and clip around the resulting pixel.

## Gotchas

- SwiftShader is slow: key presses can be ~1 s apart, so time windows (e.g. undo coalescing) need slack.
- Rendering differences between SwiftShader and real GPUs exist (e.g. NaN handling); if a user's bug doesn't reproduce, look for state they have and the test doesn't (ambient occlusion, settings, a big scan).
- Type into fields with `p.keyboard.type` only after the field is focused; a literal Tab may be typed otherwise.
- Look at the screenshots you take before describing them.
