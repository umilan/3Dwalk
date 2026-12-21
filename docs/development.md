# Development

## Running locally

There is no build step. Serve the folder over http (not `file://`):

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>. `?demo` loads the demo house; `?model=URL` loads a file.

In the browser console, `window.app` is the running `App`. Useful entry points:

| Call | Does |
|---|---|
| `app.loadDemo()` | load the demo house |
| `app.pick({ x, y })` | raycast at a canvas pixel, returns the hit (`.object`, `.point`) |
| `app.tree.select(o)` | select an object |
| `app.undoDelete()` · `app.redo()` | undo · redo |
| `app.gizmo.sync()` | put the gizmo back on the selection |
| `app.models.entries` | the loaded models |

## Conventions

- **Version:** bump `src/version.js` on every change that is pushed (MAJOR.MINOR.PATCH; minor +1 per feature or fix). It shows at the bottom of the Help tab and on the start screen.
- **Documentation:** every user-facing change updates `README.md` (Features / Controls) and the in-app Help (`renderHelp()` in `main.js`: the help paragraph and the shortcut table). Update `docs/user-guide.md` for larger features.
- **Undo:** every action that changes the model or what you see of it goes into the history (see [architecture.md](architecture.md#undo-and-redo)).
- **UI style:** Figma-like. Spacing in multiples of 8 px, colours and radii from the CSS variables in `css/app.css`, hover and active states on everything clickable, `cursor: pointer` on buttons.
- **Panel controls:** reuse the helpers in `main.js`: `sliderField` / `bindSliderField`, `colorTile` / `bindColorTile`, the `check` / `select` / `slider` row builders in `renderSettings`, and `.segmented` switches. Double-click resets anything with `data-default`.
- **Settings:** new keys go into `DEFAULTS` in `settings.js` (with a comment); renamed or changed keys get a migration in `load()`.
- **Comments:** each module starts with a comment saying what it is for; functions get a one-line `/** … */`.
- **Vendored code:** don't edit `vendor/` except for the documented local fixes (see `vendor/README.md`).

## Testing

There is no test runner; changes are checked in headless Chromium with Playwright, driving `window.app`:

```js
const { chromium } = require('playwright');
const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto('http://localhost:8000/');
await p.waitForFunction(() => window.app);
await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForFunction(() => window.app);
await p.evaluate(() => app.loadDemo());
await p.waitForFunction(() => app.models.entries.length && !app.busy && app.collider, null, { timeout: 90000 });
```

The `--use-angle=swiftshader` flags give WebGL without a GPU. See the `freedee-headless-test` skill for more patterns (finding gizmo handles, file choosers, screenshots).

`aligncore.js` and `healcore.js` are pure JavaScript and can be tested in node directly.

## Deploying

`.github/workflows/pages.yml` publishes `index.html`, `manifest.webmanifest`, `css/`, `src/`, `vendor/` and `icons/` to GitHub Pages on every push to `main`. Any static host works the same way; see *Hosting* in the README for Apache settings and CORS for `?model=` links.

## Project skills

Claude Code skills for the recurring workflows live in `.claude/skills/`:

| Skill | For |
|---|---|
| `freedee-release` | finishing a change: version bump, README and Help, commit, push, verify |
| `freedee-headless-test` | checking a change in headless Chromium |
| `freedee-undo` | making an action undoable |
| `freedee-settings` | adding a setting and its row in the Settings tab |
| `freedee-panel-ui` | adding controls to the Design / Settings panels in the app's style |
