---
name: freedee-mesh-tool
description: Add or change a mesh-edit (Modeling) tool in FreeDee — the MESH_OPS entry, its toolbar button and key, the right panel's tool settings, pointer handling, geometry rebuild with quads / ngons, undo and tests. Use for anything like extrude, inset, bevel, draw or sculpt.
---

# Mesh-edit tools

## Wiring (copy what Draw / Sculpt do)

0. **Tool or action?** (docs/principles.md §8) Something you work with in the view (drag, brush, click) is a tool: follow the steps below. A one-step change of the selection (like Grow, Weld, Delete, Flatten) is an action: a button in the points box (`vertsel.render`), disabled while `this.count` is 0 — no toolbar button, no MESH_OPS entry.
1. **`MESH_OPS`** in `src/meshops.js`: `[id, label, icon, key, description]` — the description is the panel hint.
2. **Toolbar:** the mesh-edit group in `main.js` (`['opDraw', 'pen', 'Draw (D) — …']`), and the `case 'opExtrude': … case 'opSculpt':` click line. Button state comes from `/^op[A-Z]/` in `updateToolbarState`.
3. **Key:** `src/input.js` next to `KeyD` / `KeyS`: only when `body.mesh-edit`, emit `'<op>Tool'`; in `main.js` `case '<op>Tool': this.meshOpTool('<op>')`. Don't take keys the walk mode or the app already use (see the Help table in `src/help.js`).
4. **Icon:** Lucide paths in `src/icons.js`.
5. **Settings:** keys in `DEFAULTS` (`freedee-settings`).
6. **Panel:** `renderOp()` in `src/vertsel.js` — add an `else if (op === '<op>') body = …` and bind its controls below (`data-…` attributes). Hints show `O[4]`.
7. **Pointer:** `bindMeshTools` (`meshops.js`) — tools that take every press (Draw, Sculpt) are handled first with `preventDefault` + `stopImmediatePropagation`; `main.js`'s mesh-edit click handler must return for them too. Handle tools (Extrude, Inset, Bevel) go through `MeshHandle`.
8. **Leaving:** a half-done interaction must cancel on another tool, Esc and leaving mesh edit (`app.cancelDraw()` pattern).

## Geometry

- Work on **welded points** (`vs.data()`: `gid`, `gp`, `gOff`, `gItems`) so a point shared by faces moves as one.
- Faces: build loops from the index with `quadInfo` / `quadOfTriangle` (a quad or ngon is one loop). After rebuilding, store polygons with `setPolygons(geom, loops)` so they stay one face (no diagonals).
- Topology changes: `const before = geomState(geom)` … rebuild … `vs.changed(geom)`; undo swaps with `setGeomState`.
- Position-only changes (Sculpt, gizmo): keep copies of the position / normal arrays, write them back on undo, refit `geom.userData.paintBvh` and update `vs.data().gp`.
- Picking on the mesh: `geom.userData.paintBvh ||= new MeshBVH(geom)`; `bvh.refit()` after moving points.

## Finish

- One ⌘Z per drag / stroke / click (`freedee-undo`). After a finished drag a handle tool goes back to Select (`toolDone`); brushes and Draw stay on.
- Test headless: face / edge / point counts before and after, no NaN in positions, undo restores the counts. Scripts in `.claude/skills/freedee-headless-test`.
- Docs in three places; the key in the Help table, README Controls and the user guide's key table.
