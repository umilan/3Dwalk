---
name: freedee-panel-ui
description: Add controls to the FreeDee Design or Settings panels in the app's Figma-like style — rows, segmented switches, slider fields, colour tiles with the inline picker, subgroups and CSS conventions. Use when building or restyling UI in the right or left panel.
---

# Panel UI in FreeDee

The look is Figma-like: dark panels, compact rows, outlined subgroups, blue accent.

## Rules

- Spacing in multiples of 8 px (4 px only inside dense controls); use the CSS variables in `css/app.css` (`--accent`, `--surface-*`, `--text`, `--text-dim`, `--border`, `--radius`, …), never raw colours for UI chrome.
- Every clickable thing has hover and active states and `cursor: pointer`; disabled buttons say why in `title`.
- Labels are short; explanations go in `title` tooltips.
- Anything with a default carries `data-default` so a double-click resets it.

## Building blocks (in `src/main.js`)

| Need | Use |
|---|---|
| a labelled row | `<div class="row"><label for="id">Label</label>…control…</div>` |
| an outlined group of options | `<div class="subgroup">…rows…</div>` |
| a slider with a number field | `this.sliderField(id, { min, max, step, value, def, unit })`, wired with `this.bindSliderField(el, id, (v) => …)` |
| a colour | `this.colorTile(id, value, label)` + `<div class="cp-pop" data-for="id" hidden></div>`, wired with `this.bindColorTile(el, id, { value, def, label, onInput, rerender })` |
| a switch of options | `<div class="segmented" role="radiogroup">` with `<button role="radio" aria-checked class="active">`; `.segmented.small` for a second level |
| a section title | `<div class="section-title">Title</div>` (with `<span class="sec-count">` for a count) |
| an icon | `icon('name')` from `src/icons.js` |
| a toast | `app.toast(text, '' | 'warn' | 'error', ms)` |

The Design tab is re-rendered by `app.renderSelection()` / `app.renderDesign()`; Settings by `app.renderSettings()`. Bind events after each render (the HTML is rebuilt).

## Values that change live

Apply on `input` (drag), record one undo step per drag with a coalesce key (see the `freedee-undo` skill), and avoid re-rendering the panel mid-drag (it would drop the pointer). Re-render on `change` if other rows depend on the value.

## Check it

Screenshot the panel at `deviceScaleFactor: 2` in headless Chromium and look at it: alignment, spacing, long labels, and the narrow phone layout (bottom sheet) if the row is long.
