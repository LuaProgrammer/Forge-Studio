# VectorForge

An offline-first PWA for designing **2D vector art and game UI**: Roblox UI, HUD icons, radial menus and crosshairs.
It combines Figma-style transforms and snapping with Inkscape-style boolean operations, in a dark, uncluttered studio UI that leaves most of the screen to the canvas.

```
npm install
npm run dev          # http://localhost:5173
npm run build        # typecheck + production build with service worker → dist/
npm test             # unit tests (geometry, snapping, Inkscape SVG import/export, commands)
npm run wasm         # optional: build the Rust geometry engine (see below)
```

The app works without the WASM build. A small JS engine based on `polygon-clipping` runs until the
Rust engine has been built, and the status bar badge shows which one is active (`JS` / `WASM`).

---

## Features

| Area | What you get |
|---|---|
| **Transforms** | Every node stores `x, y, rotation, scaleX, scaleY, pivotX, pivotY` and nothing is baked into the path. You can scale from handles (Shift keeps proportions, Ctrl scales from the centre) and rotate by hovering just outside a corner (Shift snaps to 15°). The pivot crosshair can be dragged (or Alt-drag inside the selection) and snaps to the corners, edge midpoints, centre and guides. A 3×3 grid in the inspector sets the pivot to a preset position. |
| **Snapping** | Integer pixel-grid snapping (`Ctrl+'`) and Figma-style red alignment guides with live distance labels. It snaps to the edges and centres of other objects, the artboard and guides, using a spatial-hash index. Hold **Alt** to bypass snapping. Drag from the rulers to create guides and drag them back onto a ruler to remove them. |
| **Booleans** | Union, Subtract, Intersect and Exclude are buttons in the top bar (`Ctrl + + − * ^`). They're **non-destructive**: the children stay live and editable in the layer tree. **Bake to Path** (`Ctrl+Shift+B`) turns the result into clean Béziers. The polygon output is curve-fitted back to cubic curves with sharp corners preserved. |
| **Shape Builder** (`X`) | Works like Inkscape 1.3's tool. Select overlapping shapes, then click or drag across regions to merge them, Alt-click to delete a region, and press Enter to apply. |
| **Radial / polar generator** (`G`) | With nothing selected it creates a parametric **wedge menu**. With a selection it wraps it in a **clone array**. Sliders: Count, Radius, Start angle, Sweep, Inner R, Outer R, Gap (wedge gaps have parallel edges) and Auto-rotate. Bake/Expand turns it into real geometry. |
| **Tools** | `V` select/transform · `A` direct node edit (drag anchors and handles, double-click to toggle corner/smooth or add a node, Delete removes nodes; rects and ellipses convert to paths when first edited) · `P` pen (cubic Bézier, click or drag, Alt for cusps, Shift for 45°) · `R` rectangle · `O` ellipse · `T` text |
| **Inkscape parity** | Layers (with lock and hide), nested groups, entering a group with double-click, images (PNG/JPG/WebP/SVG with pixelated option), multi-line text, linear and radial gradients, fill rules, dashes, caps and joins, opacity, blend modes, Gaussian blur, Combine / Break Apart (`Ctrl+K` / `Ctrl+Shift+K`), Outset / Inset, align and distribute, flip, z-order. |
| **Roblox pipeline** | Live **9-slice** guides that you drag on the canvas, a stretch preview, and *Copy Roblox SliceCenter* (accounts for stroke padding). **PNG export** at 1×/2×/3×/4× with **alpha edge-bleed** (Pixelfix-style), so scaled `ImageLabel`s don't get dark halos. The PNG is encoded directly from the straight-alpha buffer because canvas `toBlob` would drop the bled colour. |
| **Motion bridge** | `BroadcastChannel("creative-suite-sync")` broadcasts `vectorforge/update`, `vectorforge/selection` and `vectorforge/hello`, and answers `request-sync`. `Ctrl+Shift+C` copies JSON with the full layer hierarchy, transforms, world-space anchor points, matrices, SVG `d` strings and editable anchor arrays. |
| **Persistence** | Autosave to the **Origin Private File System** (OPFS) on every edit. `Ctrl+S` / `Ctrl+O` save and open named projects. You can also download and open `.vforge` files, and the PWA handles `.svg` / `.vforge` files opened from the OS. |
| **PWA** | A service worker is generated at build time and precaches every hashed asset, so the app launches fully offline. It is installable and has a maskable icon. Measured warm cold-start is ~65 ms to DOMContentLoaded, and the SVG/PNG import/export modules load lazily. |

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
| `sodipodi:namedview` page colour and guides | ✅ | ✅ |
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
      compute.ts            per-node geometry/bounds caches, booleans, radial instances & wedges
    snapping/               spatial hash + smart/pixel/guide snapper
    renderer/               Canvas2D scene renderer (Path2D cache, layers for group opacity/blur/blend)
    tools/                  select (gizmo), direct, pen, rect/ellipse, text, shape builder
    commands.ts             group, booleans, bake, z-order, align, combine, offset, radial…
    editor.ts, viewport.ts  tool routing, hit testing, camera
  ui/                       app shell, canvas view (rulers/guides/9-slice), inspector, layers, dialogs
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

## Keyboard

Press `?` in the app to see every shortcut. The main ones:
`V A P R O T G X` tools · `Space`-drag / middle-drag pan · `Ctrl+wheel` zoom · `Shift+1` fit artboard ·
`Shift+2` fit selection · `Ctrl+G` / `Ctrl+Shift+G` group / ungroup · `Ctrl+D` duplicate · arrows nudge (Shift ×10) ·
`Ctrl+E` / `Ctrl+Shift+E` export PNG / SVG · `Ctrl+Shift+C` Motion JSON · `Shift+O` outline view.

Copy and paste use SVG on the system clipboard, so you can paste between VectorForge, Inkscape, Figma and browsers.
Pasting inside VectorForge is lossless. You can also drop SVG, PNG or `.vforge` files onto the canvas.

## Tests

* `npm test` runs Vitest: matrix and pivot maths, path parsing (arcs and relative commands), flattening, booleans, offset,
  curve fitting, radial generator, snapping and spatial index, an Inkscape SVG fixture (layers, units, gradients,
  `use`, text, images), lossless and plain round-trips, and group/ungroup world-space invariants.
* `npm run wasm:test` runs the Rust unit tests (boolean areas, fill rules, offset areas, RDP, bleed).
* `npm run smoke` runs headless-Chrome end-to-end checks against `npm run preview` (set `CHROME=/path/to/chrome`).
