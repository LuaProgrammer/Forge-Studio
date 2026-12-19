# MotionForge

A 2D mostly keyframe animation editor built with the intent of usage for Roblox.

An offline-first PWA written in TypeScript, with a Rust engine (WebAssembly) and a Tauri 2 desktop app in Rust for Windows. It makes
UI effects and sprite sheets: layers and parenting, a timeline with easing curves, node editing, a shape builder,
gradients, effects, warps, particles, motion blur, a library of reusable pieces, text to shapes, 3D model layers, sound effects, PNG
sequence, sprite sheet, video and GIF export, and Roblox Lua export.

## Just use it

* **`MotionForge.exe`** (Windows 10/11): the whole app in a native window (Tauri 2 + Microsoft WebView2). Nothing to install;
  keep `WebView2Loader.dll` beside it. See *The desktop app*.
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
npm run exe            # MotionForge.exe and WebView2Loader.dll (builds the web app first)
npm run icons          # PNG and ICO icons from the SVGs in brand/
```

## Release

1. `node scripts/bump.mjs` (or `minor` / `major` / `x.y.z`).
2. `npm run typecheck` and `npm test`.
3. If `wasm-engine/` or `wasm-geometry/` changed: `npm run wasm`. If `desktop/` changed: `npm run desktop:test`.
4. `npm run exe`.
5. Commit the sources together with `MotionForge.exe` and `WebView2Loader.dll`, and push `main`.

`MotionForge.exe` has the app built into it: source changes don't reach it until it is rebuilt.

## Keys, quick search and Properties

* **Quick search** (**Shift+/**, the same box in every Forge app; Help › Quick search, or Quick actions on **Ctrl+Shift+Space**): type any command, tool or layer;
  ↑ ↓, Enter; Tab switches between All, Actions and Layers. Recent picks come first. (Shift+/ used to open the shortcuts list: it is Help › Keyboard shortcuts.)
* **Preferences › Keyboard** is the editor every Forge app shares: a **Preset** (MotionForge, or your own: **Save as…** keeps the keys under a name), **Change**,
  **+** (another key), ↺, **Find by key** and **Reset all**. Tools may share a key (pressing it cycles through them); any other key moves to the command you give it.
* **Properties** has filter tabs (Motion, Layer, Contents, Appearance; Composition and Grid with nothing selected), each kind of selection remembering its tab.
  Main sections have a ? that says what they are for; every section has a ⋯ menu (Reset to defaults, Open only this one, Fold all, Open all); Alt+click a heading
  opens only that one. Docked at the top or bottom, or in a wide window, the sections sit side by side.

## Layout

| Folder | What's in it |
|---|---|
| `brand/` | Name, badge, colors, app id and logo. Change them here (see `brand/README.md`). |
| `src/core/` | History, documents, layer editing. The project model, geometry and easing are shared: `packages/motion/src/core/`. |
| `packages/motion/src/render/` | Drawing: shapes, paint, effects, warps, particles (shared; `src/render/` keeps hit testing and the canvas backdrop). |
| `src/anim/`, `src/view/`, `src/tools/`, `src/sheet/` | Keyframes and playback, the viewport, canvas tools, Sheet mode. |
| `src/audio/` | Sound layers: reading sounds, their waveforms, playing them with the preview, mixing them for exports. |
| `src/library/` | Library items: saving, placing, linked copies, previews and the built-in Starter set. |
| `src/io/` | Files, saving, import / export, fonts, clipboard, the desktop bridge. |
| `../../packages/controls/` | The controls every app of the suite shares: number box, slider, dropdown. |
| `src/ui/components/` | MotionForge's other inputs (menu, dialog, color popup, toast…). Every panel uses these. |
| `src/ui/` | Menus, panels and docking, Properties, Easing, Timeline, dialogs, spelling, themes. |
| `src/app/` | Startup, commands, menus, shortcuts. |
| `../../packages/drawing/` | The drawing code every app of the suite shares (corners, booleans, effects, fills, text outlines, SVG, the `.vforge` model). |
| `src/engine/` | The Rust engine's loader, its built WebAssembly (`pkg/`, committed) and the dictionary. |
| `wasm-engine/` | Rust: GIF frames, path booleans for the shape builder, ZIP writing; it carries the geometry engine too. |
| `wasm-geometry/` | Rust: VectorForge's geometry engine, unchanged: booleans, offsets, curve fitting, strokes, halftones, metaballs, picture adjustments, spelling. |
| `desktop/`, `src/desktop/` | The Tauri 2 desktop app and the page's side of it. |

`MotionForge.exe` in the root is the built desktop app (the PWA is `dist/`). `index.html` is only the developer entry.

## Home, projects and saving

Home, tabs and recent files work as in VectorForge.

* **Home** (the button left of File) opens at startup and when the last tab closes. It is the start screen all the suite's
  apps have, with its pages down the left: **Recent** (pictures of your files by day, pinned ones first, and *Continue* for the
  last one; a composition closed without saving comes back as you opened or last saved it), **New composition** (size presets for Roblox, sprites and video, your Saved ones, and the details), **Projects**
  and **Demos**. A search (/), pictures or a list, and a size slider. Arrows, Enter and Delete work on the cards, 1 to 4
  switch pages. Ctrl+N shows New composition as a window.
* **Tabs**: one per composition, `*` when unsaved. Ctrl+Tab / Ctrl+Shift+Tab move between them; middle-click or × closes one (Ctrl+W does nothing).
* **Saving**: Ctrl+S writes back to the file the composition came from; Ctrl+Shift+S saves under a new name; Save a Copy
  leaves the open one as it is. Every save also keeps a copy listed under Home › Projects.
* **Opening**: File › Open takes `.mfproj`, `.vforge`, pictures and SVG (a picture or SVG becomes a composition of its size).
  Dropping or pasting into an open composition adds it as layers. A file that is already open goes to its tab.
* **Closing the app** keeps the open tabs, with their unsaved changes, for next time.

Home is `src/ui/home/`; documents are `src/core/documents.ts`; storage, recents and saving are in `src/io/`.

## The top bar and scrollbars

* The **bar under the menus** holds the selected tool's own settings (what used to float over the canvas), and the
  selection's: size, rotation, corners, ellipse arcs, text. With nothing selected it has a **Composition settings**
  button. The **Animate / Sheet** switch is at its right end.
* The canvas and the timeline have VectorForge's **scrollbars**, across and down.

## Timeline

* The **×** box beside the player controls is the preview speed (×0.5 is half speed, ×2 double); the arrow in it goes
  back to ×1. Exports are not affected.
* The **player controls** sit in the middle. The **gear** beside them holds the composition (settings, size, frame rate,
  length, transparent background), loop playback, **auto-key** and the keyframe timing commands. Auto-key also has its
  own button (a keyframe, filled with the theme color while it is on; K).
* **Keyframes** are a white ring around a black center, with a thin black outline: a circle for eased keys, a diamond
  for linear ones, a square for holds. Their size, colors, center dot, outline and shadow are set in
  Preferences › Editing, and apply to the timeline, the keyframes on the motion path and the easing curve's handles.
* Every layer and group has a **life bar**, as in After Effects. Drag it to move the layer in time (its keyframes, and
  everything inside a group, go with it); drag either end to trim. `[` / `]` move the start / end to the playhead,
  Alt+[ / Alt+] trim to it.
* **Nothing leaves the timeline**: bars and keyframes stop at the first and last frame when dragged. A bar as long as
  the whole timeline has no room to move until you trim one of its ends.
* **Keyframes win over bars**: near a keyframe, a click or drag takes the keyframe. The one under the pointer grows,
  gets a halo and says its frame.
* **Even out keyframes** gives equal gaps between the first and last key. **Spread keyframes across the composition**
  does the same from the first frame to the end. **Stretch keyframes** fills the composition but keeps the rhythm. They
  act on the selected keys, else the selected layers, else everything: handy after changing the length.
* **Layer rows** are the suite's: the arrow, icon and name at the left; add-keyframe, lock, eye and the color tag's bar at the
  right. Double-click a name to change it (Tab goes on to the next row), click the bar at the end to pick a color tag (a
  group's shows on what is in it), Shift+click an arrow to open or close everything. With the pointer over the list: F2 or Enter
  renames, ↑ / ↓ move the selection (Shift adds), H hides and L locks the row under the pointer.

* **Alt+click an eye** shows only that layer; again brings back what was shown before (as in SurfacePaint). Alt+S does it
  for the selected layer.
* **Markers** (M, or right-click the ruler): named, colored points on the ruler. Drag to move, double-click to rename,
  Alt+, / Alt+. to go between them. *Make sheet clips from the markers* turns the parts between them into the sprite
  sheet's clips. They are saved in the composition (`P.markers`).
* **Graph editor** (the curve button, or Shift+F3): the selected layers' animated numbers as curves, as values or as speeds.
  Drag keyframes (Shift: one direction only) and their handles, drag a box to select, double-click a curve to add a
  keyframe, Alt+wheel zooms up and down, and click a name at the right to hide its curve (Alt+click: only that one).

## Easing

* Besides the plain curves there are **Bounce**, **Spring** and **Elastic**, each with a count and a strength.
* **Easing graphs**: double-click the curve in the Easing panel to add a point, and shape the motion with as many as you
  like. Double-click a point to remove it, right-click for smooth, corner and flat points, Alt moves a handle alone.
* **Save curve…** keeps a curve in the library; saved curves are listed under the presets.

## Linking properties

Right-click a property's name › **Copy as link source**, then right-click other properties (on any layer, or several layers
at once) › **Link to …**. They follow it from then on. Properties › **Links** has each link's multiplier, offset, axis, and a
delay in frames (follow-through), and can add to the property's own value instead of replacing it. Numbers follow numbers and
colors follow colors or fills.

## Motion blur and time effects

* **Motion blur** is a switch on each layer or group; its **Motion blur** section in Properties sets the shutter angle, phase (before, centered or after the frame), mix, samples, copies and look (smooth, trail, flash), with presets. Slow movement uses fewer samples by itself. Composition › *Motion blur in this composition* turns all of it off. While playing, the preview uses at most 12 samples; exports and still frames use all of them. Old projects' shutter and sample settings move onto their layers when opened.
* **Echo trail** (an effect) draws where the layer just was: a gap under one frame makes a smooth sword trail.
* A layer's other effects work once, on the finished smear.

## Motion path, flow and transforms (0.11)

* **Motion path tool** (Alt+M): a thick white line shows where a layer goes. Click a key or the line to select, drag to move, double-click to add a key, drag a handle to bend. **Ctrl+double-click** on one of several selected keys makes them all smooth (again: corners). The top bar has node-type buttons, *Even speed*, *Flow*, *Reverse*, *Turn along path*, *To path layer*, X/Y, and the line's width, whole-path, dots and always-show options.
* **Flow keyframes** (Animation › Flow, Shift+F9): the layer passes the key at full speed and keeps moving, with no stop. The easing box next to the graph button shows the first selected key's easing and is gray with nothing selected.
* **Graph editor**: the Y axis fits keys and handles with room around them (*Fit* button), the wheel pans it (Alt+wheel zooms), and dragging near an edge scrolls.
* **Selection box**: the same handles as VectorForge: corner and side scaling, rotate and skew (click the box again), pivot, size label. *Skew* is now a layer property.
* **Properties** use foldable section cards you can drag into any order; clicking a property in the timeline lights its row and jumps to its section. Number boxes are VectorForge's (label and unit inside, reset arrow, drag to scrub, layer references like `Star.rotation + 15`).
* A project always opens with the timeline up and the graph closed.

## Effects that use the graphics card

**Turbulent displace**, **Fractal noise** (paint, shade, cut out or dissolve), **Chromatic split**, **Color adjust**,
**Gradient map** and **Tint** are one WebGL pass (`packages/motion/src/render/glfx.ts`). Noise is measured in composition pixels and comes
from a seed, so a frame looks the same at any zoom and on any computer, and *Seamless loop* (on by default) joins the last
frame to the first. **Mask mode** can also go by the mask layer's brightness (luma mattes).

## Particles

Soft glow and smoke shapes, trails, wandering, orbiting, fading in, flying inward (charging up), turning along the flight,
box emitters, and emitting from **another layer's outline**, besides the earlier settings. Presets include smoke, flames,
charge up, swirl, sparks with trails, fireflies and rain.

## Library

Window › Library (beside Easing), after VectorForge's Libraries: things kept outside any project and used in all of them.

* **Save** with the buttons under the panel, or right-click a layer › *Save to library*: layers and groups with their
  animation, a layer's animation, its effects, its style, its color, a text style, or an easing curve.
* **Use**: click an item to place it at the playhead or put it on the selected layers; drag it onto the canvas to place it
  there or drop it on a layer. Animations are kept relative to where a layer rests, so they fit any layer.
* **Previews**: items play while the pointer is on them (⋯ › *Play previews on hover*), or with their play button.
* **Linked copies** (Alt while dropping, or right-click): groups that follow the item. Change one, then right-click the item ›
  *Update from the selection*, and every copy changes, keeping its own transform, timing, effects and mask. This is what
  After Effects uses precomps for.
* **Organize** with groups, several libraries, search, and `.mflib` files to share a whole library.
* **Starter** is built in (`src/library/starter.ts`): VFX (explosion, slash, portal, campfire…), animations, effects and
  curves. It can't be changed; right-click › *Copy to my library* makes an item yours.

## Video and GIF

File › **Export video or GIF…** writes MP4 (H.264, HEVC, AV1), MOV (also with transparent PNG frames), MKV, WebM (VP9, AV1, VP8; transparent if you like), GIF, animated WebP, APNG or a ZIP of PNG pictures. Formats this computer can't encode are marked in the list. Frames go straight from the
canvas to the computer's video encoder (the graphics card's when there is one), with no pictures or files in between. GIFs
share one palette and are packed by several workers; only what changes between frames is stored.

## Sound effects (0.22)

Layer › New › **Sound…** (or drop a WAV, MP3, OGG, M4A or FLAC file) puts a sound layer at the playhead: a green bar in the
timeline with the sound's waveform in it, as long as the sound. Drag the bar to move the sound in time, drag its ends to trim
it (never past the sound itself), and **Start at playhead** puts it where the playhead is. Its only properties are **Volume**
and **Pan**, and both take keyframes like any other: fade a sound in, out, or across the speakers; the waveform follows the
volume. The eye mutes it. It plays with the preview, and while it plays the sound card's clock moves the playhead, so a
subscribe button's pop lands on its frame. Exports: MP4, MOV, MKV (AAC) and WebM (Opus) carry the mixed sound; GIF, WebP,
APNG and PNG frames have none. Sounds are saved inside the project, like pictures.

## 3D models

File › **Import 3D model…** (or a drop) takes `.glb`, `.gltf`, `.obj` (+ `.mtl`) and `.fbx` files. Pick or drop the texture pictures together with the model; `MotionForge.exe` also looks in the model's folder and
its `textures/` folder. The model becomes a layer with the usual transform plus **Rotation X** and **Rotation Y** (any
number of turns, so 0 → 360 is a full spin), size, perspective, lighting and a material look (its own, clay, toon, flat
shading). Everything can be keyframed and exports with the composition. Models are saved inside the project.

## Vector editing

All of VectorForge's path effects are here (31 in total, with a *source* picker), **Metaball** works on groups, and Path › Combine (Ctrl+Alt+J) / Break apart merge and split shapes.

Drawing and node editing work as in VectorForge.

* **More shapes**: besides rectangle, ellipse, polygon, star, burst, spiral and wave: triangle, arrow, cross, heart,
  ring, crescent, gear, speech bubble, parallelogram, trapezoid, chevron, check mark, frame, squircle, droplet, cloud,
  lightning, shield, flower and map pin, each with its own adjustable (and animatable) settings. Shift+U cycles them.
  Rectangle (R), Ellipse (E), Polygon, Star (*), Spiral (I) and More shapes (U) share one button on the tool column.
* **Select** is **S**.
* **Shape builder** (X): drag across pieces to merge them, Shift+drag to remove, Delete removes the piece under the
  pointer; the top bar has the mode, straight lines, gap closing and where the fill comes from. Enter applies, Esc cancels.
  It works on filled shapes and paths (not pictures, text or unfilled strokes).
* **Gradient** (G): drag the ends, and the stops on the rail beside the line (drag one away to remove it); Shift picks
  several. The top bar has the type, reverse, distribute and the stop actions.
* **Pencil** (P): freehand with a **Smoothness** setting (in the top bar, or Preferences).
* **Shapes**: Ctrl = square or circle, Shift = from the center, Alt = no snapping; polygons and stars are drawn from the
  center, with ↑ / ↓ for sides or points. A click without dragging asks for the exact size.
* **Pen** (B): Shift or Ctrl holds 45°, dragging on the first node shapes the closing curve, and Ctrl+Z takes back one node.
* **Nodes**: Shift+C / S / Y / A make nodes sharp, smooth, symmetric or auto; Shift+L / U make segments straight or
  curved; Shift+J / B join and break; Alt+J / B join with a segment or delete one; Insert adds nodes.
* **Trim per stroke**: every stroke has its own Start, End and Offset (a bar with two grips, each animatable), so two strokes of one path
  can draw on at different times.
* **Paint**: several fills and strokes per layer (each animatable), stroke position, caps, joins, miter limit and dashes,
  and the suite's gradient editor for the stops: the bar, presets, **Pick** (a gradient off the screen), **Smoothness**
  (it can be keyframed) and a large window with the whole color picker.
* **Corners** (VectorForge's live corners): rectangles, polygons, stars and paths show a round handle inside each corner
  with Select or the Node tool. Drag one for all of them; click handles first to change only those. **Ctrl+click** goes
  through round, inverted and chamfer; **double-click** opens the Corners window (style and exact radius). Each corner
  can have its own radius and style.
* **Ellipse arcs** (Inkscape's knots): with the Ellipse or Node tool, drag the start and end knots for a pie slice, open
  arc or chord (chosen in the top bar; **Whole** closes it). Ctrl steps 15°, Alt keeps the gap, and the angles can be
  keyframed. The square knots change the width and height.
* The Node tool keeps shapes **live** (their corners and arcs stay editable). **Object to Path** in Properties turns one
  into a path to edit its nodes.
* **Rotate**: click a selected layer again with Select for rotate arrows; drag the center mark to move the anchor.
* **Text** (T): click for point text, or drag a box whose lines wrap at its width. New text is **System UI Bold** and
  starts as Sample Text, already selected. The handle at the right of selected text changes the width (Alt+click: point
  text again). The top bar and Properties have the font, weight, size, alignment and tracking; Properties also has
  **Line spacing** and the text box itself.
* **Styling letters**, as in VectorForge: select some, on the canvas or in the Properties box, then Ctrl+B / I / U or
  the **B I U** and letter color buttons. With nothing selected they change the whole text.
* **Kerning**: while typing on the canvas, Alt+← / → closes or opens the gap between the two letters at the caret (or
  every gap in the selection). Add Ctrl for five times the step.
* The weight list offers the weights the font really has (where the installed fonts can be read).
* **Fonts travel with the project**: a saved `.mfproj` carries the fonts its texts use (not the ones every Windows PC
  has; 8 MB at most in a browser), so it looks the same elsewhere. Switch it off in Preferences › Files. Only share a font whose
  license allows it. Font collections (`.ttc`) can't be carried.
* **Fonts**: the font box searches as you type and draws each name in its face: System UI, the preset fonts, then the
  installed ones. Installed fonts are read again at every launch; the button beside the box reads them right away, and
  a font a project uses but this PC lacks is marked *missing*. (In a browser they can be read only where it allows it.)
* **Align**: to the selection, the canvas, all layers, or the first, last, biggest or smallest selected layer.

## Tool column

The toolbar editor is VectorForge's.

* A button with a small arrow holds several tools: hold it or right-click to see them, Alt+click to cycle.
* **Dragging things into place**: whatever you drag (a panel, a tab, a tool, a bar, a section, a layer, a fill, an effect, a Library item), a small card
  follows the pointer and says what letting go does, the things around it **slide aside, and the room that opens lights up**: that is where it lands.
  Docked panels move apart; over the middle of one it joins as a tab. Folders, groups and buttons that would take it in light up instead. Lists scroll near
  their ends, and **Esc** calls it off.
* **•••** (All Tools) lists every tool. While it is open, drag to arrange (the buttons make room): between buttons moves a tool, onto another
  tool joins their button, onto the list takes it off the column, and from the list onto the column puts it back.
* The button above the column switches between 1, 2 and 3 columns.

## Keyboard and mouse

* **Dec 19 (0.24)**: Ctrl+D only duplicates; **Ctrl+Alt+D** duplicates and repeats the last transform; **Ctrl+K** toggles auto-keyframe; **K** adds a keyframe for the property you touched last. With nothing selected the **arrow keys move the playhead**; with layers selected they move the layers. Closing a composition asks Save / Save changes and exit / Close without saving / Cancel. Grid changes are not undo steps; the grid settings have *Stacking* (under or over the layers; also a default in Preferences). Recent can *Move the file to the Recycle Bin…*.

The defaults follow VectorForge (its Inkscape scheme) wherever it has the same command. Change any of them in
Preferences › Keyboard (Shift+? opens it). Keys you had already changed there are kept.

| Tools | |
|---|---|
| S Select · N Nodes · Y Anchor | B Pen · P Pencil · \\ Line |
| R Rectangle · E Ellipse · * Star · I Spiral · U More shapes | T Text · G Gradient · C Scissors |
| X Shape builder · W Perspective warp · Shift+G Motion path | Z Zoom · H Hand (or hold Space) |

| Action | Keys |
|---|---|
| Play / pause | Space |
| Frame back / forward (×10 with Shift) | , and . |
| Previous / next keyframe | Ctrl+, and Ctrl+. |
| First / last frame | Home / End |
| Move / trim a layer to the playhead | [ ] / Alt+[ Alt+] |
| Nudge the selection (×10 Shift, one screen pixel Alt) | arrow keys |
| Select all layers / all keyframes | Ctrl+A / Ctrl+Alt+A |
| Next / previous layer | Tab / Shift+Tab |
| Group / ungroup | Ctrl+G / Ctrl+Shift+G or Ctrl+U |
| Raise / lower a layer | PageUp / PageDown |
| Fit / 100 % / zoom | 5 / 1 / + − |
| Animate ↔ Sheet | Ctrl+Alt+M |

Mouse: the wheel scrolls (Shift: sideways) and Ctrl+wheel zooms, or the wheel zooms if set so in Preferences › Editing.
While dragging, Ctrl constrains (one axis, proportions, 15° turns), Shift works from the center, Alt turns snapping
off. Shift+click adds to the selection; Alt+click selects a layer inside a group.

The timeline keeps After Effects' keys ([ ], Home / End, F9 for smooth keys).

## Warps

* **Perspective warp** (W): drag four corners (or 3 × 3 / 4 × 4 handle grids from the top bar).
* **Envelope warp** (VectorForge's): a 4 × 4 Bézier grid. Drag corners (their handles follow; Alt: alone), handles,
  inner points, or inside the grid. Styles (Arc, Bulge, Flag, Wave…) with Bend and direction, Reset, Release, Expand.
* Both are layer properties: keyframe them to animate the warp.

## Snapping, status bar and looks

* **Snapping** works and is set up as in VectorForge (the arrow beside Snap). **Alt** turns it off while you drag.
* **Right-click the status bar** to choose what it shows.
* Options that are on are filled with a darker shade of the theme color and outlined in a lighter one; the picked tool
  sits on a darker square with its icon in the theme color.

Grids are VectorForge's 18 kinds (square to isometric, hexagons, polar, golden ratio), one per composition, with the color, opacity and
thickness of minor and major lines: the grid button's menu, or Properties with nothing selected. Layers, points and **guides snap to the
grid** while it shows. The checkerboard behind the frame and around it can be changed there too.

## VectorForge drawings

`.vforge` files and the clipboard work as if the two apps were one.

* **Ctrl+C in VectorForge, Ctrl+V here** (and the other way round): objects become layers and layers objects, with every fill,
  stroke, gradient, effect and mask. Pasted objects stay where they were when that is on the canvas, else they are centered.
* **A layer that comes back from VectorForge or SurfacePaint still has its animation.** What you changed there is taken over: a
  moved, turned or scaled object moves its whole animation; a new color goes on the keyframe it was copied at.
* Layers also paste into another MotionForge window, and into any app that takes SVG.
* **File › Export current frame for VectorForge (.vforge)** and **(SVG)**. Particles and 3D models go as pictures; repeater
  copies, letter animation and a few effects only show in MotionForge (a message says so).

* **Drop or File › Import** into a composition: one group named after the file, centered, with the drawing's groups, names
  and color tags inside. Shapes, paths, text, pictures, fills, strokes and clips stay editable.
* **File › Open** (or a drop on Home): a new composition of the drawing's size, with its background and guides.
* **Effects and filters** come across and stay editable, drawn by VectorForge's own code:
  * each fill's and stroke's effects (Offset Path, Zig Zag, Warp, Roughen, Blur, Drop Shadow, Outer Glow and the rest):
    **Effects** under that fill or stroke in Properties;
  * path effects (Power Stroke, Dashes, Hatches, Sketch, Braid, Pattern Along Path and the rest): **Path effects**;
  * layer blur (including a different vertical blur) and **color halftone**: **Effects**;
  * pattern, picture (with its image adjustments), mesh and special gradient fills.
  The same effects can be added to layers made in MotionForge, except Pattern Along Path, envelope and perspective.
* What MotionForge has no equivalent for is baked or simplified, and a message says what: booleans and custom corners
  become paths (VectorForge gets the originals back if you paste them there again); variable-width strokes become filled outlines; clones and radial repeats become copies; luminance masks
  become alpha masks; middle markers are dropped; text on a path or with effects that reshape it becomes outlines. Letters with their own color, bold, italic or
  underline stay live text.
* A composition imported by an older version doesn't gain the effects by itself: import the `.vforge` again.

The outlines and effects are drawn by the code VectorForge uses (`packages/drawing`). The converters are `src/io/vforge-convert.ts`
(objects to layers) and `src/io/drawing-export.ts` (layers to objects).

## Sheet mode

Click a cell of the sheet, or drag the pink frame box across it, to see that frame on the canvas.

**Sheet size**: *Max sheet* is a width and a height (128 to 4096 each, to 16384 in `MotionForge.exe`), so a sheet can be wide or tall, not only square.
*Sheet shape* sets Square, Wide (2 : 1), Tall (1 : 2) or swaps the two. With automatic columns the grid aims for the shape of
the page. Older projects keep their square page. The Particle flipbook stays square (Roblox needs that).

**Blend modes in the sheet**: a frame is drawn on empty pixels, so a blend mode only has something to blend with if something
sits behind it. Like the Animate view (which blends against its checkerboard), the sheet blends against its own
*Background* (the chip at the bottom); an export blends against the *Background* chosen in the Export window (Transparent =
nothing behind it). A project background always counts.

## Project files in Explorer

If the icon looks wrong, Preferences › Cache › *File icons in Explorer* puts it back and clears Explorer's icon cache. At
startup the exe also repairs the icon when the .ico it points to has gone missing.

Preferences › Files › *Open .mfproj files with MotionForge* (the exe) also gives projects their own **MFPROJ** icon.
If you had already done that, the exe gives them the icon the next time it starts.

## Cache

Preferences › Cache lists what the app keeps only to be quicker (rendered sheet frames, the font list, the offline app copy in a
browser, Explorer's file icons in the exe, and, unticked, the Recent files list). *Clear selected* or *Clear all caches*; projects,
settings and shortcuts are never touched.

## Panels

Every panel docks wherever you like: left, right, above or below the canvas (the Timeline too: it opens a side column wide enough for
its keys). Panels can be grouped as tabs, stacked in up to three columns, collapsed to a column of icons, or floated. The tool column, the
panel strip and the tool bar (the row under the menus) move by their grips: to another edge, between the docks, or floating. Animate and Sheet each
remember their own arrangement. Window › Reset panel layout puts everything back.
*Preferences › Interface › Drop snapping* sets how hard dragged panels, tools and layers are pulled into place (0: only right on the spot).

## Preferences

Help › *Check for updates* looks for a newer version; the button that appears in the menu bar hands the update to Forge Studio's launcher (see the suite's README).

Edit › Preferences is laid out as in VectorForge: categories down the left with a search over all of them.
Interface has the themes (*Forge Dark*, the suite's gray, is the default; MotionForge's earlier gray is *MotionForge Dark*), custom themes, brightness, corner radius,
and interface scale; **Canvas** has the grid and checkerboard new compositions start with; Editing, Keyboard and Files hold the rest. A new setting is a default in
`src/state/prefs.ts` and a row in a pane under `src/ui/prefs/`. View › Theme and Shift+F1 / F2 switch themes.

## It behaves like a program, not a page

Browser shortcuts (print, find, reload, page zoom, history, bookmarks…), the browser's context menu, Ctrl+wheel zoom,
image dragging, middle-click autoscroll, back / forward and autofill are off.

Spell checking is on for names and text. The red underlines come from Windows (WebView2). Right-clicking anywhere on a
misspelled word selects it and offers corrections from the Rust engine, using the English (US) dictionary only.

## The desktop app (Tauri 2)

`MotionForge.exe` is a [Tauri 2](https://tauri.app) window around the web app, built the way SurfacePaint's is. The web app is inside
the exe and served on `http://127.0.0.1:37431` by a small Rust server, next to an API that gives the page what a browser can't:

* **Files of any size.** Opening and saving are streamed between the page and the disk, never held whole in memory. A save
  goes to a file beside the target first and is swapped in when complete, so a failed save never harms the old file.
* **Any folder.** Windows' own open, save and folder dialogs, with full paths.
* **Storage on disk, with no quota.** Settings, open tabs, recent files and saved projects are plain files in
  `%APPDATA%\MotionForge\data`. The first start brings over what earlier versions kept in their browser profile
  (`%APPDATA%\MotionForge.exe`), and leaves the originals there.
* **The whole computer.** Video exports go straight to the disk as they are encoded, so length and size don't matter. Picture fills keep up to 8192 px a side (2048 in
  a browser). The page's script memory may grow to 4 GB, the most the browser engine allows; large pictures and files are
  kept outside it.
* **Closing waits** until the page has written what it still holds.

Keep **`WebView2Loader.dll` next to the exe** (both are in this folder). Windows 10 and 11 have WebView2 itself.

| Folder | What's in it |
|---|---|
| `desktop/shell/` | The window, the server, files, dialogs, storage, fonts, the PNG / JPG encoder, the screen picker, file types (Rust). The same in VectorForge and MotionForge. |
| `desktop/app/` | What is MotionForge's own: its name, file types (Rust). |
| `src/desktop/` | The page's side of it: `native()` is null in a browser. The same in both apps. |

`npm run shared -- <path to the other app>` says whether the shared parts (with `wasm-geometry/`) still match; `--take`
copies the other app's here.

**Security.** The server answers only on this computer, only by its own address, and every API call needs a key made at each start
and written into the app's own page; calls that come from any other site are refused. It can't run commands. Tests check this.

**Building.** `npm run exe` makes `MotionForge.exe` and `WebView2Loader.dll`: on Windows with Visual Studio's build tools, or anywhere
with mingw-w64 (`rustup target add x86_64-pc-windows-gnu`; without it the standard library is built from `rust-src`).
`npm run desktop:test` runs the shell's tests. `npm run desktop:serve` starts the server without a window, to try the desktop side in any
Chromium browser.

## Building the Rust parts

The built engine is committed, so this is only needed after changing Rust code.

* Target: `wasm32-unknown-unknown`, installed with `rustup target add`. Without it, `scripts/build_rust.mjs` builds the standard
  library from `rust-src` instead.
* `wasm-bindgen-cli` must be the same version as `wasm-bindgen` in `wasm-engine/Cargo.lock`.
* `wasm-opt` comes from the `binaryen` dev dependency. Don't use an old system copy: version 108 produces an engine that
  doesn't start.

## Notes

* MP4 and WebM files are written by [Mediabunny](https://mediabunny.dev) (MPL-2.0), unmodified.
* TypeScript runs with `strict` off (see `tsconfig.json`): turning it on is a cleanup of its own.
* Saved data uses the `.mfproj` extension, the `motionforge` project format and `mf.*` settings keys.
* The docking system, menus, input components, desktop shell and exe build are cloned from
  [VectorForge](https://github.com/LuaProgrammer/VectorForge).

## Extensions

**Extensions › Manage Extensions…**: add your own commands as small JavaScript files, the same way as in every Forge Studio
app. **New…** opens the code editor with a working sample; **Import file…**, **Paste** (an AI assistant's whole answer
works) and **Add example** add one; each can be turned off, edited, exported as a `.mfext.js` file or removed. An extension
calls `mf.register({ id, name, menu, run })` and gets one object, `mf`, for reading layers, values and keyframes and adding keyframes (one undo step per command, or a dialog with a live preview). Its commands show in the
Extensions menu and in quick search, and can get shortcuts.

**Write an Extension with AI…**: say what it should do, **Copy prompt** (how extensions work, MotionForge's whole API from
[docs/EXTENSIONS.md](docs/EXTENSIONS.md), and your request), paste it into any AI assistant, copy its answer and press
**Paste answer**: the code opens in the editor, checked, ready to run.

The code editor holds long files and shows mistakes with their line: syntax errors as you type (a red dot by the line
number, a wavy line, the list under the code), errors while a command runs in the message, on the extension's row and
in the code; `console.log` prints to the Log with its line. Every syntax mistake is listed, not only the first, and the
messages can be selected and copied (Copy, Copy all). Save and run (Ctrl+S), Copy prompt for AI (a prompt with the code
and its problems for your own AI assistant: the app has no AI of its own) and Paste AI answer, Ctrl+F / Ctrl+H find
and replace, Ctrl+G go to a line.

Built in: **Wiggle / Shake…** (Extensions › Animate): random jitter on Position, Rotation, Scale or Opacity of the selected layers, made of real keyframes added to the animation already there — a steady wiggle, or a shake that dies down; amount, wiggles a second, length and seed, previewed live.
