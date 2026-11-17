# VectorForge

An offline-first PWA for designing **2D vector art and game UI**: Roblox UI, HUD icons, radial menus and crosshairs.
It has **Inkscape's controls**, **Illustrator's tools and workspace** (gray panels, tool flyouts, control bar, docked
panel groups, Live Corners, Pathfinder) and **SurfacePaint-style themes**.

**Just want to use it?** Double-click **`VectorForge.exe`** (Windows 10/11). It's the whole app in a native window, about 3 MB, built on
the same Microsoft WebView2 engine as SurfacePaint's exe, so there's nothing to install. Inside, the PWA is served on `http://127.0.0.1:37421`,
which gives it a real origin, so the service worker, offline mode, OPFS autosave and settings all work and persist between runs.
Window size and position are remembered. **`VectorForge.html`** is a browser-only copy that opens from disk. Opened that way, the
browser doesn't allow autosave, so Save downloads a `.vforge` file instead. `index.html` is only the developer entry.

The PWA itself is in `dist/` after `npm run build`. Host it on any HTTPS site (or `npm run preview`) and the browser offers **Install app**.

```
npm install
npm run dev          # http://localhost:5173
npm run exe          # rebuilds VectorForge.exe (Neutralinojs + WebView2, cross-built from any OS)
npm run build:single # rebuilds VectorForge.html
npm run build        # typecheck + production build with service worker → dist/
npm test             # unit tests (geometry, live corners, pathfinder, snapping, Inkscape SVG I/O, keymap)
npm run wasm         # optional: build the Rust geometry engine (see below)
```

The app works without the WASM build. A small JS engine based on `polygon-clipping` runs until the
Rust engine has been built, and the status bar badge shows which one is active (`JS` / `WASM`).

---

## Workspace

* **Menu bar**: File · Edit · Object · Path · Select · View · Window · Help. Every item shows its shortcut in the active key scheme, and most show their icon (Inkscape-style). The **workspace switcher** sits on the right.
* **Document tabs** (Illustrator): every open document has its own tab with its own undo history, selection and view. **+** at the end of the strip (or Ctrl+N) opens the **New Document** dialog with size presets (Roblox icons, buttons, radial menus, HUD and phone screens, web, print), orientation and background. Ctrl+Tab / Ctrl+Shift+Tab switch tabs, Ctrl+W or middle-click closes one (it asks first if there are unsaved changes, marked `*`). All open tabs are autosaved and come back when you restart.
* **Control bar** (Illustrator's top bar): Inkscape's **snapping magnet** first (click to turn snapping on or off, ▾ for the options), then what is selected, the fill and stroke swatches (▾ for a swatches pop-up), stroke weight and opacity (spinner + presets), the shape's own settings (corner radius, points/sides), and editable **X / Y / W / H** with a link for proportions, plus rotation. With nothing selected it shows the active tool's options and **Document Setup** / **Preferences**. Align is not here: it is its own panel, like Inkscape.
* **Contextual task bar**: floats under the selection with Inkscape's path operations (Union, Difference, Intersection, Exclusion, Division, Combine, Break Apart) and Group, Duplicate, Lock. Drag its grip to park it elsewhere (it stays there). The **⋯** menu pins and orders items (any of ~35 commands), switches to **two rows**, resets the position or the items, or hides the bar (Window › Contextual Task Bar brings it back).
* **Tools panel**: one column or two. Groups with more tools have a small triangle. Hold the button or right-click to open the flyout, and Alt+click to cycle through the group. The Fill/Stroke widget sits below, with swap, default, and Color / Gradient / None buttons.
* **Panels** live in three kinds of places, and every one can move between them:
  * **Docks** on the left and right, in tabbed groups. Double-click a group's header to collapse it, drag the bars between groups or the dock edge to resize.
  * The **quick-access strip** of icons (right of the canvas, Illustrator's iconized panels). Click an icon to pop the panel out; it **stays open until you close it** (click the icon again or ×), and several can be open at once.
  * **Floating** windows: drag by the header, resize from the corner, double-click the header to collapse.
  * Drag any tab or strip icon: onto a tab strip to join that group, between groups (or onto an empty side) for a new group, onto the strip to pin it there, anywhere else to float it. Each panel's **≡** menu (or right-click a tab or icon) has *Float*, *Dock right*, *Dock left*, *Pin to sidebar* and *Close*. Window lists every panel.
* **Workspaces** (Illustrator): **Essentials** (Properties + Layers docked, the other panels on the strip) and **Essentials Classic** (Color/Swatches, Stroke/Gradient/Transparency and Layers docked; Properties, Transform, Align and Pathfinder on the strip). A workspace remembers the docks, the strip and which pop-outs are open, floating panels, the control bar, the task bar and the tool columns. Changes stay with the workspace until you choose *Reset*; *New Workspace…* saves your own and *Manage Workspaces…* renames or deletes them.
* **Icons** are filled, two-tone glyphs in the SurfacePaint style.
* **Themes** (Edit › Preferences › Interface): Illustrator's four brightness levels (Dark, *Medium Dark* (the default), Medium Light, Light), the SurfacePaint themes (Graphite, Midnight blue, Nordic slate, Plum, Forest, Mocha, Paper, Frost), and **custom themes** you create (tint hue/strength, lightness, accent color, light or dark). A brightness slider and a corner-radius slider apply on top of any theme. The canvas around the artboard can follow the UI brightness like Illustrator's.

## Controls: Inkscape keys by default

| Tools | Keys | | Commands | Keys |
|---|---|---|---|---|
| Selection | `S` `F1` | | Group / Ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Node (Direct Selection) | `N` `F2` | | Object to Path | `Ctrl+Shift+C` |
| Zoom | `Z` `F3` | | Stroke to Path | `Ctrl+Alt+C` |
| Rectangle / Ellipse | `R` `F4` / `E` `F5` | | Union / Difference / Intersection / Exclusion / Division | `Ctrl++` `Ctrl+-` `Ctrl+*` `Ctrl+^` `Ctrl+/` |
| | | | Cut Path / Split Path / Fracture / Flatten | `Ctrl+Alt+/` `Ctrl+Alt+Shift+K` `Alt+Shift+F` `Shift+F` |
| | | | Snapping on/off · New · Close · Next tab | `%` · `Ctrl+N` · `Ctrl+W` · `Ctrl+Tab` |
| Pencil / Pen | `P` `F6` / `B` | | Combine / Break Apart | `Ctrl+K` / `Ctrl+Shift+K` |
| Type | `T` `F8` | | Inset / Outset / Simplify / Reverse | `Ctrl+(` `Ctrl+)` `Ctrl+L` `Shift+R` |
| Spiral / Star | `I` `F9` / `*` | | Flip | `H` `V` |
| Gradient / Eyedropper / Measure | `G` / `D` `F7` / `M` | | Rotate 15° / 90° | `[` `]` / `Ctrl+[` `Ctrl+]` |
| Shape Builder / Eraser | `X` / `Shift+E` | | Raise / Lower / Top / Bottom | `PgUp` `PgDn` `Home` `End` |
| Line segment | `\` | | Zoom 1:1 / selection / drawing / page | `1` `3` `4` `5` |

The mouse works the Inkscape way too: arrows nudge by 2 px (Shift ×10, Alt one screen pixel), Alt+click selects the object below, Ctrl+click selects inside a group, double-click enters a group, Tab cycles objects, Space-drag or middle-drag pans, and Ctrl+wheel zooms. When drawing shapes, Ctrl makes a square or circle and Shift draws from the center.

**Preferences › Keyboard** switches to the **Adobe Illustrator** scheme (`V` `A` `P` `M` `L` `R` `O` `S` `C` `Shift+M`, `Ctrl+8`, `Ctrl+Y`, …) and lets you rebind any command. Press `?` for the full list in the active scheme.

## Tools (Illustrator's set)

| Group | Tools |
|---|---|
| Selection | **Selection**, all-in-one like Inkscape's: drag to move, scale from the handles (Shift keeps proportions, Ctrl scales from the center). **Click a selected object again** for rotate/skew handles (corners rotate, sides skew, Shift snaps to 15°; click again to go back). In both modes you can also rotate by hovering just outside a corner (Illustrator). Drag the pivot crosshair, which snaps to corners, centers and guides. Live Corner widgets appear on rectangles and stars. |
| Direct selection | **Node** (drag anchors and handles, marquee select, Ctrl+click toggles cusp/smooth, double-click a segment to add a node, Inkscape node keys: `Shift+C` `S` `Y` `A` `L` `U` `J` `B`, `Ins`, `Del`) · **Lasso** |
| Pen | **Pen** · **Add Anchor** · **Delete Anchor** · **Anchor Point** (convert) · **Curvature** (click points and the curve flows through them, Alt+click for corners) |
| Drawing | **Pencil** (freehand with smoothness, fitted to clean Béziers, closes when the ends meet) · **Line** · **Arc** · **Spiral** |
| Shapes | **Rectangle** · **Rounded Rectangle** · **Ellipse** · **Polygon** · **Star**. Polygon and star are *live shapes*: ↑/↓ while dragging changes the sides or points, and the count, radius, inner ratio and corners stay editable. A plain click opens an exact-size dialog. |
| Type | **Type**: click to type, multi-line, with font, weight, size, tracking, leading and alignment in Properties. |
| Transform | **Rotate** · **Reflect** · **Scale** · **Shear**: click to set the origin, then drag. Alt+click opens exact values with *Copy*, and holding Alt on release transforms a copy. |
| Cutting | **Eraser** (`[` `]` change its size) · **Scissors** (cut a path at a point) · **Knife** (slice shapes in two) |
| Builders | **Shape Builder** (drag across regions to merge them, Alt to delete) · **Radial Menu** (drag out a wedge menu; with a selection it wraps the objects in a radial array) |
| Paint | **Gradient** (drag across objects; drag ends and stops on the canvas; double-click the line to add a stop) · **Eyedropper** (copy a look onto the selection, or onto the style for new objects) · **Measure** |
| Navigate | **Hand** · **Zoom** (click, Shift/Alt+click to zoom out, drag a box) |

### Live Corners (Illustrator)

Every corner of a rectangle, polygon, star **or any path** can be rounded independently and non-destructively:

* Drag the small circle inside a corner. The Selection tool rounds every corner of a rectangle or star, and Shift+drag rounds just one. In the Node tool, select anchors first to round only those.
* Double-click a widget to set an exact radius and the corner style: **Round**, **Inverted round** or **Chamfer**.
* Rectangle radii are per corner in Properties. Paths list their live corners there too, and **Path › Expand Live Corners** bakes them into anchors.
* Object to Path keeps the corners as live corners on the new path, so they stay editable.

### Pathfinder and boolean operations

*Shape modes* (Unite, Minus Front, Intersect, Exclude) stay **live** (children remain editable in Layers) until you
**Expand** them. *Pathfinders* (**Divide, Trim, Merge, Crop, Outline, Minus Back**) work like Illustrator's, alongside
Inkscape's whole Path menu: **Division**, **Cut Path** (the top path cuts the outlines below into open pieces), **Combine/Break Apart**,
**Split Path** (separate parts keep their holes), **Fracture** (every overlap becomes a piece), **Flatten** (hidden parts removed),
**Stroke to Path**, **Inset/Outset/Offset**, **Simplify** and **Reverse**. Results are fitted
back to smooth Béziers with sharp corners kept.

### Panels

* **Properties** shows only what applies to the selection: transform with a pivot grid, rectangle corners and style, polygon/star settings, live corners, character, compound shape, radial array, image, appearance (fill, stroke, opacity), align, Roblox 9-slice and export. With nothing selected it shows the document and the style for new objects.
* **Color** has HSB/RGB sliders with live gradients, hex, alpha, a spectrum ramp and None. It edits the active Fill or Stroke, or the selected gradient stop.
* **Swatches** come with defaults, a Roblox palette and gradient swatches. New swatches are saved in the document.
* **Gradient** has linear/radial, angle/radius, a stop bar (click to add, drag down to remove), stop color, opacity and location, Reverse and Fit.
* **Stroke** has weight, caps, joins, miter limit, dashed lines with three dash/gap pairs, and Stroke to Path.
* **Transparency** has blend mode, opacity and blur.
* **Transform** has a reference point, X/Y/W/H, and exact rotate, shear and scale.
* **Align** aligns to the selection, artboard or key object, distributes by edges or centers, and distributes spacing.
* **Pathfinder** is described above.
* **Layers** (Illustrator's): compact rows with visibility and lock columns, the layer color, a **thumbnail** of each object, the name (double-click to rename), the target circle (click to select that object; a double ring marks selected art) and the selected-art square. Search box and a type filter on top; Locate Object, New Layer and Delete below. Drag rows to reorder or to move objects into groups.

### Snapping

The magnet on the control bar turns snapping on or off (`%`); its ▾ opens the options, using Illustrator's snapping:
**Alignment guides** (edges and centers of other objects), **Spacing guides** (snaps to the middle between two neighbors
and labels the gaps), **Point** (anchor points of other objects), **Ruler guides**, **Artboard**, **Grid** (with its size; the grid
shows while it's on), **Pixel** (whole pixels when nothing else snaps) and the snap distance. Hold Alt while dragging to ignore it.

## Roblox & Motion pipeline

* **9-slice**: draggable guides on the canvas, a stretch preview, and *Copy SliceCenter* (accounts for stroke padding).
* **PNG export** at 1×/2×/3×/4× with **alpha edge-bleed** (Pixelfix-style) encoded straight from the un-premultiplied buffer, so Roblox `ImageLabel`s never show dark halos.
* **Motion bridge**: `BroadcastChannel("creative-suite-sync")` sends live updates (`vectorforge/update`, `/selection`, `/hello`) and answers `request-sync`. **File › Copy for Motion** (`Ctrl+Alt+Shift+C`) copies JSON with the layer tree, transforms, world anchor points, SVG `d` strings and anchor arrays.
* **Persistence**: autosave to the Origin Private File System (OPFS), named projects (`Ctrl+S` / `Ctrl+O`), `.vforge` files and OS file handlers. The app works fully offline once installed.

### SVG compatibility (import ⇄ export)

| Inkscape / SVG feature | Import | Export |
|---|---|---|
| `inkscape:groupmode="layer"`, `inkscape:label`, `sodipodi:insensitive`, `display:none` | ✅ | ✅ |
| `path` (all commands incl. arcs and packed flags), `rect` (rx/ry), `circle`, `ellipse`, `line`, `polyline`, `polygon` | ✅ | ✅ |
| `g`, nested `svg`, `a`, `switch`, `use` (incl. `symbol`) | ✅ (use → group) | groups |
| `transform` (matrix/translate/scale/rotate/skew; skew is baked into paths) | ✅ | ✅ |
| `linearGradient` / `radialGradient` with `xlink:href` chains, `gradientUnits`, `gradientTransform` | ✅ | ✅ |
| Presentation attributes, `style=""`, simple `<style>` class/tag rules, `currentColor` | ✅ | attributes |
| `opacity`, `fill/stroke-opacity`, `fill-rule`, dashes, caps, joins, miter limit | ✅ | ✅ |
| `filter` with `feGaussianBlur`, `mix-blend-mode` | ✅ | ✅ |
| `image` (data URIs; `image-rendering: pixelated`) | ✅ | ✅ |
| `text` / `tspan sodipodi:role="line"` | ✅ | ✅ |
| `sodipodi:namedview` page color and guides | ✅ | ✅ |
| Units (mm, cm, in, pt, pc) and `viewBox` scaling | ✅ | px |
| `clipPath`, `mask`, `pattern`, text-on-path, filters other than blur | ignored (shape is kept) | — |

*File → Export Inkscape SVG (lossless)* embeds the project JSON in `<metadata id="vectorforge-project">`,
so reopening the file in VectorForge restores live booleans, radial arrays, pivots and 9-slices exactly.
Inkscape still sees an ordinary layered SVG.

---

## Architecture

```
src/
  core/
    math/matrix.ts          affine matrices; pivot-preserving Transform ⇄ Mat
    model/                  types, factory, Store (doc + selection + snapshot undo/redo + events)
    geometry/
      path.ts               Bézier anchors, bounds, flattening, shapes, split/nearest
      svgpath.ts            full SVG path-data parser (arcs → cubics)
      boolean.ts            engine interface, ring-set wire format, JS fallback engine
      wasm.ts               lazy loader for wasm-geometry/pkg (import.meta.glob → JS fallback)
      fit.ts                polygon → Bézier fitting (Schneider) with corner detection
      corners.ts            Live Corners (round / inverted / chamfer on any anchor), live polygon & star
      compute.ts            per-node geometry/bounds caches, booleans, radial instances & wedges
    snapping/               spatial hash + smart/pixel/guide snapper
    renderer/               Canvas2D scene renderer (Path2D cache, layers for group opacity/blur/blend)
    tools/                  select (gizmo + corner widgets), node, pen/anchor tools, drawing tools, transform tools,
                            scissors/knife/eraser, shape builder, gradient, eyedropper, measure, hand, zoom
    commands.ts             group, booleans, bake, z-order, align, combine, offset, join/break, simplify, radial…
    pathfinder.ts           Divide/Trim/Merge/Crop/Outline/Minus Back, division, stroke to path, cuts, shear
    editor.ts, viewport.ts  tool routing, hit testing, camera
  ui/                       app shell + actions, menu bar, control bar, toolbox (flyouts), dock, panels/,
                            keymap (Inkscape/Illustrator schemes), themes, preferences, canvas view, dialogs
  io/                       SVG import/export, PNG export + encoder, OPFS projects, motion bridge
wasm-geometry/              Rust crate (wasm-bindgen + geo/i_overlay)
scripts/build_icons_and_atlases.py
```

Undo history stores serialized snapshots of the document. Image assets are kept separately and
excluded from snapshots because they never change. Each node carries a revision number that is
bumped up the ancestor chain when it changes, and every cache (geometry, bounds, Path2D, world
matrix) is keyed on it.

### Rust / WASM geometry engine

`wasm-geometry/src/lib.rs` exports `boolean_op`, `normalize`, `offset_rings`, `simplify_ring`, `alpha_bleed` and `engine_version`.
Booleans honour true **non-zero** and **even-odd** fill rules through `geo`'s i_overlay backend. The JS fallback approximates
non-zero by area-sorted union/subtract. Offsetting is an exact round-join Minkowski buffer.

```
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
npm run wasm          # → wasm-geometry/pkg, picked up automatically by the next dev/build
npm run wasm:test     # native unit tests for the crate
```

## Python asset pipeline

```
python3 scripts/build_icons_and_atlases.py validate exports/            # size, viewBox, self-contained, no scripts, Roblox limits
python3 scripts/build_icons_and_atlases.py atlas exports/ --out build/atlas --max-size 1024 --padding 2
python3 scripts/build_icons_and_atlases.py pwa-icons --out public/icons [--source logo.svg]
```

`atlas` uses MaxRects to pack PNGs (and SVGs when `cairosvg`, `resvg` or `rsvg-convert` is available) into power-of-two
pages of at most 1024 px, applies the same alpha edge-bleed, and writes `atlas.json` plus a typed **Luau module**
with `ImageRectOffset`/`ImageRectSize` and an `Atlas.Apply(label, name)` helper. Only Pillow is required.

Copy and paste use SVG on the system clipboard, so you can paste between VectorForge, Inkscape, Illustrator, Figma and browsers.
Pasting inside VectorForge is lossless and lands at the pointer (Inkscape), and **Paste in Place** keeps the position.
You can also drop SVG, PNG or `.vforge` files onto the canvas.

## Tests

* `npm test` runs Vitest: matrix and pivot maths, path parsing (arcs and relative commands), flattening, booleans, offset,
  curve fitting, live corners (round/inverted/chamfer areas), live stars, Pathfinder areas, shear, join/break/reverse,
  key combos and schemes, radial generator, snapping and spatial index, an Inkscape SVG fixture (layers, units,
  gradients, `use`, text, images), lossless and plain round-trips, and group/ungroup world-space invariants.
* `npm run wasm:test` runs the Rust unit tests (boolean areas, fill rules, offset areas, RDP, bleed).
* `npm run smoke` runs headless-Chrome end-to-end checks against `npm run preview` (set `CHROME=/path/to/chrome`):
  Inkscape keys, live booleans, Pathfinder, corner widgets, hover rotation, every tool once, flyouts, themes,
  switching to the Illustrator scheme, and all panels. `tests/e2e-workspace.mjs` covers document tabs, docking/floating/strip
  panels by dragging, workspaces, the task bar, snapping options, rotate/skew mode and Cut Path / Split Path / Fracture / Flatten.
