---
name: freedee-toolbar-tool
description: Add a tool to FreeDee's bottom toolbar or one of its menus (Select, Add, Measure, Tools) — the menu item, setTool wiring, the button's swapped icon, clicks in the view and while walking, overlays positioned per frame, and saving with the session. Use for tools like Measure, Annotation, Paint or Simplify.
---

# Toolbar tools

## A tool in a menu

- Menus are `initToolMenus()` in `main.js`: `{ el, title, items: () => [{ id, label, ic, key, on, title }], pick(id) }`. Add the item; `pick` calls `this.setTool('<tool>')` (leave mesh edit first if the tool doesn't work there).
- `setTool(t)` calls every tool's `setActive(on)` — add yours.
- The menu button shows the running tool's icon: `syncOselButton()` (`set('measure', this.tool === 'annotate' ? 'note' : 'measure')`), and counts as on in `updateToolbarState()` (`toolId`).

## Clicks in the view

- 3D view: the `'click'` handler in `bindInput()` — `this.pick(info, { select: false })` for tools that must not select, then `this.<tool>.add(hit)`.
- Walking: the same handler's crosshair branch (`hitW`); free the mouse (`input.exitLock()`) before opening any typing UI.
- `this.toolDone()` ends one-off tools (Settings → Tools: back to Select).

## Things that live in the scene

- Attach them to the object under the click (`hit.object`, a point in its local space) so they move, hide and go with it; position DOM overlays per frame in an `update()` called from the app's frame loop (next to `this.measure.update()`), hidden when their object is hidden or behind the camera, faint / hidden behind walls via `this.measure.behind([point])` and `settings.behindMeasure`.
- Save with the session: `serialize(entry)` (paths from `entry.inner`) in `session.js`'s state, `restore(entry, list)` next to `this.measure.restore` in `main.js`.
- Overlays: append to `#stage`; stop `pointerdown` on them so clicks don't reach the scene; `keydown` inside text fields must not trigger shortcuts (`stopPropagation`).

## Finish

One ⌘Z per create / delete / edit (`freedee-undo`), the Help / README / user guide, a headless test that clicks the canvas and reads the tool's state from `window.app`.

## Settings box

A tool with settings has a `.tool-box` element in `index.html`; add its id and name to `BOXES` in `src/tooldock.js` so it docks at the top of the right panel's Design tab while the panel is open (it floats over the view only when the panel is closed). Only actual tools go in the bar — one-step actions on the selection go in the right panel (docs/principles.md §8).
