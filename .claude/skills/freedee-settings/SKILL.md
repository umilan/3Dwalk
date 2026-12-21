---
name: freedee-settings
description: Add or change a persistent setting in the FreeDee app — DEFAULTS and migrations in src/settings.js, the row in the Settings tab (check / select / slider / colour tile), reacting to changes, and documenting it. Use when a feature needs a user preference.
---

# Settings in FreeDee

## 1. Default

Add the key to `DEFAULTS` in `src/settings.js`, with a short comment:

```js
behindMeasure: 'hide', // dimension lines behind walls: show / faint / hide
```

Settings are stored in localStorage (`3dwalk.settings.v1`) and merged over `DEFAULTS` by `load()`.

## 2. Migration (when renaming or changing a key)

In `load()`, convert the stored raw value once and delete the old key:

```js
if (raw.measureThrough != null) { if (raw.measureThrough === true) raw.behindMeasure = 'show'; delete raw.measureThrough; }
```

For a changed default that must reach existing users once, set a flag key (see `pivotBottom`).

## 3. The row

In `renderSettings()` (`src/main.js`), under the right section title (`Display`, `Tools`, `Panels`, `Layers`, `Phones`, `Loading`), with the builders defined there:

```js
rows.push(check('key', 'Label'));
rows.push(select('key', 'Label', [['value', 'Text'], …]));
rows.push(slider('key', 'Label', min, max, step, 'unit'));
rows.push(tile('key', 'Label'));          // colour
```

Inputs carry `data-key` / `data-slider` and are wired generically to `setSetting`. Walking settings belong in the Walk tab, scene settings in the Design tab.

## 4. Reading it

- Read `settings.key` where it is used; many things read it every frame (outline, measure, markers), so they need nothing more.
- For a one-time reaction use `onSettingChange((key, value) => …)`.

## 5. Document it

The setting's line in the README (Settings bullet or the feature it belongs to), the in-app Help, and `docs/user-guide.md` § Settings.
