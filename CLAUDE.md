# Forge Studio: notes for Claude

One repository for VectorForge, MotionForge and SurfacePaint (`apps/<name>/`), becoming a suite. `README.md` has the plan and its state.

- Each app follows its own rules skill (vectorforge-rules, motionforge-rules, surfacepaint-rules) and its own README;
  SurfacePaint also has `apps/SurfacePaint/CLAUDE.md`: read it before working there. Paths in those are relative to the app's folder.
  Where they name the app's old repository, this one is meant.
- Commit straight to `main`, author `Claude <noreply@anthropic.com>`. Each app keeps its own version number; raise it when that app
  changes, and rebuild what it ships in the same commit. A change to the suite's own files alone raises nothing.
- App names, file extensions, saved-data ids and settings keys stay as they are.
- `apps/VectorForge` and `apps/MotionForge` carry identical copies of `desktop/shell`, `src/desktop`, `wasm-geometry` and
  `scripts/shared.mjs`. Change one, copy to the other, release both. They will move to `packages/`.
- `packages/drawing` (imported as `@forge/drawing/…`; aliases in each app's tsconfig, plus vite.config / esbuild's tsconfig paths) is the one
  copy of the drawing code: model (`model/types.ts`), geometry, paints, SVG export. It is VectorForge's old `src/core`. A change there
  changes every app: check all, release the ones it reaches. It must compile under all three tsconfigs (VectorForge's is strict,
  SurfacePaint's TypeScript is older: no `Uint8ClampedArray<ArrayBuffer>`). SurfacePaint's build swaps `harfbuzzjs` for `src/io/noshaping.ts`.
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
  `byAxis`, `comeHome`, `park` for MotionForge, `allow` + `reload()` for SurfacePaint's modes), `toolbox.ts` (`ToolPanel`; VectorForge and
  SurfacePaint), `barmove.ts` (`movableBar`, `toolsZone`, `stripZone`, `barZone`), `sections.ts` (`foldSection`, `applyOrder`, `setSectionMemory`).
  Each app has a thin adapter (`ui/workspace.ts`, `ui/dock.ts`, `ui/toolbox.ts`, `ui/sortsections.ts`). Styles: `workspace.css`, `frame.css`, `sections.css`,
  imported before the app's own. They expect `.app > .bar-dock.top / .main / .bar-dock.bottom` and `.main > .center`.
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
- Between apps (`packages/drawing/src/exchange.ts`): an SVG with a `NodeBundle` in its metadata. An app's own original rides in
  `node.data.<app>` together with how it left, and `keepChanges(original, was, now)` merges it back. MotionForge: `io/drawing-export.ts`
  (layers → objects), `io/vforge-convert.ts` (objects → layers; `comeBack`, `L.vforge` = the VectorForge object a layer came from when it
  had something MotionForge can't hold). SurfacePaint: `decals/drawing.ts`. `new Store(doc, true)` reads a document without tidying it.
- `tests/e2e-exchange.mjs` pastes between all three running apps (see its first lines).
- The launcher is `hub/` (ForgeStudio.exe, at the top of the repository with its own WebView2Loader.dll): page `src/main.ts`, Windows side
  `desktop/app/src/hub.rs` (one job `hub`, `do=` state, recents, feed, install, progress, start, pull, restart) on VectorForge's copy of
  `desktop/shell`. It has its own version (`hub/package.json`). `cargo test -p forge-studio --no-default-features` in `hub/desktop`.
  With `--serve`, `FORGE_ROOT`, `FORGE_DATA` and `FORGE_FEED` (a web address with `latest.json` and `<tag>/<files>`) it runs without Windows.
- Releasing for download: raise versions, build and commit the exes, write what changed (for users, plain words) as a new first entry in
  `releases/news.json` with an empty `tag`, push, then ask the user to press *Run workflow* on the repository's Actions › Release page
  (cloud sessions may not create releases; on a computer with `gh` signed in, `node scripts/release.mjs publish` does the same). It makes the zips, the GitHub release, and commits
  `latest.json`, which the launcher and every app's update button (`packages/controls/src/updates.ts`) read. A zip holds only the program's own
  files (`APPS` in release.mjs); an update removes files listed in the old `forge.json` that the new one lacks and touches nothing else.
- The launcher installs into `Forge Studio Apps` beside a Git copy (`root()` in hub.rs), never into the copy; `bring_along` carries SurfacePaint's
  things (`THINGS`) to a new folder on its first install there, `remove` deletes only what `forge.json` lists. An app's page shows
  `latest.json`'s `apps.<id>.versions` (newest first; one without `file` is there to read only). They come from `releases/news.json` and
  `releases/history.json` (versions from before the first release; one with a `commit` is packed from it into the release `earlier-versions`).
  Test: `tests/e2e-hub.mjs` (packs what is committed and runs install, go back, uninstall, reinstall).
- Never read `latest.json` from raw.githubusercontent.com first: GitHub serves copies up to five minutes old there, and neither `no-cache` nor `?t=` helps.
  The launcher reads the newest release's own `latest.json`, the apps GitHub's API (that one allows web pages).
- `npm run check` must pass before a push.

## Decided with the user (Dec 2026)

Separate programs plus a small launcher. Shared controls come from VectorForge (dropdown, number box, slider, color picker, rich
text, docking, layers list, section cards); gradient editor: VectorForge's plus SurfacePaint's smoothness and large window; start screen:
SurfacePaint's; look: one dark gray with an accent per app. They will be improved later, after they are shared. The video editor comes last.
