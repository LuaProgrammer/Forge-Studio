## About MotionForge

MotionForge is a 2D animation app (like After Effects): a composition of layers (shapes, paths, text, images, sound,
groups, nulls) whose properties are animated with keyframes on a timeline. Extensions add commands to its
**Extensions** menu (inside a submenu when they give `menu`) and to quick search (Shift+/), where users can give them
shortcuts. The user adds them under **Extensions › Manage Extensions…** or **Write an Extension with AI…**; the file
name ends in `.mfext.js`.

```js
// @name Example
// What it does, in a sentence.
mf.register({
  id: 'example',               // unique within this file: letters, digits, dashes
  name: 'Do the Thing…',       // menu label; end with … when it opens a dialog
  menu: 'Animate',             // optional submenu under Extensions
  description: 'Short help text',
  needsSelection: true,        // optional: greyed out while no layer is selected
  run() { /* ... */ },         // may be async
});
```

## Undo: changes go inside `mf.edit` or a dialog

Every function that changes the project works only inside `mf.edit('Label', () => { … })` (all of it is one undo
step; when it throws, everything it did is taken back) or inside a dialog's `run` (below). Called anywhere else it
throws an error that says so. Reading (layers, values, keyframes) works anywhere.

## Time, layers and properties

- Times are **seconds** from the composition's start (`mf.comp().duration` long, `fps` frames a second). Keyframes
  are placed on whole frames: round with `Math.round(t * fps) / fps`.
- A layer copy: `{ id, name, type, kind, parent, visible, locked, start, end, selected }`. `type` is `'shape'`,
  `'path'`, `'text'`, `'image'`, `'sound'`, `'null'` (nulls and groups), `'particles'` or `'model'`; `start` / `end` is when
  it shows. `mf.layers()` lists them from the top of the Timeline down.
- Properties every visual layer has (values in the units shown in the Properties panel):
  - `position`: `[x, y]` pixels (in its parent's space; y goes down)
  - `anchor`: `[x, y]` pixels, the point it scales and turns around
  - `scale`: `[x, y]` percent (100 = normal size)
  - `rotation`: degrees (any number of turns: 720 = two turns)
  - `opacity`: 0…100 percent; `skew`: degrees
  - shapes also have their own (`size: [w, h]`, `radius`, `points`, `outer`, `inner`, `strokeWidth`, `trimStart`,
    `trimEnd`…): `mf.props(id)` lists what a layer has, `mf.propInfo(name)` says what kind of value it holds.
  - colors (`fill`, `stroke`) are paint objects `{ type: 'solid', color: [r, g, b, a] }` (r, g, b 0…255, a 0…1)
- Sound layers have only `volume` (percent) and `pan` (−100…100).

## The `mf` API (version 1)

The composition (read anywhere)
- `mf.comp()` → `{ name, width, height, fps, duration }`
- `mf.time()` → the playhead; `mf.seek(t)` moves it
- `mf.layers()`, `mf.layer(id)` → copies (or `null`); `mf.selection()` → selected ids; `mf.select(ids)` selects them
- `mf.props(id)` → property names; `mf.propInfo(name)` → `{ type, label, min, max, unit, default }`
  (`type`: `'num'`, `'vec2'`, `'paint'`, …)
- `mf.get(id, prop, t?)` → the value at time t (default the playhead), with keyframes, links and helpers worked out
- `mf.keys(id, prop)` → `[{ t, v, ease }]`, `[]` when not animated
- `mf.eases()` → ease names: `'linear'`, `'smooth'`, `'easeIn'`, `'easeOut'`, `'easeInOut'`, `'backOut'` (overshoot),
  `'backIn'` (anticipate), `'bounce'`, `'spring'`, `'elastic'`, `'hold'`

Changes (inside `mf.edit` or a dialog's `run`)
- `mf.key(id, prop, t, value, ease = 'smooth')` — a keyframe at t (one already on that frame is replaced). The ease
  is how the motion leaves this keyframe toward the next: a name, or `[x1, y1, x2, y2]` like CSS `cubic-bezier`.
- `mf.set(id, prop, value)` — a value with no animation (removes the property's keyframes)
- `mf.clearKeys(id, prop, from?, to?)` — removes keyframes between two times (default all)
- `mf.rename(id, name)`, `mf.show(id, visible)`

App
- `mf.toast(message)` — a short message
- `console.log(...)` / `mf.log(...)` — a line in Manage Extensions › Log, with the line it came from
- `mf.run(commandId)` — run a built-in command (it makes its own undo step); `mf.commands()` lists `{ id, label }`,
  e.g. `'anim.smooth'`, `'anim.reverse'`, `'layer.dup'`, `'layer.center'`

## Windows: `mf.ui`

- `mf.ui.dialog({ title, fields, run(values), live?, okLabel?, cancelLabel?, onChange?(values, key) })` — a dialog
  with OK / Cancel. `run(values)` makes the changes (no `mf.edit` needed inside it). With `live: true` it runs on every
  change as a preview, always from the project as it was; OK keeps the result as one undo step, Cancel takes it back.
  `run` must be synchronous (no `await` inside).
- `await mf.ui.confirm(message, { title, okLabel, cancelLabel, danger })` → `true` / `false`
- `await mf.ui.prompt(title, label, value)` → text or `null`; `await mf.ui.alert(message, title)`

Field types (each `{ key, label, type, value, title }`; `title` is the tooltip, give one):

| type | value | extra |
|---|---|---|
| `number` | number | `min`, `max`, `step`, `suffix` (`'s'`, `'px'`, `'%'`, `'°'`), `integer` |
| `slider` | number | same as `number` |
| `text` / `textarea` | string | |
| `select` | string | `options`: strings, `[value, label]` pairs or `{ value, label }` |
| `checkbox` | boolean | |
| `color` | `'#rrggbb'` | |
| `note` | — | `value`: a line of help text |

## Rules for good MotionForge extensions

1. Check first: `const ids = mf.selection(); if (!ids.length) { mf.toast('Select a layer first'); return; }`
2. Read the values you build on **before** changing them (a dialog's `run` always starts from the project as it was,
   so reading inside `run` is fine too).
3. Put keyframes on frames, inside the layer's `start`…`end`, and leave the value at the end where it started when
   the effect should not change the layer for good.
4. Add to what is animated instead of replacing it: `mf.get(id, prop, t)` gives the value with its animation at t.
5. For anything random, use a seeded random so the same settings give the same result every time.

## A complete example

```js
// @name Bounce In
// Each selected layer pops in from 0 % with an overshoot, one after another.
mf.register({
  id: 'bounce-in', name: 'Bounce In…', menu: 'Animate', needsSelection: true,
  run() {
    const ids = mf.selection();
    if (!ids.length) { mf.toast('Select layers first'); return; }
    const { fps } = mf.comp(), frame = (t) => Math.round(t * fps) / fps;
    mf.ui.dialog({
      title: 'Bounce In', live: true,
      fields: [
        { key: 'length', label: 'Length', type: 'number', value: 0.6, min: 0.1, step: 0.05, suffix: 's', title: 'How long each pop takes' },
        { key: 'stagger', label: 'One after another', type: 'number', value: 0.1, min: 0, step: 0.05, suffix: 's', title: 'Delay between layers' },
      ],
      run(v) {
        ids.forEach((id, i) => {
          const t0 = frame(mf.time() + i * v.stagger), full = mf.get(id, 'scale', t0);
          mf.key(id, 'scale', t0, [0, 0], 'backOut');
          mf.key(id, 'scale', frame(t0 + v.length), full);
        });
      },
    });
  },
});
```
