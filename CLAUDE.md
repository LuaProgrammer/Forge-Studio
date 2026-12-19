# Forge Studio: notes for Claude

One repository for VectorForge, MotionForge, SurfacePaint and ClipForge (`apps/<name>/`), becoming a suite. `README.md` has the plan and its state.

## Start here

- Each app follows its own rules skill (vectorforge-rules, motionforge-rules, surfacepaint-rules, clipforge-rules) and its own README: read both before working on
  it. `apps/SurfacePaint/CLAUDE.md` too for SurfacePaint. Paths in those are relative to the app's folder.
- The apps' three old repositories are backups: never commit there. Everything happens here, straight on `main`, author
  `Claude <noreply@anthropic.com>`, no other branches. `git pull` first: pressing *Run workflow* makes commits too.
- On the user's PC: `D:\Forge-Studio` is their copy of this repository, `D:\Forge Studio Apps` is where the launcher installs the apps they work in.
  They only get a change by pulling (the copy) or through a release (the installed apps).
- Where the work stands and what comes next: "Where this is going" in `README.md`. Keep it up to date.

## Rules for every change

- **Shared parts first.** Before building or changing a control, panel, picker, gradient, drag, or anything that draws, look in `packages/controls`
  and `packages/drawing`. Change it there, never in a copy inside one app; then check all three apps and release every one the change reaches. An app
  only holds what really differs, plugged in through options.
- App names, file extensions, saved-data ids and settings keys stay as they are, so old files and settings keep opening.
- US spelling, plain words, and a `title` on every control, in everything people read.
- Never ship downloaded textures or third-party models. The repository is public.
- Each app has its own version number. Raise it when that app changes (a fix: the last number; new features: the middle one) and rebuild what it
  ships in the same commit. A change to `packages/` raises every app it reaches; a change to notes, tests or scripts raises nothing.
- Update the README (what the user can do) and this file (what the next chat must know) in the same commit.
- Ask before a choice that is the user's (how something looks or works, a default, anything that removes a feature); otherwise decide and say so.
- Say plainly what could not be tested. Nothing here runs on Windows, so the user's PC is the last test.

## Before a push

1. `npm run check`: types, unit tests and the shared copies. It must say *All good*.
2. The end-to-end tests of what changed (below), and look at the pictures they keep (`SHOTS=`), in every app the change reaches.
3. `npm run exe` if VectorForge, MotionForge, the launcher or `packages/` changed (needs mingw-w64, rust-src and `~/.cargo/bin` on the PATH);
   SurfacePaint: `npm run build` in `app/`, then `git checkout -- dist/vendor`, never its exe. Search the results for the new version numbers.
4. `git status`: no `ui_state.json`, `settings.json`, `Projects/` or test leftovers of SurfacePaint's. Commit, push, check `origin/main` is at it.

**Releasing for download** (how the user's installed apps get it): put a new first entry in `releases/news.json` (empty `tag`, today's `date`, `notes` per app in
plain words for users; `ForgeStudio` is the launcher), push, then ask the user to open
[Actions › Release](https://github.com/LuaProgrammer/Forge-Studio/actions/workflows/release.yml) and press **Run workflow** (not *Re-run jobs*: that
repeats the old commit). While the first entry has an empty `tag` it isn't released yet: add to it instead of making another. Cloud sessions may
not create releases: don't look for a way around it. The last message says which versions are waiting and that this button is what sends them out.

## Running the end-to-end tests

- Servers: `npx vite preview --port 4198` in `apps/VectorForge`, `--port 4199` in `apps/MotionForge` and `--port 4197` in `apps/ClipForge` (build first, with `npx vite build`), and SurfacePaint's on
  7420: `cargo build --release -p spserver` in `apps/SurfacePaint/desktop`, then `SURFACEPAINT_ROOT=$PWD desktop/target/release/spserver` in `apps/SurfacePaint`.
  Then `CHROME=/path/to/chrome node tests/e2e-<controls|drag|color|gradient|text|layers|start|exchange|hub|decals|fills|reopen|properties|quick|fill3d|keys|search|sections|menus|linked|clipforge>.mjs`; each file's first lines say more.
- They are slow on software 3D (controls: about 8 minutes). Run one at a time, and stop leftover Chrome and server processes first: a test that hangs or finds
  nothing is usually one of those, or SurfacePaint's `ui_state.json` from the last run (delete it).
- A shared part that moves into `packages/` gets such a test, with a real mouse, in all three apps.

## Where things are

- The desktop side is one copy (Dec 18): `packages/desktop/shell` (the Rust crate `forge-shell`: Tauri window, local server; its tests:
  `npm run desktop:test` in either app, or `cargo test --release` there) and `packages/desktop/web` (the page's side, imported as `@forge/desktop`,
  aliases in each app's tsconfig + vite.config). `packages/wasm-geometry` is the Rust geometry engine (VectorForge builds it to its `pkg/` with
  `npm run wasm`; MotionForge's `wasm-engine` links it). VectorForge, MotionForge and the launcher are built on them: a change there raises all three.
  `fs/stat` gives `modified` (ms) for linked files.
- `packages/drawing` (imported as `@forge/drawing/…`; aliases in each app's tsconfig, plus vite.config / esbuild's tsconfig paths) is the one
  copy of the drawing code: model (`model/types.ts`), geometry, paints, SVG export. It is VectorForge's old `src/core`. A change there
  changes every app: check all, release the ones it reaches. It must compile under all three tsconfigs (VectorForge's is strict,
  SurfacePaint's TypeScript is older: no `Uint8ClampedArray<ArrayBuffer>`). SurfacePaint's build swaps `harfbuzzjs` for `src/io/noshaping.ts`.
- `packages/motion` (`@forge/motion/…`; alias in MotionForge's and ClipForge's tsconfig + vite.config) is
  MotionForge's model and renderer: `core/` (model, interp, groups, text, util, color, easing, geometry) and `render/` (`renderFrameCanvas`, `renderComp`).
  It reads the project from the module-level `P` (`setProject` to draw another one) and asks the app through `host.ts` (`setMotionHost`: `time`,
  `playing`, `warpGradients`, `renderModel` = three.js, which stays in MotionForge: `model3d/render.ts`, plugged in by app/init.ts). It must not import
  anything from an app. Editing stays in MotionForge (`core/group-edit.ts`, history, layer-ops). Reading a file is shared too: `core/model/load.ts` (`normalizeProject`,
  `addAsset` for pictures) and `core/sound.ts` (sound layers: `addSoundAsset`, `soundSpan`, `mixSounds`; `setSoundDecoder` = MotionForge's AudioContext). A change there
  raises MotionForge and ClipForge. Its modules make canvases when loaded: unit tests that import ClipForge's `motion.ts` mock it (tests/clipprops.test.ts).
- The time ruler is shared: `packages/controls/src/timeruler.ts` (`drawRuler` with frame-number or timecode labels, `drawPlayhead`, `timecode`). MotionForge's
  timeline and ClipForge's use it; MotionForge's must stay pixel-identical (compare a screenshot of `#tlcanvas` before and after a change there).
- The launcher lists ClipForge (`APPS` in hub.rs, `ABOUT` in hub/src/main.ts, logos in hub/scripts/build.mjs) and `scripts/release.mjs` packs it.
  Links it takes (`opens` in hub/desktop/app/src/main.rs): `forgestudio://update/<App>.update` (an app's update) and `forgestudio://edit/<App>/<hex path>.edit` (open a file in an app).
- `packages/controls` (`@forge/controls/…`) is the one copy of the shared controls, VectorForge's: `numbox`, `slider`, `dropdown`, `listpop` (the open list),
  `mathfield` (math, glide drag), `dom` (`h`, `svgIcon`), `controls.css` (imported before each app's own styles; colors from the app's variables).
  `host.ts` is what an app plugs in: `setIcons` (VectorForge icons.ts, MotionForge glyphs.ts) and `setReferences` (`Rect.rotation` in a box:
  each app's components/props.ts; SurfacePaint has none). SurfacePaint keeps its own `slider()` in ui/widgets.ts as a thin wrapper (number
  formats, onStart / onEnd = one undo step, X / Y pairs) and turns every `<select>` into the shared dropdown (`installDropdowns({ fit: true })`).
  Tests: `tests/e2e-controls.mjs`. Changing a control: compare screenshots of all three apps before and after.
- Dragging things into place is one engine too: `packages/controls/src/dragflow.ts`. `dragSession` (a press that may become a drag: threshold,
  `move` once per frame and on until things rest, edge scrolling, modifier keys, Esc), `DragCard` (the card; `say` = what letting go does),
  `DropSlot` (the lit room: `take` the dragged element away, `put` it elsewhere, `quiet` when something else is the target, `grow` for docked
  panels), `sortDrag` (a plain list), `nativeCard` (drags the browser runs). Judge places by `restRect` / `placeAt` / `rowAt`, never by where things
  are mid-slide; when the pointer is in the open room (`slot.has`) keep the target. What is lit is what you get. A slot's extra class is
  `slot-<cls>` (SurfacePaint has global `.row`, `.panel`, `.grow`). No insertion lines.
  `reach(weak, strong)` = a distance that follows the Drop snapping setting (0–100 %, `dropSnapFrom`): use it for every "close enough";
  `nearby` finds the nearest place within it. Test: `tests/e2e-drag.mjs` (`SHOTS=` keeps pictures).
- The frame is shared as well: `workspace.ts` (`PanelHost`: docks, panel strip, floats, windows, workspaces; what differs per app is in `WorkspaceOptions`:
  `comeHome`, `park` for MotionForge, `allow` + `reload()` for SurfacePaint's modes), `toolbox.ts` (`ToolPanel`; VectorForge and
  SurfacePaint), `barmove.ts` (`movableBar`, `toolsZone`, `stripZone`, `barZone`), `sections.ts` (`foldSection`, `applyOrder`, `setSectionMemory`).
  Each app has a thin adapter (`ui/workspace.ts`, `ui/dock.ts`, `ui/toolbox.ts`, `ui/sortsections.ts`). Styles: `workspace.css`, `frame.css`, `sections.css`,
  imported before the app's own. They expect `.bar-dock.top / .main / .bar-dock.bottom` under one another and `.main > .center`.
  Every panel docks on every side, in every app (the user's decision, Dec 2026): never add a limit. `PanelDef.wide` (the Timeline) only opens a side
  column to 440 px; a panel must still work in a narrow one (container queries). `sides()` in `tests/e2e-drag.mjs` tries all four sides.
- The color picker is shared: `colorpicker.ts` (`ColorPicker`: shapes in `colorshapes.ts`, formats and the shape menu in `colorformat.ts`, conversions in
  `colormath.ts`, styles `colorpicker.css`). An app plugs in `setColorMemory` (shape, format, recent colors), an eyedropper, `lists` of swatches, and
  `alpha: false` when its colors have no opacity. VectorForge: `SolidPicker` in `components/colorselector/solid.ts` (its gradient, pattern and picture
  modes are around it); MotionForge: `components/color-popup.ts`; SurfacePaint: `colorPanel` in `ui/colorpicker.ts`. Test: `tests/e2e-color.mjs`.
  (Files in packages/controls import packages/drawing by relative path: esbuild doesn't see the alias from there.)
- The gradient editor is shared: `gradient.ts` (`StopsEditor` in a panel, `openGradientWindow` the large window; both read and write through `StopsOptions`,
  editors of one gradient stay in step, `syncGradients`, `draggingStop`) and `gradient.css` (`.cg-*`). An app plugs in `setGradientApp` (color box or
  `pickColor`, `pickGradient`, eyedropper, presets of its own). What changes stops is `packages/drawing/src/paint/gradops.ts`; smoothness is `smooth` (0…1) on
  a linear / radial paint or a stacked layer, and whatever draws stops draws `easedStops(stops, smooth)` (MotionForge: `easedPairs`, same curve; SurfacePaint:
  `<key>Smooth`, its engine's own). The kinds of gradient and their settings stay each app's: VectorForge `colorselector/gradient.ts`, MotionForge
  `paint-editor.ts` + `components/gradient-stops.ts`, SurfacePaint `ui/gradient.ts` (`GradOptions.at` finds the gradient again after undo swaps the document).
  The class for a picked mark or row is `picked`: SurfacePaint has a global `.sel`. Test: `tests/e2e-gradient.mjs`.
- The rich text box is shared: `richtext.ts` (`RichText`: letters as spans, B / I / U buttons, `range` / `restore(at)`), `richtext.css`; what a run means is
  `packages/drawing/src/geometry/richtext.ts`. Anything that rebuilds a panel with a box in it must put the caret back (MotionForge `text-style.ts` `toggle`).
  Test: `tests/e2e-text.mjs`.
- Layers lists are shared: `layerlist.ts` + `layerlist.css`: row parts (`rowCaret`, `rowSwitch`, `rowTag`), `RowRename` (call `restore()` after drawing the list), `RowClicks`
  (double-clicks by the mouse event's own time), `listKeys` (keys with the pointer over the list), `dragRows` (an app gives `rows`, `mine`, `look` → where, `drop`). VectorForge's
  Layers and MotionForge's Timeline use all of it; SurfacePaint keeps its own Substance-like rows and uses the renaming, keys and dragging. Test: `tests/e2e-layers.mjs`.
- The start screen is shared: `startscreen.ts` (`StartScreen`: pages, cards, `group`, `recents`, `banner`, `empty`; a page with `full()` holds a form) + `startscreen.css` (`.fst-*`:
  VectorForge has other things called `.ss`). Pages: VectorForge `ui/startscreen.ts`, MotionForge `ui/home/start-page.ts`, SurfacePaint `ui/startscreen.ts`. Test: `tests/e2e-start.mjs`.
- The look: `theme.ts` has the themes, their math and `FORGE`, the one dark gray (the same numbers as SurfacePaint's `:root` and the launcher's). Each app's accent: VectorForge and
  MotionForge `brand/brand.json` `accentColor`, SurfacePaint `--accent`. VectorForge and MotionForge give their variables (`LEVELS`) in `ui/theme.ts`; `suiteLook` in their settings
  marks that an old default theme was swapped for `forge` once.
- Properties parts, in all three apps: `filterbar.ts` (`filterBar`: tabs that show only their sections, `data-tab`, scroll lights the tab in All; `sectionTabs` puts one over a
  panel's `.vsec`s, each kind of selection remembering its tab: VectorForge `Panel.tabs` in ui/widgets.ts + `PropertiesPanel.tabs`, MotionForge `Props.tabs`/`TAB_OF`, SurfacePaint
  `TABS`/`tabFor`) and `subgroup.ts` (`subGroup`, so far SurfacePaint's), styles `filterbar.css`. `foldSection` (sections.ts) takes `help` (a ? in the header), `tab`, `menu`
  and `reset`; every section has a ⋯ menu (Reset to defaults presses the reset arrows showing in it, `setSectionBatch` can make that one undo step; Open only this one; Fold all;
  Open all); Alt+click a heading opens only it. A panel whose sections' box has `sec-cols-in` puts them side by side where its parent is 620 px or wider (container query).
- Shortcuts are one editor (`shortcuts.ts` + `.css`): `shortcutsEditor` (rows from the app: `KeyRow` with keys/set/changed/reset/scope; `canShare` for MotionForge's tools) and
  `KeySets` (built-in presets + sets saved under a name as `mine:<n>`, written into the app's own key changes so its lookup is unchanged). VectorForge: `Keymap.sets` (PREFS
  `keyScheme`, `keys`, `keySet`, `keySets`), MotionForge: `keySets` in app/keymap.ts (Prefs `keys`, `keySet`, `keySets`), SurfacePaint: `keySets` in ui/shortcuts.ts (`sp.keys`,
  `sp.keyset`, `sp.keysets`). `displayKey` is there too. Test: `tests/e2e-keys.mjs`. ClipForge adds a `premiere` preset.
- Quick search is one box (`quicksearch.ts` + `.css`, `openQuickSearch`, `menuEntries`): the app gives entries and kinds. Shift+/ everywhere. VectorForge `ui/palette.ts`
  (commands, layers), MotionForge `ui/quicksearch.ts` (`app.quick`, `app.actions`), SurfacePaint `ui/palette.ts` (actions, layers, settings, assets). Test: `tests/e2e-search.mjs`.
- Menus: `menu.ts` (`contextMenu`, `MenuBar`, items can be command ids via `MenuKeys`) + `menu.css`; VectorForge's and MotionForge's `ui/ctxmenu.ts`/`ui/menubar.ts` re-export
  it. SurfacePaint still has its own (`showMenu` in ui/widgets.ts: other item format, returns the element). Preferences' inside: `prefs.ts` (`preferencesBody`: pages, search
  over all of them, counts): VectorForge and MotionForge; SurfacePaint keeps its own window (icons, arrow keys) with the shared shortcuts editor. Test: `tests/e2e-menus.mjs`.
- Extensions, in all four apps (Dec 19): `packages/controls/src/extensions.ts` + `.css` (`ExtHost`: storage per app (`vf.extensions`, `mf.extensions`, `sp.extensions`,
  `cf.extensions`), runs each with `new Function(global, 'console', code)` and a sourceURL `<app>-ext-<id>.js`; syntax errors from acorn (a dependency of packages/controls:
  `npm run setup` installs it) with line and column; errors while running mapped from the stack (`errorPlace`, `WRAP` measured once); commands wrapped by `guard`; per-extension
  console → `log`; `builtins` = extensions shipped with the app under its own command ids (`host.builtin`), `menu(withBuiltin)`; `extensionsManager`, `editExtension`
  (the code editor + Log, Save and run, Ask AI to fix…), `writeWithAI`, `buildPrompt` (generic part + the app's `apiDoc` + the request), `codeFromAnswer`, `openWindow`,
  `askConfirm`, `askText`, `buildForm` (shared NumberBox / Slider / Dropdown; VectorForge's field names are aliases), `extDialog` (live preview through an `ExtTransaction`:
  begin / preview / commit / cancel = the app's undo)). Each app: an API module and its prompt part in `docs/EXTENSIONS.md`, starters in `docs/examples/`: VectorForge
  `ui/userext.ts` (`vf`, its own dialogs from extui.ts; builtins incl. Color Palette from Art = `ext.paletteFromArt`), MotionForge `app/extensions.ts` (`mf`; changes only
  inside `mf.edit` / a dialog: snapshot of P, `Hist.commit`; Wiggle = `ext.wiggle`; the Extensions menu is the live `extMenu`), SurfacePaint `ui/extensions.ts` (`sp`;
  undo = `snap` / `applySnap` of every layer of the set in front + the variants, one `structEntry`; Material Variations = `ext.materialVariations`; build.mjs reads
  `?raw` imports; commands via `addExtraCommand` in ui/shortcuts.ts; variants now keep a fill's `adj` as `a`), ClipForge `src/extensions.ts` (`cf`; changes inside `cf.edit`
  / a dialog use `cut.begin` / `live` / `finish` / `cancel`; `cf.sound.levels` from soundinfo peaks; Cut the Silences = `ext.cutSilences`). An API function that changes
  things throws when called outside an edit (says how). Keys: each app's key handler ignores `.xw-back` windows. Tests: `tests/e2e-extensions.mjs` (all four; ClipForge
  fixture `apps/ClipForge/tests/media/talk.wav`: tone, 1 s silence, tone, 1.5 s silence, tone), unit tests `apps/VectorForge/tests/userext.test.ts` (every app's example
  parses and registers).
- The code editor is shared: `packages/controls/src/codeeditor.ts` + `.css` (VectorForge's `ui/components/codeeditor.ts` re-exports it). A textarea under an overlay
  that draws only the lines in view (`.ce-ln`), colored per line with a state carried over (`highlightLine`; block comments, template strings, Lua / Python long strings),
  re-colored from the first changed line; problems (`setProblems` + the `lint` option, both shown: `.ce-lno.error` gutter marks, `.ce-squiggle`, `.ce-problems` list, F8),
  find / replace (`.ce-find`, Ctrl+F / H, F3), Ctrl+G, status line. No code folding (a textarea can't hide lines).
- Linked files: `filelinks.ts` (`FileLinks`: watches paths by `modified`, reads changed ones while the window is in front). VectorForge: `io/filelink.ts` (File › Place Linked
  File…, item id `file:<path>` on a `libLink` group, `followFiles` on every load; Properties' Linked file section). Test: `tests/e2e-linked.mjs` (runs the real server headless with
  `FORGE_DIALOG`). Next: MotionForge and SurfacePaint (needs a stat in its own server), ClipForge's clips.
- Grids are shared: `packages/drawing/src/grid.ts` (`GRID_TYPES`, `gridView` = what shows at a zoom, `gridSnap`, `gridCell` for the paint bucket, `drawGrid`; a new kind is an entry
  there) and `packages/controls/src/gridsettings.ts` (`gridSettings`, `checkRow`: the settings rows). A document keeps its own in `doc.grid`, `desk*`, `check*`. VectorForge:
  `core/docgrid.ts`, `ui/canvassettings.ts`; MotionForge: `view/grid.ts`, `ui/canvas-settings.ts`, `render/backdrop.ts`. A grid snaps only while it shows. MotionForge has no paint bucket.
- MotionForge sound layers (0.22.0): `type: 'sound'`, asset `kind: 'sound'` (data URL saved in the project), props only `volume` and `pan` (SOUND_PROPS in
  packages/motion schema; drawing, bounds, hit tests and canvas boxes skip them). `src/audio/sound.ts`: `addSoundAsset` (decode, peaks), `soundSpan` (first sample at
  `L.shift`, heard from `lifeIn` to `lifeOut`), `Sounds` (preview; its `clock` moves the playhead in anim/playback.ts), `mixSounds` (OfflineAudioContext for exports:
  io/video.ts adds an AAC or Opus track). Timeline `waveform` draws it in the green bar. Test: `apps/MotionForge/tests/e2e-sound.mjs` (preview on 4199).
- MotionForge strokes each have a trim of their own: `trimStart2`, `trimEnd2`, `trimOffset2`… (the first one's have no number) (`ownTrims`, `isTrimmed` in core/model/paints.ts; a paint's `trim: true`). Old files share one trim.
- VectorForge CMYK: `core/color/cmyk.ts` (`CMYK_PROFILES`, `loadCmykProfile`), grids in `core/color/luts/` made by `scripts/build_cmyk_luts.py` from colord's CC0 profiles.
- Ctrl+W closes nothing in any app (the user's decision): it is swallowed in the exes; a browser tab can't stop it.
- Where Rust's downloads are blocked (cloud): `npm run exe` needs the `library/` folder of rust-lang/rust at the installed version's tag (with the `library/backtrace` submodule) in
  `$(rustc --print sysroot)/lib/rustlib/src/rust/library`, plus `apt install mingw-w64`.
- Between apps (`packages/drawing/src/exchange.ts`): an SVG with a `NodeBundle` in its metadata. An app's own original rides in
  `node.data.<app>` together with how it left, and `keepChanges(original, was, now)` merges it back. MotionForge: `io/drawing-export.ts`
  (layers → objects), `io/vforge-convert.ts` (objects → layers; `comeBack`, `L.vforge` = the VectorForge object a layer came from when it
  had something MotionForge can't hold). SurfacePaint: `decals/drawing.ts`. `new Store(doc, true)` reads a document without tidying it.
- `tests/e2e-exchange.mjs` pastes between all three running apps (see its first lines).
- The launcher is `hub/` (ForgeStudio.exe, at the top of the repository with its own WebView2Loader.dll): page `src/main.ts`, Windows side
  `desktop/app/src/hub.rs` (one job `hub`, `do=` state, recents, feed, install, progress, start, pull, restart) on
  `packages/desktop/shell`. It has its own version (`hub/package.json`). `cargo test -p forge-studio --no-default-features` in `hub/desktop`.
  With `--serve`, `FORGE_ROOT`, `FORGE_DATA` and `FORGE_FEED` (a web address with `latest.json` and `<tag>/<files>`) it runs without Windows.
- `scripts/release.mjs` (`pack` tries it, `publish` is what the button runs; on a computer with `gh` signed in it can be run by hand) makes the zips, the GitHub
  release, and commits `latest.json`, which the launcher and every app's update button (`packages/controls/src/updates.ts`) read. A zip holds only the
  program's own files (`APPS` in release.mjs); an update removes files listed in the old `forge.json` that the new one lacks and touches nothing else.
  Before publishing, verify that each app's `package.json` version matches the version embedded in its exe and generated `forge.json`; the release manifest is generated from `package.json`.
- The launcher installs into `Forge Studio Apps` beside a Git copy (`root()` in hub.rs), never into the copy; `bring_along` carries SurfacePaint's
  things (`THINGS`) to a new folder on its first install there, `remove` deletes only what `forge.json` lists. An app's page shows
  `latest.json`'s `apps.<id>.versions` (newest first; one without `file` is there to read only). They come from `releases/news.json` and
  `releases/history.json` (versions from before the first release; one with a `commit` is packed from it into the release `earlier-versions`).
  Test: `tests/e2e-hub.mjs` (packs what is committed and runs install, go back, uninstall, reinstall).
- Never read `latest.json` from raw.githubusercontent.com first: GitHub serves copies up to five minutes old there, and neither `no-cache` nor `?t=` helps.
  The launcher reads the newest release's own `latest.json`, the apps GitHub's API (that one allows web pages).

- VectorForge Properties (`apps/VectorForge/src/ui/panels/properties.ts`): with several objects selected, each kind present gets its section from the first object of that kind, and `same(n)` writes an edit to all selected objects of that kind (text words, runs and in-shape stay with the first). The Layers panel's right-click on an object row calls `onObjectMenu` (app.ts `layerObjectMenu`, built from `objectItems`, the same list as the canvas).

## Decided with the user (Dec 2026)

Separate programs plus a small launcher. Shared controls come from VectorForge (dropdown, number box, slider, color picker, rich
text, docking, layers list, section cards); gradient editor: VectorForge's plus SurfacePaint's smoothness and large window; start screen:
SurfacePaint's; look: one dark gray with an accent per app. All apps have the same interface: panels and bars
go wherever the user likes. They will be improved later, after they are shared. The video editor comes last.

The video editor is **ClipForge** (Dec 18): Premiere-like, one window, no pages or nodes, dark yellow accent (#C9A227 to start), the user's
own icon set later, Premiere's shortcuts as the first preset, MotionForge animations as live vector clips. Its spec is the Claude Doc
https://claude.ai/artifact/Seb6YBLigTFtdBJBpyuPvS (build steps at its end). Built so far: step 2, the frame (0.1.0), step 1 (packages/motion, timeruler), step 3, import and play (0.2.0), step 4, cutting (0.3.0), saving projects (0.4.0), recording and captions (0.5.0), step 5, export (0.6.0), all Dec 18; step 6, effects and a clip's Properties (0.7.0, Dec 19); step 7, MotionForge animations as live clips (0.8.0, Dec 19); step 8, sound (0.9.0, Dec 19); step 9, speed (0.10.0, Dec 19); extensions (0.11.0, Dec 19). Every build step of the spec is built: next is what the user finds when testing. The user releases only when they decide a version is stable (Dec 18): don't ask them to press Run workflow, say what is waiting.

## ClipForge (apps/ClipForge)

- Rules skill: clipforge-rules. Accent #C9A227 (brand/brand.json), port 37441, project files `.cfproj` (the user's choice; `project.ts`: format `clipforge`, version 1,
  media as links: `path` when known, else name + size; ids frozen once released), unsaved work kept in the app store `autosave/last.cfproj` (main.ts `keepUnsaved`),
  settings `cf.prefs` (one object: prefs.ts). Icons in `src/icons.ts` are placeholders until the user's own set: swap them there, by name.
- The player is the window's middle (`.center`, like the canvas in the other apps); Bin, Effects, Properties and Timeline are panels (`main.ts`
  `WORKSPACES`: editing, effects). Commands are one table (`keys.add` in main.ts) that menus, quick search and the keyboard read; `PREMIERE` in
  keys.ts is the first preset; a command not built yet uses `later('step …')` (greyed, says when). `sequence.ts`: starters, `RATES`, saved
  starters (PREFS.starters, `mine:` ids), `timecode`. `transport.ts`: two playheads, `source` and `program` (`T` = program, the Timeline's), class `Transport` (`seek`, `play`, `shuttle`, `step`, `mark`,
  `clock` = the sound card's time while sound plays); `active()` / `focus()` = the one the keys drive. `media.ts`: reading files with Mediabunny (the same
  library MotionForge exports with): `probe`, `pictures` (CanvasSink), `sounds` (AudioBufferSink); a `Media` keeps only what can be saved, decoders are in
  `readerOf`. `clipview.ts`: `ClipView`, one clip on one canvas following a Transport (frames on the sound's clock at 1×, else the frame at the
  playhead, newest wins). The player (`panels/player.ts`, `open(m)`) has Source / Program tabs; each clip keeps its In, Out and playhead (`m.markIn`…). Timeline: track
  heights (PREFS.trackH), `videoShare`, `TL` (tool, snap, zoom).
- Cutting (0.3.0): `edit.ts` is the sequence apart from the screen: `Clip` (media id, track, `start`, source `in` / `out`, `link`), `TRACKS` (V2, V1, A1, A2; the higher video
  track covers), `cut` (the one `Cut`: `clips`, `markers`, `sel`, `gap`, `off` = hidden / muted tracks). Every edit goes through `cut.run(label, f)` (one undo step) or a drag's
  `begin` / `live(f)` (redone from the start on every move) / `finish(label)` / `cancel`. Anything that moves later material moves every track (`shift`) only as far as `room`
  allows (Premiere's sync lock: linked sound never drifts). Halves of a linked pair cut at the same time stay linked (`halfLink`). `cut.lim.source` (main.ts) = how long a
  clip's source is. Unit tests: `tests/edit.test.ts`. The Timeline (`panels/timeline.ts`) draws clips as divs in the lanes, one pointer handler picks what a press does
  (`doing`: move, trim-/ripple- head or tail, roll, razor, slip, slide, hand; Alt alone, Ctrl ripple / insert), `snapBy` (reach() px); Bin drags read `binDrag` (bin.ts).
  `programview.ts` plays the sequence in Program (topmost visible video clip, every unmuted audio clip scheduled on the sound card; `program.playEnd` = `cut.end()`).
  Saving (0.4.0): `projectOf` / `readProject` / `signature` (what counts as a change); main.ts `save`, `openText`, `canLeave`, `relink`, `recentPage` (PREFS.recent).
  A `Media` is read from `file` (dropped, picked in a browser) or `path` (desktop Import…: a Mediabunny StreamSource over `fs/read` ranges); neither or gone = `offline`,
  relinked by name + size (bin.ts `add` / `addPaths`, `onRelink`). Sync: the clocks take `heardLate` (the sound card's output latency) off, in Source and Program.
  Tracks (0.5.0): `TRACKS` is the live list (T1 Captions on top, then video, then audio), `addTrack`, `setTracks` (project `tracks`), `freeAudio`. Recording (0.5.0,
  the user's request): ClipForge's own Rust job `record` (desktop/app/src/record.rs: cpal WASAPI on Windows, mic + loopback each to a 32-bit float WAV, >2 channels
  folded to stereo by `fold`, silences filled by the clock in `writer`; `FORGE_FAKE_AUDIO=1` gives test devices anywhere; `cargo test -p clipforge --no-default-features`).
  Page side: panels/record.ts, main.ts `placeRecording`, `recFolder` (Recordings beside the project, else Videos › ClipForge Recordings: the user's choice).
  `program.quiet` plays without sound. Test: tests/e2e-record.mjs (runs the real server headless). Captions (0.5.0): clips of kind `caption` (`text`, `pos`, `size`,
  media '') on T-tracks, so every edit works on them; captions.ts draws them (ProgramView `overlay`, `recaption` when only captions changed) and reads / writes SRT;
  player.ts drags them in Program; properties.ts edits one. Speech to text (the user's choice: Whisper on the PC): speech.ts (`soundFor` = 16 kHz mono mix,
  `transcribe`, `captionsFromSpeech`) + speech-worker.ts (transformers.js; its ONNX runtime wasm is bundled, ~26 MB; models from Hugging Face, cached by the WebView).
  Not tested here: the model (Hugging Face is out of reach), WASAPI. Tests stand in with `window.__speechFake` and FORGE_FAKE_AUDIO.
  Export (0.6.0): presets.ts (one small file: YouTube's numbers, checked Dec 18; captions 'srt' for long form, 'burn' for vertical: the user's choice), export.ts
  (`runExport` from a `snapshot`: `Pictures` decodes the topmost video clip per frame at the output size with CanvasSinks, `mixSound` mixes 30 s pieces at 48 kHz,
  CanvasSource + AudioBufferSource into an MP4 (fastStart 'reserve' when streaming to a path via fs/writeAt, else in memory → download), WAV for sound only;
  AAC else Opus), panels/exports.ts (window, queue, status bar box). The e2e test checks exports with ffprobe/ffmpeg. Not yet: smart rendering, vertical crop.
  Step 6 (0.7.0): a clip's values are `p` (name → `{v}` or keyframes `{v, k: [{t, v, e?}]}`, t from the clip's start; clipprops.ts `DEFS`, `FX`,
  `TRANSITIONS`, `at` / `setAt` / `toggleKey`). Values like DaVinci (the user's choice, Dec 19): Position and Crop as shares of the frame (0.5 = middle), Zoom 1 = fit,
  Opacity %, Volume whole % (0–400), Pan %. `fx` = effects in order, `tin` / `tout` = transitions (a `tin` beside the clip before is centered on the cut), `speed`,
  `fadeIn` / `fadeOut`; kind `title` = text clip on a video track (`style` title | lower). edit.ts is speed-aware (`sp`, `srcAt`, `setSpeed`). Drawing: compositor.ts
  (WebGL2, one shader per layer: fit → zoom → rotate → position, crop, color ops, sharpen, vignette, mirror, dim / wipe; blur in two FBO passes) used by programview.ts
  (+ the `.pl-overlay` 2D canvas for captions) and export.ts; scene.ts `shownAt` (what shows, bottom to top, with transitions) and `Feed` (CanvasSinks per media);
  audio.ts `levelAt` / `clipOutput` (gain + pan automation for preview and the offline mix). Program pixels are read with `views.program.comp.pixel(x, y)` (not a 2D
  context). panels/clipsettings.ts draws the sections (keyframe rows `.kfrow[data-key]`), panels/effects.ts the library (`fxDrag`, `text/x-cf-effect` drops on the
  Timeline), main.ts `applyItem`. Unit tests: tests/clipprops.test.ts.
  Step 7 (0.8.0): media kind `motion` (a .mfproj; `m.motion` = the file kept inside the project when it has no `path`: presets and dropped files; `m.preset`).
  motion.ts (`loadMotion`: assets, fonts, sound layers mixed once into `Motion.sound`; `drawMotion` swaps the module-level P in and out, a clip's `words` = text
  layers' words on that clip), media.ts `PictureSink` / `SoundSink` (an animation's pictures and sound look like Mediabunny's sinks to the players and export),
  scene.ts `Feed` draws it per clip at its shown size (titles too, each on its own canvas). motionpresets.ts = the animated presets (Effects › Animations, made in
  MotionForge's format with packages/motion). main.ts `followMotion` (FileLinks on every motion media with a path: read again when it changes, `bin.reload`),
  `editInMotionForge` (a preset is saved as .mfproj first, then `forgestudio://edit/MotionForge/<path as UTF-8 hex>.edit`: the launcher's page `editLinks` starts the app
  with the file through its `start` job, which only opens files of the suite's kinds; hub main.rs `opens` has `edit`). Tests: tests/e2e-motionclips.mjs (preview),
  tests/e2e-motionlink.mjs (real server: following, Edit in MotionForge), tests/e2e-hublinks.mjs (the launcher). Fixture: tests/media/sliding.mfproj.
  ClipView redraws whenever its canvas is resized (Source went blank otherwise).
  Step 8 (0.9.0): soundinfo.ts (`analyze(m)`: one pass per file in a queue, `SoundInfo` = peaks per channel at PEAKS_PER_SEC, `max`, `noise` = average √Hann spectrum of
  the 48 quietest 1024-sample stretches; `peakSpan` reads a 4× pyramid; `waveHeight` = dB from −54; `noiseFinder`, `readyFor`). denoise.ts (`Denoiser`: STFT 1024 / hop 256
  soft spectral gate, output exactly FRAME samples late; `fft`, `remap`) + denoise-worklet.ts (AudioWorklet `cf-denoise`, `?worker&url`). Sound effects are clip `fx` of
  kinds in clipprops `AFX` (denoise, eq; `AFX_ORDER`, `fxDef`). audio.ts `clipOutput(ctx, c, from, to, when, rate, dest, noiseOf)`: worklet → EQ biquads → gain → pan →
  dest; its `lead` makes playPiece start sources FRAME samples early; `soundFxReady(ctx)` loads the worklet once per context. Everything on the sound card goes through
  `busOf(ctx)` (Source and Program), which `levelsNow` reads for panels/meters.ts. export.ts mixes each 30 s piece from 0.25 s before and drops that (no seams).
  Timeline `soundOn` (waveform canvas of the visible part, `.tl-level` volume line: +12 dB top / −48 dB bottom, `.tl-fade` handles, drags in a capture handler).
  ClipView `wave` draws a sound file in Source. main.ts `normalize` (G). Tests: tests/e2e-clipsound.mjs (fixture tests/media/noisy.wav), tests/denoise.test.ts.
  Step 9 (0.10.0): smartrender.ts (`copyPlan`: the whole export's picture copied or not at all, an MP4 track has one decoder config; reasons as strings; `copyPictures`
  re-times packets with `clone`; export.ts tries it before encoding, `ExportResult.smart` = true or why not; preset `source`). proxies.ts (`isHeavy`, `makeProxy` queue with
  Mediabunny `Conversion` to 960 px H.264, key frame every 0.5 s, hardware then software; `proxyTrack(m)` read by `Feed` when `proxies` is on (Program, Source via
  `pictures(m, w, true)`), never export; `m.proxy` path saved, browser blobs in memory; Auto from main.ts's 1.5 s loop and ProgramView `onSlow` (under 60 % of frames for 2 s);
  `proxyState()` in the frame cache's key). framecache.ts (`FrameCache`: ImageBitmaps per rev / frame / size / look, 320 MB, furthest from the playhead first) in
  programview.ts (`draw` quantizes to frames, `compose`, `prefill` ±¾ s on its own Compositor + Feed while paused, `checkCache` = signature of what shows, `forget()`).
  Vertical copy: `cut.vertical` ({x: keyframed prop in sequence time}, in undo state and the project), vertical.ts (`frameX`, `showingVertical`, `verticalSize`),
  Compositor `setView({w, h, x})` lays the scene out in the sequence's frame and cuts this one out (`layoutSize()` for decode sizes, `Layer.whole` for overlays),
  player.ts (phone button, drag across Program = `setAt` at the playhead), clipsettings `verticalSettings`. Tests: tests/e2e-speed.mjs (fixture tests/media/smart.mp4:
  1080p60 H.264 with B-frames, key frame every 0.5 s, gray block = frame mod 30, red block top-right), tests/speed.test.ts, proxies on disk in tests/e2e-record.mjs.
  Not yet: offering to match the sequence to the first clip, effect presets / copying attributes, a curve editor for keyframes. Test: `tests/e2e-clipforge.mjs` (preview on 4197; launch Chrome with `--autoplay-policy=no-user-gesture-required`) with clips in
  `apps/ClipForge/tests/media/` (made with ffmpeg: frame number = gray of the top-left block, so a test reads which frame shows), and its unit tests.
  Headless Google Chrome decodes H.264 / AAC / VP9 / Opus in software: nothing here measures real speed.
