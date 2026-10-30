# SurfacePaint source

The app is split by feature: each folder holds the engine code for one part of the app and the panels that go
with it. `main.ts` starts everything; `npm run build` (in `app/`) bundles it into `app/dist`.

| Folder | What lives there |
|---|---|
| `core/` | The shared state (`state.ts`), GPU buffers and the render flag (`core.ts`), undo history, preferences, the loaded model, texture loading, fonts. Everything else builds on these. |
| `gl/` | Low-level WebGL helpers (`gpu.ts`) and every shader (`shaders.ts`). |
| `io/` | Talking to the local server (`api.ts`), the Library index, opening and saving projects, importing meshes, exporting textures. |
| `layers/` | Layers, folders, masks and mask effects, generators, content effects, the compositor that stacks layers into the final maps, merging, multi-selection, texture sets, smart materials, the geometry mask, ink lines. Panels: the layer stack, layer effects, geometry mask. |
| `painting/` | Brush strokes and dabs, the particle brush, procedural brushes and height stamps, symmetry, snapping, per-tool brush settings. Panels: projection / clone / smudge / particle settings, procedural brush settings, symmetry settings. |
| `paths/` | The path tool: path strokes, text on paths, shape tools (arcs, transform box). |
| `decals/` | Decals and text placed on the model. Panel: decal settings. |
| `baking/` | Baking mesh maps (curvature, AO, thickness…) and UV unwrapping. Panel: baking mode. |
| `viewport/` | The 3D and 2D views: camera, cursors, gizmos, input handling, and the axis selector. |
| `library/` | Generators and filters as Library assets, the thumbnails the app renders for them (and for smart materials), the Assets panel and the asset picker. Thumbnail models: the sphere or your own models from `Library/Custom Imports/Preview Models` (`previewmodels.ts` loads them, `previewmodelsui.ts` adds and removes them). |
| `ui/` | The app shell: menus and toolbars (`app.ts`), commands (`commands.ts`), the Properties panels, docking, dialogs, widgets (sliders, menus, help tips), icons, shortcuts, hover previews, toasts. Corner badges on thumbnails (smart material, procedural brush…) all come from `badges.ts`: add new kinds to its `BADGES` list, and restyle them all with the `--badge-*` values in `styles.css`. |

Shared look: `styles.css`. Small helpers used everywhere (`h()` to make elements, the event `bus`): `util.ts`.
