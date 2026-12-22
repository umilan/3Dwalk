# Product principles

How FreeDee should feel, and the rules every feature follows. When a request leaves a choice open, decide by these.

## 1. Feels like Figma, works like a 3D tool

- The panels, menus, segmented switches, fields and icons follow Figma's quiet style (see the `freedee-panel-ui`
  skill): 8 px grid, dim labels, one accent colour, hover and pressed states on everything clickable.
- Selecting, grouping, renaming, duplicating, nudging and the layer tree behave as in Figma: a click picks the group,
  a double-click goes deeper, ⌘-click the deepest; ⌘G / ⇧⌘G, ⌘D, Alt-drag duplicates, ⌘R renames.
- Modeling follows what 3D tools taught people (Blender, SketchUp, Shapr3D): tools with handles, typed amounts,
  Shift for steps, Alt for the opposite.

## 2. Nothing is lost

- **One ⌘Z per action.** Every change to the model or what is shown of it can be undone and redone; a slider drag
  or a run of typing is one step.
- **The session remembers.** Reloading the page brings back the open files and everything done to them.
- **Cancelling is free.** Esc ends any tool or drag without a change; an empty new thing (a note, a line) simply
  goes.

## 3. Direct, then exact

- First the direct way: drag a handle, brush, click on the model. Then the exact way: type a value (with units:
  12cm, 0.5m, 45") and press Enter.
- A readout by the pointer shows what a drag does while it happens.
- Keys: a tool's letter turns it on, the same letter again turns it off (back to Select). After a one-off action
  the tool returns to Select (Settings → Tools).

## 4. Shift, Alt, ⌘ mean the same everywhere

| Key | Means |
|---|---|
| Shift | add (selection, Sculpt out) · snap / steps (moves, angles, amounts) |
| Alt | remove / the opposite (selection, Sculpt in) · duplicate while dragging (objects) · extrude while dragging a gizmo arrow (mesh edit) |
| ⌘ / Ctrl | orbit while a tool is on · the deepest object on click · app commands |
| Space | pan (3D view) · jump / fly (walking) |
| [ ] | brush size (Paint, Simplify, Sculpt, brush selection) |

## 5. The model is the user's

- Never change the file's data without being asked; the file's materials, UVs and transforms can always be reset.
- Units are real: lengths show in mm / cm / m (Settings), the axes read Z up.
- Large files must stay usable: work on welded points, BVHs for picking, work spread over frames, progress with
  Cancel for long jobs.

## 6. Say what happened

- A short toast after an action: what it did and how to undo it.
- Disabled controls say why in their tooltip; empty states say what to do.
- Tips by the pointer, not modal dialogs; the only dialogs are questions that need an answer (Add or Replace?).

## 7. Small screens and pens count

- Everything works by touch: long-press for what hover does, bottom sheets on phones, the walk sticks.
- Pens (Apple Pencil): pressure where it means something (Sculpt), hover shows the brush.

## 8. Tools are ways of working; actions are things done to the selection

- **Tool** (bottom bar, a key such as E, I, B, S): a mode you stay in and work with in the view — drag a handle,
  brush, click points. It lights up while on and Esc leaves it. Extrude, Inset, Bevel, Draw, Sculpt, Simplify,
  Paint, Measure, the Select shapes.
- **Action** (right panel, often ⌘-key): one step done to what is selected — Grow / Shrink, Weld, Delete,
  Flatten, Subdivide, Symmetry, Flip normals. It is greyed out until there is a selection it applies to, and is
  never in the bottom bar.
- **A tool's settings** sit in the right panel: in mesh edit under Tools (`vertsel.renderOp`), otherwise at the top
  of Design under the tool's name (`tooldock.js`). Only while the right panel is closed does a settings box float
  over the view. Don't add a new floating box.


## 9. One control per amount, and the view follows it

- An amount in a tool's or an action's settings is a **slider with its value shown** next to it (`liveslider.js`,
  `sliderField` in Settings) — never a slider plus a typed field. Exact typed values are for the Transform and
  shape fields (§3).
- Dragging it changes the view as it moves, so you know where to stop: settings that belong to an action already
  done redo that action (one ⌘Z), and the panel is not rebuilt until you let go.
- An action's settings appear once the action is used (Grow, Weld, Bridge, Flatten); anything else hides them.
