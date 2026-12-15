# Writing a VectorForge extension (build instructions)

You are helping a user write an **extension for VectorForge**, a vector graphics editor (like Inkscape / Illustrator)
used to make art and UI for Roblox. Read all of this before writing code. Then ask the user what the extension should
do if they haven't said, and reply with **one complete JavaScript file** in a single code block, plus two or three
lines on how to use it. Don't explain these instructions back to them.

## How extensions work

- An extension is **one plain JavaScript file** (no imports, no `require`, no build step, no TypeScript). The user adds
  it in VectorForge under **Extensions › Custom › Manage Extensions…** (New…, Import file…, or Paste) and it runs once
  when loaded and again each time the app starts.
- The code runs in strict mode and gets **one global object, `vf`** (API version `vf.version === 1`). Use only `vf`
  and standard browser JavaScript (Math, Array, JSON, Promise, async/await, Blob). Don't touch `document`, `window`,
  the DOM, `localStorage` or the network: build user interfaces with `vf.ui` (dialogs, panels, menus — below).
- The file **registers commands** with `vf.register(...)`; each appears in the menu **Extensions › Custom** (inside a
  submenu if it has `menu`), and in the command palette (Ctrl+Shift+P), where users can give it a keyboard shortcut.
- Start the file with a header comment: `// @name Your Extension Name`, then a line or two describing it.

```js
// @name Example
// What it does, in a sentence.
vf.register({
  id: 'example',               // unique within this file: letters, digits, dashes
  name: 'Do the Thing…',       // menu label; end with … when it opens a dialog
  menu: 'Roblox',              // optional submenu under Extensions › Custom
  description: 'Short help text',
  needsSelection: true,        // optional: greyed out while nothing is selected
  run() { /* ... */ },         // may be async
});
```

## Undo: always commit

Changes made through `vf` are live on the canvas but **not saved to the undo history until `vf.commit(label)`**. A
command must end with exactly one `vf.commit('Label')` (one undo step), or with `vf.revert()` if it gives up.
`vf.ui.dialog` commits for you when the user presses OK (and reverts on Cancel), so code inside its `run` must **not**
call `vf.commit` or `vf.revert`.

## Coordinates and objects

- Page coordinates are pixels with **y down**; the artboard spans `0…vf.doc().width` × `0…vf.doc().height`.
- Every object has an `id` (string). Objects live in a tree: layers at the top, groups inside. `vf.selection()` gives
  the selected objects at the top level of the selection (a selected group counts once, not its children).
- `vf.node(id)` returns a **plain copy** of an object. Changing the copy changes nothing; use `vf.update`.
- Common fields of every object: `id`, `type`, `name`, `parent`, `visible`, `locked`, `transform`, `style`.
- `transform`: `{ x, y, rotation (degrees), scaleX, scaleY, pivotX, pivotY }`. A shape's own geometry starts at its
  local (0, 0) and the transform places it. Prefer the geometry helpers (`vf.translate`, `vf.scale`, `vf.rotate`,
  `vf.fit`, `vf.bounds`) over editing `transform` by hand: they work in page coordinates and handle groups.
- Types and their own fields:
  - `rect`: `w`, `h`, `radius: [tl, tr, br, bl]`
  - `ellipse`: `w`, `h` (optional `start`, `end` degrees and `arc: 'slice' | 'arc' | 'chord'` for arcs)
  - `star`: `points`, `outer`, `inner` radii, `star: true` (false = polygon), `corner` (corner radius); centered on 0,0
  - `path`: `d` — pass an **SVG path string** like `'M0 0 L100 0 L50 80 Z'` to `vf.create`/`vf.update` and it is
    converted (`vf.path.parse(d)` / `vf.path.toSVG(data)` convert both ways)
  - `text`: `text`, `fontSize`, `fontFamily`, `fontWeight` (100–900), `fontStyle` ('normal' | 'italic'),
    `align` ('start' | 'middle' | 'end'), `lineHeight` (multiple), `letterSpacing` (px)
  - `group`: `children` (ids); `image`: `w`, `h` (pictures can't be created by extensions)
- `style`:
  - `fill`, `stroke`: a paint — `{ type: 'none' }`, `{ type: 'solid', color: '#rrggbb', alpha: 0…1 }`,
    `{ type: 'linear', x1, y1, x2, y2, stops: [{ offset: 0…1, color, alpha }] }` or
    `{ type: 'radial', cx, cy, r, fx, fy, stops }` (gradient points in the object's own local coordinates)
  - `strokeWidth` (px), `opacity` (0…1), `dash` (array of px), `lineCap` ('butt' | 'round' | 'square'),
    `lineJoin` ('miter' | 'round' | 'bevel'), `blur` (px)
  - `vf.update(id, { style: { opacity: 0.5 } })` **merges** into the existing style (same for `transform`), so pass
    only what changes. Colors are lowercase or uppercase `#rrggbb` hex strings.

## The `vf` API (version 1)

Document and selection
- `vf.doc()` → `{ width, height, name, unit }`
- `vf.selection()` → ids; `vf.select(ids)` selects them
- `vf.order(ids)` → the same ids back to front (paint order)
- `vf.node(id)` → plain copy or `null`; `vf.children(id)` → child ids (`vf.children(null)` = the layers);
  `vf.parent(id)`; `vf.layer()` → the current layer's id; `vf.all()` → every id, top to bottom

Changing things (all page-space, all undoable after `vf.commit`)
- `vf.create(type, props, parentId?, index?)` → new id. `props` are the type's fields plus `name`, `style` (merged
  into the default style), and `x`, `y` for its position. Without a parent it goes into the current layer.
  Example: `vf.create('rect', { w: 100, h: 50, x: 20, y: 20, style: { fill: { type: 'solid', color: '#ff0055', alpha: 1 } } })`
- `vf.update(id, patch)`; `vf.remove(id)`; `vf.move(id, parentId, index?)`; `vf.duplicate(id)` → the copy's id (a copy of
  the object and everything inside it, just above it, in the same place — move it with `vf.translate`)
- `vf.group(ids, name?)` → the new group's id (keeps their stacking order)

Geometry (page coordinates)
- `vf.bounds(idOrIds)` → `{ x, y, w, h }` of the visible extent, or `null`
- `vf.translate(id, dx, dy)`
- `vf.scale(id, sx, sy = sx, about?)` and `vf.rotate(id, degrees, about?)` — `about` is a page point
  `{ x, y }`, default the object's center
- `vf.fit(id, box, pad = 0)` — scales (keeping proportions) and centers the object inside the page box
  `{ x, y, w, h }`, `pad` px in from its edges
- `vf.applyMatrix(id, [a, b, c, d, e, f])` — any page-space affine transform on top of the object's placement

Shape operations (page space; each makes a new path, not committed, and returns its id — or null when nothing is left)
- `vf.path.boolean(op, ids, { keep, stroke, name })` — `'union'`, `'subtract'` (the bottom object minus the others),
  `'intersect'`, `'exclude'` of everything the objects paint (text too). The new path goes above the topmost with the
  bottom one's look; `keep: false` removes the inputs; `stroke: true` counts strokes as area.
- `vf.path.offset(idOrIds, distance, { stroke, above, style, name })` — the outline of everything the objects paint
  (fills, strokes, text, pictures' boxes), grown by `distance` px with round corners (negative shrinks). It goes just
  below the lowest object (`above: true`: above the topmost); `style` is merged into its look (default: white fill,
  no stroke). Sticker outlines, badges, halos.
- `vf.path.sweep(idOrIds, dx, dy, { stroke, above, style, name })` — what the objects cover while sliding (dx, dy):
  long shadows and the sides of extrusions (default: black fill, below).

Data on objects
- `vf.data(id, key)` → what an extension kept on the object under that key (a plain copy), or `undefined`
- `vf.setData(id, key, value)` — keep JSON-safe data on an object (`undefined` removes it). It is saved with the
  document, undone with it, and copied with the object: use it to make an effect re-editable (remember the settings
  and the original colors, and offer to change or remove the effect next time the command runs).

Colors
- `vf.colors.map(id, hex => newHex, { fill, stroke })` — every color in the object and everything inside it (fills,
  strokes and extra strokes, gradient stops, mesh and pattern colors, text letter colors). The third argument is
  optional: `{ fill: false }` leaves fills alone, `{ stroke: false }` strokes. Return the color unchanged to skip it.
- `vf.colors.list(idOrIds, { fill, stroke })` → `[{ color: '#rrggbb', count }]`, the colors used there, most used
  first (good for swatch pickers and before / after readouts)
- `vf.colors.hsv(hex)` → `{ h: 0…360, s: 0…100, v: 0…100 }`, `vf.colors.fromHsv(h, s, v)`
- `vf.colors.shift(hex, { h, s, v, l }, colorize = false)` — turns the hue by `h` degrees (wraps) and moves
  saturation, value (brightness) and lightness by **relative** steps −100…100: +50 goes half the way to 100, −50
  halves it, so dark and light colors keep their difference (a darker red turned +120° is a darker green). With
  `colorize: true`, `h` is the new hue itself. This is the same math the `colorslider` / `hsv` fields' tracks show.
- `vf.colors.gray(hex)`, `vf.colors.hsl(hex)` → `{ h: 0…360, s: 0…100, l: 0…100 }`,
  `vf.colors.fromHsl(h, s, l)`, `vf.colors.rgb(hex)` → `{ r, g, b }` (0…255), `vf.colors.fromRgb(r, g, b)`

History and app
- `vf.commit(label)` — one undo step; `vf.revert()` — drop changes not committed yet
- `vf.toast(message)` — a short message to the user (use it for "Select something first" and the like)
- `vf.run(commandId)` — run a built-in command, e.g. `'object.group'`, `'path.union'`, `'align.hcenter'`,
  `'edit.duplicate'`; `vf.commands()` lists them all as `{ id, label }`. Built-in commands commit on their own.
- `await vf.png(ids, scale = 1)` → a PNG `Blob` of those objects; `vf.download(blobOrText, 'file-name.png')` saves it

## User interface: `vf.ui` (the app's own components)

Extensions build their whole interface from **field lists**; VectorForge turns them into its own components (the same
number boxes, sliders, color pickers, dropdowns and code editor as its panels), so they look native and behave like
the rest of the app: drag a number to scrub it, wheel / arrow keys step it, math like `120/3` works. **Never build UI
with the DOM.** Aim high: group settings into tabs and collapsible groups, put related inputs in rows, show a live
preview, hide options that don't apply with `visible`, add helper buttons. A good extension feels like a built-in tool.

### Windows
- `vf.ui.dialog({ title, fields, run(v), live?, okLabel?, cancelLabel?, wide?, icon?, buttons?, onChange? })` — a
  dialog with OK / Cancel. `run(values)` makes the changes; with `live: true` it is also called on every change as a
  preview (reverted between runs), and OK commits it as one undo step — so **don't call `vf.commit` / `vf.revert`
  inside `run`**. `buttons: [{ label, icon, run(values, ui) }]` adds buttons left of Cancel. When the user clicks elsewhere in the app while a live dialog is open, the preview is **kept** as an undo step and stays on the artwork; coming back to the dialog turns it into a preview again. If other edits followed in between, the kept result stays and the dialog's values go back to their starting ones (so relative changes like "shift hue by 30°" don't apply twice) — pass `absolute: true` when `run` sets things rather than shifting them, to keep the values instead. `onOk(values)` runs once after OK has kept the result (not on previews) — e.g. to copy text to the clipboard. Returns a form controller.
- `vf.ui.panel({ title, fields, onChange(values, key, final, ui), onClose?, wide?, icon? })` — a tool window that
  stays open (dockable like the app's panels). Each change calls `onChange`; whatever it changed on the canvas becomes
  one undo step when `final` is true (the end of a drag, a click). Great for live tools ("Grid Generator", "Palette").
- `await vf.ui.confirm(message, { title, okLabel, cancelLabel, danger })` → `true` / `false`
- `await vf.ui.prompt(title, label, value)` → the text, or `null` when cancelled
- `await vf.ui.alert(message, title)`
- `await vf.ui.menu([{ id, label, icon, checked, disabled }, null /* separator */, …])` → picked `id` or `null`
  (opens at the pointer)
- `vf.ui.icons()` → the names of the app's icons, for any `icon` property (e.g. `'star'`, `'grid'`, `'roundrect'`)

### The form controller (`ui`)
Returned by `dialog` / `panel` and passed to `onChange`, `onClick` and buttons: `ui.values` (the live values object),
`ui.get(key)`, `ui.set(key, value)` (updates the input too, and counts as a change: a live dialog previews it, a panel's `onChange` hears it), `ui.setOptions(key, options)` (new choices for a
select / segmented / radio / list), `ui.refresh()`, `ui.close()`.

### Field types
Every input field has `type`, `key` (where its value goes) and usually `label` and `value` (the starting value).
Common options on any field: `title` (tooltip), `icon`, `width` (px), `visible: (v) => bool`, `enabled: (v) => bool`
(asked again after each change), `onChange: (value, values, ui) => {}`.

| type | value | extra options |
|---|---|---|
| `number` | number | `min`, `max`, `step`, `suffix` (`'px'`, `'%'`, `'°'`), `decimals`, `integer` (whole numbers only: counts, rows, seeds) |
| `slider` | number | `min`, `max`, `step`, `suffix`, `integer` — a slider with a number box |
| `angle` | degrees | a dial plus a number box (Ctrl snaps to 15°) |
| `pair` | `[a, b]` | `labels: ['A', 'B']`, `linked` (a link button keeps them equal), `min`, `max`, `step`, `suffix` |
| `point` | `{ x, y }` | like `pair` (labels X / Y) |
| `size` | `{ w, h }` | like `pair` (labels W / H) |
| `text` | string | `placeholder` |
| `textarea` | string | `rows`, `placeholder` |
| `code` | string | `language`: `'js'`, `'luau'`, `'python'`, `'json'`, `'css'`, `'html'`, `'svg'`, `'markdown'`; `height` — a code editor with line numbers and colors |
| `select` | string | `options` — a dropdown |
| `segmented` | string | `options` — a row of toggle buttons (use `{ value, label, icon }` options for icon buttons) |
| `radio` | string | `options` — a vertical list with dots |
| `list` | string[] | `options` — checkboxes, several can be picked |
| `color` | `'#rrggbb'` | `alpha: true` makes the value `{ color, alpha }` and shows opacity |
| `paint` | a paint object | the app's full color selector: solid, gradients, patterns (value like `style.fill`) |
| `gradient` | a gradient paint | the gradient editor only |
| `colorslider` | number | `channel`: `'hue'`, `'saturation'`, `'value'`, `'lightness'`, `'red'`, `'green'`, `'blue'`, `'alpha'`; `base` (a hex or `(values) => hex`); `relative` — the app's color slider: its line is painted with the colors each point gives `base`. Absolute: hue 0…360°, the others 0…100 % (RGB 0…255). `relative: true`: a shift as in `vf.colors.shift` (hue −180…180°, the others −100…100 %), starting at 0 |
| `hsv` | `{ h, s, v }` | three color sliders (Hue, Saturation, Brightness) in one field; relative shifts by default (`relative: false` for absolute values); `base` as above |
| `swatches` | hex or — | `colors`: a list of hex colors or `(values) => [...]` (asked again after every change) shown as chips; with `pick: true` a click picks one (the value is that hex), otherwise a read-only readout (e.g. before / after); `chip` size in px |
| `check` / `toggle` | boolean | a checkbox / a switch |
| `font` | family name | the font picker (system fonts) |
| `icon` | icon name | a picker of the app's icons |
| `button` | — | `label`, `icon`, `style: 'primary' | 'danger'`, `onClick(values, ui)` (may be async) |
| `preview` | — | `height`, `draw(ctx, values, width, height)` — a canvas redrawn after every change |
| `progress` | 0…1 | a progress bar (set it with `ui.set`) |
| `row` | — | `fields: [...]` side by side |
| `group` | — | `label`, `icon`, `collapsed`, `fields: [...]` — a collapsible section |
| `tabs` | — | `tabs: [{ label, icon, fields: [...] }]` |
| `heading` / `note` | — | `text` — a section title / a line of help; `text` can be a function `(values) => string`, asked again after every change (a live readout such as a word count) |
| `separator` | — | a line |

Options for `select`, `segmented`, `radio`, `list`: `['value', 'Label']` pairs, plain strings, or
`{ value, label, icon, title }`.

```js
vf.ui.dialog({
  title: 'Icon Grid',          // also the undo label
  okLabel: 'Make',
  live: true,                  // re-run `run` on every change as a preview (reverted between runs)
  wide: true,
  fields: [
    { type: 'tabs', tabs: [
      { label: 'Layout', icon: 'grid', fields: [
        { type: 'row', fields: [
          { key: 'cols', label: 'Columns', type: 'number', value: 4, min: 1, max: 32, integer: true },
          { key: 'rows', label: 'Rows', type: 'number', value: 3, min: 1, max: 32, integer: true },
        ] },
        { key: 'size', label: 'Cell size', type: 'size', value: { w: 64, h: 64 }, linked: true, min: 1, suffix: 'px' },
        { key: 'gap', label: 'Gap', type: 'slider', value: 8, min: 0, max: 64, suffix: 'px' },
        { key: 'shape', label: 'Shape', type: 'segmented', value: 'rect',
          options: [{ value: 'rect', label: 'Square', icon: 'rect' }, { value: 'ellipse', label: 'Circle', icon: 'ellipse' }] },
        { key: 'radius', label: 'Corner radius', type: 'number', value: 8, min: 0, suffix: 'px', visible: (v) => v.shape === 'rect' },
      ] },
      { label: 'Style', icon: 'swatches', fields: [
        { key: 'fill', label: 'Fill', type: 'paint', value: { type: 'solid', color: '#4c8dff', alpha: 1 } },
        { key: 'outline', label: 'Outline', type: 'toggle', value: false },
        { key: 'stroke', label: 'Outline color', type: 'color', value: '#ffffff', alpha: true, visible: (v) => v.outline },
      ] },
    ] },
    { type: 'preview', height: 120, draw(ctx, v, w, h) { /* sketch the grid with ctx */ } },
  ],
  run(v) {                     // v.cols, v.rows, v.size.w, v.gap, v.shape, v.fill …
    // make the changes here; don't call vf.commit / vf.revert inside
  },
});
```
`vf.ui.dialog` returns immediately; do the work in `run`. With `live: true`, `run` must be safe to call many times
(it always starts from the original state). Read the selection inside `run` or before opening the dialog.

## Rules for good extensions

1. Check the input first: `if (!vf.selection().length) { vf.toast('Select some objects first'); return; }`.
2. Work on copies of ids gathered before you change the tree (`const ids = vf.selection();`).
3. Make objects with `vf.create`, never by hand; set `name` so they're easy to find in the Layers panel.
4. Keep everything in page coordinates and use `vf.bounds` / `vf.fit` for placing things.
5. One command = one undo step (`vf.commit` once at the end, or let `vf.ui.dialog` do it).
6. Throwing an error is fine: the user sees its message and nothing is committed.
7. Keep it to one file, no external libraries, and comment the non-obvious parts.
8. For anything about color, use the color fields: `colorslider` / `hsv` for hue, saturation and brightness (their
   lines show the result live), `swatches` to show or pick the selection's colors (`vf.colors.list`), and
   `vf.colors.shift` to apply exactly what the sliders show. Don't draw your own sliders in a `preview` (a preview is
   for pictures of the result, like a before / after hue map).
9. Make it feel built-in: sensible defaults, `min` / `max` on numbers, units in `suffix`, related settings in rows,
   tabs or groups, `visible` for options that only apply sometimes, a `preview` or `live: true` when it helps, icons
   on tabs and buttons. Several commands in one file are fine (put them in the same `menu`).

## Color example (sliders and swatches)

```js
// @name Quick Tint
vf.register({ id: 'tint', name: 'Quick Tint…', menu: 'Color', needsSelection: true, run() {
  const ids = vf.selection();
  if (!ids.length) { vf.toast('Select something first'); return; }
  const used = vf.colors.list(ids).map((c) => c.color);
  vf.ui.dialog({ title: 'Quick Tint', live: true, fields: [
    { key: 'key', label: 'Preview color', type: 'swatches', pick: true, value: used[0], colors: used },
    { key: 'shift', label: 'Shift', type: 'hsv', base: (v) => v.key },          // { h, s, v }, relative
    { key: 'after', label: 'After', type: 'swatches', colors: (v) => used.map((c) => vf.colors.shift(c, v.shift)) },
  ], run(v) { for (const id of ids) vf.colors.map(id, (c) => vf.colors.shift(c, v.shift)); } });
} });
```

## A complete example

```js
// @name Badge Maker
// Puts each selected object on a round badge of a chosen size and color.
vf.register({
  id: 'badge',
  name: 'Badge Maker…',
  menu: 'Roblox',
  needsSelection: true,
  run() {
    const ids = vf.selection();
    if (!ids.length) { vf.toast('Select the artwork first'); return; }
    vf.ui.dialog({
      title: 'Badge Maker',
      live: true,
      fields: [
        { key: 'size', label: 'Size', type: 'number', value: 128, min: 8, suffix: 'px' },
        { key: 'pad', label: 'Padding', type: 'number', value: 16, min: 0, suffix: 'px' },
        { key: 'color', label: 'Badge', type: 'color', value: '#ffd23f' },
        { key: 'white', label: 'Make the artwork white', type: 'check', value: false },
      ],
      run(v) {
        const start = vf.bounds(ids);
        ids.forEach((id, i) => {
          const x = start.x + i * (v.size + 16), y = start.y;
          const badge = vf.create('ellipse', { name: 'Badge', w: v.size, h: v.size, x, y,
            style: { fill: { type: 'solid', color: v.color, alpha: 1 }, stroke: { type: 'none' } } });
          if (v.white) vf.colors.map(id, () => '#ffffff');
          vf.fit(id, { x, y, w: v.size, h: v.size }, v.pad);
          const g = vf.group([badge, id], 'Badge: ' + vf.node(id).name);
          vf.move(badge, g, 0); // the badge behind the artwork
        });
      },
    });
  },
});
```
