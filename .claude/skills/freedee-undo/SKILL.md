---
name: freedee-undo
description: Make an action in the FreeDee app undoable — the app.pushUndo entry contract, the _replaying flag, coalescing slider drags, and the existing recorders for transforms, layers, materials, visibility, model settings, points and measurements. Use when adding or changing anything that alters the model or what the user sees of it.
---

# Undo in FreeDee

Every action that changes the model or what the user sees of it must be one ⌘Z step (⌘⇧Z redoes). Not in the history: camera, modes, tool and view settings, opening files.

## The contract

```js
app.pushUndo({
  undo,          // () => redo: undoes, returns a function that redoes and returns undo again
  noop,          // optional () => bool: skip the step when it no longer applies
  kind,          // optional label ('selection', 'points', 'visibility', …)
  drop,          // optional: free memory when the step falls off the 50-step stack
});
```

Write it as a self-referencing pair so redo → undo → redo keeps working:

```js
const undo = () => { apply(before); return () => { apply(after); return undo; }; };
app.pushUndo({ undo });
```

Common mistake: a redo that *calls* the next undo (`return this.detach(...)`) instead of returning it. Test undo → redo → undo.

`app._replaying` is true while an undo or redo runs: recorders must return early then, or a replay would push new steps.

## Reuse the recorders

| Change | How |
|---|---|
| object transforms | snapshots `{ o, before, after }` → `app.gizmo.commit(states, label)` |
| deleting layers | `app.pushUndo({ undo: app.layersUndo(app.removeLayers(parts)) })` |
| materials, looks, Adjust | `const before = app.matState(sel)`; change; `app.recordMaterial(sel, before, label, key?)` |
| show / hide / isolate | `const before = app.tree.visState()`; change; `app.tree.recordVisibility(before, label)` |
| model units / scale / up axis | `const before = app.modelState(e)`; change; `app.recordModelState(e, before, label)` |
| mesh point edits | `app.vsel.pushUndo(geom, snap, verts, label)` |
| dimension lines | `app.measure.detach(list)` returns the undo for a delete |
| layer selection | recorded by `tree.setSelection` automatically |

Combine two undos into one step with a combinator that runs both and returns a combined redo (see `deleteSelected` in `main.js`).

## Slider and colour drags

Pass a coalesce key (`recordMaterial(sel, before, label, \`adj|${key}|${uuids}\`)`): changes with the same key within 1.5 s update the top step's `after` instead of pushing a new one, so a whole drag is one step.

## Removing things

Don't dispose what an undo may bring back: take it out of the scene (`detach`) and dispose in `drop`, or keep it (dimension lines under a deleted layer stay attached to it so they return with it).

## After the step is applied

The apply function should refresh what depends on it: `applyLooks(entry)`, `app.models.layout()` + `emitChange()`, `app.tree.render()`, `app.renderSelection()`, `app.gizmo.sync()`, `app.session.saveState()`, and a short toast (`Undone: …` / `Redone: …`).

Update the README's undo list and `docs/user-guide.md` § Undo when a new kind of step is added.
