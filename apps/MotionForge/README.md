# MotionForge

A 2D mostly keyframe animation editor built with the intent of usage for Roblox.

An offline-first PWA written in TypeScript, with a Rust engine (WebAssembly) and a small Rust helper for Windows. It makes
UI effects and sprite sheets: layers and parenting, a timeline with easing curves, node editing, a shape builder,
gradients, effects, warps, particles, text to shapes, PNG sequence and sprite sheet export, and Roblox Lua export.

## Just use it

* **`MotionForge.exe`** (Windows 10/11): the whole app in a native window (Neutralinojs + Microsoft WebView2). Nothing to
  install. The app is served from `http://127.0.0.1:37431`, so autosave and settings persist between runs.
* **`MotionForge.html`**: one file that opens from disk. It has no desktop features (screen color picker, `.mfproj`
  file association).
* The PWA itself is in `dist/` after `npm run build`; host it over HTTPS to install it.

The version and build time are in Help › About.

## Develop

```
npm install
npm run dev            # http://localhost:5173
npm run build          # brand + typecheck + production build with service worker → dist/
npm test               # unit tests
npm run wasm:test      # Rust engine tests
npm run preview        # then, in a second terminal:
npm run smoke          # end-to-end check in headless Chrome (CHROME=/path/to/chrome)
npm run build:single   # MotionForge.html
npm run exe            # MotionForge.exe (builds the web app first; downloads the Neutralino binaries into bin/ once)
npm run icons          # PNG icons from brand/logo.svg
```

## Release

1. `node scripts/bump.mjs` (or `minor` / `major` / `x.y.z`).
2. `npm run typecheck` and `npm test`.
3. If `wasm-engine/` or `native/` changed: `npm run wasm` / `npm run native`.
4. `npm run build:single` and `npm run exe`.
5. Commit the sources together with `MotionForge.html` and `MotionForge.exe`, and push `main`.

`MotionForge.exe` has the app built into it: source changes don't reach it until it is rebuilt.

## Layout

| Folder | What's in it |
|---|---|
| `brand/` | Name, badge, colors, app id and logo. Change them here (see `brand/README.md`). |
| `src/core/` | The project model, geometry, easing, history, documents. |
| `src/render/` | Drawing: shapes, paint, effects, warps, particles, hit testing. |
| `src/anim/`, `src/view/`, `src/tools/`, `src/sheet/` | Keyframes and playback, the viewport, canvas tools, Sheet mode. |
| `src/io/` | Files, saving, import / export, fonts, clipboard, the desktop bridge. |
| `src/ui/components/` | The shared inputs (number box, dropdown, menu, dialog, color popup, toast…). Every panel uses these. |
| `src/ui/` | Menus, panels and docking, Properties, Easing, Timeline, dialogs, spelling, themes. |
| `src/app/` | Startup, commands, menus, shortcuts. |
| `src/vforge/` | Geometry code copied from VectorForge (corners, booleans, text outlines, `.vforge` model). |
| `src/engine/` | The Rust engine's loader, its built WebAssembly (`pkg/`, committed) and the dictionary. |
| `wasm-engine/` | Rust: spell checking, path booleans for the shape builder, ZIP writing. |
| `native/` | Rust: `mf-native.exe`, the screen color picker and `.mfproj` file association. |

`MotionForge.html` and `MotionForge.exe` in the root are the built app. `index.html` is only the developer entry.

## Home, projects and saving

Home, tabs and recent files work as in VectorForge.

* **Home** (the button left of File) opens at startup and when the last tab closes. Its New Composition panel has Recent,
  Projects, Demos, Saved sizes, and size presets for Roblox, sprites and video; drag it by its tabs, resize it from its
  corner, or close it for just New Composition and Open. Ctrl+N shows the same thing as a dialog.
* **Tabs**: one per composition, `*` when unsaved. Ctrl+Tab / Ctrl+Shift+Tab move between them, Ctrl+W closes.
* **Saving**: Ctrl+S writes back to the file the composition came from; Ctrl+Shift+S saves under a new name; Save a Copy
  leaves the open one as it is. Every save also keeps a copy listed under Home › Projects.
* **Opening**: File › Open takes `.mfproj`, `.vforge`, pictures and SVG (a picture or SVG becomes a composition of its size).
  Dropping or pasting into an open composition adds it as layers. A file that is already open goes to its tab.
* **Closing the app** keeps the open tabs, with their unsaved changes, for next time.

Home is `src/ui/home/`; documents are `src/core/documents.ts`; storage, recents and saving are in `src/io/`.

## Vector editing

Drawing and node editing work as in VectorForge.

* **Shapes**: Ctrl = square or circle, Shift = from the center, Alt = no snapping; polygons and stars are drawn from the
  center, with ↑ / ↓ for sides or points. A click without dragging asks for the exact size.
* **Pen**: Shift or Ctrl holds 45°, dragging on the first node shapes the closing curve, and Ctrl+Z takes back one node.
* **Nodes**: Shift+C / S / Y / A make nodes sharp, smooth, symmetric or auto; Shift+L / U make segments straight or
  curved; Shift+J / B join and break; Alt+J / B join with a segment or delete one; Insert adds nodes.
* **Paint**: several fills and strokes per layer (each animatable), stroke position, caps, joins, miter limit and dashes,
  and a gradient bar for the stops.
* **Corners**: round, inverted or chamfered, for all corners at once or one at a time.
* **Align**: to the selection, the canvas, all layers, or the first, last, biggest or smallest selected layer.

## VectorForge drawings

`.vforge` files work as if the two apps were one suite.

* **Drop or File › Import** into a composition: one group named after the file, centered, with the drawing's groups, names
  and color tags inside. Shapes, paths, text, pictures, fills, strokes and clips stay editable.
* **File › Open** (or a drop on Home): a new composition of the drawing's size, with its background and guides.
* What MotionForge has no equivalent for is baked or simplified, and a message says what: booleans, effects and custom
  corners become paths; variable-width strokes become filled outlines; pattern, picture and mesh fills become colors.

The outlines come from VectorForge's own geometry code, copied into `src/vforge/` (see its README). The converter is
`src/io/vforge-convert.ts`.

## Panels

Properties, Easing and Sprite sheet dock left or right; the Timeline docks above or below the canvas. Panels can be
grouped as tabs, stacked in up to three columns, collapsed to a column of icons, or floated. Animate and Sheet each
remember their own arrangement. Window › Reset panel layout puts everything back. The tool column is fixed.

## Preferences

Edit › Preferences is laid out as in VectorForge: categories down the left with a search over all of them.
Interface has the themes (VectorForge's, plus MotionForge's own dark), custom themes, brightness, corner radius,
interface scale and the checkerboard; Editing, Keyboard and Files hold the rest. A new setting is a default in
`src/state/prefs.ts` and a row in a pane under `src/ui/prefs/`. View › Theme and Shift+F1 / F2 switch themes.

## It behaves like a program, not a page

Browser shortcuts (print, find, reload, page zoom, history, bookmarks…), the browser's context menu, Ctrl+wheel zoom,
image dragging, middle-click autoscroll, back / forward and autofill are off.

Spell checking is on for names and text. The red underlines come from Windows (WebView2). Right-clicking anywhere on a
misspelled word selects it and offers corrections from the Rust engine, using the English (US) dictionary only.

## Desktop security

The exe serves the app on a local port, and its native API can read and write files and run commands. Keep these two
settings in `neutralino.config.json` (a test checks them):

* `"tokenSecurity": "one-time"`: only the app's own window gets the access token. With `"none"`, any page open on the
  computer that can reach the local port can read it and use the API.
* `"injectGlobals": false` with `"injectClientLibrary": true`: the library injection already includes the token. Turning
  both on injects a second, blank token and the native API stops answering.

## Building the Rust parts

The built engine and `public/native/mf-native.exe` are committed, so this is only needed after changing Rust code.

* Targets: `wasm32-unknown-unknown` (engine) and `x86_64-pc-windows-gnu` (helper), installed with `rustup target add`.
  Without them, `scripts/build_rust.mjs` builds the standard library from `rust-src` instead.
* `wasm-bindgen-cli` must be the same version as `wasm-bindgen` in `wasm-engine/Cargo.lock`.
* `wasm-opt` comes from the `binaryen` dev dependency. Don't use an old system copy: version 108 produces an engine that
  doesn't start.

## Notes

* TypeScript runs with `strict` off (see `tsconfig.json`): turning it on is a cleanup of its own.
* Saved data uses the `.mfproj` extension, the `motionforge` project format and `mf.*` settings keys.
* The docking system, menus, input components, desktop shell and exe build are cloned from
  [VectorForge](https://github.com/LuaProgrammer/VectorForge).
