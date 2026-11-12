# SurfacePaint: notes for Claude

SurfacePaint is a Substance-style texture painter in TypeScript and three.js, with a WebView2 desktop shell and a
local Rust server. It has three workspaces: **Texture Painting**, **Material Lab** and **Material Graph**.

## How to work here

- Commit straight to `main` and push, with author `Claude <noreply@anthropic.com>`. One commit per request batch.
- Test before committing, and update `README.md` every time.
- No server changes: the Windows exe can't be rebuilt in the cloud, so everything is front-end only.
- US spelling in everything people read (UI text, comments, README): color, gray, center, favorite… Saved keys and
  ids keep whatever they were (a layer tag id is still `'grey'`), and the importer still recognizes British file names.
- Design rules: keep the UI as close to Substance as possible. Use only the provided models and materials, never
  switch texture sets automatically, and never reverse-engineer Substance files.

## Build and test

```
cd app && npx tsc --noEmit -p . && npm run build
git -C .. checkout app/dist/vendor
```

Run the server from `desktop/target/release/spserver` (build it with `cargo build --release -p spserver` in
`desktop/` if it is missing; that Linux binary is only for testing) on port 7420, and test with Playwright through
`window.__sp` (Material Lab: `__sp.MATLAB`, test hooks in `MATLAB.mlTest`: `nodes(doc)`, `pixels(doc, n, o)`).

## Material Lab

- Layer-based tiling materials: `proc/stack.ts` (the stack, compiled into the graph of `proc/engine.ts`) and
  `proc/matlab.ts` (the workspace UI).
- Layers: image, paint, scatter, generator (fill), material, instance and filter layers; a searchable Add panel; a
  preview with your models and HDRIs; Solo, Mask and Compare views; saves to the Library.
- References: masks, a Fill's pattern, Warp and Slope blur can use another layer below (shape, pattern or a channel
  after it), and instances (shown as **Instance Links**; the stored type stays `'instance'`) repeat a layer. They reuse that layer's graph nodes (every node in the graph runs, so
  records are lazy). Links point at layer `uid`s, only to layers below.
- Material Graph (its own workspace: `MatDoc.graph`, opened by `openMaterialGraph`; Material Lab's engine with the
  layers hidden and the graph on top, previews under it): `proc/graph.ts` (stored graph: nodes, links, positions; node types; compiler into the engine,
  registered on `graphHook` in stack.ts to avoid a circular import) and `proc/graphui.ts` (the editor: picture cards,
  wires, settings in Properties). A Graph layer (`type: 'graph'`, `p.graph`) writes the output's channels; Material Lab's Add panel does not offer it. Node
  pictures come from one small build of the whole graph (`snapshot` in engine.ts). Test hooks: `mlTest.graph`.
- Material files: `.sfp` zips holding `material.json`, the pictures used and a preview. Opening one routes to
  Material Lab and imports any missing assets.
- Material Graph UI: click selects (2D view shows the node, `ML.gsel`, `nodePreview`), double-click edits
  (Properties, `ML.gedit`); multi-select, frames (`GraphDoc.frames`), look presets (`LOOKS`, the gear; `sock` sets the connector size via `--gx-sock`) in
  `graphui.ts`; the Nodes tab and Shift+A quick search in `proc/nodelib.ts`. The dock switches to Material Graph's
  own layout (`setDockApp('graph')`, panels with `app: 'graph'` live only there; stored as `sp.dock.graph`).
- Graph editing: only `.gx-sock` circles start wires (`backWire` from a free input; quick search filtered by
  `NodeCard.ins/out`), `wireAt`/`insertOnWire` put nodes into links (double-click a wire, drops, dragging a lone card),
  right-click a circle disconnects. Views and selections are kept by `host.key()` (doc serial + graph uid), so undo
  (which swaps the document object) keeps the camera.
- Designer-style nodes: most per-pixel adjustments are one engine pass, `adj` (modes in its comment; `levels2`,
  `autoLevels` reads a 64² copy back), plus `dblur`, `dwarp`, `emboss`, `edges`, `swirl`, `sharpen`, `gradient`, `shape`,
  `hblend`, `merge`. The Levels editor is `levelsEditor` in matlab.ts (histogram from `gview.pixels(id)`, refreshed on
  the `sp-graph-pics` event).
- Curve node (`curve` in graph.ts; `Graph.curve` in engine.ts): its points live in `n.p.curve = {all?, r?, g?, b?}` (lists of `[x, y]`), baked into a 1024-wide float LUT (monotone cubic, `curveAt`); `build` gets `ctx.color` (the first input is a color link) for per-channel curves. The editor is `curveEditor` in matlab.ts.
- Exposed settings (shown as **Parameters**): `MatDoc.exposed` (`{uid, node?, gen?, k, id?, name?, group?, desc?, min?, max?, step?}`), set from the gear-arrow `.xp-btn` placed after the row's label (shown on row hover) or its right-click menu, which opens `exposeDialog` (`markExposable`; duplicate labels are numbered by `freeName`: `_1`, `_2`; `controls` takes an `XCtx`), shown by `renderSettings` in the `.ml-xpane` under Properties (`resolveX` finds the object and spec, and prunes the gone ones). Variations: `openVariations` (a modal of `docPic` seeds).
- Exposed settings are the material's parameters too: `stackDef` (stack.ts) adds one `ProcParam` per resolvable entry (`x0`, `x1`…, from `resolveExposed`; `name` and `group` on `Exposed` give label and group; `stackId` includes the list) and `build` writes the values into a copy of the doc before `buildStack`. properties.ts `procSection` draws them (group headings, `select` type). Library materials from Material Lab are procedural (`.smart.json` with `materialStack`), not baked maps.
- `n2h` (Height from normal): one engine pass that sums the normal's slope along 8 lines (24 taps each) out to `reach`.
- Mirror's kaleidoscope has a `seam` option (default on): even segments and the rotation applied after folding (`uSeam` in tilefx.ts).
- Blender-style graph editing (graphui.ts, near `link`): `GNode.mute` (bypass: `muteLink` in graph.ts feeds `compileGraph` and `outKind`) and `hide` (collapsed: `.gx-node.collapsed`, CSS keeps only linked circles on the title's edges; `.gx-fold` arrow, `toggleHide(ids?)`); wire snapping `nearSock` (`SNAP_PX`); edge scrolling while dragging wires or cards `autoPan`; `findNode` + `flyTo` (Ctrl+F, eased glide); background menu `graphMenu` (wrapped by `own()` so keys show as written, not the app's commands); Alt or Ctrl + right drag and `armCut` cut links; the `reroute` node (its card is drawn small in `card()`); `toggleMute`, `toggleHide`, `dissolve`, `copy`/`paste` (module-level `clip`), `grab` (`grabEnd` holds the keys while it runs), `connect` (F), `selectLinked`, `cutLinks` (Ctrl+right drag), `addReroute` (wire right-click menu). Home frames the graph (F is Blender's make links now).
- Painter 2D/3D split: `splitFrac` in `viewport/viewport.ts` (`getSplit`/`setSplit`, `sp.view.split`), dragged with the `.vp-split` bar made in `ui/app.ts` (double-click resets).
- Graph far zoom: below `FAR` (0.2) the stage gets `.gx-far` (cards drawn plain, `drawPics` skipped); frame labels (`.gx-fh`, absolutely placed above the frame box with `bottom: 100%`, Designer-style) scale with `--gx-fz`; min zoom 0.03.
- Lighting (every 3D view): `gl/lighting.ts`. One env cache (`studioEnv`, `loadEnv`, `cachedEnv`; `analyzeSky` finds the balance `gain` against `studioLum()`, the sky's sun direction/color, sky/ground colors; `withoutSun` clamps the sun out of the IBL copy) and `LightRig` (sun with PCF soft shadows, hemisphere fill, environment, background with `untone` so a flat color survives the tone curve) plus `applyTone` (`toneGain`: Neutral/AgX get ACES's 1/0.6 so exposure 1 matches). The painter (`applyLights` in viewport.ts, settings in `S.disp`: `light`, `envIntensity`, `shadows`, `shadowSoft`, `envBalance`, `sunSkyColor`, `sunFromSky`, `lightV`; `setEnvironment(id, path, {keepSun})`, `sunToSky`) and Material Lab/Graph (`applyLights` in matlab.ts, reading the same `S.disp`) both use it. Old projects are migrated once in project.ts (`lightV`).
- Layer rename in Material Lab (`renameLayer`) looks the row up by uid (clicks redraw the list first); `changed()` skips the name label while the box replaces it.
- F2: switches views only with the pointer over a viewport (`overViewport` in app.ts; `.ml-3d/.ml-2d:hover` in matlab.ts); elsewhere it renames the selected layer, or the selected node over the graph (`renameSelected` in graphui.ts).
- Resizable sections: `ui/splitter.ts` (`splitter(bar, {pair, dir, key, px})`, sizes in `sp.ml.*`), applied in
  `layoutViews`.
- Gradients (whole app): `ui/gradient.ts` (inline editor, Gradient Editor window, Pick gradient via the server's
  `/api/screen-color` during a press-drag on a cover after the button: `dragPickGradient`, `fitGradient`; the press must start in the window since the server's hook only sees presses, not releases); smoothness is `<key>Smooth` beside the stops, the engine's
  `gradmap(a, stops, smooth)`. The color picker's body is `colorPanel` in `ui/colorpicker.ts`, also for in-place use.
- Start screen (`ui/startscreen.ts`): workspaces down the left (`WORKSPACES`), content on the right. With nothing open, `body.home` (set in app.ts `updEmpty`) makes it cover the window (only the menu and status bars show) and the title is blank.
- Material Lab and Material Graph are separate sessions in matlab.ts: `kindOf(doc)` ('stack' | 'graph'), drafts per kind (`DRAFTS`, `loadDraft(k)`), the other kind's material parked in memory with its undo (`park`/`unpark`, `parked`); `openMatLab(doc?, …, kind?)`, `continueMaterialGraph`, `canContinue(k)`; `confirmMaterialDiscard(k)` titles prompts with `KIND_NAME`.
- Themes: `ui/theme.ts` `THEMES` (hue/sat/lift/accent, `light`); `applyTheme` rewrites the stylesheet's neutral grays (and, for light themes, dark tints and see-through whites) from the values read once; rules whose selector has `theme-light` are skipped (write light-theme fixes there). `PREFS.theme`; picker in Preferences (`themePicker` in dialogs.ts) and Window › Theme.
- Zip ties: `GraphDoc.ties` (`GTie {id,x,y,links: linkKey[]}`), drawn by `wires()` through `tieSpots`/`wirePath` (also `wirePts`), clips in `.gx-ties`; `planTies` (fan-in before a card, fan-out after an output), `cableManage`, `cutTies`, the `.gx-cable` pop-up (`placeCable`).
- Wires are selectable (graphui.ts): `wsel()` (link keys per graph, like `sel()`), `selLinks`, `.gx-wire.sel` (paths carry `data-k`); click / box select in the stage's pointerdown (any part of a wire: `wireInBox`), Alt + left drag line select (`cutLinks(e, 'select')`, `segCross`; `armCut(on, mode)`); `swapLinks` (X), Delete via `removeSelected`, `planSelected` for Cable manage. `canInsert` decides when a dragged card goes into a wire. Q: `quickSearch(..., { favOnly })`; stars `starBtn` in nodelib.ts. Search boxes: `filterFlat` (ui/panelsearch.ts) in `nodeProps` (matlab.ts) and the look menu. Dropdown wheel: the block at the end of ui/widgets.ts.
- Tile generator / Tile sampler: graph nodes `tilegen` / `tilesampler` (`TILE_NODES`, `tileParams`, `tileBuild` in graph.ts; `sub: 'Patterns'` for the Nodes tab), one engine op `tilegen` (`Graph.tileGen(o, pats, maps)`): a 5 × 5 cell neighborhood per pixel, 15 built-in shapes (`shape()`), up to six pattern inputs (`pin()`), the sampler's maps sampled at each tile center (`uHas*` flags).
- Shared filters in `gl/tilefx.ts` (Slope blur, Per-tile variation, Grow/shrink, Bevel, Mirror) are in both
  workspaces.

- Material output settings: `outParams()` in graph.ts (per map `on_<k>`, `un_<k>` keep/value, `val_<k>`, `file_<k>`; `glossIn`, `glossOut`, `nfmt` gl/dx; helpers `outOn`, `outFile`, `OUT_VAL`, `OUT_FILE`), applied in `compileGraph`'s output loop (`g.chInvert` for DX green) and in matlab.ts `exportPlan` (export names, `toBytes`' `uInv`); the Properties are `outputProps` (adds the doc's size, relief, aoStr). PSpec kind `'text'` uses `textRow` (widgets.ts). Test hooks: `mlTest.gview()`, `mlTest.exportNames()`.
- Built-in procedurals as graphs: `proc/proc2graph.ts` `procToGraph(id, params)` runs a `ProcDef.build` against a `Recorder` (one method per engine call the materials use; a Proxy throws `Unsupported` for others), adds extract nodes where a color meets a gray input (the engine reads red, the graph would take brightness), lays cards out by depth, and finds Parameters by re-tracing with each setting changed (`findParams`: values that follow it exactly). Opened by `openBuiltinGraph` (matlab.ts; bus `matgraph-open-builtin`) from the start screen, shelf.ts and properties.ts. The gens `cells`, `bricks`, `weave`, `dots` have `ch` (`chOut`/`pickCh` in stack.ts; -1 all channels). Test: every built-in compares pixel-identical to its graph (`mlTest.procToGraph`). A new engine call in materials.ts needs a Recorder method.
- Frames (graphui.ts `frames()`): `GFrame` is a free box (`x, y, w, h`; old `nodes` lists are fitted once by `fitOld`); membership is live, `members(f)` = cards and smaller frames whose center is inside (`nodeCenter`, `inFrame`). `.gx-fdrag` (14 screen px via `--gx-iz`) and `.gx-fh` drag with `drag(e, ids, frames)` (the frame leads the snap); `.gx-frs` edges/corners go to `resizeFrame`. `group()` boxes the selection (+ `frameSel`) with `boxAround`; `ungroup()` drops the selected or innermost frames. Label size: `--gx-fs` in `applyView`, clamped to `look.fsMin`/`fsMax` (screen px; gear › Frames).
- New generator nodes (graph.ts `WEAVE_NODE`, `SPLATTER_NODE`, `PATX_NODES` via `px()`, `CREASES_NODE`, `NCOMBINE_NODE`) on engine passes `weavegen`, `splatter` (shares the tile shapes `SHAPE_GLSL` with `tilegen`), `patx` (modes 0 scales … 6 chevron), `creases`, `ncomb`. Emission / Opacity: output keys `emis` / `opacity` (`OutKey`; `emMask`, `opPack`), stack `St.emis/opac` (only Graph layers; `writeSrc`, transform, warp), `ProcOut.emissive/opacity` → optional `ProcMaps.emissive/opacity`; `extraMaps(doc)` (stack.ts) decides which a material makes (stackDef `extra` → procMaterial's map urls, export names). Export packs opacity into the base color's alpha (`toBytes` `uAl`) for Roblox.
- More nodes (graph.ts `FLOOD_NODES`, `GENX_NODES` via `gx()`, `LAVA_NODE`, `SHAPE_FX`, `FX2_NODES`): engine `floodFill` (a custom node `floodData` labels the shapes on the CPU, 4-connected with wrap, writing box center/size as half floats; then the `ffout` pass, modes 0–5), `genx` (modes 0 fibers … 10 lava; `outKind` knows lava's and flood fill's color outputs), `fx2` (0 vector warp, 1 vector morph, 2 pixelate, 3 folds, 4 settle, 5 edge wear). Shape stroke / glow / drop shadow are built from existing ops.
- Space out: `spaceOut(ids?, record)` in graphui.ts (pairwise push-apart along the smaller overlap, unselected cards fixed, real card sizes from the DOM; gap = `look.pad` % of the mean card width, `Look.pad` default 35, −60…150; a negative gap first scales the movable cards toward their center by the largest per-pair factor that keeps that overlap, slider in the look menu's *Spacing*); in the card and background menus, and run after `openBuiltinGraph` (no undo step).

- Path tool (viewport.ts near `pathPick`): cursors `PATH_CURSORS` (pen SVG; `PEN_ADD` over a line, `PEN_CLOSE` over a closable first point), the dashed next-segment preview `previewLine`/`setPreview`/`drawPreview` (only while `canGrow()`), overlay materials all depth tested (no x-ray), `deletePathPoint` (Delete/Backspace). `onPathChanged` (paths.ts) reopens a closed path under 3 points. Help is `helpTip(fn, title, 'How to use')` in properties.ts (a labeled helpTip takes a builder for `tips`/`keyRows`).
- App-wide UI (ui/): `toast.ts` (draining bar `.toast-track/.toast-time`, `toastLife`, ✕ / pin, repeats count `×n`), `wstabs.ts` (workspace tabs in the menu bar; `paintingAside` packs the project with `buildProjectZip` into `ASIDE.painting` (core/state.ts) and closes it, `paintingBack` reopens it; material tabs use `materialSession`/`closeMaterialSession` and `matHooks.paintingAside` in matlab.ts; `switchTo` queues clicks), `palette.ts` (Ctrl+Shift+P; `paletteSources(menus, prefs)` from app.ts), `tooltip.ts` (every `title`, held aside while hovered), `progress.ts` (`busy(label, job)`; slow functions are wrapped as `name` → `name_`), `appearance.ts` (corner radius rewrites px radii in the stylesheet via `mapRadius`; `menu-borders` body class; UI scale = CSS zoom with `patchCoords` reading pointer positions, boxes, window size and elementFromPoint back in page px and raising devicePixelRatio). Sliders: label scrub `.sl-scrub`, Ctrl coarse, dblclick types, right-click resets (`__reset`, offered in exposable rows' menu). Start screen: search `applyFind`, recents groups/pins (`sp.start.pins`), missing (`sp.start.seen`), `banner`, drop forwarding to the viewport, keys.
- Speed: engine `run()` keeps node results between builds (`nodeKeys` hashes pass + uniforms + input keys; `kept`, `KEEP_MB`; `plan` settles hits before drawing; custom nodes need a `key` to be kept; render-target textures in uniforms make a node unkeepable), draws only needed nodes, on only while Material Lab/Graph is open (`nodeCache.on`, cleared by `trimPool()`); `timeGraph` + `waitFor` (1-pixel readback: gl.finish does not wait in browsers) feed the graph's Timing view (`runTiming`/`showTimes` in graphui.ts, `compileGraph().own`). viewport.ts `tick` skips composite/render/thumbs while `appBusy.opening` (decal/path flushes still run: they must happen while their set is current). Thumbs: `rtToCanvasLater` (async readback). Save: `rtPng` slots (`ENC`), `pixelsBlob`. Pictures stay deflated in the project zip (storing them made files 60 % bigger for 6 % time). JS is not the bottleneck anywhere measured (PNG encoding is already native), so no Rust/WASM port.
- Help text: `tips(items, lead?)` (bullets) and `keyRows([[keys, what]])` (two columns; `kb('Ctrl+Shift+G')` writes the keycaps, lowercase words stay text) in ui/widgets.ts; write new help that way instead of long `note()` paragraphs.
- Preferences (`preferencesDialog` in dialogs.ts): `cats` (id, name, icon, rows) → one `.form.prefs` pane per category, `.prefs-nav` tabs, last tab in `sp.prefs.tab`; search runs `filterFlat` on every pane and shows the matching ones under `.prefs-cat` heads (tab counts `.prefs-n`). Add a setting to a category's `rows`.
- Save to Library (`saveToLibrary` in matlab.ts): a modal (name, `MatDoc.desc`, tags, size, favorite; replace / new state; optional removal of the earlier name). Tags and favorites go through `assetMeta` / `setAssetMeta` (shelf.ts). A saved stack's origin is `stack.graph`: source and menu labels say Material Lab or Material Graph (Editor) (io/library.ts `stackLibraryEntries`, shelf.ts `cardMenu`, properties.ts, `stackDef`).

## Open items

- None right now. Possible later: sub-graphs, per-card timing (the header shows the whole build's time: `buildMs`).
