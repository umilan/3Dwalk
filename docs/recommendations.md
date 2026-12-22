# Recommendations

Where the code base stands (v0.279.0) and what would make it easier to grow. Ordered by value for the effort.

## Done in this pass

- **`src/help.js`**: the Help tab's text moved out of `main.js` (−85 lines of 300-character template lines).
- **`src/geomstate.js`**: one `geomState` / `setGeomState` for mesh undo instead of three hand-copied versions (extrude / inset, bevel, draw) that had to be kept in step by hand (the `ngons` field had to be added to each).
- **`CLAUDE.md`**, **`docs/principles.md`**, **`docs/glossary.md`**, and the skills `freedee-mesh-tool` and `freedee-toolbar-tool` — the rules, the vocabulary and the two most common kinds of change written down. Project skills renamed `freedee-*`.

## 1. Split `main.js` (4,600 lines, ~160 methods) — high value

`App` is wiring, toolbar, every panel, input dispatch, file opening, the frame loop and undo in one class. Biggest pieces: `bindInput()` (~290 lines, one `switch` of actions), `buildToolbar()` + `initToolMenus()`, `renderSettings()`, `_renderSelection()`, `renderScene()`.

Suggested modules, moved one at a time (each a mechanical move plus `this.app` instead of `this`):

| New module | Takes |
|---|---|
| `actions.js` | the action `switch` from `bindInput()` → a table `{ actionName: (app) => … }` (also gives a list for a future shortcut editor) |
| `toolbar.js` | `buildToolbar`, `initToolMenus`, `updateToolbarState`, `syncOselButton`, the walk bar |
| `panels/settings.js`, `panels/selection.js`, `panels/scene.js` | the Settings tab, the Selection / Material sections, the Scene section |
| `undo.js` | `pushUndo`, `undoDelete`, `redo`, the stack, `recordMaterial`-style recorders |
| `files.js` | `openFiles`, `askOpen`, `loadFiles`, `groupFiles` |

Keep `App` as the owner of shared state and the place where modules meet.

## 2. Restructure the long help paragraphs — high value for users

Each feature appended a sentence after the last one, so the Help tab, `README.md` and `docs/user-guide.md` each have one paragraph of 12–22,000 characters that reads like a changelog. Proposal:

- `docs/user-guide.md` becomes the single source, with one section per area (Selecting, Transform, Materials, Mesh edit → Modeling / Draw / Sculpt, Measure & notes, Walking, Files).
- The Help tab shows the shortcut table plus short topic cards that link to the guide's sections (or the guide rendered from a small Markdown file at build-free runtime).
- `README.md` keeps a short feature list and links to the guide.

This also removes the "three places" rule.

## 3. Automated tests — high value

Everything is tested by hand-written Playwright scripts that live outside the repo. Put them in:

- `tests/` with a tiny runner (`node tests/run.mjs`: starts a static server, runs each `*.test.mjs` against `window.app`, prints pass / fail). The scripts used for this session (draw, bevel, extrude, sculpt, notes, image plates, panel layout) are a ready start.
- Pure-logic tests in node for `healcore.js`, `aligncore.js`, `primitives.js`, `texproj.js`, `geomstate.js`.
- A GitHub Action next to `pages.yml` that runs both on every push, so a broken module (like v0.268) can't deploy.

## 4. One place for "things pinned to the model" — medium

Dimension lines, notes, and (next) any marker repeat the same code: anchor path from `entry.inner` (`path.unshift` appears in 5 files), local point, per-frame screen placement, behind-walls test, detach / attach for undo, session save. A small `pins.js` (`anchorPath`, `fromPath`, `project`, `behind`) would shrink `measure.js` and `annotate.js` and make the next one (photos, hotspots, issues) quick.

## 5. Mesh-edit core — medium

- `vs.data()` (welded points) is rebuilt from scratch after every change; Sculpt and the gizmo patch `gp` by hand. A `MeshEditData` class with `refresh(changedPoints)` would keep picking, selection drawing and BVH refits consistent.
- Topology operations each rebuild faces from the index (`meshFaces` in draw.js, the face builder in bevel). One shared `faceLoops(geom)` / `rebuild(geom, loops)` (draw.js has the general one) would remove ~150 lines and make new tools (loop cut, bridge, subdivide) straightforward.
- Texture projection should re-run after a mesh edit when it is not Unwrap.

## 6. Settings and storage — low effort

- The storage keys still read `3dwalk.*` (kept on purpose). If a clean name matters, add a one-time copy to `freedee.*` in `settings.js` `load()` and `session.js`, then switch.
- The Shortcuts list in Settings is hidden until shortcuts can be edited; the action table from §1 is what an editor would list.

## 7. Feature ideas that fit the principles

- Symmetry next steps: live copies of whole groups that gain or lose children (today the copy shares meshes only while both have the same number of them); a radial / array mode on the same panel.

- Sculpt: X symmetry, Inflate, Pinch / crease, a mask from the selection, falloff presets, dynamic subdivision for low-poly meshes.
- Notes: a list in the left panel (jump to a note, reorder), a colour per note, @mentions or an author once there is sharing, export as a PDF / CSV issue list.
- Image plates: lock to a wall (place on the surface under the drop point), opacity slider for tracing, a "reference" flag that keeps them out of export.
- Measure: area and angle, running total of a polyline.
