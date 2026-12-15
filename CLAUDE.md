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
- Between apps (`packages/drawing/src/exchange.ts`): an SVG with a `NodeBundle` in its metadata. An app's own original rides in
  `node.data.<app>` together with how it left, and `keepChanges(original, was, now)` merges it back. MotionForge: `io/drawing-export.ts`
  (layers → objects), `io/vforge-convert.ts` (objects → layers; `comeBack`, `L.vforge` = the VectorForge object a layer came from when it
  had something MotionForge can't hold). SurfacePaint: `decals/drawing.ts`. `new Store(doc, true)` reads a document without tidying it.
- `tests/e2e-exchange.mjs` pastes between all three running apps (see its first lines).
- `npm run check` must pass before a push.

## Decided with the user (Dec 2026)

Separate programs plus a small launcher. Shared controls come from VectorForge (dropdown, number box, slider, color picker, rich
text, docking, layers list, section cards); gradient editor: VectorForge's plus SurfacePaint's smoothness and large window; start screen:
SurfacePaint's; look: one dark gray with an accent per app. They will be improved later, after they are shared. The video editor comes last.
