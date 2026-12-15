# Canvas engine: what VectorForge took from VectorCraft

VectorCraft (Rust, MIT/Apache) was read for its architecture only; no code was copied (different language, and the
patterns are general). What it does, what VectorForge had, and what changed.

| Area | VectorCraft | VectorForge before | VectorForge now |
|---|---|---|---|
| Document & undo | Persistent tree of `Arc<Node>`; an edit clones only the path to the changed node, so keeping the old `Document` is the undo step (`crates/doc`, `mem.rs` measures what a step really holds) | Whole document `JSON.stringify` on every commit, `JSON.parse` of all of it on undo | One string per node; unchanged nodes share their string between states (and skip stringifying, by object + rev); undo keeps untouched node objects, so caches stay warm |
| Change tracking | Untouched objects keep their identity; `changed.rs` diffs two versions by identity, costing what changed | Per-node `rev`, but caches keyed on strings built per call | `Store.version`, identity-keyed world matrices and leaf bounds, untracked-change counter for the scene |
| Rendering | CPU raster (vello_cpu) culled by bounds against the visible rectangle; per-frame caches swept by stamp | Every object drawn every frame | Viewport culling with stroke/blur/marker padding; skipped when the whole page is in view (where it costs more than it saves) |
| Incremental redraw | Draws again only where an edit changed (`changed`, `view_pixels`) | Full redraw on every frame (hover, marquee, pan) | Kept scene canvas: overlay-only frames reuse it, pans shift it and draw only the uncovered strips (settled 140 ms later) |
| Hit testing | Bounds first, exact geometry after | Walk the whole tree on every hover | Grid index of hit units by world bounds, per document version |
| UI thread | The app drains inboxes once per frame | Every panel refreshed on every `change` (each pointer move of a drag) | `Store.onFrame`: panels, bars and labels update once per frame |
| Bézier editing | Segment dragging, independent handles | Anchors and handles only | Drag a segment to bend it (the grabbed point follows exactly); Alt drags a handle alone (cusp) |

## Numbers (`node tests/bench-canvas.mjs 6000`, headless Chrome, software rendering)

| | Before | After |
|---|---|---|
| Full render, whole drawing in view | 62 ms | 59 ms |
| Frame that changes only overlays (hover, selection) | 62 ms | 0.1 ms |
| Pan frame, whole drawing in view | 62 ms | 6–8 ms |
| Render zoomed in (most art off screen) | 35 ms | 3–9 ms |
| Commit an edit | 16 ms | 2.6 ms |
| Undo / redo | 48 / 26 ms | 3.5 / 2.4 ms |
| Hit test (hover) | 12 ms | 0.03 ms |
| 60 drag moves (with all panels open) | 741 ms | 15 ms |
| Undo history held after 13 steps | 37 M chars | 4.2 M chars |
| JS heap | 92 MB | 34 MB |

## Rust

VectorCraft is fast because of the architecture above, not only because it is Rust. In the browser, Canvas 2D already
rasterizes natively (Skia, often on the GPU), so a WASM rasterizer would have to beat that. Where Rust pays off is heavy
geometry: VectorForge's `wasm-geometry` crate (booleans with real non-zero rules, offsetting, simplification) is wired in
and picked up automatically once built (`npm run wasm`, see README). Good next candidates for it: stroke outlining,
path flattening for hit tests on very dense paths, and Shape Builder regions.

### Trace Bitmap (`wasm-geometry/src/trace.rs`)

Path › Trace Bitmap runs in Rust (`trace_bitmap`, `trace_field`); `src/core/trace.ts` keeps a JS fallback and the
modes the engine doesn't cover (color quantization picks masks in JS and fits them with `trace_field`, center lines,
pixel art).

1. **Field.** Alpha channel (white artwork on transparency traces by its coverage, filled #ffffff), darkness with
   transparency composited onto white (Brightness), Sobel strength (Edges), or per color layer the coverage read from
   the anti-aliased border pixels (Colors). Blur works on premultiplied color, so transparent pixels never bleed black.
2. **Sub-pixel contours.** Marching squares; saddles resolved by the cell center.
3. **Corners.** Turning angle at a 2 px scale above the Corner threshold (local maxima), moved to where the straight runs
   on either side meet, so squares come out square instead of chamfered.
4. **Curves.** Real straight edges become lines; the rest is a greedy Schneider fit (each curve reaches as far as it
   stays within the tolerance from Curve smoothness, at most ~115° of turn) with shared tangents at the joins and
   tangent-continuous joins to lines. A simple icon is tens of nodes.
5. **Colors.** k-means palette from the flat pixels; border pixels only take a color found next to them; thin halo
   colors (resampling, JPEG ringing) and specks merge into neighbours. Stacked layers reach under the colors above
   that touch them, so a border is drawn once over solid paint: no gaps, no double edges. Cut-out layers are the
   difference of two nested outlines, so neighbours share exactly the same curve.

Every layer is filled with the color sampled from the picture (mean of its interior pixels).
`node tests/e2e-trace-alpha.mjs` checks white and black icons on transparency and a three-color picture in the dialog.
We looked at `vtracer`/`visioncortex`: it builds for WASM, but it traces the binary pixel staircase, while this pipeline
places outlines between pixels using the anti-aliasing. That makes curves more accurate with fewer nodes.
