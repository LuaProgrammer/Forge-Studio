# SurfacePaint: notes for Claude

SurfacePaint is a Substance-style texture painter in TypeScript and three.js, with a WebView2 desktop shell and a
local Rust server. It has four workspaces: **Texture Painting**, **UV Editing**, **Material Lab** and **Material Graph**.

## How to work here

- The suite's `CLAUDE.md` at the top of the repository comes first: shared parts, checks, releases. This file is about SurfacePaint's own code.
  Controls, docking, dragging, the color picker and the gradient editor are in `packages/controls`, not here.
- Commit straight to `main` and push, with author `Claude <noreply@anthropic.com>`. One commit per request batch, with the
  version raised in `app/package.json` and the top two entries of `app/package-lock.json` (a fix: the last number, new
  features: the middle one); it shows in the status bar and Help › About.
- Test before committing, and update `README.md` every time.
- No server changes (`desktop/`, `server/`): the Windows exe isn't rebuilt in the cloud, so everything is front-end only. If one can't be avoided, say that
  the exe must be rebuilt on Windows.
- US spelling in everything people read (UI text, comments, README): color, gray, center, favorite… Saved keys and
  ids keep whatever they were (a layer tag id is still `'grey'`), and the importer still recognizes British file names.
- Design rules: keep the UI as close to Substance as possible. Use only the provided models and materials, never
  switch texture sets automatically, and never reverse-engineer Substance files.

## Build and test

```
cd app && npx tsc --noEmit -p . && npm run build
git -C .. checkout app/dist/vendor
```

Run the server from `desktop/target/release/spserver` with `SURFACEPAINT_ROOT` set to this folder (build it with `cargo build --release -p spserver` in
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
- 2D background in Material Lab / Graph: `mlBg` (`sp.ml.bg2d`), `BG2D_GLSL` `bgAt()` in matlab.ts (a full-view `bgMat` plane behind the tile; the tile mixes over it by alpha unless default); swatches from `bgSwatches(get, set, {compact})` in ui/bg2d.ts (shared with UV Editing's panel, `.bgsw-row`). `.ml-2d` clips its overlays (`overflow: hidden`).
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
  own layout (`setDockApp('graph')`, panels whose `apps` include `'graph'`).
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
- Gradients (whole app): `ui/gradient.ts` puts the suite's editor (`@forge/controls/gradient`) on lists of `[position, '#rrggbb']`: `gradientEditor`
  inline, `openGradientWindow`; Pick gradient via the server's `/api/screen-color` during a press-drag on a cover after the button
  (`dragPickGradient`; the press must start in the window since the server's hook only sees presses, not releases); smoothness is
  `<key>Smooth` beside the stops, the engine's `gradmap(a, stops, smooth)`. Material Lab passes `at: follow(obj)`: undo swaps the
  document, so the open window finds its gradient again by path. The color picker's body is `colorPanel` in `ui/colorpicker.ts`, also
  for in-place use.
- Start screen (`ui/startscreen.ts`): workspaces down the left (`WORKSPACES`), content on the right. With nothing open, `body.home` (set in app.ts `updEmpty`) makes it cover the window (only the menu and status bars show) and the title is blank.
- Material Lab and Material Graph are separate sessions in matlab.ts: `kindOf(doc)` ('stack' | 'graph'), drafts per kind (`DRAFTS`, `loadDraft(k)`), the other kind's material parked in memory with its undo (`park`/`unpark`, `parked`); `openMatLab(doc?, …, kind?)`, `continueMaterialGraph`, `canContinue(k)`; `confirmMaterialDiscard(k)` titles prompts with `KIND_NAME`.
- Themes: `ui/theme.ts` `THEMES` (hue/sat/lift/accent, `light`); `applyTheme` rewrites the stylesheet's neutral grays (and, for light themes, dark tints and see-through whites) from the values read once; rules whose selector has `theme-light` are skipped (write light-theme fixes there). `PREFS.theme`; picker in Preferences (`themePicker` in dialogs.ts, with the custom-theme editor) and Window › Theme. Custom themes: `PREFS.customThemes` (`Theme.custom`), `allThemes()`/`themeOf`. An accent also repaints the design's blue family (`isBlue`: hue 195–235°, saturation > 0.35) through `recolor` in `applyTheme`; canvas drawings use `accentColor()`.
- Zip ties: `GraphDoc.ties` (`GTie {id,x,y,links: linkKey[]}`), drawn by `wires()` through `tieSpots`/`wirePath` (also `wirePts`), clips in `.gx-ties`; `planTies` (fan-in before a card, fan-out after an output), `cableManage`, `cutTies`, the `.gx-cable` pop-up (`placeCable`).
- Wires are selectable (graphui.ts): `wsel()` (link keys per graph, like `sel()`), `selLinks`, `.gx-wire.sel` (paths carry `data-k`); click / box select in the stage's pointerdown (any part of a wire: `wireInBox`), Alt + left drag line select (`cutLinks(e, 'select')`, `segCross`; `armCut(on, mode)`); `swapLinks` (X), Delete via `removeSelected`, `planSelected` for Cable manage. `canInsert` decides when a dragged card goes into a wire. Q: `quickSearch(..., { favOnly })`; stars `starBtn` in nodelib.ts. Search boxes: `filterFlat` (ui/panelsearch.ts) in `nodeProps` (matlab.ts) and the look menu. Dropdown wheel: the block at the end of ui/widgets.ts.
- Tile generator / Tile sampler: graph nodes `tilegen` / `tilesampler` (`TILE_NODES`, `tileParams`, `tileBuild` in graph.ts; `sub: 'Patterns'` for the Nodes tab), one engine op `tilegen` (`Graph.tileGen(o, pats, maps)`): a 5 × 5 cell neighborhood per pixel, 15 built-in shapes (`shape()`), up to six pattern inputs (`pin()`, sampled at `l*0.5+0.5`: it used to flip them vertically), the sampler's maps sampled at each tile center (`uHas*` flags). The sampler is color (`uColor`: rgb patterns, Color map tints; `out: 'color'`), the generator stays gray.
- Shared filters in `gl/tilefx.ts` (Slope blur, Per-tile variation, Grow/shrink, Bevel, Mirror) are in both
  workspaces.

- Material output settings: `outParams()` in graph.ts (per map `on_<k>`, `un_<k>` keep/value, `val_<k>`, `file_<k>`; `glossIn`, `glossOut`, `nfmt` gl/dx; helpers `outOn`, `outFile`, `OUT_VAL`, `OUT_FILE`), applied in `compileGraph`'s output loop (`g.chInvert` for DX green) and in matlab.ts `exportPlan` (export names, `toBytes`' `uInv`); the Properties are `outputProps` (adds the doc's size, relief, aoStr). PSpec kind `'text'` uses `textRow` (widgets.ts). Test hooks: `mlTest.gview()`, `mlTest.exportNames()`.
- Built-in procedurals as graphs: `proc/proc2graph.ts` `procToGraph(id, params)` runs a `ProcDef.build` against a `Recorder` (one method per engine call the materials use; a Proxy throws `Unsupported` for others), adds extract nodes where a color meets a gray input (the engine reads red, the graph would take brightness), lays cards out by depth, and finds Parameters by re-tracing with each setting changed (`findParams`: values that follow it exactly). Opened by `openBuiltinGraph` (matlab.ts; bus `matgraph-open-builtin`) from the start screen, shelf.ts and properties.ts. The gens `cells`, `bricks`, `weave`, `dots` have `ch` (`chOut`/`pickCh` in stack.ts; -1 all channels). Test: every built-in compares pixel-identical to its graph (`mlTest.procToGraph`). A new engine call in materials.ts needs a Recorder method.
- Frames (graphui.ts `frames()`): `GFrame` is a free box (`x, y, w, h`; old `nodes` lists are fitted once by `fitOld`); membership is live, `members(f)` = cards and smaller frames whose center is inside (`nodeCenter`, `inFrame`). `.gx-fdrag` (14 screen px via `--gx-iz`) and `.gx-fh` drag with `drag(e, ids, frames)` (the frame leads the snap); `.gx-frs` edges/corners go to `resizeFrame`. `group()` boxes the selection (+ `frameSel`) with `boxAround`; `ungroup()` drops the selected or innermost frames. Label size: `--gx-fs` in `applyView`, clamped to `look.fsMin`/`fsMax` (screen px; gear › Frames).
- New generator nodes (graph.ts `WEAVE_NODE`, `SPLATTER_NODE`, `PATX_NODES` via `px()`, `CREASES_NODE`, `NCOMBINE_NODE`) on engine passes `weavegen`, `splatter` (shares the tile shapes `SHAPE_GLSL` with `tilegen`), `patx` (modes 0 scales … 6 chevron), `creases`, `ncomb`. Emission / Opacity: output keys `emis` / `opacity` (`OutKey`; `emMask`, `opPack`), stack `St.emis/opac` (only Graph layers; `writeSrc`, transform, warp), `ProcOut.emissive/opacity` → optional `ProcMaps.emissive/opacity`; `extraMaps(doc)` (stack.ts) decides which a material makes (stackDef `extra` → procMaterial's map urls, export names). Export packs opacity into the base color's alpha (`toBytes` `uAl`) for Roblox.
- More nodes (graph.ts `FLOOD_NODES`, `GENX_NODES` via `gx()`, `LAVA_NODE`, `SHAPE_FX`, `FX2_NODES`): engine `floodFill` (a custom node `floodData` labels the shapes on the CPU, 4-connected with wrap, writing box center/size as half floats; then the `ffout` pass, modes 0–5), `genx` (modes 0 fibers … 10 lava; `outKind` knows lava's and flood fill's color outputs), `fx2` (0 vector warp, 1 vector morph, 2 pixelate, 3 folds, 4 settle, 5 edge wear). Shape stroke / glow / drop shadow are built from existing ops.
- Space out: `spaceOut(ids?, record)` in graphui.ts (pairwise push-apart along the smaller overlap, unselected cards fixed, real card sizes from the DOM; gap = `look.pad` % of the mean card width, `Look.pad` default 35, −60…150; a negative gap first scales the movable cards toward their center by the largest per-pair factor that keeps that overlap, slider in the look menu's *Spacing*); in the card and background menus, and run after `openBuiltinGraph` (no undo step).

- Path tool (viewport.ts near `pathPick`): closing needs Ctrl/⌘ on the first point (`pathCtrl`, kept live by a key listener at `pathAt`; plain click grabs it). Cursors `PATH_CURSORS` (pen SVG; `PEN_ADD` over a line, `PEN_CLOSE` over a closable first point), the dashed next-segment preview `previewLine`/`setPreview`/`drawPreview` (only while `canGrow()`), overlay materials all depth tested (no x-ray), `deletePathPoint` (Delete/Backspace). `onPathChanged` (paths.ts) reopens a closed path under 3 points. Help is `helpTip(fn, title, 'How to use')` in properties.ts (a labeled helpTip takes a builder for `tips`/`keyRows`).
- App-wide UI (ui/): `toast.ts` (draining bar `.toast-track/.toast-time` drawn by JS `drawBar` from the timer, not a CSS animation: the reduced-motion rule kills those; `toastLife`, ✕ / pin, repeats count `×n`), `wstabs.ts` (workspace tabs in the menu bar; `paintingAside` packs the project with `buildProjectZip` into `ASIDE.painting` (core/state.ts) and closes it, `paintingBack` reopens it; material tabs use `materialSession`/`closeMaterialSession` and `matHooks.paintingAside` in matlab.ts; `switchTo` queues clicks), `palette.ts` (Ctrl+Shift+P; `paletteSources(menus, prefs)` from app.ts), `tooltip.ts` (every `title`, held aside while hovered), `progress.ts` (`busy(label, job)`; slow functions are wrapped as `name` → `name_`), `appearance.ts` (corner radius rewrites px radii in the stylesheet via `mapRadius`; `menu-borders` body class; UI scale = CSS zoom with `patchCoords` reading pointer positions, boxes, window size and elementFromPoint back in page px and raising devicePixelRatio). Sliders: label scrub `.sl-scrub`, Ctrl coarse, dblclick types, right-click resets (`__reset`, offered in exposable rows' menu). Start screen: search `applyFind`, recents groups/pins (`sp.start.pins`), missing (`sp.start.seen`), `banner`, drop forwarding to the viewport, keys.
- Speed: engine `run()` keeps node results between builds (`nodeKeys` hashes pass + uniforms + input keys; `kept`, `KEEP_MB`; `plan` settles hits before drawing; custom nodes need a `key` to be kept; render-target textures in uniforms make a node unkeepable), draws only needed nodes, on only while Material Lab/Graph is open (`nodeCache.on`, cleared by `trimPool()`); `timeGraph` + `waitFor` (1-pixel readback: gl.finish does not wait in browsers) feed the graph's Timing view (`runTiming`/`showTimes` in graphui.ts, `compileGraph().own`). viewport.ts `tick` skips composite/render/thumbs while `appBusy.opening` (decal/path flushes still run: they must happen while their set is current). Thumbs: `rtToCanvasLater` (async readback). Save: `rtPng` slots (`ENC`), `pixelsBlob`. Pictures stay deflated in the project zip (storing them made files 60 % bigger for 6 % time). JS is not the bottleneck anywhere measured (PNG encoding is already native), so no Rust/WASM port.
- Sub-graphs (graph.ts `SUB_NODES`): node `sub` (`p.graph`: a nested GraphDoc; fixed slots `SUB_SLOTS` in1…in8, shown through `insOf(n)` = the `subin` nodes inside), `subin` (`p.k` slot, `kind`, `def`/`defc`; reads `ctx.ext`), `subout` (results, ordered top to bottom by `subOuts`), `subpick` (another result of the linked sub node, `p.out`). `compileGraph(d, g, want, ext)` compiles a sub once with all results (`subResult`, `subs`); `graphAt(root, path, g)` gives the nested doc and, built into `g`, what feeds its inputs (card pictures, 2D preview, timing inside a sub-graph). matlab.ts: `ML.gpath`, `curGraph()`, `enterSub`/`leaveSub`, host `enter`/`crumbs`/`ext`, `subProps` (result select, inner settings). graphui.ts: `collapseSub` (Ctrl+Alt+G; refuses a loop), `expandSub`, `saveSub`; nodelib.ts `savedSubs` (`sp.graph.subs`, keys `sub:<name>`, category Sub-graphs). `outKind` handles sub / subin / subpick.
- Help text: `tips(items, lead?)` (bullets) and `keyRows([[keys, what]])` (two columns; `kb('Ctrl+Shift+G')` writes the keycaps, lowercase words stay text) in ui/widgets.ts; write new help that way instead of long `note()` paragraphs.
- Preferences (`preferencesDialog` in dialogs.ts): `cats` (id, name, icon, rows) → one `.form.prefs` pane per category, `.prefs-nav` tabs, last tab in `sp.prefs.tab`; search runs `filterFlat` on every pane and shows the matching ones under `.prefs-cat` heads (tab counts `.prefs-n`). Add a setting to a category's `rows`.
- Save to Library (`saveToLibrary` in matlab.ts): a modal (name, `MatDoc.desc`, tags, size, favorite; replace / new state; optional removal of the earlier name). Modes: `mode` 'name' | 'update' (`.sv-mode` buttons; update picks `target` from `mine()` in `targetSel`, saves under its name, overwriting the same file; never delete by comparing paths: `saveSmart`'s `path` and the index's `stackPath` are spelled differently, and that deleted the fresh save once). The Material Lab / Graph shape list uses `previewModelsOnly()` (library/previewmodels.ts: one entry per sample / project / custom model, no cameras) and `sameModel` for the selected one. Tags and favorites go through `assetMeta` / `setAssetMeta` (shelf.ts). A saved stack's origin is `stack.graph`: source and menu labels say Material Lab or Material Graph (Editor) (io/library.ts `stackLibraryEntries`, shelf.ts `cardMenu`, properties.ts, `stackDef`).
- Gradient tool (`'gradient'`, key T), live: `painting/gradlive.ts` (`GL.cur` {space '3d'|'uv', a, b, erase, rt}; `startGradient` opens a stroke whose coverage is the whole set (`cover()`, redrawn before the commit: other code uses `G.stroke` as scratch) and whose source (`st.src`, like the stencil: color 1, mask 3, others 2) is `matGradTex` (shaders.ts: ramp strip from `S.grad.stops`/`stopsSmooth`, opacity `from`/`to`, up to 8 symmetry copies) rendered into `rt`; `updateGradient`, `moveGradientEnd`, `applyGradient` = `endStroke`, `cancelGradient`). `liveHooks.settle` (core/state.ts) applies it before `beginStroke`, undo/redo, `select`, `switchSet`, `buildProjectZip`, and on tool change. Viewport: `gradDrag` (3D or 2D `uv`), `gradientDrop`, gizmo `.grad-gizmo` (`drawGizmo` rAF while live, `gradGizmoDown`), Enter/Esc. No layer: `nextLayerName('Gradient')`. Own undo while live: `liveHooks.undo/redo` (checked first by commands.ts `undo`/`redo` and history.ts) step `past`/`future` snapshots (`track()` after every `draw()`: ends + `JSON.stringify(S.grad)`; same kind within 700 ms or the same `gradGroup.id` (a drag) is one step); undoing past the first drops it into `revive` (Redo restarts it). Canvas stops: `stopsSvg`/`railOf` (rail `STOP_GAP` px beside the line), `stopDrag` (away > 48 px removes), `gradGizmoDbl` (add on the rail, recolor a swatch through a hidden color input + `openColorPicker`), `addStop`/`moveStop`/`removeStop`/`setStopColor` in gradlive.ts; `gradient-edit` refreshes Properties. Properties `gradientSection` uses `gradientEditor` (ui/gradient.ts). Tab strip **+** (`.wst-new`) calls `tabHooks.newTab` → `startScreenWindow`.
- Hide parts (`'hide'`, Y; view only): `viewport/hideparts.ts` (`HIDDEN` part names, `sync` writes the id flags into `HIDE_U.uHideT`; `faceHidden`, `isolatePart`, `showAllParts` = Alt+H `view.showparts`). Materials take it via `hideInMaterial` (display mats, wireMat) / `hideInShader` (matDepth, matInspect) in shaders.ts (`aPart` → `vHidePart`, discard). Rays: `faceShown`/`intersectShown`. Strokes: `strokeGeoFlags` adds `HIDDEN`, `strokeGeo` → `hiddenCover(L)` (geomask.ts). Decal depth renders with it off. UI: `ui/hidepanel.ts`, `.vp-hidechip` (app.ts, placed in `placeVpBars`), viewport `hideHover`/`hideClick`.
- Fill by color (`'cfill'`, V): `colorFill(uv, erase)` in stroke.ts (`matPickA` reads the reference, `matColorSim` modes 0 color / 1 color+alpha / 2 one channel / 3 copy mask; contiguous = readback + 4-neighbor flood on the CPU); `S.cfill`; `colorFillSection` in properties.ts.
- Edges only (`S.brush.edge`): `EDGE_GLSL`/`edgeUniforms` in both dab shaders (`DAB_FS`, `DAB2D_FS`), `setEdge(u)` in stroke.ts (brush and eraser, only with `meshMaps.curvature`); `edgeRows` in properties.ts.
- Hide parts extras: material drops while parts are hidden get a geometry mask of the hidden ones (`onlyShownParts` in geomask.ts, called from app.ts' drop); list-row hover emits `hide-hover`; `polyHover` only clears its own highlight (it used to clear everyone's on each move).
- Anchors (`layers/anchors.ts`): `anchorLabel` (name starts as the layer's, set in `toggleAnchor`), `anchorIsBelow` (walk positions; inside a reading folder counts), `anchorsBelow`, `anchorUsers`, `anchorState`; `anchorRT(id, ch, reader)` returns null when broken, ch `'mask'` = the anchored layer's mask (`_ver` bumped in `evalMask`). Readers: `anchor` effect, generator micro, Fill effect `mode: 'anchor'` (`anchor`, `anchorCh`), fill layer channels `FillChannel.anchor` (compositor copies the capture into `fillRT[ch]`, `_anch`; a broken one is emptied). UI: `anchorSection` (properties.ts, Used by), `goToAnchor`, Fill effect's Grayscale slot (`.fxslot`) and `openPicker(..., { tabs, groups, emptyFor })` (assetpicker.ts, `.pk-tabbed`: a global `.tabs` rule exists, do not reuse that class).
- Brush shape menu (`openAlphaPicker` in app.ts): categories `CATS`/`BY_NAME`/`PROC_CAT`, `.ap-list` + `.ap-grid` (4 × `minmax(0, 1fr)`, `scrollbar-gutter: stable`).
- X / Y settings pair by label (`pairName` in widgets.ts: "Name X" then "Name Y"); Weave and Tile generator amounts are "Amount X/Y".
- Vector tools: shapes are arcs with a `kind` (`ShapeKind` rect/ellipse/polygon/star; `sides`, `inner`, `round`, `rot`) in pathshape.ts (`shapeOutline`, `regenArc` builds them, `isShape`; saved by `arcJSON`); created by the arc box gesture with `arcPlace.kind` (viewport.ts); UI `shapeButtons`/`shapeControls` in properties.ts. Path opts (`PathStroke.opts`, `S.path`, `snapOpts`/`loadPathSettings` in paths.ts): `combine` (matCommit modes 1 erase, 4 intersect, 5 exclude: `combineMode`), `expand` (`expandedPath` via `offsetCurve`), `feather` (`featherStroke`, matBlur on G.stroke), `invert` (`invertStroke`), `strokeStyle`/`dashLen`/`dashGap` and `profile` (pathDabs `dash`, `dots`, `profile`), `capStart`/`capEnd` (`drawCaps`, filled through `pathHooks2.fill`). Commands `offsetPath`, `makeVectorMask` (paths.ts; `layerHooks.addMask` set by commands.ts). Properties `vectorControls`. Snapping: `snapHooks` (painting/snap.ts `snapToPoints`, guides `.snap-guides`), points from viewport (`snapSkip` = the dragged point). Test note: reading `L.prt` right after `renderLayerPaths` outside the frame is flaky; compare screenshots.
- Drawings to and from the other apps (Dec 2026): `decals/drawing.ts` on `@forge/drawing` (`../../packages/drawing`): `drawingSvg(file)` (.vforge → SVG carrying its objects), `drawingText` (one plain text → `TextStyle`), `decalToSvg`; commands `pasteAny` (the document's `paste` event in app.ts; Ctrl+V's key handler only waits 250 ms for it, then pastes layers), `copyDecal`, `markCopied` (copied layers put a word on the clipboard so an older drawing there is not pasted instead).
- Decal finishes (Dec 2026, 0.12): `decals/decalfx.ts`. `Decal.fx` (`DecalFx`: kind, sticker, embroider; undefined = plain). `prepare()` reads a picture once on the CPU
  (distance to its edge, thread colors, a label per pixel); `fxPicture()` draws color + detail (R height, G roughness, B metal) in two passes and keeps the last 10.
  `decalPicture` returns them, `renderDecals` lays the detail on height / rough / metal (`matDecalApply` mode 6) unless the channel has an image of its own.
  Embroidery (0.14): `stitch` / `edge` pick the function in the `THREADS` shader; each answers with a `T` (m: the single thread 0–1, z: its cord or column 0–1, wide: how wide that is).
  `alongEdges` traces the outline of every color (`traceInto`, smoothed loops) and stores, at half size, how far along it each point is, the loop's length and the distance to it:
  edge stitches and the patch's rim run on that (`along()`; a whole number of repeats per loop, `extra()` adds short stitches where corners fan out). Colors lie on top of each other,
  the commonest lowest, so an edge belongs to the upper one. The detail's alpha is the real height in picture units; `matFxNormal` turns it into the threads' normal map, drawn into the
  layer's normal channel (`own.normal` in `renderDecals`) unless Normal has an image of its own. To try it: compare pictures of every preset, close up and at an angle.
  Lengths are shares of the picture's shorter side. UI: `decalFinish` in decalpanel.ts. Test: `tests/e2e-decals.mjs` at the top of the repository.
- Flip and mirror never share a control or a word (the user's decision, Dec 2026). Flip = 2D, U / V, in place: `flipRow` (widgets.ts; icons `flipU` / `flipV`) for a decal
  (`flipX` / `flipY`; `flipDecal` from the tool bar) and for Layer UV transform (the sign of `xf.sx` / `sy`; the sliders show the size without it). Mirror = 3D, X / Y / Z, a copy on
  the other side: `mir`, set by `mirrorRow` in decalpanel.ts (`peekPlane` in symmetry.ts shows the plane while pointing at an axis). The viewport's X / Y / Z are only symmetry.
- Symmetry and placed decals: `symmetryMeetsDecals` (commands.ts) follows `PREFS.symDecals` ('ask' | 'always' | 'never'). Only 'always' takes copies away when symmetry goes off.
- 2D and 3D settings never share a section: *Texture / UV* (the picture, U / V) and *3D Projection / Transform* (X / Y / Z), each with a `spaceTag` in its heading. Decals: `decalSections`
  (`uvRot` turns the picture in its frame: `uTurn` in `matDecal`; `rotationOf` / `setRotation` are Euler YXZ, so Z is the spin on the surface; `numRow` = numbers side by side). Fills and
  pictures in masks: `projectionSections` in properties.ts; `flipU` / `flipV` turn each tile over in place (`uFl` in `matFill`, normals too). Older fills flipped by a negative `scale`: the
  shader still draws them, `plainTiling` (layers.ts) is the same look written with flips, and the first edit stores it. Test: `tests/e2e-fills.mjs`.
- 3D fills turned and moved (0.17): `projRot` (degrees, Euler XYZ) and `projPos` (share of the model's largest side; cylindrical / spherical only) on a fill's or mask picture's params.
  `projTransform` → `setProjection` (layers.ts) sets `uPXf` / `uPR` / `uPC` in `matFill`; `PP()` / `PN()` take the position and normal into the projection's space, and the
  tri-planar normal goes back with `transpose(uPR)`. With `uPXf` 0 the shader runs the old path, so defaults stay bit-identical (tested). Gizmo: `layers/fillgizmo.ts` (TransformControls
  fed pointer positions like the decal gizmo; `FG.on` / `FG.mode`, target set by `projXf` in properties.ts, `fgizmo` gesture in viewport.ts). Test: `tests/e2e-fill3d.mjs`.
- One Properties panel (0.15; dock id `properties`, the old `layerprops` is gone: `oneProperties` in ui/dock.ts changes saved layouts). properties.ts: `render` → `layerView` (by `context()`) or
  `toolView` (tools with settings of their own, `ownTool()`); `pick` in core/state.ts says which was picked last (`pickTool()` in `setTool` / `selectDecal`; another selection than the one the
  tool was picked with turns back to the layer). Brush, alpha and stencil come only from `paintColumn` (paint layers, masks): never show them for a fill or decal layer. `headline` = the path
  at the top. `moved(L)`: Layer UV transform only when used or searched for. A stroke that lands in a mask selects it (`beginStroke`). Decals sharing a layer or mask: `decalRow` in layerspanel.ts,
  menu `decalMenu`. A low panel gets `.propcol.low`. Test: `tests/e2e-properties.mjs`.
- Only the active texture set can be drawn (`flushPathRenders`): a layer of another set stays in `pendingLayers` and its set is marked stale (`setHooks.elsewhere`); `switchSet` and
  `refreshStaleSets` flush it. Opening a project loads each set's pictures (`layerPictures`) before drawing it. Before 0.15 decals vanished on reopening. Test: `tests/e2e-reopen.mjs`.
- Properties filter tabs (0.16): `TABS`, `TAB_OF` (section title → tab), `tabFor`, `viewKind` (each kind remembers its tab in `PREFS.propTabs`); the bar is `filterBar`
  (packages/controls/src/filterbar.ts + filterbar.css; sections carry `data-tab`, hidden ones `.ft-hide`; searching shows all). Folding groups: `group()` in ui/widgets.ts on
  `subGroup` (packages/controls/src/subgroup.ts; fold memory `PREFS.folds.sp['sg:<title>']`, `toggle` puts a switch on the heading). `section(…, { summary, toggle })` shows
  what a folded section holds. Alt+click solo is a capture listener in `mountProperties`; `propMenu()` = the ≡ (fold / open all). Brush = 7 rows + groups (`brushSections`).
  Panel search opens groups (`filterPanel` in panelsearch.ts). The jump tabs (`.tooltab`) are gone.
- Quick search: the box is the suite's (`openQuickSearch` in packages/controls/src/quicksearch.ts; styles `.qs-*`); ui/palette.ts gives its entries (`openPalette(kind)`, Shift+/ = `app.quick`, Ctrl+Shift+P = Actions): actions, layers (with masks, effects, decals), `settingEntries()` /
  `revealSetting()` in properties.ts (reads the rendered sections), Library assets. Tab cycles `KINDS`.
- Quick mask: layers/quickmask.ts (`QM`, `toggleQuickMask`, `quickOff`, chip `mountQuickChip`); a fill layer marked `quick` on top, skipped by project save (io/project.ts),
  put away by exportDialog; `quickHooks` in layers.ts: `insertLayer` puts it away (`before`) and gives the kept mask to the new layer (`take`). `C.quickMask()`, Shift+Q.
- Decal bar: ui/decalbar.ts (rAF while a decal is selected; `decalScreenBox()` in decaltool.ts; `duplicateDecal`, `fitDecalToPicture` in decals.ts; `PREFS.decalBar`).
- The decal picture field: `pictureSlot({ compact, onFiles })` + `.srcbtns` (Paste = `C.pasteDecalFromClipboard`, needs clipboard-read; `C.importDecalFile`). `.slot.pick`
  sets `display: grid` because the global `.pick` (a list) made every picture slot a scrolling column before 0.16.
- Density: `body:not(.roomy)` rules at the end of styles.css (`PREFS.roomy`); Interface size = `PREFS.uiScale` 0.8–1.5 (ui/appearance.ts, CSS zoom with patched coordinates).
- The Roblox preview is `C.setRobloxLook` (the globe button on the 3D bar, command `view.roblox`); Roblox tone-maps (its HDR curve flattens darks), so it keeps ACES.
- Shortcuts: the editor and presets are the suite's (packages/controls/src/shortcuts.ts); ui/shortcuts.ts keeps the commands, `comboOf` (by key code) and `keySets`
  (`sp.keys` = changes, `sp.keyset` = saved preset in use, `sp.keysets`). `[data-own-keys]` boxes keep Enter / Esc inside SurfacePaint's `modal` (widgets.ts). Sections' ? texts: `HELP`
  in widgets.ts `section()`. Menus and the Preferences window are still SurfacePaint's own (the others share packages/controls/src/menu.ts and prefs.ts).
- The panel spec's five steps are built (0.13–0.17). Left from step 4: help text behind a question mark, each section's [...] menu with Reset, sections side by side in a low, wide dock. No release until the user says so (Dec 18, 2026): 0.15.0, 0.16.0 and 0.17.0 wait in the first entry of news.json.
- `restore()` in decals.ts drops keys the older state didn't have: a new optional field on `Decal` needs nothing else for undo.
- `readRT` unbinds PIXEL_PACK first: three's background read leaves it bound while it waits, and a direct read then gives zeros.
- SVG decals: `decals/svgdecal.ts`. What is painted is drawn from the text at the size needed: `vectorOf(src)`, `wantVector(v, px)` (texels from `texelsOf` / `texelDensity` in decals.ts; only grows, at most 33.6 MP), urls `svg:<id>@<px>` loaded by textures.ts through `vectorPicture.draw`, colors premultiplied (`userData.pre`, `uPre` in `matDecal`); the size before stands in while a new one loads (`standIn`). Text decals likewise (`textTexture(st, long)`), finishes 1536 or 3072 px. `look()` in `matDecal` = 16 sharp samples per texel. `renderSvg` makes the embedded PNG (`SVG_PX` 2048: thumbnails and older versions); `trimSvg` takes the empty page off new drawings; `svgColors`, `normColor`; `DecalSrc.svg`; commands `importSvgDecal`, `dropSvgDecal`, `setSvgColor`; decal Properties section *SVG colors*.
- Slice (paths/slice.ts): `SL` {axis x/y/z/view, pos (−0.5…0.5 of the extent), show, count, spacing, armed, viewN (`takeView`)}; `sliceLoops(n, p0)` cuts the current set's shown triangles and chains segments into loops (longest first); `guideLoops()` (cached) drawn as cyan `LineSegments` on `modelMesh` while the Path tool is on; `makeSlicePath`, `makeSliceRings`, `sliceThrough(hit)` (viewport pointerdown when `SL.armed`). Snap: `snapHooks.lines` (snap.ts, kind 'edge'). UI `sliceControls` in properties.ts. Test hook `__sp.Slice`.
- Gradient texture style: `S.grad.steps` and `S.grad.pat` {style none/halftone/hatch/dither/stipple/grain, shape (`SHAPE_IDS` circle…custom), image (data URL, ≤256 px), scale, angle, soft, width, invert, solid, map uv/model}; `setPattern` (gradlive.ts) fills `matGradTex` (shaders.ts: `uForm` is linear/radial/reflected, `uShape` the halftone dot, `pattern()`/`halftone()`); the custom picture becomes a mask in `customMask` (alpha, or the side unlike the border). UI `gradStyleRows` in properties.ts. Test hook `__sp.Grad`.
- Gradient canvas stops: a click (no drag) on the rail or the line (`.gz-hit`) adds (`railClick`); right-click a swatch, also mid-drag (`contextmenu` listener in `stopDrag`), opens its picker.

## Brand, samples, shareable assets

- Brand: `brand/brand.json` (name, tagline, logo, `thumbnailSample`/`thumbnailCamera`, `assetFiles` extensions,
  `projectLabel`) → `app/src/brand.ts` `BRAND` (imported JSON; keys starting with `_` are notes), build.mjs writes the
  title and favicon into dist/index.html and copies the logo to `dist/brand/`. Write user-visible names as
  `${BRAND.name}`; saved keys stay (`'sp.*'`, project `app: 'SurfacePaint'`, graph look key `SurfacePaint`).
  `tools/brand_icons.py` makes the exe icon from `brand/logo.png` and the project icon from `brand/project.png`
  (a 1024 px render of `brand/project.svg`). REBRAND.md lists the Rust-side bits.
- No downloaded texture materials ship (Library/Presets/Materials is gone); the preset smart materials use procedural
  materials (`proc: {id, params}` in smart layers). Never ship third-party models (Meet Mat was removed).
- Sample head: `tools/make_head.py` (numpy, trimesh, xatlas) → `Model Presets For texture tests/Mascot_Head.obj`; sample
  project `Library/Presets/Sample Projects/Mascot Head.sfp` (sets Head/Eyes/Trim, cameras incl. Thumbnail) is the preview
  mascot's backup.
- Preview mascot: preview model kind `MASCOT` = `'mascot'` (previewmodels.ts; the default `PREFS.smartModel`, old sample
  values migrate to it): `Projects/preview-mascot.sfp` (read with `api.loadProject(MASCOT_NAME)`, camera
  `BRAND.thumbnailCamera` → thumb → first → an automatic three-quarter view in `sampleGeometry`), else the built-in
  `BRAND.thumbnailSample`. `mascotState` {yours, mtime}, `modelKey` `mascot@yours-<mtime>|builtin`, `checkMascot()` on
  window focus and on saving that file (`projectSaved`) redraws thumbnails. UI (previewmodelsui.ts): `editMascot`,
  `useProjectAsMascot` (File › Make this the preview mascot…), `mascotRows` in Preferences › Thumbnails.
- Shareable asset files: `library/assetfile.ts` (zip: `asset.json` {format 'surfacepaint-asset', kind, name, doc,
  files} + `files/<Library rel>` + `preview.png`). `referencedFiles` walks the doc (rel paths, `kind:` ids, smart
  layers' `material` names). Import: `placeFile` → PUT `/api/import` into Custom Imports (skips files the Library has),
  `repoint` rewrites paths, `saveSmart`/`savePreset`, `freeName`. UI: shelf card menu *Export as file…*
  (`exportFromCard`), Library › Import asset files…, drops on the window / Add assets window.

## Snapshots and UV check

- Snapshots (`io/snapshots.ts`): `SNAP.list` {id, name, date, blob (a whole .sfp built with `buildProjectZip({ snapshots:
  false })`), thumb, view (world camera)}; stored in the project zip under `snapshots/` (`index.json`, `<id>.sfp`,
  `<id>.png`, STORE) by `snapshotsToZip` / read by `snapshotsFromZip` (openProjectBlobNow); cleared by new projects
  (meshio) and closing. Limit `PREFS.snapshots` (default 4, 1–10, Preferences › Files). `takeSnapshot` (asks before
  dropping the oldest unless quiet), `restoreSnapshot(id, keepNow)` (reopens the blob, keeps list/path/name, dirty),
  `snapshotsDialog` (File › Snapshots…, Ctrl+Alt+S), compare = wipe between the stored picture and `captureView` through
  the same camera. Pictures use the thumbnail camera or `framedPose()` (viewport.ts, the model's world bounding sphere).
  `captureView(…, through)` widens the fov to the crop (split view's narrow 3D area).
- UV check (`viewport/uvcheck.ts`): modes off/seams/stretch/density/overlap (`sp.uvcheck`), `analyze()` per mesh + set
  (singular values of the 3D→UV map per triangle, UV-edge counts for borders/seams/islands, a ≤1024² coverage raster for
  overlaps), overlay group in `v2Scene()`, legend `.uvc-legend` in `.vp-bars` (`placeLegend`). Select `uvCheckSelect`
  in the 2D bar (app.ts). Test hooks `__sp.UVC`, `__sp.Snaps`.

## 2D painting extras

- Island map (`painting/uvislands.ts`): `islandMap()` renders the current set's UV islands (ids 1…, RGB-encoded, grown
  3 texels by `matGrow`) into an RGBA8 target and reads it back; `islandAt(u, v, near)`; `seamIndex` (island-border
  edges that continue elsewhere, with the 2×2 map + offset across each, a flip when mirrored); `seamCopies(u, v, r,
  isl)` = one copy per island on the other side. `dab2D` (stroke.ts) tags each 2D dab with an island (`S.brush.islands`
  each/start/free) and adds the seam copies; `DAB2D_FS` takes per-dab `uDM` (stamp map) and `uDI` (island) and checks
  `uIsl`. Pixel brush `S.brush.pixel`: `uPix` in both dab shaders (step on the falloff), 2D dabs snapped to texel
  centers, no seam padding.
- Cursor link (viewport.ts): `link2D` / `link3D` rings (`showLink2D` from `updateCursor`, `showLink3D` from
  `moveCursor2D`, via `surfaceAtUV` / `uvPerUnit` in stroke.ts), `S.disp.cursorLink`. Clone in 2D: `paintable` includes
  clone, `setCloneSource` (Ctrl+click without moving, either view), `cloneMark2D`; `dab2D` sets the offset.
- 2D background: `S.disp.bg2d` (`Bg2D` default/dark/light/gray/white/env) → `apply2DBackground` (viewport.ts, from applyDisplay and environment changes): `bg2D` plane behind the square (`bg2DMat`: 8 px screen checkers via `gl_FragCoord − uVp`, flat colors, the env's equirect `bg` toned, or sky/ground colors), `mat2D.uSeeBg` (the empty space between islands becomes transparent). Button + menu `bg2DButton` (ui/bg2d.ts, `BG2D_LIST`).
- Pixel view: `S.disp.pixelView`/`pixelGrid` → `mat2D` `uPix`/`uGrid` (texel-center sampling, grid via `fwidth`) and
  `PIX_U` in the display materials (`pixelInMaterial`, core.ts: map chunks sample at texel centers). Button `pixelBtn`
  in the 2D bar, View menu entries.
- Selections (`painting/selection.ts`): `SEL` {rt, on}; `selectUVPolygon`, `selectFaces` (3D shapes via
  `facesInScreenShape` + `facesGeometry`), `selectIsland` (island map), `selectColor` (`colorRegion` in stroke.ts, also
  used by Fill by color), `selectAll`/`deselect`/`invertSelection`/`growSelection`, `fillSelection(erase)`;
  `clampToSelection(G.stroke)` (min blend) after each flush and before the commit; overlays `over2D` (v2 scene) and
  `over3D` (current set's draw range on `modelMesh`). Tool `'select'` (S; `S.select` {mode, tol, contig}): gestures
  `selshape` in viewport.ts (`selOp`), toolbar and `selectSection` (properties.ts), chip `.vp-selchip` (app.ts). Test
  hooks `__sp.UVI`, `__sp.Sel`.
- Test note: in headless Chromium (SwiftShader) a stroke that spans frames commits nothing (mouse strokes in both
  views, also before these changes); test strokes with `beginStroke` / `dab2D` / `endStroke` in one evaluate.

## UV Editing (workspace)

- Its own folder `app/src/uvedit/`; the app imports only `uvedit/index.ts` (guarded: `uvEditButton` in the 2D bar,
  `uvPanelDefs` for the dock, `uvToolStrip` appended to the tool strip, `uvToolbar` in `buildToolprops` while
  `toolLock.on`, `openUVEditing`/`closeUVEditing`/`isUVEditorOpen` for wstabs.ts; `uvEditTest` as `__sp.UVE`), whose
  `guard()` closes it with a toast on any error.
- Workspace: tab `'uv'` in wstabs.ts (shown while the painting project exists; same project, so `switchTo` applies when
  leaving and opens it instead of setting painting aside; `sib` keeps the pair from looking parked). Dock app `'uv'`
  (dock.ts `UV_LAYOUT`, `UV_SHARED` = texsetlist/display/log, stored `sp.dock.uv`; panels `uvtools`, `uvinfo` with
  `app: 'uv'`). `body.uv-on` hides the painting tools (CSS shows `.uv-strip` only) and drop hints; `toolLock` still
  blocks painting (setTool, viewport hover, Properties).
- `topo.ts`: `buildTopo` (islands by UV-joined edges, `measure`, `densities`), `welded`, `edgeKey` (seam keys = welded
  vertex ids), `charts(…, seams, keepCuts)` (`open` = open edges). `ops.ts`: `transform`, `straighten`, `matchDensity`,
  `flip`, `pack` (returns false when it does not fit; skyline / `gridTry` with `around`; `keepSize` only finds room),
  `stackOnto`, `lscm` (typed rows, optional warm start). `solve.ts`: `triScales`, `triStretch(P,U,t,dens)` (against the
  island's density: max(smax/d, d/smin)), `densityOf`, `meanStretch`, preconditioned `cg`, `borderLoops`, `circleInit`
  (Tutte start), `arap` (6 local/global rounds), `openingCut` (closed part → disk), `borderVerts`, `stretchCut` (worst
  triangle → nearest border, Dijkstra), `rectify` (4 corners: turns > 45° if exactly four, else spread), `sharpSeams`,
  `partSeams`.
- `ui.ts` (engine): session, `computeStatus` (per-island problems, per-triangle `triSt`/`triDen`, `overlapsOf`), overlays
  (`draw2D` status/heat in `v2Scene()`, `draw3D` seams, heat and selection on `modelMesh`), tools `UVE.tool`
  (select/move/rotate/scale/seam; Q W E R S) in window-capture `onDown`/`onMove`/`onUp`, `edgeNearUV` (2D seams),
  `edit()` (one undo step, inside `busy`), `act(Action)`, `flatten` (charts → circleInit/LSCM → ARAP → `place`, opens
  closed charts), `unfold`, `fixStretch`, `repackOverlaps`/`makeRoom`, `rebind` on texture set switch, `openUVEditor`
  (`setDockApp('uv')`, `lockTools`), `shut`. `uiHooks.render` is set by `panels.ts` (UV tools, UV status, strip, tool
  bar with the upward Apply menu). `remap.ts`, `state.ts` (+ `tool`, `view`, `arap`, `sharpDeg`, `maxCuts`, `goal`),
  `meshout.ts` as before; `UVE.tex` (`sp.uve.tex`; off: `bg2DHooks.hideTex` → `mat2D.uHideTex`, the 2D background shows under the UVs; `setBg`/`setTex`, swatches `.uve-bg` in the UV status panel, `uvBgMenuItems` in the 2D bar's menu); project data through `core/projext.ts`. Test hooks: `__sp.UVE.t` (`act`, `select`, `setTool`,
  `setView`, `edit`, …), `__sp.UVE.SOLVE`.
- More UV Editing (uvedit/): `loops.ts` (`fans` corner CSR + quad diagonals = mutual longest edges, `ring`, `edgeLoop`: opposite edge in an even ring, stops at poles/borders); `autoseams.ts` (`boxSeams`, `mosaicSeams` VSA normal clustering, `peltSeams` opening path + farthest-point branches); `packshape.ts` `packShapes` (bit masks on a 256 grid grown by half the margin, lowest-then-leftmost, 4 quarter turns, bisection on scale; `packIslands` in ui.ts keeps whichever of box / shape fills more); `relax.ts` (`relaxDab`: Jacobi ARAP under the brush); solve.ts `cutGraph` (tree-cotree for charts with genus), `tubeCuts` (joins long border loops, used by `flatten` only when the laid-out chart stays > 1.2× stretched), `arap(..., {fixed, scale})`, `arapRotations`; ops.ts `lscm(..., init, fix)` (≥2 pins), `transformCorners`, `alignIslands`/`distributeIslands`/`alignPoints`/`distributePoints`. ui.ts: selection modes `UVE.mode` island/point/edge (`pts` = UV points per set via `buildPoints`; `selP` first corners, `selE` `a_b` keys; `pick`, `setMode` converts, `selCorners` for the box/drags), pins `UVE.pins` (corners; saved in uvedit/state.json), undo `Snap` {uv, seams, pins} (`edit`, `marks` for seam/pin-only steps), double-click `isDouble`/`loopAt`, relax tool `'relax'` (B, `onHover` ring), auto methods `UVE.autoMethod` + `methodSeams`. Test hooks in `__sp.UVE.t` (`pick`, `setMode`, `loopAt`, `relaxStart/At/End`) and `__sp.UVE.PACKSHAPE`.
- Headless note: each UV commit after the first takes ~12 s of native SwiftShader rendering (JS ≈ 0.5 s); not seen on a GPU.
- Speed (78k-triangle head, software GL): Unwrap with ARAP ≈ 6 s, LSCM only ≈ 9 s; most UV edits under a second.

## Interface and decal batch (Nov 2026)

- No x-ray lines: symmetry cut lines only where seen (`interB` hidden), axis and handles depth tested; decal frames, handles and depth arrows depth tested in 3D; the light gizmo's lines too. Project load emits `sym` (the toolbar matched stale state).
- Themes: more entries in `THEMES`; section heads `.sec-hrow` are a brighter band (#343434 with lines).
- UV Editing: viewport.ts ignores painting gestures while `toolLock.on` (capture branches, `onPointerDown`, the 2D branch); `hideCursors2D()` on open. Its tab (`uvTab` in wstabs.ts) shows while open; switching to painting keeps it (`keepUV`), closing removes it. Strip has Select, Seams, Relax only (W/E/R gone).
- Workspace tabs: drag to reorder (`dragTab`, order `sp.tabs.order`, `rank`), right-click `tabMenu`, `.wst-in` entry animation. Material Lab/Graph's own ✕ removed.
- `ui/rotbadge.ts`: `ROT_CURSOR`, `ROT_ZONE`, `inRotZone`, `showRotBadge`/`hideRotBadge` (angle readout); used by UV Editing (`handleAt` returns 'rot' outside corners; no rotate ball), path transform box (`xformHit`, no ball) and decals.
- Rich text: `TextStyle.runs` (`TextRun` {s, e, color?, bold?, italic?, under?}), `shadow`, `glow`, `grad`; `charStyles`/`toRuns`; `textCanvas` lays out styled pieces then draws glow, shadow, outline, fill (per-piece gradient), underline. Editor `decals/richtext.ts` (contenteditable `.rt-edit`, data-c/b/i/u spans, `applyColor` for the selection); effects in `textEffects` (decalpanel.ts). Test: `__sp.DecDbg.text(style)` → data URL.
- Decal drag keeps its tangent by parallel transport (decaltool.ts 'inside'), not `setAngle` against up (which flipped at the top).
- Decal layers (still `type: 'paint'` + `decalLayer`): `decalPaintHook` (core/state.ts, set in decals.ts) makes/picks the paint layer above (`decalSub`, saved) when a paint stroke starts on one; layers panel indents it; Properties title *Decal layer*. Generators: `followsDecal` / `decalEdges` in masks.ts feed the decal's outline (alpha edges of `L.prt`) as curvature (mode 2) unless `fxDecal === false` (toggle in the decal properties' *Decal layer* section; saved); paths.ts marks those generators dirty when the decal re-renders.

## Interface batch 2 (Nov 2026)

- Scroll bars: global `::-webkit-scrollbar` rules (no `scrollbar-width/color` anywhere: they override them). Check boxes: global `input[type=checkbox]` appearance-none style.
- Section look: `.sec-hrow` (#363636 → hover #444), and every `details > summary` plus `.np-sec` share it.
- `ui/meshthumbs.ts` `meshThumb(path, mtime, done)`: loads a model file in the background (one at a time), renders a 160 px picture with the main renderer into a target, cached in memory + localStorage (`sp.mthumb.*`); used by the new project form's `.np-card`s (recent, presets, models folder).
- `pictureSlot` / `pickLibraryPicture` (properties.ts): clickable picture slots opening `openPicker` with Alphas/Decals; used for brush alpha, decal image (`onClear` empties `src.url`), generator tile and input pictures. `alphaGrid` is kept but unused.
- `procMaterialSlot` (matlab.ts): procedural material slot + picker, used by `controls()` for `procId` selects (Material channel node) and Material Lab material layers.
- Select tool removed from the strip and keys (code stays). Polygon fill selectors: `selectRow` / a `<select>` in the tool bar. `SL.show` false by default.
- Paths: Properties shows a note; `ui/pathbar.ts` rows have bake/delete buttons and a *Bake all* foot; the tool bar keeps only *Done (Enter)* while editing.
- `ui/boxdrag.ts` `boxDraggerSvg(quad, {sides, ids, color})`: the shared transform box markup (path transform box in pathshape.ts `drawXform`, UV Editing's `drawBox` with `data-h` c0…c3).
- Layers: `folderIcon` is a `.lfold` span (tag-colored two-tone SVG with a gradient, brightens on row hover); multi-drag `dragIds` + `moveDragged` (one history group); folders under a drag get `.drop-into`.
- Decal handles x-ray again (dots without depth test, a faint back line); the depth arrows too.
- Per-layer materials: decalpanel.ts `decalMaterial(d, inMask, rerender)` and `decalLayerSection(L)` are drawn by properties.ts for decal layers (after `selectDecalQuiet` picks the layer's decal); the same sections show with the decal tool (`decalView`). `painting/layerbrush.ts`: `brushCh` per paint layer, swapped into `S.ch` when the active layer changes; saved as `meta.brushCh` (`brushMaterialOf`). (The paint layer's Properties no longer repeat it.)

## Interface batch 3 (Nov 2026)

- styles.css: an older `.sec-hrow { background: transparent }` rule (dock props) was overriding the band; now #3a3a3a / hover #474747. `.tg-box` (toggle rows' visible box) restyled like the check boxes. Scroll bars 10 px with `::-webkit-scrollbar-button:single-button` arrow images.
- `ui/picslot.ts`: `pictureSlot` (options `items`, `pickerTitle`, `emptyIcon`), `pickLibraryPicture`, `libraryPictures`; re-exported by properties.ts; painttools.ts uses it for Projection and Screen stencil. `.slot.pick` min-height 70, 56 px thumb.
- Path transform box: pathshape.ts `drawXform` builds THREE objects in `xg` (on `modelMesh`) like decaltool's frame, keyed by `xKey` (no redraw on camera moves); `box()` has `h1` (highest anchor height), and `screenHandles` uses it. viewport.ts `surfacePts` subdivides (≤ 0.012 / scale) and lifts 0.009 / scale.
- Polygon fill shapes: `polyHover` shows nothing for rect/lasso; `polyShapePreview` (throttled) lights the faces inside while dragging.
- Properties with a painting tool: tabs (`.tooltab[data-k]`, sticky `.tooltabs`) jump to `[data-toolgroup]` sections; no 'all' tab. Scrollspy `spy` in `paintColumn` (scroll listener on the `.dock-body`, removed once the tabs are gone; `gliding` pauses it during a jump).
- richtext.ts `colorNow()` / `onSel()`; decalpanel's color row follows them.
- widgets.ts dropdown wheel also drives `[data-wheel]` elements with `__wheelStep(dir)` (layer blend buttons).
- Folder icon toggles on pointerdown.

## Interface batch 4 (Nov 2026)

- `.dock-body::after` / `.uvp::after` add 30 px under scrolling panels. Tool tab jumps (`jump` in properties.ts `paintColumn`) glide with their own 170 ms ease-out rAF, not `behavior: 'smooth'`.
- Path list rows: `.pl-n` flexes so bake/delete (`.pl-act`) sit at the right end.
- Decals: `decalDown` no longer stops after deselecting; a click off the selected decal (outside its frame, handles and rotate zone) places a new decal on a new layer (`targetHome`), also while a decal layer is active.
- richtext.ts `refresh()` redraws the box from the style; decalpanel's whole-text color setter (and its reset) calls it.
- The slider, number box and every `<select>` are the suite's shared controls since Dec 2026 (`packages/controls`, see the repository's CLAUDE.md); `slider()` wraps them, styles come from `controls.css` (imported at the top of styles.css), `--sl-rail` is the line's color. Notes below about the old ones' insides no longer apply.
- Sliders (widgets.ts `slider`): typing a value past the end moves the end there (`mx`/`hi`, `widen`) for the session: `RANGES` keyed by `rangeKey` (panel | section | label), looked up on the first update once connected; a value above the end (up to `typedMax`) widens that slider too. Fraction sliders (opacity, flow…) never pass 1.

## Designer node batch (Nov 2026)

- Blend modes: one GLSL `blendMode(a, b, m)` in engine.ts `LIB` (a background, b foreground; indices = stack.ts `BLEND_NAMES`, 0–12 the old ones, 13–39 new; `BLENDS` is the menu in `BLEND_ORDER`). `blendsAfter(own)` appends them to the Tile generator's / Shape splatter's own modes (stored 3 + mode; their shaders call `blendMode` past 2.5). Painter: core/state.ts `BLENDS` 31–39 (hard mix … glow) in shaders.ts `blendX`; `BLEND_MENU` regrouped; `MASK_BLEND_MENU` drops only 28–30.
- Transformation 2D = node type `transform` (`XFORM_PARAMS` in graph.ts: + `tiling` (bit 1 H, 2 V; default 3), `matte`, `filt`, `mx`/`my`); engine `xform` takes `tiling`, `near`, `matte` (`uTileH/V`, `uNear`, `uMatte`). Frame editor `proc/xform2d.ts` (`xformM` = the engine's matrix, `landed`, `createXformGizmo` SVG `.xf-giz` in `.ml-2d`, drawn from matlab.ts `draw()` via `xformShown()`; `quickOps`/`quickRow` buttons in `nodeProps`).
- Stretch X/Y: `STRETCH()` (graph.ts, `sx` with `pairY: 'sy'`) → `uStr` in shape, patx, splatter, genx (studs/inlets/splatter circular), gen3. Shape modes 12–22 (`uThk`), gradient 6–12, weavegen kinds 4–9.
- New passes: `gen3` (0 fibers, 1 weave 2, 2 cube 3D, 3 waveform, 4 spiral, 5 crosshatch, 6 bubbles, 7 rings, 8 mosaic, 9 knit; `GEN3_NODES`, fibers variations via `fibers()`), `fx3` (0 multi-dir warp … 17 tile random; `FX3_NODES` via `f3()`, optional second input `b`).

## Splines (Nov 2026)

- Socket kind `'spline'` (`Sock`), node category `'Splines'` (nodelib `CATS` *Splines & paths*). Data and drawing in `proc/splines.ts`: `Spline` {closed, n: `SNode` {x,y,h,t, ix,iy,ox,oy (absolute handles)}}, cubic segments; makers `polyQuad` (Designer's poly quadratic: inner points become a quadratic between their sides' middles, shrunk by smoothness), `cubic`, `through` (Catmull-Rom), `circle`, `shapePoints`, `svgSplines` (M L H V C S Q T A Z), `traceLoops` (marching squares + Douglas–Peucker; loops are split at the farthest point before simplifying), `textLoops` (canvas text traced). `flatten`/`at`/`resample`/`trim`/`mapPts`/`reverse`.
- While compiling, a spline output is a `SplineVal` {sig, deps (engine nodes whose pictures `get(tex)` receives), get} registered under a handle ≤ `SPL_BASE` (−1000): `splHandle`/`splOf`/`isSpl`, `derive(srcs, sig, extraPics, fn)`. compileGraph passes handles only into `'spline'` inputs; anywhere else (picture inputs, the output, `nodes` for pictures/2D preview) `img()` turns them into `previewSplines` (once per handle). Drawing nodes are engine `custom` nodes (key `'spl|' + params + sig`) that draw THREE meshes into the target 9 times (`drawTiled`, wrap): `renderSplines` (strips with miters, `aQ` across/along, profile, cuts), `fillSplines` (signed fan counts in a half-float `cntRT`, then nonzero/even-odd, all together or per spline), `mapSplines`, `scatterSplines` (`SHAPE_FN` = the tile shapes + hemisphere), `flowSplines`, `bridgeMap`. `grayOf(tex)` reads a picture back (256²) for sampling nodes.
- `polyQuad` splits each smoothed point's quadratic at its middle into an anchor with the point's own height/thickness (otherwise heights only blended between the half-way anchors). `GRAPH_TEMPLATES` `fabric` (matlab.ts): two Spline (Drawn) nodes (8 weft / 8 warp strokes, alternating point heights) → Spline Mapper (Grayscale) height, half cylinder → Height blend (height, and its mask for indigo/cream).
- Nodes: `proc/splinenodes.ts` `SPLINE_NODES` (`gen`/`mod`/`rend` helpers; makers append the linked input spline; `ownSplines(type, p)` for Poly Quadratic / Cubic / Drawn, points in `p.pts` / `p.strokes`; text traces cached). 2D editor `proc/spline2d.ts` `createSplineEditor` (`.spl-ed` SVG + `.spl-bar` Draw button / D; points, cubic handles, curve-click insert, right-click delete, freehand → Douglas–Peucker) drawn from matlab.ts `draw()` via `splineShown()`; `pointsEditor` (p# rows) in `nodeProps`; `loadSvgInto` for SVG files. Test hook `__sp.SPL`.

## SVG editing, more splines (Nov 2026)

- `proc/svgdoc.ts`: `svgTexture(text, {size, bg, alpha, fit})` (the browser draws the SVG into a canvas → texture; async, cached by text hash; emits `svg-ready`, matlab.ts rebuilds + `refreshPics` + `nodePreview`), `parseSvg`, `viewBoxOf`, `parseTransform`, `shapeToD` (Object to Path), `docSplines` (all shapes with transforms, mapped like the render's 'meet'/'stretch'), `prettySvg`. Node `svg` (graph.ts, Inputs) and `splsvg` (`p.svg`; old `p.d` still works). Test hook `__sp.SVGD`.
- `proc/svgedit.ts` `openSvgEditor({title, text, fileName, apply})`: the SVG editor as a floating modal window (`.sve-*`; one at a time, `openWin`), opened from Properties (`editSvg` in matlab.ts; Apply = touch + `n.p.svg`). Own view (`view {z,x,y}`, `D` doc → stage px, `.sve-live` sized width×zoom, not CSS-scaled), own undo (`mark()` before a change = serialized text, `done()` after; `restore`), keys on window capture (other handlers skip while `.modal-back` exists). Tools `TOOLS` (select, node with live corners, rect, ellipse, star, spiral, pen, pencil, calli, text, spray, dropper, builder), side panels `renderSide` (fill/stroke with gradients `setGradient` and blur `setBlur` in `<defs>`, Corners, Path, Align, Repeat, Objects), tool bar `renderCtx`, top bar `renderTop` (grid/snap/wrap preview/page). Live corners: `data-sp-base` (sharp path) + `data-sp-r` (radii keyed "subpath:node"), written by `writePath` through `roundCorners`; `clearLive` when an op replaces `d`. Returns test hooks (`__sp.SVGE.openSvgEditor`). The old in-view editor is gone. Panels are `PANELS` (layers, style, text, corners, path, align, repeat; `renderPanels(skip?)` fills each `.sve-pb`) in a `createMiniDock` (ui/minidock.ts: the main dock's `.dgroup/.dhead/.dtab` in two columns `.sve-dcol` + floats, tab drag to tabs / split / column / float, `show(id)`, layout `sp.sve.dock`; note `.sve-col` is the color input class). Snapping: `snapTargets(skip, skipPts)` (page, bbox corners/middles/centers of top objects, nodes), `snapPt` (point, else per-axis smart guides, else grid), `snapMove` (moving box), `guides` drawn by `drawGuides`; options `opt.sn` + the `.sve-pop` menu (`snapMenu`). Rich text: a `<g data-sp-text=TextStyle+size/onPath data-sp-uid>` rebuilt by `buildText` (own `<defs>`: gradient, filter for shadow/glow, arc path; tspans per run; textPath for arcs / paths), panel = decalpanel `textControls` + `markOnce` (coalesced undo); `fixClones` re-ids copies; `richFrom` converts plain text. Layers rows (`layersList`, `thumbOf`, `layerDrag` keeps the doc position). Paint: `paintRows(k)` (kind dropdown `KINDS` + `colorRow` or `gradientEditor` on a stops copy written back by `writeStops`; `gradDef` follows href; `setPaintKind`), markers `setMarker` (`sveMk-<kind>-<hex>` defs). Custom strokes (svgops `Brush`, `BRUSHES`, `brushStroke` = `profileStroke`/`patternStroke`): `data-sp-brush` on the element (its stroke-opacity parked in `data-sp-so`), a companion `<path data-sp-brushfor=bid>` right after it made by `syncBrushes` (in `done()`), moved by `followBrushes` (in `draw()`); companions are not `editable` and `pickTop` maps them to their line; `openBrushPad` draws your own: every piece (drawn strokes too, via `pieceOf`) is an `Item` {rings in a unit box, cx, cy, w, h, rot}, picked and changed with the shared `boxDraggerSvg` in an overlay `.sve-padgiz` (corners scale, proportional unless Shift; sides stretch; `inRotZone` outside a corner turns, Shift 15°; Delete, Ctrl+D); `motifOf` flattens them. Copy (`copySel`) writes `selectionSvg()` to the system clipboard (image/svg+xml where `ClipboardItem.supports` it, else text) and to `clipSvg`; the pad reads `fromTransfer` (text first, then svg/html/files) or `readClipboardSvg` (`clipboard.read` text first: Chromium rewrites image/svg+xml on read; `readText`, then `clipSvg`). `addSvg` checks `svgMotif` against `rasterMotif` (the browser draws the SVG at 256 px, `traceLoops` outlines it; its output is 0…1 with y up) and takes the traced one when the vector reading covers under half as much (`ringArea`); last paste in `window.__sveLastPaste`. svgops `svgMotif(text)` turns an SVG / path data into unit-box rings (fills + stroke outlines, inherited styles, transforms); `simplifyLoop` is Douglas–Peucker for closed rings (the plain one keeps nothing when the ends coincide). Test hook `__sp.SVGO` = svgops. Tool hover cards: `attachToolCard` with `TOOL_INFO['sv-*']`; `renderTools` builds once, then toggles. Arrange: `refRect` (sel/page/first/last/big/small), `distributeBy`, `sameSize`, `stack`, `exchange`, `removeOverlaps`, `randomizePos`, `alignNodes`. Icons `sv*` in ui/icons.ts.
- `proc/svgops.ts` (geometry, npm `polygon-clipping`): `fillArea` (element → doc-space polygons, nonzero by orientation / evenodd), `union`/`inter`/`diff`/`xor`, `planarRegions` (Shape builder, Division), `strokeArea` (+ `dashes`; joins/caps), `offsetArea`, `polysToD(g, tol)` (Schneider curve fit per run between corners, `fitLoopD`; `tame` rejects overshooting fits), `simplifyPts`, `smoothPathD`, `roughPts`, `cornerInfo`/`maxRadius`/`roundCorners`.
- `ui/codewin.ts` `codeWindow({title, text, fileName})`: centered modal, `<pre>` highlight under a transparent textarea, line numbers, `parseSvg` check, Format/Copy/Load/Save/Apply.
- New spline nodes (splinenodes.ts): `splweave` (`weave(p)`: `over(c, k)` per weave; rows run one thread past each edge for the wrap), `sploffset`, `splflowlines` (`rgbOf` readback, midpoint steps), `splpaint` (`p.strokes` pasted from `localStorage['sp.splineClip']`, written by pathbar.ts `copyUVSplines` via `pathCurve` + `uvAtSurface`). `strokeInto` (spline2d.ts) is shared by the 2D Draw and `splineDraw3D` (matlab.ts: drag on the 3D preview through `uv3d` while Draw is on). graphui `refreshPics` is throttled (40 ms), not debounced.

## Simulations, Formula, Other output (Dec 2026)

- engine.ts: `defineOp(name, glsl, uniforms)` adds a pass from another file (`Graph.op(name, ins, u, hf)` uses it; `GLSL_LIB`, `CUBIC_GLSL`). `Graph.sim(key, S, ins, make)` = a node that works at its own fixed size S: its inputs are built at S by a nested `run` (`simResult`), the result is enlarged with a B-spline, and it is kept in `sims` (96 MB, `clearSims` from `clearNodeCache`, `timeGraph`, and after `evaluate` while `nodeCache.on` is off). `holdFrom` = the outermost running build: a nested run must not evict what the outer one holds. `readFloats(tex, S)` reads a tile's red channel at full precision.
- `proc/simnodes.ts` `SIM_NODES` (category `'Sims'`, *Simulations*): `reaction` (Gray–Scott on the GPU, float targets, `RD_PX` sim pixels per feature so Scale sets S; *Line up* spreads only B further one way), `erosion` (`erode`: droplets on the CPU, seeded; RGBA = height change, flow, settled, wear; only the height *change* is enlarged, so the input keeps its detail), `cracks` (`growCracks` on a 768 grid → segments; `drawCracks` draws capsules with MAX blending at the size built: R signed distance, G depth profile, B distance; results kept as segments), `phasor`, `voronoi` (power diagram for size random), `water`. `SIM_KIND` gives their color outputs to `outKind`.
- `proc/formula.ts`: `compileFormula(text)` (lexer, parser, GLSL writer; only known names reach the shader; errors are `{err, at}`) → one op per text (80 kept), `FORMULA_HELP`, `FORMULA_PRESETS`. UI `formulaProps` in matlab.ts; a text with a mistake is never stored.
- Other output: node `pick` (`p.out`); `pickSource(d, n)` finds the card (through reroutes and muted cards) and its `out` select, `pickedNode` overrides it, `compileGraph` builds that card's `build` again with the same `inputs`. `canPick` for the card menu's *Add another output of it*. `collapseSub` refuses to part a pick from its card. A new node with several results: give it an `out` select and it works.
- Starting points: `proc/simgraphs.ts` `SIM_GRAPHS` (appended to `GRAPH_TEMPLATES`). Their start screen pictures come from `templateThumb` (matlab.ts) through library/thumbcache.ts: drawn one at a time in the background, stored on disk, keyed by the layers without their `uid`s (those change on every `make()`). Never draw pictures while a start screen page is being built: that froze the tab for 1.5 s on an RTX 3060. `THUMB_SRC` in build.mjs lists the files whose changes redraw stored pictures.
- Test note: a browser window in the background gets one animation frame a second, so time work without `requestAnimationFrame` there.
- Test note: the server keeps the page's drafts in `ui_state.json`, so a second test run can stop at the *save changes?* question: delete that file first.

## Path bar, gradient snap, autosave

- Paths list (`ui/pathbar.ts`, Substance-style): one `.vp-pathlist` element (pointer-events on: `.vp-bars` passes clicks
  through) refilled on `paths`/`layers`/`history`; foldable heading (`sp.pathlist.open`), rows newest first (click =
  `selectPath`, eye = `togglePathVisible`, right-click menu). Appended by `buildVpBars` while `S.tool === 'path'`, placed
  by `placeVpBars` in r3's top left (under the hidden-parts chip when shown).
- Ribbon `rot` (`S.path.rot`, `opts.rot`): stamps add it to `S.brush.angle` while `pathDabs` runs; strips rotate the
  tile coords in pathstrip.ts (`uRot`, `uAsp` = tile length / width). Text strips pass no rot.
- Gradient: Shift = angle snap (`snapAngle`, `S.grad.snapDeg`, also on gizmo end drags), Ctrl/⌘ = erase.
  Drags and handle moves are clamped to the gradient's view (`gradRect`, `clampTo`); the drag line and the gizmo SVGs
  are clipped to it (`clipToRect`, a CSS inset clip-path on the full-window SVG).
- Autosave: `startAutosave()` reads `PREFS.autosaveMin` each tick (0 = off), Preferences › Files › Autosave every.

- Properties redraws (properties.ts): `schedule` waits while a control is held; `scheduleIdle` (things that loaded by themselves: `tex-loaded`, `library`, `mesh-maps`) also waits while a box in the panels is being typed in.

- Dragging: the suite's engine (see the root CLAUDE.md). dock.ts `startTabDrag` (aim = target + room), minidock.ts `dragTab`, layerspanel.ts `aimLayer` /
  `dragLayers` / `dragEffect` / `aimAsset` + `dropAsset` (assets are the only drags the browser runs; `library/assetdrag.ts` says which one), tool strip
  order `sp.tools.order` (`orderedTools` in app.ts).

## Open items

- None right now. Possible later: smudge, blur and projection in the 2D view, the path tool in UV space; in UV Editing a texel density brush, pack into a region, island list, several UV channels, cut/weld islands directly; sub-graph parameters chosen per setting (now every inner setting shows), exposing them as material Parameters, linked (shared) sub-graph instances.

## The suite's frame (Dec 2026, 0.7)

This replaces what earlier sections here say about the dock, the tool strip, the side bar and `.sec` styles.

- `ui/dock.ts` = `BUILTINS` (workspaces per mode: `main`, `uv`, `lab`, `graph`), storage (`sp.frame`, one `WorkspacePrefs` per mode) and the small API the app uses, over `PanelHost` (packages/controls `workspace.ts`). A panel says which modes it is in with `apps` (default `['main']`); `setDockApp(mode)` swaps builtins, storage and panels and calls `host.reload()`. Every panel is `fill` (scrolls by itself). Old named layouts (`sp.workspaces`) are brought over once by `fromBefore()`.
- `ui/app.ts` `buildApp`: `initDock` → `.center` (docks above and below the viewport) → `movableBar`s (tools, strip, control = `.toolprops`) → `applyLayout(host.layout)`. `buildTools()` = the shared `ToolPanel` (`PREFS.toolLayout/toolHidden/allToolsPos`, `freeDrag`) with symmetry, undo, redo and baking under it; UV Editing's `.uv-strip` sits in the same `.toolbox`.
- Viewport size changes: one `ResizeObserver` in `initDock` emits `viewrects`; nothing else has to when panels move.
- Material Lab's and Graph's side panes are panels: `matLabPanelDefs()` (`mllayers`, `mlprops`, `mlparams`, `nodes`). Parameters folds to its title while there are none (`foldPanel`).
- `section()` (widgets.ts) is the shared `foldSection` with the class `sec` added: head `.vsec-h`, body `.vsec-b`, folded `.closed`. Folds and order: `PREFS.folds.sp`, `PREFS.sectionOrder.sp` (one list, ids are unique). `sortSections(box)` after filling a list makes its sections draggable. `keepPrefs` = `setPrefs` without the `prefs` event.
- The SVG editor still has its own `ui/minidock.ts` (`.dgroup/.dhead/.dtab`).
- `.empty` is a global class here: shared parts that use it need a rule in styles.css (`.dock.empty`).
- Color picker: the suite's (`ui/colorpicker.ts`, `colorPanel(input)` edits a color input; popup `.cpk`, also in the Gradient Editor as `.gw-cpk`). `PREFS.colorPicker` / `colorFormat`; the old `colorMode` only decides the first format.
- Undo: `settled(ms, fn)` (util.ts) groups quick changes and never splits while the mouse is held.

## Extensions (Dec 2026, 0.19)

- `ui/extensions.ts` is SurfacePaint's part of the suite's extensions (see the root CLAUDE.md): the `sp` API, `extensionItems()` for the Extensions menu (app.ts `menus`),
  undo by layer snapshots (`snap` / `applySnap` are exported from layers.ts) plus the variants, `showVariantQuiet` (drops showVariant's own step). Commands for shortcuts go
  through `addExtraCommand` / `removeExtraCommand` (ui/shortcuts.ts; `registerCommands` keeps them). `?raw` imports: the plugin in build.mjs + `src/raw.d.ts`.
- Variants keep a fill's `adj` (`LayerLook.a`); older variants without it leave adjustments alone, and `variantChanged` ignores them for those.
- Test hook: `__sp.ExtMod` (`extApi()`, `extHost()`), `__sp.ext`.
