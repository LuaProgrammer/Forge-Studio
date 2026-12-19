# Forge Studio: notes for Claude

One repository for VectorForge, MotionForge, and SurfacePaint (`apps/<name>/`), becoming a suite. `README.md` has the plan and its state.

## Start here

- Each app follows its own rules skill (vectorforge-rules, motionforge-rules, surfacepaint-rules) and its own README: read both before working on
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

- Servers: `npx vite preview --port 4198` in `apps/VectorForge` and `--port 4199` in `apps/MotionForge` (build first, with `npx vite build`), and SurfacePaint's on
  7420: `cargo build --release -p spserver` in `apps/SurfacePaint/desktop`, then `SURFACEPAINT_ROOT=$PWD desktop/target/release/spserver` in `apps/SurfacePaint`.
  Then `CHROME=/path/to/chrome node tests/e2e-<controls|drag|color|gradient|text|layers|start|exchange|hub|decals|fills|reopen|properties|quick|fill3d|keys|search|sections|menus|linked|extensions|discard>.mjs`; each file's first lines say more.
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
- `packages/motion` (`@forge/motion/…`; alias in MotionForge's tsconfig + vite.config) is
  MotionForge's model and renderer: `core/` (model, interp, groups, text, util, color, easing, geometry) and `render/` (`renderFrameCanvas`, `renderComp`).
  It reads the project from the module-level `P` (`setProject` to draw another one) and asks the app through `host.ts` (`setMotionHost`: `time`,
  `playing`, `warpGradients`, `renderModel` = three.js, which stays in MotionForge: `model3d/render.ts`, plugged in by app/init.ts). It must not import
  anything from an app. Editing stays in MotionForge (`core/group-edit.ts`, history, layer-ops). Reading a file is shared too: `core/model/load.ts` (`normalizeProject`,
  `addAsset` for pictures) and `core/sound.ts` (sound layers: `addSoundAsset`, `soundSpan`, `mixSounds`; `setSoundDecoder` = MotionForge's AudioContext). A change there
  raises MotionForge. Its modules make canvases when loaded.
- The time ruler is shared: `packages/controls/src/timeruler.ts` (`drawRuler` with frame-number or timecode labels, `drawPlayhead`, `timecode`). MotionForge's
  timeline uses it; MotionForge's must stay pixel-identical (compare a screenshot of `#tlcanvas` before and after a change there).
- The launcher lists the apps (`APPS` in hub.rs, `ABOUT` in hub/src/main.ts, logos in hub/scripts/build.mjs) and `scripts/release.mjs` packs them.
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
  `sp.keyset`, `sp.keysets`). `displayKey` is there too. Test: `tests/e2e-keys.mjs`.
- Quick search is one box (`quicksearch.ts` + `.css`, `openQuickSearch`, `menuEntries`): the app gives entries and kinds. Shift+/ everywhere. VectorForge `ui/palette.ts`
  (commands, layers), MotionForge `ui/quicksearch.ts` (`app.quick`, `app.actions`), SurfacePaint `ui/palette.ts` (actions, layers, settings, assets). Test: `tests/e2e-search.mjs`.
- Menus: `menu.ts` (`contextMenu`, `MenuBar`, items can be command ids via `MenuKeys`) + `menu.css`; VectorForge's and MotionForge's `ui/ctxmenu.ts`/`ui/menubar.ts` re-export
  it. SurfacePaint still has its own (`showMenu` in ui/widgets.ts: other item format, returns the element). Preferences' inside: `prefs.ts` (`preferencesBody`: pages, search
  over all of them, counts): VectorForge and MotionForge; SurfacePaint keeps its own window (icons, arrow keys) with the shared shortcuts editor. Test: `tests/e2e-menus.mjs`.
- Extensions, in all three apps (Dec 19): `packages/controls/src/extensions.ts` + `.css` (`ExtHost`: storage per app (`vf.extensions`, `mf.extensions`, `sp.extensions`),
  runs each with `new Function(global, 'console', code)` and a sourceURL `<app>-ext-<id>.js`; syntax errors from acorn (a dependency of packages/controls:
  `npm run setup` installs it) with line and column, every one of them (`syntaxProblems`: the line blanked and read again; only the first when brackets don't pair); errors while running mapped from the stack (`errorPlace`, `WRAP` measured once); commands wrapped by `guard`; per-extension
  console → `log`; `builtins` = extensions shipped with the app under its own command ids (`host.builtin`), `menu(withBuiltin)`; `extensionsManager`, `editExtension`
  (the code editor + Log, Save and run, Copy prompt for AI / Paste AI answer with the confirmation in `said`), `writeWithAI`, `buildPrompt` (generic part + the app's `apiDoc` + the request), `codeFromAnswer`, `openWindow`,
  `askConfirm`, `askText`, `buildForm` (shared NumberBox / Slider / Dropdown; VectorForge's field names are aliases), `extDialog` (live preview through an `ExtTransaction`:
  begin / preview / commit / cancel = the app's undo)). Each app: an API module and its prompt part in `docs/EXTENSIONS.md`, starters in `docs/examples/`: VectorForge
  `ui/userext.ts` (`vf`, its own dialogs from extui.ts; builtins incl. Color Palette from Art = `ext.paletteFromArt`), MotionForge `app/extensions.ts` (`mf`; changes only
  inside `mf.edit` / a dialog: snapshot of P, `Hist.commit`; Wiggle = `ext.wiggle`; the Extensions menu is the live `extMenu`), SurfacePaint `ui/extensions.ts` (`sp`;
  undo = `snap` / `applySnap` of every layer of the set in front + the variants, one `structEntry`; Material Variations = `ext.materialVariations`; build.mjs reads
  `?raw` imports; commands via `addExtraCommand` in ui/shortcuts.ts; variants now keep a fill's `adj` as `a`). An API function that changes
  things throws when called outside an edit (says how). Keys: each app's key handler ignores `.xw-back` windows. Tests: `tests/e2e-extensions.mjs` (all three), unit tests `apps/VectorForge/tests/userext.test.ts` (every app's example
  parses and registers).
- The code editor is shared: `packages/controls/src/codeeditor.ts` + `.css` (VectorForge's `ui/components/codeeditor.ts` re-exports it). A textarea under an overlay
  that draws only the lines in view (`.ce-ln`), colored per line with a state carried over (`highlightLine`; block comments, template strings, Lua / Python long strings),
  re-colored from the first changed line; problems (`setProblems` + the `lint` option, both shown: `.ce-lno.error` gutter marks, `.ce-squiggle`, `.ce-problems` list, F8),
  find / replace (`.ce-find`, Ctrl+F / H, F3), Ctrl+G, status line. No code folding (a textarea can't hide lines).
- Tooltips are one copy: `packages/controls/src/tooltip.ts` (`initTooltips({ cls })`: `vf-tip` in VectorForge and MotionForge, `sp-tip` in SurfacePaint;
  each app's `ui/tooltip.ts` re-exports it). The bubble is a manual popover, so it is in the browser's top layer, above every panel, window and z-index,
  and it is lifted again on each show. Hover cards use `onTop(el)` the same way (VectorForge and SurfacePaint tool cards, SurfacePaint's help tips).
  Never give a tooltip a z-index of its own instead. Test: `tests/e2e-extensions.mjs` (a tooltip over a window).
- Close without saving keeps nothing (the user's rule, Dec 19): Recents' copies are written while you work, so `forgetChanges(uid)` (each app's
  `io/recents.ts`) puts the entry and its copy back to the version opened or last saved (`noteRecent(…, saved)` records it), or takes a never-saved
  one out. VectorForge: `Documents.discarding` / `onDiscard`; MotionForge: `Docs.close` (`cancelNote`). SurfacePaint's Don't save deletes the
  recovery copy (`api.autosaveDelete`). Test: `tests/e2e-discard.mjs`.
- Linked files: `filelinks.ts` (`FileLinks`: watches paths by `modified`, reads changed ones while the window is in front). VectorForge: `io/filelink.ts` (File › Place Linked
  File…, item id `file:<path>` on a `libLink` group, `followFiles` on every load; Properties' Linked file section). Test: `tests/e2e-linked.mjs` (runs the real server headless with
  `FORGE_DIALOG`). Next: MotionForge and SurfacePaint (needs a stat in its own server).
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

- Dec 19 batch (VF 0.21, MF 0.24, SP 0.20, launcher 0.4.2): `packages/controls/src/closechoice.ts` + `.css` is the closing question in every app (`closeChoice` → `save` / `keep` = Save changes and exit:
  closes without writing the file, Recents / the recovery copy keep the latest state / `discard`); `Documents.saveActive` (VF), `Docs.close` (MF), `confirmDiscard` etc. (SP). Recents notes
  and take-backs run through one queue (`inLine`) and a note within 3 s of `forgetChanges` is ignored. Grids are out of undo (`metaString` / `Hist.snap` skip `grid`, restore keeps the live one) and
  `DocGrid.above` ("Stacking"; default under the objects). `VDocument.noPage` = every artboard deleted (`documentArea(s)` is what exports use; DXF/EMF/WMF in `vector-formats.ts` and
  `align.ts` 'page' still use `d.width/height`). `dropdown.ts` `keepFocus` restores focus when a choice rebuilds the panel. Recycle Bin: `packages/desktop/shell/src/trash.rs` (`fs/trash`,
  `store/file` DELETE with `trash=1`; Windows `SHFileOperationW` is not compiled on Linux, only `npm run exe` checks it), web side `filesystem.trash`, `store.remove(…, trash)`;
  SP: `POST /api/project-trash` (server change: needs a Windows exe rebuild). MF keys: `layer.dupRepeat` Ctrl+Alt+D, `anim.rec` Ctrl+K, `anim.keyTouched` K (`Touched` in anim/keyframes.ts);
  `nudge()` steps the playhead with no selection. SP New project has High poly meshes (`afterNewProject` loads them with `addHighPoly` before `bakeAllSets`). Test: `tests/e2e-session.mjs`, `tests/e2e-discard.mjs`.

## Decided with the user (Dec 2026)

Separate programs plus a small launcher. Shared controls come from VectorForge (dropdown, number box, slider, color picker, rich
text, docking, layers list, section cards); gradient editor: VectorForge's plus SurfacePaint's smoothness and large window; start screen:
SurfacePaint's; look: one dark gray with an accent per app. All apps have the same interface: panels and bars
go wherever the user likes. They will be improved later, after they are shared. The video editor comes last.
