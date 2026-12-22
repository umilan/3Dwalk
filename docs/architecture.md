# Architecture

FreeDee is a static web app: plain ES modules, no build step, no CDN. `index.html` loads `src/main.js` through an import map that points `three` and `three/addons/` at `vendor/three/`. Everything the app needs, including three.js 0.187 and three-mesh-bvh, is vendored in `vendor/` (versions and local fixes in `vendor/README.md`).

## Module map

| Area | Files | What they do |
|---|---|---|
| App | `main.js`, `help.js` | `class App` (one instance, `window.app`): wiring, UI panels, modes, the camera and movement loop, undo / redo, saving · the Help tab's text |
| Rendering | `viewer.js`, `outline.js`, `behind.js` | renderer, scene, lights, grid, ground plane, environment, ambient occlusion; selection and hover outlines; markers behind walls |
| Models | `models.js`, `loaders.js`, `usd-worker.js`, `pointclouds.js`, `scale.js`, `demo.js` | loaded model entries, file gathering and format dispatch, USD parsing in a worker, point cloud parsers, unit and up-axis detection, the demo house |
| Walking | `physics.js`, `input.js`, `pegman.js` | BVH collider and capsule controller, keyboard / mouse / touch / gyro, the drop-in figure |
| Layers | `tree.js`, `obb.js`, `materials.js` | the Layers panel, selection, show / hide / isolate, selection boxes; oriented bounding boxes; the Materials tab (rows grouped by `app.materialKeys`) |
| Transform | `gizmo.js` | the gizmo, the Transform section, typed edits, arrow-key nudges, moved layers in the session |
| Materials | `looks.js`, `texproj.js`, `colorpicker.js` | looks, Adjust (material overrides, texture tiling), texture projection, the inline colour picker |
| Measure | `measure.js`, `annotate.js` | dimension lines, rescale, occlusion behind walls · notes (numbered pins with a text board) |
| Mesh edit | `vertsel.js`, `meshops.js`, `draw.js`, `sculpt.js`, `symmetry.js`, `objsym.js`, `meshsym.js`, `tooldock.js`, `bartip.js`, `layermenu.js`, `selswitch.js`, `projgizmo.js`, `numdrag.js`, `markdrag.js`, `fatlines.js`, `boolean.js`, `caps.js`, `loopsel.js`, `areasel.js`, `elemsel.js`, `bridge.js`, `grow.js`, `subdivide.js`, `geomstate.js`, `flatten.js`, `holes.js` | point selection, delete, weld · Modeling tools (extrude, inset, bevel, their handles) · Draw (free polyline / knife) · Sculpt brush · Grow / shrink the selection · geometry snapshots for undo · flatten, fill holes |
| Brushes | `paint.js`, `simplify.js`, `brushkeys.js` | paint and clone, the simplify brush, shared brush keys |
| Lidar | `heal.js` + `healcore.js`, `align.js` + `aligncore.js` + `align-worker.js` | Heal (weld, charts, atlas, GPU bake), Align (FFT search, ICP, point pairs) |
| Saving | `exporter.js`, `savepanel.js`, `session.js`, `meshsave.js` | Save as… in the source format; session state in localStorage and files in IndexedDB |
| Misc | `settings.js`, `icons.js`, `version.js` | persistent settings, the SVG icon set, the app version |

`healcore.js` and `aligncore.js` have no three.js dependency, so they can also run in node for tests and in the align worker.

## The scene

```
scene
├── hemisphere light, sun
├── content            ← every loaded model
│   └── entry.wrapper  ← placement and unit scale (models.layout)
│       └── entry.orient   ← up-axis rotation (models.applyOrientation)
│           └── entry.inner    ← the file's own objects
└── helpers            ← grid, axes, ground plane, gizmo, outline quad, selection boxes …
```

A **model entry** (`app.models.entries[i]`) holds `{ id, name, wrapper, orient, inner, fileName, formats, metas, mpu, userScale, upAxis, detected, deleted, clips, … }`. `models.scaleOf(entry)` = `mpu × userScale`. Every change to entries emits a `change` event; `App` listens and rebuilds the collider, saves the session and re-renders the panels.

`models.detach(entry)` / `reattach(entry, index)` take a model out and put it back without disposing it (used by the undoable Remove); `models.remove(entry)` disposes it for good.

## The frame

`Viewer.tick()`:
1. runs the `updaters` (movement, gizmo, measure labels, painters …);
2. `outliner.render()` draws the selection / hover mask into a render target (only while something is outlined);
3. renders: with ambient occlusion through the `EffectComposer` (`RenderPass → GTAOPass → OutputPass`), then `renderAO()` draws the **overlays** (`viewer.overlays`: the gizmo root and the outline quad) on top, so AO never shades them; otherwise one plain `renderer.render`.

Anything that must stay out of AO and draw on top should be added to `viewer.overlays` as well as `viewer.helpers`.

## Selection and outlines

`TreePanel` (`app.tree`) owns the selection: `tree.selection` (array), `tree.selected` (primary), `setSelection(list, primary)`, `select(o)`. A selection change is recorded as an undo step (`kind: 'selection'`).

`Outliner` marks the meshes of the selection on layer 30 and of the hovered object on layer 31, renders a mask (r: selection whole, g: selection visible, b: hover whole, a: hover visible) and draws a full-screen quad that dilates the mask into a striped band. Non-mesh objects (points, lines, empties) get an `OrientedBoxHelper` instead.

## Markers behind walls

`behind.js` → `followBehind(obj, settingKey)` makes a marker follow a *Behind walls* setting (`show` / `faint` / `hide`) from the next frame on. It hooks `onBeforeRender` and, for *faint*, adds a depth-tested twin at full strength. Dimension lines use a ray test against the collider instead (`MeasureTool.behind`), because they lie on surfaces.

## Undo and redo

`app.pushUndo(entry)` puts a step on `app.undoStack` (at most 50; a new step clears the redo stack). An entry is:

```js
{
  undo: () => redo,   // undoes the change and returns a function that redoes it
                      // (which in turn returns the undo function again)
  noop?: () => bool,  // true: skip this step (e.g. a selection of layers that are gone)
  kind?: string,      // 'selection' | 'points' | 'visibility' | …
  drop?: () => void,  // called when the step falls off the end (free memory)
}
```

`undoDelete()` and `redo()` set `app._replaying` while they run, so code that records history must not record during a replay.

Existing recorders to reuse:

| Change | Recorder |
|---|---|
| object transforms | `gizmo.commit(states, label)` with `{ o, before, after }` snapshots |
| deleted layers | `app.layersUndo(app.removeLayers(parts))` |
| materials, looks, Adjust | `const before = app.matState(sel)` … change … `app.recordMaterial(sel, before, label, coalesceKey?)` |
| show / hide / isolate | `tree.visState()` … `tree.recordVisibility(before, label)` |
| model units / scale / up axis | `app.modelState(e)` … `app.recordModelState(e, before, label)` |
| mesh point edits | `vsel.pushUndo(geom, snap, verts, label)` |
| dimension lines | `measure.detach(list)` returns the undo |
| notes | `annotate.detach(note)` returns the undo |
| mesh topology (extrude, bevel, draw) | `geomState(geom)` before / after, `setGeomState` to swap |

A `coalesceKey` merges changes made within 1.5 s with the same key (slider and colour drags) into one step.

## Materials: looks and Adjust

A mesh keeps its file material in `userData.origMaterial`. `applyLooks(entry)` walks the model and, for each mesh, picks the material:
1. the nearest `userData.look` above it (`original` = the file's material, else a cached look material, or `copy` = another object's material);
2. then the merged `userData.matAdj` values above it (deeper layers win key by key) through `adjusted(material, adj)`, which returns a cached copy with colour, texture on / off, opacity, roughness, metalness, glow, double-sided or flat shading applied (Phong / Lambert are converted to Standard when roughness or metalness is set).

Looks and adjustments are saved with the session (`serializeLooks` / `restoreLooks`), and the exporter writes the shown material when it is a plain one.

## Settings and session

- `settings.js`: `DEFAULTS`, the live `settings` object, `setSetting(key, value)` (saves and notifies `onSettingChange` listeners). `load()` merges stored values over the defaults and holds one-time migrations.
- `session.js`: dropped files go to IndexedDB; the small state (units, scale, up axis, hidden / deleted / moved paths, measurements, looks, viewpoint) goes to localStorage, saved 300 ms after `session.saveState()`. Objects are addressed by child-index paths from `entry.inner`. Meshes changed in mesh edit (`markEdited`, called from `geometryEdited`) are stored whole in IndexedDB by `meshsave.js` (`geo:<source>:<id>` keys); the state lists `{ path, key }` per entry (`geos`), and they are put back after the layer edits and moves are replayed, so the last shape wins over any replay. Copies use `cloneGeom` so each keeps its own key. In mesh edit, Faces / Edges mode keeps the picked faces / edges by key (`elemsel.js`: `vs._es`); `vs.sel` holds their points for the tools, and tools read the faces / edges with `faceMask(vs, d)` / `edgeTest(vs, d)` rather than from the points.

## Walking

`buildCollider(content, groundGeoms)` merges every visible mesh into one BVH (`app.collider`); `objectForFace` maps a hit face back to its object. `Player` is a capsule controller with gravity, steps, crouch and fly. Hidden layers stop colliding because the collider is rebuilt from what is visible.

## Workers

- `usd-worker.js`: unzips and parses USD / USDZ off the main thread; `USDLoader.composeParsed` builds the scene.
- `align-worker.js`: runs `aligncore.align` for Lidar Align, with progress and cancel.
