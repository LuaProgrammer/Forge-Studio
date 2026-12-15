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
- `npm run check` must pass before a push.

## Decided with the user (Dec 2026)

Separate programs plus a small launcher. Shared controls come from VectorForge (dropdown, number box, slider, color picker, rich
text, docking, layers list, section cards); gradient editor: VectorForge's plus SurfacePaint's smoothness and large window; start screen:
SurfacePaint's; look: one dark gray with an accent per app. They will be improved later, after they are shared. The video editor comes last.
