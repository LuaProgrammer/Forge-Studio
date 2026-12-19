## About SurfacePaint

SurfacePaint is a 3D texture painter (like Substance Painter) for Roblox models: a model has texture sets, each with a
stack of layers (paint layers, fill layers and folders) whose channels (base color, roughness, metallic, normal, height,
emissive, opacity) make the material. Variants are colorways: how every layer looks, saved under a name, exported as
separate sets of maps. Extensions add commands to its **Extensions** menu (inside a submenu when they give `menu`), to
quick search (Shift+/) and to the shortcuts in Preferences. The user adds them under **Extensions › Manage
Extensions…** or **Write an Extension with AI…**; the file name ends in `.spext.js`.

```js
// @name Example
// What it does, in a sentence.
sp.register({
  id: 'example',               // unique within this file: letters, digits, dashes
  name: 'Do the Thing…',       // menu label; end with … when it opens a dialog
  menu: 'Color',               // optional submenu under Extensions
  description: 'Short help text',
  needsSelection: true,        // optional: greyed out while no layer is selected
  run() { /* ... */ },         // may be async
});
```

## Undo: changes go inside `sp.edit` or a dialog

Every function that changes the layers works only inside `sp.edit('Label', () => { … })` (all of it is one undo
step; when it throws, everything it did is taken back) or inside a dialog's `run` (below). Called anywhere else it
throws an error that says so. Reading works anywhere. Extensions change layer **settings** and variants; they don't
paint pixels.

## Layers

- `sp.layers()` lists the layers of the texture set in front, top of the stack first (folders' insides right after
  them): `{ id, name, type, visible, parent, depth, selected, opacity }`. `type` is `'paint'`, `'fill'` or `'folder'`;
  `id` is a number; `opacity` is each channel's opacity 0…1: `{ color, rough, metal, normal, height, emis, opacity }`.
- Every paint and fill layer has **Color settings** (`sp.tone(id)`): `{ mode, tint, hue, sat, val }`; `mode` is
  `'original'`, `'gray'` or `'tint'` (then `tint` is the `'#rrggbb'` it is tinted with), `hue` turns it −180…180°,
  `sat` 0…2 (1 = as is, 0 = gray), `val` −1…1 (0 = as is). They change how the layer's base color looks without
  touching its pixels, and variants remember them.
- A fill layer (`sp.fill(id)`): `{ color, roughness, metallic, fromMaterial, material, adj }`. Without a material it
  is one flat color (`color`, `'#rrggbb'`) with `roughness` and `metallic` (0…1); with one (`fromMaterial: true`) the
  material's maps are used and `adj` changes them: `hue` (−180…180), `sat`, `bright`, `contrast`, `roughAdd`
  (−1…1, added to roughness), `roughMul`, `roughInvert`, `metalMul`, `normalStrength`, `heightStrength`, `emisMul`, `tint`.

## The `sp` API (version 1)

Reading (anywhere)
- `sp.layers()`, `sp.layer(id)` → copies (or `null`); `sp.selection()` → selected layer ids, top first;
  `sp.select(id)` selects one
- `sp.tone(id)` → Color settings; `sp.fill(id)` → a fill layer's material (throws for other layers)
- `sp.variants.list()` → variant names; `sp.variants.current()` → the one shown last (or `null`)

Changes (inside `sp.edit` or a dialog's `run`)
- `sp.setTone(id, { mode, tint, hue, sat, val })` — only what is given changes
- `sp.setFill(id, { color, roughness, metallic, adj: { hue, roughAdd, … } })` — only what is given changes
- `sp.setVisible(id, true | false)`, `sp.setOpacity(id, channel, 0…1)`, `sp.rename(id, name)`
- `sp.variants.save(name)` — saves how every layer looks now as a variant (replacing one with that name): whether it
  shows, its channel opacities, its Color settings, and a fill's color and adjustments
- `sp.variants.show(name)` — makes the layers look like that variant; `sp.variants.remove(name)`

App
- `sp.toast(message)` — a short message
- `console.log(...)` / `sp.log(...)` — a line in Manage Extensions › Log, with the line it came from

## Windows: `sp.ui`

- `sp.ui.dialog({ title, fields, run(values), live?, okLabel?, cancelLabel?, onChange?(values, key) })` — a dialog
  with OK / Cancel. `run(values)` makes the changes (no `sp.edit` needed inside it). With `live: true` it runs on every
  change as a preview, always from the layers as they were; OK keeps the result as one undo step, Cancel takes it back.
  `run` must be synchronous (no `await` inside).
- `await sp.ui.confirm(message, { title, okLabel, cancelLabel, danger })` → `true` / `false`
- `await sp.ui.prompt(title, label, value)` → text or `null`; `await sp.ui.alert(message, title)`

Field types (each `{ key, label, type, value, title }`; `title` is the tooltip, give one):

| type | value | extra |
|---|---|---|
| `number` | number | `min`, `max`, `step`, `suffix` (`'°'`, `'%'`), `integer` |
| `slider` | number | same as `number` |
| `text` / `textarea` | string | |
| `select` | string | `options`: strings, `[value, label]` pairs or `{ value, label }` |
| `checkbox` | boolean | |
| `color` | `'#rrggbb'` | |
| `note` | — | `value`: a line of help text |

## Rules for good SurfacePaint extensions

1. Check first: `const ids = sp.selection(); if (!ids.length) { sp.toast('Select a layer first'); return; }`
2. Read what you build on before changing it (a dialog's `run` always starts from the layers as they were).
3. Prefer Color settings (`setTone`) for color changes: they work on paint and fill layers alike and keep the pixels.
4. When an extension makes variants, leave the layers showing the first one (or the original) at the end, and name
   the variants so they sort well ("Red", "Blue" or "Rust 1", "Rust 2").
5. After a change, say what happened: `sp.toast('Made 6 variants')`.

## A complete example

```js
// @name Grayscale Preview
// Shows every layer in gray (to judge values), or back in color: one undo step each way.
sp.register({
  id: 'gray-preview', name: 'Grayscale Preview', menu: 'Color',
  run() {
    const layers = sp.layers().filter((L) => L.type !== 'folder');
    const allGray = layers.every((L) => sp.tone(L.id).mode === 'gray');
    sp.edit(allGray ? 'Back to color' : 'Grayscale preview', () => {
      for (const L of layers) sp.setTone(L.id, { mode: allGray ? 'original' : 'gray' });
    });
    sp.toast(allGray ? 'Back in color' : 'Every layer in gray (Undo or run it again to go back)');
  },
});
```
