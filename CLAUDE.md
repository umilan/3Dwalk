# FreeDee — rules for working on this repository

FreeDee is a static web app (plain ES modules, no build step, vendored three.js) for opening, walking through and
editing 3D models in the browser. Start with [docs/README.md](docs/README.md); the words used below are defined in
[docs/glossary.md](docs/glossary.md) and the product rules in [docs/principles.md](docs/principles.md).

## Always

1. **Ship through `main`.** Every pushed change: bump `src/version.js` (minor +1 per request, patch for a fix to
   what was just shipped), update the docs (below), commit, push, check `git ls-remote origin main` equals HEAD.
   The `freedee-release` skill has the exact steps.
2. **Document in three places** — `README.md`, `docs/user-guide.md` and the Help tab (`src/help.js`). Append with a
   short Python replace that asserts its anchor occurs once; never retype long paragraphs.
3. **Everything that changes the model or what the user sees of it is one ⌘Z** (`freedee-undo` skill). Camera,
   modes, tools and settings are not in the history.
4. **Everything the user makes is kept with the session** (`session.js`): addressed by child-index paths from
   `entry.inner`, restored after reload.
5. **Check before pushing:** every `src/*.js` with `node --input-type=module --check < file` (plain `node --check`
   misses ESM errors), then the change in headless Chromium (`freedee-headless-test` skill). Say plainly what was and
   wasn't tested.
6. **No stray files:** test scripts and screenshots live outside the repo; check `git status --short` before
   committing.
7. **Don't edit `vendor/`** except the local fixes listed in `vendor/README.md`.
8. **Storage keys keep the old name** (`3dwalk.*` in localStorage, IndexedDB `3dwalk`): renaming them would lose
   users' settings and sessions. Add a migration in `settings.js` `load()` if a key must change.

## Code

- One module per feature area; each file starts with a comment saying what it is for, functions get a one-line
  `/** … */`. Put new features in their own module (like `annotate.js`, `sculpt.js`, `draw.js`) and wire them
  into `main.js` with a few lines — `main.js` is already too big.
- Settings: a key in `DEFAULTS` with a comment (`freedee-settings` skill).
- UI: Figma-like (`freedee-panel-ui` skill) — 8 px grid, CSS variables, hover states, Lucide icons in `icons.js`.
- Mesh edit tools: `freedee-mesh-tool` skill. Toolbar tools and menus: `freedee-toolbar-tool` skill.
- Geometry that changes topology: snapshot with `geomState(geom)`, restore with `setGeomState` (`geomstate.js`),
  keep `userData.quads` / `userData.ngons` right (`setPolygons`), then `vs.changed(geom)`.
- Shown names: axes are **Z up** in the UI (the scene is Y up inside — never rename the data, only the labels).
