# VectorForge

An offline-first PWA for designing **2D vector art and game UI**: Roblox UI, HUD icons, radial menus and crosshairs.
It has **Inkscape's controls**, **Illustrator's tools and workspace** (gray panels, tool flyouts, control bar, docked
panel groups, Live Corners, Pathfinder) and **SurfacePaint-style themes**.

**Which version am I on?** The status bar shows the version (hover it for the build date and time; Help › About too). Every
change that's pushed bumps it (`node scripts/bump.mjs`) and rebuilds `VectorForge.exe`, so after a pull
the number tells you at a glance that you're on the new build.

**Just want to use it?** Double-click **`VectorForge.exe`** (Windows 10/11), with `WebView2Loader.dll` beside it. It's the whole app in a
native window (Tauri 2 and Microsoft WebView2, like SurfacePaint), so there's nothing to install; see
*The desktop app*. `index.html` is only the developer entry.

The PWA itself is in `dist/` after `npm run build`. Host it on any HTTPS site (or `npm run preview`) and the browser offers **Install app**.

```
npm install
npm run dev          # http://localhost:5173
npm run exe          # rebuilds VectorForge.exe (Tauri 2, cross-built from any OS)
npm run build        # typecheck + production build with service worker → dist/
npm test             # unit tests (geometry, live corners, pathfinder, snapping, Inkscape SVG I/O, keymap)
npm run wasm         # optional: build the Rust geometry engine (see below)
```

The app works without the WASM build. A small JS engine based on `polygon-clipping` runs until the
Rust engine has been built, and the status bar badge shows which one is active (`JS` / `WASM`).

## The desktop app (Tauri 2)

Help › *Check for updates* looks for a newer version; the button that appears in the menu bar hands the update to Forge Studio's launcher (see the suite's README).

`VectorForge.exe` is a [Tauri 2](https://tauri.app) window around the web app, built the way SurfacePaint's is. The web app is inside
the exe and served on `http://127.0.0.1:37421` by a small Rust server, next to an API that gives the page what a browser can't:

* **Files of any size.** Opening and saving are streamed between the page and the disk, never held whole in memory. A save
  goes to a file beside the target first and is swapped in when complete, so a failed save never harms the old file.
* **Any folder.** Windows' own open, save and folder dialogs, with full paths.
* **Storage on disk, with no quota.** Settings, open tabs, recent files, projects and libraries are plain files in
  `%APPDATA%\VectorForge\data`. The first start brings over what earlier versions kept in their browser profile
  (`%APPDATA%\VectorForge.exe`), and leaves the originals there.
* **The whole computer.** Heavy work runs in Rust on every core: Trace Bitmap (the window never freezes, pictures up to 12 000 px a side), PNG and JPG encoding. Picture fills keep up to 8192 px a side (2048 in
  a browser). The page's script memory may grow to 4 GB, the most the browser engine allows; large pictures and files are
  kept outside it.
* **Closing waits** until the page has written what it still holds.

Keep **`WebView2Loader.dll` next to the exe** (both are in this folder). Windows 10 and 11 have WebView2 itself.

| Folder | What's in it |
|---|---|
| `desktop/shell/` | The window, the server, files, dialogs, storage, fonts, the PNG / JPG encoder, the screen picker, file types (Rust). The same in VectorForge and MotionForge. |
| `desktop/app/` | What is VectorForge's own: its name, file types and the Trace Bitmap job (Rust). |
| `src/desktop/` | The page's side of it: `native()` is null in a browser. The same in both apps. |

`npm run shared -- <path to the other app>` says whether the shared parts (with `wasm-geometry/`) still match; `--take`
copies the other app's here.

**Security.** The server answers only on this computer, only by its own address, and every API call needs a key made at each start
and written into the app's own page; calls that come from any other site are refused. It can't run commands. Tests check this.

**Building.** `npm run exe` makes `VectorForge.exe` and `WebView2Loader.dll`: on Windows with Visual Studio's build tools, or anywhere
with mingw-w64 (`rustup target add x86_64-pc-windows-gnu`; without it the standard library is built from `rust-src`).
`npm run desktop:test` runs the shell's tests. `npm run desktop:serve` starts the server without a window, to try the desktop side in any
Chromium browser.

---

## Workspace

* **Menu bar**: File · Edit · Object · Path · Select · View · Extensions · Window · Help. Every item shows its shortcut in the active key scheme, and most show their icon (Inkscape-style). The **workspace switcher** sits on the right. `VectorForge.exe` uses a normal Windows window (title bar, taskbar, Snap), like SurfacePaint.
* **Home** (the house button at the start of the menu bar; shown when the app opens and when you **close the last document**): the start screen all the suite's apps have. Its pages are down the left. **Recent**: the documents you opened or made as cards with a thumbnail and when they were last edited, grouped by Pinned, Today, This week and Earlier, with a **Continue** card for the last one (a document closed without saving comes back as you opened or last saved it: nothing of the thrown-away changes is kept); click to open (its tab if it is open, else its file, else the copy the app keeps, so even a never-saved *Untitled* comes back), right-click to pin or remove. **New document**: size presets (Roblox, Mobile, Web, Print, Textures, your Saved ones) with the **Preset Details** on the right (name, size, units, orientation, bleed, background) and **Create**. **Projects**: the documents saved in the app. There is a **search** (/) over the page, pictures or a list with a size slider, and *Show at start*. Keys: arrows go from card to card, Enter opens, Delete takes a file off the list, 1 / 2 / 3 switch pages. **New Document** (Ctrl+N, **+**) is the same form in a window.
* **Commands bar, tool controls and swatch bar: three movable bars.** Each has its own grip, just as dynamic as the Tools panel: drag it above or below the canvas, **in any order with the others** (a line shows where it lands between them), or float it. The workspace remembers where each is and their order. Preferences › Interface sets each bar's size (80–160 %). The **Commands bar** has New, Open, Save, Import, Export, Undo, Redo, Copy, Cut, Paste, zooms, Duplicate, Clone, Group, panels, Find, Document Setup, Preferences) above the tool controls. Drag a button sideways to move it, off the bar to remove it; right-click for *Customize…* (any command), separators, Reset or Hide (Window › Commands Bar).
* **Swatch bar** (Inkscape's palette; at the bottom by default, movable like the other bars): click a color for the fill, Shift+click for the stroke, right-click to pin, unpin or **remove** it (Ctrl+Z brings it back). None, Full White and Pure Black are always pinned first and can't be removed: their *Unpin* and *Remove* show greyed out, so it's clear why; **any other swatch can be pinned, unpinned and removed**. Like Inkscape's palette, the swatch that is the **first selected object's fill gets a see-through dot**, and its **stroke a see-through ring** (both, when it is both), also in the Swatches panel. **Drag a swatch onto an object** to give it that fill (Shift: its stroke), from the bar or the Swatches panel; the object lights up under the pointer. Drag the bar's top edge to resize every swatch. The wheel scrolls it. Window › Swatch Bar.
* **Status bar** (Blender-style): right-click it to choose what shows: the document info, active tool and hint, selection count, selection size, current layer, object/node counts, page, unit (a dropdown), snapping and grid toggles, saved state, undo steps, cursor position, memory, the geometry engine and the version. The **zoom box** is a number box with a ▾ for *Fit page*, *Fit drawing*, *Fit selection* and 25–1600 %.
* **New Document presets** show each size as a transparent, checkered page in its own proportions.
* **Every window can be resized** from any edge or corner, like a Windows window (no resize grip), and moved by its header.
* **One set of input components everywhere** (`src/ui/components/`): every panel, the control bar, the task bar, the status bar and every dialog build their inputs from the same five pieces, so changing one changes it across the app (see *Components* below).
* **Number boxes**: *(label or icon) › number › unit* in one box. **Drag the label or across the box** to change it (Shift fine, Ctrl coarse; a box with both ends known crosses its whole range in about 400 px, so opacity moves a quarter of a percent per pixel; every box keeps to its ends, and a percentage can't leave 0–100 % nor a radius or stroke width go below 0; the sudden jumps Chrome sometimes reports while the pointer is locked are ignored; the pointer glides past the screen edge); a click without dragging types into it. ↑/↓ and the mouse wheel (while focused) step it (Shift ×10, Ctrl ×0.1). Boxes take **math** (`120/3+4`) and **references to object properties**: `Rect.rotation + 15`, `[Rect 2].w / 2`, `"My star".points`, with the result shown at the right as you type. **Copy an object and press Ctrl+V in a box**: the box gets the reference to the same property of the copied object (Rotation gets `Rect.rotation`, X gets `Rect.x`, a corner gets `Rect.radiusTL`…), ready to edit; Enter applies its value. The value is the one the object had when you copied it, even if it moved or was deleted since. Angles are always 0–360° and **rotation goes clockwise**: dragging a rotation box to the right turns the object to the right, the same way the canvas handles do. Boxes whose default isn't 0 (opacity, miter limit, marker size, font size and line height, star points, the tools' settings like Thinning, grid spacing, snap distance, pattern and picture scale, the Corners window's radius = the last one used…) get a **reset arrow at their far right** while the value differs from the default, like the sliders; their right-click menu has *Reset to default* too.
* **Quick search** (`?`, that is Shift+/, the same box in every Forge app): type any command, tool, panel or layer; ↑ ↓, Enter; Tab switches between All, Actions and Layers. Recently used ones come first. Help › Quick Actions opens it on commands only.
* **File › Place Linked File…** (the desktop app): a .vforge or .svg placed linked follows the file. Save the file (in another window, or as SVG from MotionForge) and the copy updates by itself, keeping its own position, turn and size. Its Properties section says where it comes from, with Update now, Show file and Unlink.
* **Properties**: filter tabs over the sections (each kind of selection remembers its tab), a ? on main sections that says what they are for, a ⋯ menu on every section (Reset to defaults, Open only this one, Fold all, Open all), Alt+click a heading to open only that one. Docked at the top or bottom (or in a wide window) the sections sit side by side.
* **The app doesn't feel like a web page**: the browser's own shortcuts, context menu, Ctrl+wheel page zoom and image dragging are off; right-click menus are the app's own. Text boxes have Undo, Cut, Copy, Paste and Select All, and the text of a text
object (the Character box and the box on the canvas) is **spell checked** (English, US): right-click anywhere on an
underlined word to select it and pick a correction.
* **Document tabs** (Illustrator): every open document has its own tab with its own undo history, selection and view. **+** at the end of the strip (or Ctrl+N) opens the **New Document** dialog with size presets (Roblox icons, buttons, radial menus, HUD and phone screens, web, print), orientation and background. Ctrl+Tab / Ctrl+Shift+Tab switch tabs, middle-click or its × closes one (it asks first if there are unsaved changes, marked `*`). All open tabs are autosaved and come back when you restart.
* **Tool controls bar** (Inkscape's, at the top): **each tool shows its own actions here**; fill, stroke and opacity are not repeated in it (they live in the fill & stroke editor under the tools, Properties and the contextual task bar). *Selection*: Select All, Deselect, Rotate 90° either way, Flip, Raise to Top / Raise / Lower / Lower to Bottom, editable **X / Y / W / H** with a link for proportions and a **units** dropdown (px, mm, cm, in, pt, pc; the document remembers its unit), and rotation. *Node*: Insert nodes (old and new stay selected, so pressing again keeps splitting), Delete, Join (two end nodes become one, neighboring nodes merge into one), Break, Join end nodes with a segment, Delete segment, Cusp / Smooth / Symmetric / Auto-smooth, Lines / Curves, Object to Path, Stroke to Path, X / Y of the selected nodes, and toggles for the transform handles and the Bézier handles. *Rectangle*: W, H, all corners and **each corner**, and Not rounded. *Star / Polygon*: points and corner radius. *Gradient*: Linear, Radial, Reverse. Other tools show their settings (pencil smoothness, spray, calligraphy…). Inkscape's **snapping** button sits on the far right with a large ▸ for the options. Drag the bar's grip to put it at the bottom or float it.
* **Contextual task bar**: floats under the selection with Inkscape's path operations (Union, Difference, Intersection, Exclusion, Division, Combine, Break Apart) and Group, Duplicate, Lock. It **follows the object** like Illustrator's (it hides while the selection is out of view): dragging its grip while it follows only changes the gap to the object, within a short reach. **⋯ › Pin in place** anchors it to a spot on the screen (*Reset bar position* puts it back under the object). **⋯ › Arrange icons** works like a phone's home screen: drag the icons to any cell, any shape (one row, a block, fully vertical), and the bar remembers it. A wide field lights up every cell it will cover (red where it doesn't fit), greyed-out items can be moved too, and an item dragged out of the bar is taken off it; right-click any item for *Remove from the bar*. Out of the box it also carries the selection's **fill and stroke colors** (click for the color selector), **opacity**, **stroke width** and **each corner's radius**; every field changes the canvas **live** while you drag or type, and one undo step is made when you let go. *Pin items…* takes **any command** in the app and **property fields** (X, Y, width, height, rotation, opacity, stroke width, fill, stroke, all corners, each corner, one corner, blur) that follow the selection. The menu also switches one or two rows, resets, or hides the bar.
* **Tools panel** (Illustrator, more flexible): 2 px padding on both sides, square buttons and the same gap between every column and row. **Collapsed, Expanded or Extended** = 1, 2 or 3 columns (click the arrows at the top to cycle, right-click to choose). A button can hold **several tools**: the one you used last is shown and the rest wait behind the small arrow in its corner; **hold the button for 0.25 s** (or right-click) to open them, keep the button down and **slide onto a tool and let go** to pick it (nothing is dragged, like Illustrator), Alt+click cycles. Under the tools, after a separator, the **fill & stroke** editor, which **fills the panel's width** with fill and stroke kept as 1:1 squares that grow with it (in one column the small swap and black & white default buttons stay on top; wider, swap sits top right and default bottom left), then **⋯ All Tools**, which opens **beside the panel** (also at 2–3 columns); drag its title to move it anywhere and it reopens there, or drop it near the Tools panel to put it back beside it: every tool, those on the panel in the theme color and the others in light gray. **Tools can only be rearranged while All Tools is open.** Click a gray tool to add it, or drag tools around: between buttons to move, onto another tool to combine, onto All Tools to take one off, from All Tools onto the panel to add it (Window › Reset Tools Panel undoes it all). The panel moves with its grip to **either window edge, between the canvas and a dock, or between the panel strip and the right dock**, or floats; the workspace remembers where and how many columns.
* **Panels** live in three kinds of places, and every one can move between them:
  * **Docks** on all four sides (left, right, above and below the canvas), in tabbed groups. Double-click a group's header to collapse it, drag the bars between groups or the dock edge to resize. The left and right docks hold **up to three columns side by side** (Illustrator): while you drag a panel, a slot appears on the dock's inner edge; drop it there for a new column. The thin bar on top of each column has a **« that folds it to a column of icons** (click an icon to pop its panel out beside it) and » to open it again; right-click it to fold or open every column of that side. Expanded panels scroll.
  * The **panel strip** (Illustrator's collapsed panels): a column of square icon buttons, **packed together with no gaps or separators**. It is a movable bar like the Tools panel: drag its grip to **either window edge, beside the left dock, or between the canvas and the right dock**, or float it. **Drag its inner edge wider to show the panel names** (narrower again for icons only). Click an icon to pop the panel out on the canvas side; it **stays open until you close it** (click the icon again or ×), and several can be open at once. The **» arrow at its top expands every pinned panel** into stacked sections (the strip becomes a dock of its own, resizable from the same edge); the arrow again folds them back. Drag an icon up or down to reorder the list (the others make room; dropping below the last icon moves it to the end). Let go away from the strip and the panel detaches and floats; dragged back over the strip, a card asks to attach it.
  * **Floating** windows: drag by the header, resize from the corner, double-click the header to collapse. Their edges snap to the window, the docks and each other, and panels touching each other move together (Alt pulls one away, Shift moves without snapping). Drag one to an edge of the work area (the highlight shows where) to dock it; dragging a tab near any edge docks it there too.
  * *Preferences › Interface › Drop snapping* sets how hard dragged panels, tools and layers are pulled into place (0: only right on the spot).
  * Drag any tab or strip icon: among the tabs of a group (or onto its middle) to join it, near its top or bottom (or onto an empty side) for a new group, onto the strip to pin it there, anywhere else to float it. Each panel's **≡** menu (or right-click a tab or icon) has *Float*, *Dock left / right / top / bottom*, *Pin to sidebar* and *Close*. Window lists every panel.
* **Bottom bar** (status bar): 25 px tall by default, changeable in **Preferences › Interface › Status bar height** (18–40 px; its boxes grow with it), 4 px padding left and right. First come the document controls: **zoom** (with presets), **canvas rotation** (type degrees, or wheel / drag the box to turn in **15° snaps** — Alt drags freely; **Ctrl+Shift+wheel** on the canvas turns it too, as in Inkscape; typed values keep their decimals (12.345°); right-click resets; rulers hide while the view is turned), **focused artboard** (the same typeable dropdown as everywhere: pick or type an artboard's name to fit it in the window) and the **document color channel** (RGB / CMYK, which the Color panel follows). The **canvas background** button is the same kind of list (Theme gray, Checkerboard, Color…). Right-click the bar to choose what else it shows; that menu **stays open** while you toggle items and closes on a click elsewhere, and **hovering an item in it blinks that item in the bar** once in the theme color, fading slowly, so you can see where it is.
* **Dragging things into place**: whatever you drag (a panel, a tab, a tool, a bar, a section, a layer, a fill, an effect, a Library item), a small card
  follows the pointer and says what letting go does, the things around it **slide aside, and the room that opens lights up**: that is where it lands.
  Docked panels move apart; over the middle of one it joins as a tab. Folders, groups and buttons that would take it in light up instead. Lists scroll near
  their ends, and **Esc** calls it off.
* **Snap compass**: while you drag a panel, a compass appears in the middle of the window once the pointer comes near it — hover left, right, top, bottom or the center (float) and let go to snap that way. Floating panels get it too. New-column and empty-dock targets also show only when the pointer is close to them.
* **Stroke width of new objects**: they start at 1 px. Preferences › Editing › *Keep the stroke width when creating new objects* (off by default) makes them take the width you last set instead, and adds a width box to what is shown with nothing selected.
* **Keep last used** (the lock button on top of the fill & stroke editor): while it is on, what you last gave a selected object becomes what new objects start with: by default its **fill, stroke and stroke width**. Preferences › Editing › *Keep last used* is a dropdown of switches for what it carries: fill, stroke, stroke width, caps / corners / miter limit, dashes, stroke alignment, stroke order, markers, variable width, extra fills and strokes with their paint effects, fill rule, opacity, blend mode and blur (the list stays open while you tick them). Changes from any panel or tool count.
* **Canvas scrolling limit**: the view can't scroll more than **30,000 px** from the page's center, and that is also as far as it zooms out. Preferences › Editing › *Scrolling limit* changes it (0 = no limit).
* **Grab sensitivity** (Inkscape's): an object or path can be picked with the pointer up to **8 px** away from it; Preferences › Editing › *Grab sensitivity* sets it from 1 to 30 px (with a reset arrow).
* **New documents** open fitted to their artboard, also when made from the Home tab (they used to open zoomed all the way out there).
* **Workspaces** (Illustrator): **Essentials** (Properties + Layers docked, the other panels on the strip in groups, Libraries in its own) and **Essentials Classic** (Fill & Stroke and Layers docked; Properties, Align and Distribute and Pathfinder on the strip). A workspace remembers the docks, the strip and which pop-outs are open, floating panels, where the Tools panel and control bar are, the task bar and the tool columns. Changes stay with the workspace until you choose *Reset*; *New Workspace…* saves your own and *Manage Workspaces…* renames or deletes them.
* **Icons** are filled, two-tone glyphs in the SurfacePaint style.
* **Themes** (Edit › Preferences › Interface): **Forge Dark** (the default: the dark gray all the suite's apps share, with VectorForge's orange), Illustrator's four brightness levels (Dark, *Medium Dark* (the default before 0.17), Medium Light, Light), the SurfacePaint themes (Graphite, Midnight blue, Nordic slate, Plum, Forest, Mocha, Paper, Frost), and **custom themes** you create (tint hue/strength, lightness, accent color, light or dark). A brightness slider, a corner-radius slider and the **interface scale** (80–150 %) apply on top of any theme. Preferences has a search box that looks through every page at once. The canvas around the artboard can follow the UI brightness like Illustrator's.

## Branding

Everything that names or pictures the app is in **`brand/`**: `brand.json` (name, the two-letter badge, tagline,
description, colors, desktop app id) and `logo.svg`. Change them and run `npm run brand` (every build does), then
`npm run icons` for the PNG icon sizes. Window titles, the start screen, menus, the status bar, the installed app's
name and the built `<name>.exe` follow it. Saved data keeps its ids (`.vforge`, the `vectorforge`
format, `vf.*` settings), so files from before a rename still open. See `brand/README.md`.

## Controls: Inkscape keys by default

Shortcuts show as the keys to press everywhere (menus, tooltips, the shortcut list, Preferences): a shortcut that types a
symbol reads **Shift+5**, not `%` (US layout).

| Tools | Keys | | Commands | Keys |
|---|---|---|---|---|
| Selection | `S` `F1` | | Group / Ungroup | `Ctrl+G` / `Ctrl+U` `Ctrl+Shift+G` |
| Node (Direct Selection) | `N` `F2` | | Object to Path | `Ctrl+Shift+C` |
| Zoom | `Z` `F3` | | Stroke to Path | `Ctrl+Alt+C` |
| Rectangle / Ellipse | `R` `F4` / `E` `F5` | | Union / Difference / Intersection / Exclusion / Division | `Ctrl++` `Ctrl+-` `Ctrl+*` `Ctrl+^` `Ctrl+/` |
| | | | Cut Path / Split Path / Fracture / Flatten | `Ctrl+Alt+/` `Ctrl+Alt+Shift+K` `Alt+Shift+F` `Shift+F` |
| | | | Snapping on/off · New · Next tab | `%` · `Ctrl+N` · `Ctrl+Tab` (closing has no key: Ctrl+W does nothing) |
| Pencil / Pen | `P` `F6` / `B` | | Combine / Break Apart | `Ctrl+K` / `Ctrl+Shift+K` |
| Type | `T` `F8` | | Inset / Outset / Simplify / Reverse | `Ctrl+(` `Ctrl+)` `Ctrl+L` `Shift+R` |
| Spiral / Star | `I` `F9` / `*` | | Flip (several objects flip together, across the middle of the selection) | `H` `V` |
| Gradient / Eyedropper / Measure | `G` / `D` `F7` / `M` | | Rotate 15° / 90° | `[` `]` / `Ctrl+[` `Ctrl+]` |
| Shape Builder / Eraser | `X` / `Shift+E` | | Raise / Lower / Top / Bottom | `PgUp` `PgDn` `Home` `End` |
| Line segment | `\` | | Zoom 1:1 / selection / drawing / page | `1` `3` `4` `5` |

The mouse works the Inkscape way too: arrows nudge by 2 px (Shift ×10, Alt one screen pixel), Alt+click picks the item inside a group (click it again for the object below), **Alt+wheel walks the Layers panel's rows** (down: the next row below, up: the one above), one level at a time: a group is one row; Shift+Alt+wheel on a group goes into it, and stepping past its first or last object leaves it again. Preferences › Keyboard › *Wheel selecting* switches to *objects under the pointer* (Inkscape's stack, judged by each object's whole area). The pick flashes and a badge by the pointer says which of how many it is, double-click enters a group, Tab cycles objects, Space-drag or middle-drag pans, and Ctrl+wheel zooms. When drawing shapes, Ctrl makes a square or circle and Shift draws from the center.

**Preferences › Keyboard** switches to the **Adobe Illustrator** scheme (`V` `A` `P` `M` `L` `R` `O` `S` `C` `Shift+M`, `Ctrl+8`, `Ctrl+Y`, …) and lets you rebind any command. Help › Keyboard Shortcuts lists them all; `?` is the command palette.

The keyboard editor is the one every Forge app shares: a **Preset** (Inkscape, Adobe Illustrator, or your own: **Save as…** keeps the keys you have under a name, **Remove** deletes a saved one), **Change** (press the new keys), **+** (another key), ↺ (back to the preset's key), **Find by key** (press keys to see what they run) and **Reset all**. A key used by another command moves to the new one, and the note says which.

More Inkscape habits: **right-click** the canvas for Inkscape's object menu (Cut, Copy, Paste, Duplicate, Delete, Layers and Objects…, Object Properties…, Fill and Stroke…, Select Same, Move to Layer, Group, Set Clip / Mask, Hide, Lock, plus Arrange, Align, Transform and Path), also while dragging an object. **Rubber-band selection** takes only objects fully inside the box; **Alt+drag** draws a red touch-path that selects everything it crosses. The selection box stays upright (Inkscape) even for turned objects. **Guides**: drag from the rulers, drag one back onto a ruler or off the canvas to delete it, right-click it for Remove / Lock; the ruler corner locks them all. View › Rulers (`Ctrl+R`), Grid (`#`) and an **isometric grid**. **Ctrl+Alt+D** duplicates and repeats the last transform.

**Several objects selected**: Properties shows what they share once (the first one you selected sets the values, and edits go to all of them), plus a section for whatever only some of them have: a clone's toggles and *Unlink Clone*, a star's points, a rectangle's corners, a text's font, an ellipse's arc, an offset's distance. Edits go to every object of that kind. **Right-click an object in the Layers panel** for the same menu as on the canvas (a clone also gets *Unlink Clone* at the top). **Object to Path on a clone** unlinks it and leaves a plain path, still selected.

## Tools (Illustrator's set)

| Group | Tools |
|---|---|
| Selection | **Selection**, all-in-one like Inkscape's: drag to move, scale from the handles (Shift keeps proportions, Ctrl scales from the center). **Click a selected object** — alone or one of several — for rotate/skew handles and the **whole selection stays** (corners rotate, sides skew; click again to go back), like Inkscape. **Skewing**: only the dragged side moves (the opposite side stays put); **Shift** skews both sides together around the middle; **Ctrl** snaps to 15°. A **single click on empty space lets go** of the selection (Esc too); drag on empty space for a rubber band. In both modes you can also rotate by hovering just outside a corner (Illustrator). Drag the pivot crosshair, which snaps to corners, centers and guides. Live Corner widgets appear on rectangles and stars. |
| Direct selection | **Node** (drag anchors and handles, marquee select, Ctrl+double-click toggles cusp/smooth (on one of several selected nodes, all of them switch the way the clicked one does), double-click a segment to add a node, Inkscape node keys: `Shift+C` `S` `Y` `A` `L` `U` `J` `B`, `Ins`, `Del`; dragging a handle with Shift keeps its direction, Ctrl snaps it to 15°, Alt moves it alone and makes the node a cusp; **drag a segment to bend it**: the point you grab follows the pointer and the ends stay, a straight line becomes a curve). With **two or more nodes selected, Inkscape's transform handles** go around them: drag a side or corner to scale the nodes (inward pulls them toward each other, past the other side mirrors them; Shift scales from the middle, Ctrl keeps proportions), click a selected node to switch to rotate handles (Ctrl: 15° steps). A single click on empty space only lets go of the nodes, so you can click and rubber-band again right away; **double-click empty space to go back to the Selection tool** with the path still selected. The Gradient tool works the same way. On an **ellipse** it shows Inkscape's two arc diamonds: drag one with the pointer inside the ellipse for a chord (half circle), outside for a slice (pac-man); start = end makes it whole again. Properties has Start / End / Slice · Arc · Chord. · **Lasso** |
| Pen | **Pen** · **Curvature** (click points and the curve flows through them, Alt+click for corners). Nodes are added, removed and converted with the Node tool. While drawing with the Pen, **every node is its own undo step** (Illustrator): Ctrl+Z takes the last node away and you keep drawing; Redo puts it back. |
| Drawing | **Pencil** (freehand with smoothness, fitted to clean Béziers, closes when the ends meet) · **Line** · **Arc** · **Spiral** (Inkscape's: a spiral keeps its recipe — **Turns**, **Divergence** (1 = even; higher: tighter in the middle) and **Inner radius** in the control bar, live on the selected spirals — and shows two diamonds: drag the **outer** one around to roll / unroll it (Shift: turn and scale it whole, Alt: scale only, Ctrl: 15°), the **inner** one for the inner radius (Alt+drag up / down: divergence; Shift+click: divergence back to 1, Alt+click: inner radius back to 0). Editing its nodes by hand makes it a plain path, as in Inkscape) |
| Shapes | **Rectangle** · **Rounded Rectangle** · **Ellipse** · **Polygon** · **Star**. Polygon and star are *live shapes*: ↑/↓ while dragging changes the sides or points, and the count, radius, inner ratio and corners stay editable. A plain click opens an exact-size dialog. |
| Type | **Type**: click to type, multi-line, with font, weight, size, tracking, leading and alignment in Properties. **OpenType** in Properties (Illustrator's OpenType / Character panels): **Case** (As typed, UPPERCASE, lowercase, Title Case, Small Caps, All Small Caps), **Word spacing**, **Kerning** on/off, switches for **Ligatures, Contextual alternates, Discretionary ligatures, Swash, Stylistic alternates, Fractions, Ordinals, Superscript, Subscript, Slashed zero, Case-sensitive forms**, **Figures** (lining / old-style) and **Spacing** (proportional / tabular), the font's own **Stylistic sets** with their names and **Character variants**, and a slider for every **variable-font axis** (weight, width, slant, optical size…). Features the font doesn't have are grayed out. Text using features or axes is shaped by **HarfBuzz** from the installed font file and drawn as its real glyphs (Object to Path then gives the exact outlines); SVG keeps the settings as `font-feature-settings` / `font-variation-settings`. **Glyphs…** opens every character of the font (search by character or code, categories, recent ones): click one to type it at the caret. While you type, the **view follows the caret** (like Inkscape's): typing past the edge of the canvas pans it so the end of the text stays in sight. The selected text (and any text being typed) has a **width handle** on its right edge: drag it sideways to make the lines longer or shorter — the text becomes a box and its words flow onto more or fewer lines (the left edge stays; Shift: steps of 10 px); **Alt+click** it for point text again. |
| Liquify | **One Liquify tool** (`Shift+R` in Illustrator keys) with its **mode** in the control bar: **Warp** (push outlines along with the brush) · **Twirl** (twist them; a minus rate turns the other way) · **Pucker** (pull in) · **Bloat** (push out) · **Wrinkle** (random small waves, horizontal and/or vertical). Brush over objects: the selection, or anything under the brush when nothing is selected. Twirl, Pucker and Bloat keep working while you hold still. Brush width, height, angle, intensity, detail and simplify are in the control bar; **Alt+drag** sizes the brush, `[` `]` too. Ported from VectorCraft's liquify kernel. |
| Envelope Warp | **Envelope Warp** (Photoshop's Warp / Illustrator's Envelope › Make with Warp): select objects and a 4 × 4 warp grid covers them. Drag its corners (handles follow; Alt moves a corner alone), edge handles or inner points, or **drag anywhere inside the grid** to pull the surface. The control bar has warp **styles** (Arc, Arc Lower/Upper, Bulge, Flag, Wave, Rise, Squeeze, Inflate) with **Bend** and **Horizontal/Vertical**, plus **Reset**, **Release** and **Expand**. The warp is **live and re-editable**: it's an *Envelope Warp* path effect on each object (listed in Path Effects, where it can be hidden or removed), so the original shape stays underneath; select a warped object with the tool and its grid comes back. Each drag or style change is one undo step. **Text** can be warped and stays editable text (it's drawn and exported as its warped outlines; per-letter colors don't show while warped). *Release* removes the warp, *Expand* bakes it into paths. Images and clones can't be warped. |
| Perspective Grid | **Perspective Grid** (Illustrator's; `Shift+P`, View › Perspective Grid `Ctrl+Shift+I`): a **1-, 2- or 3-point** grid with two walls and a floor (left blue, floor green, right orange). The **plane picker** at the top left of the canvas (a room corner: click a face; ⊘ for none) chooses where you draw; a **how-to card** opens the first time. Rectangles, ellipses, polygons, stars, shapes, lines, arcs, spirals and text drawn while a plane is active **land on it**. Objects on a plane **slide and shrink along it** when moved or resized with the Selection tool, arrow keys or Transform, and follow the grid when it changes. The tool drags the **vanishing points**, the **horizon**, the **center of vision** (2-point: how the walls turn), the **vertical vanishing point** (3-point), the **depth** (1-point), the **ground point** (moves the whole grid) and the **extent handles**; pointing at a handle labels what it does. `1` `2` `3` `4` pick left wall, floor, right wall, none; click an object to put it on the active plane, Shift+click to take it off. Control bar: 1/2/3-point, plane, cell size, Lock, Hide. **Object › Put on Perspective Plane / Release from Perspective / Expand Perspective**, and Properties › Perspective (size on the plane, move to another plane, Release, Expand). Pictures and clones can't go in perspective. |
| Perspective Warp | **Perspective Warp** (next to Envelope Warp on the toolbar): select objects and four corners frame them. Drag a corner (Shift: one axis), a side's middle handle (both its corners move) or inside to slide it; double-click a corner to reset it. Straight lines stay straight, and corners can't be dragged into a folded shape. The warp is **live and re-editable** (a *Perspective Warp* path effect on each object), with **Reset**, **Release** and **Expand** in the control bar. Works on shapes, paths and text (which stays editable). Images and clones can't be warped. |
| Cutting | **Eraser** (`[` `]` change its size) · **Path Eraser** (drag along selected paths to take parts of them away; what is left stays exact curves) · **Scissors** (cut a path at a point) · **Knife** (slice shapes in two) |
| Width | **Width** (Illustrator's `Shift+W`): drag on a stroke to add a width point and pull its width out (or in); drag a point's handles to change it, **Alt+drag** its middle to slide it along, click + Delete removes it. Profiles in the control bar: **Uniform, Taper both ends, Taper start, Taper end, Bulge, Pinch, Brush**. The widths ease smoothly between points and are kept on the style (copy / paste, eyedropper); SVG export writes the outline as a filled path. |
| Builders | **Shape Builder** (Inkscape's, with Illustrator's and VectorCraft's extras: the originals hide and **everything else fades**, on and off the page — *Canvas* % in the control bar, 50 % by default; the pieces show **grayed out and see-through with dashed outlines** (Inkscape's look), the pieces a drag picks turn **blue** (red when removing) and merged pieces show as they will come out; drag across pieces to merge them, taking the color of the piece the drag starts on or, with *Fill: Current fill*, the current fill — ← / → step through the swatches, shown as chips by the pointer; hold **Shift** (or use the *Remove* mode button) to switch between merging and removing, a click on a removed piece brings it back, **Delete** removes the piece under the pointer; *Straight line* makes a drag touch what the line from its start crosses; **Ctrl+Z / Ctrl+Shift+Z** step inside the build; **Enter**, **✓ Apply** or switching to another tool applies, **Esc** or **✗ Cancel** throws it away. Untouched pieces come out as separate shapes. **Pictures** take part: pieces over a picture come out as clip groups with a copy of the picture, so a photo can be cut into shapes. *Outlines* (on by default) lets lines and text cut and join as outlines; *Gaps* closes gaps up to that size so areas the shapes almost enclose become pieces; *Keep originals* and *Group* the result) · **Blend** (Illustrator's `W`; click one object, then another: the shapes in between appear — outline, color, gradient, stroke width and opacity each a step of the way; same-structure shapes move node by node so curves stay curves, others are walked at even steps and fitted back to curves). With a blend selected, the control bar sets its **Steps** (rebuilt at once), **Update**s it after editing its ends, **Release**s it (only the ends stay) or **Expand**s it (plain paths). Also **Object › Blend › Make / Release / Expand** (`Ctrl+Alt+B`). · **Intertwine** (Illustrator's Object › Intertwine): select two or more overlapping objects and choose **Object › Intertwine › Make**; the Intertwine tool takes over. **Hover** an overlap to light it and **click** it to swap which object is on top there (click again to swap back); **drag a loop** around several overlaps (**Shift**: a rectangle) to swap them all. Where **three or more** objects overlap, the lit outline is the object nearest the pointer, and its **right-click menu** has *Bring to Front / Bring Forward / Send Backward / Send to Back* for just that overlap. **Esc** or **Enter** leaves the tool; **Object › Intertwine › Edit** (or *Edit* in Properties) comes back to it, and **Release** gives the objects back exactly as they were. It is non-destructive: the objects stay editable inside the group, and SVG and PDF exports draw the same weave. Like Illustrator's, an object already in an Intertwine group can't take part in another, and Intertwine groups can't be nested. · **Symmetry**: pick *Mirror left–right*, *top–bottom*, *both ways* or *Radial* (copies count, **Kaleidoscope**) in the control bar, click for the center and drag to turn the line; then draw with any drawing tool and the copies appear. With the Symmetry or Selection tool, **drag the dashed line** to move it, the **center dot** to move the center, or the **ring** on the line to turn it (Shift: 15°); all three **snap** like any point, and drawing **snaps to the mirror line and its center**. Press **Delete** with the pointer over the line (or right after clicking it), or drop it on a ruler, to turn symmetry off. They are **clones** of what you draw, so editing it changes them too, and they follow it when it moves; the dashed symmetry lines stay on the canvas while symmetry is on. |
| Inkscape | **Tweak** (`W`; brush over the selection to move, attract/repel, scale, rotate, push, shrink/grow, roughen, paint or jitter colors; Shift reverses) · **Spray** (`A`; sprays copies, clones or one merged path of the selection, with rotation/scale variation and scatter) · **Calligraphy** (`C`, with Pencil; a nib with width, thinning, angle, fixation, caps, mass and tremor, leaving a filled shape) · **Paint Bucket** (`U`, with Gradient; click inside an area enclosed by shapes to fill it, with threshold, grow/shrink and close gaps; the fill goes behind the outlines). Settings for all four are in the control bar; `[` `]` change the brush width. |
| Paint | **Gradient** (drag across objects; drag ends and stops on the canvas; double-click the line to add a stop; handles for every gradient kind, mesh included — see *Gradient tool* below; the separate Mesh tool is gone) · **Eyedropper** (click: the color under the pointer becomes the selection's fill, Shift: stroke, nothing selected: the color for new objects; Ctrl+click an object: copy its whole look; **Pick from screen** in the control bar: any color on any monitor, other apps too) · **Measure** |
| Navigate | **Hand** · **Zoom** (click, Shift/Alt+click to zoom out, drag a box) |

**Auto-pan** (like SurfacePaint's graph editor): drag an object, a rubber band, a node or a new shape toward the canvas's edges (or a little past them) and the view glides that way, faster the closer you get; the drag goes on under the pointer.

### Shapes tool

The **Shapes** tool (with Rectangle, Ellipse, Polygon and Star) draws live basic shapes: **Triangle** (top point anywhere
along the top), **Trapezoid**, **Parallelogram**, **Arrow** (shaft, head, both ends, tail notch), **Cross** (thickness, a
Latin cross), **Heart** (dip, point), **Ring** (thickness, sweep, start: donuts, arc bands, pies), **Crescent**
(thickness, cut size), **Gear** (teeth, depth, tooth width, hole), **Speech Bubble** (corners, tail position, width,
length, tip) and **Cloud** (puffs, puffiness, variety). Pick the shape in the control bar (a gallery with pictures, search,
tiles or a list); drag a box (Ctrl: equal sides, Shift: from the center), or click to type a size. The settings stay
editable in the control bar and in Properties (*Shape*), and the corners have **Live Corners**. Resizing rebuilds the
shape at its new size, so heads, teeth and corner radii keep their size; editing its nodes makes it a plain path.

### Live Corners (Illustrator)

Every corner of a rectangle, polygon, star **or any path** can be rounded independently and non-destructively:

* Drag the small circle inside a corner; a **Radius** readout follows the pointer. With no corner selected, the Selection tool rounds every corner of a rectangle or star to the same radius. **Click a corner circle to select it** (it turns solid, without the dot in the middle); clicking another moves the selection there, **Shift+click adds or removes corners**. Dragging a selected circle rounds all selected corners **by the same amount from where each one is now**, so they keep their differences. Esc lets go of them. In the Node tool, select anchors first to round only those.
* **Corners window** (Illustrator's): select corners (Shift+click, or select several objects), then **double-click any of them** (a real double-click: Preferences › Editing › *Double-click speed*): the window sets all of them to one corner style (**Round**, **Inverted round**, **Chamfer** or a custom corner) and one radius, shown live on the canvas; OK keeps it, Cancel or Esc puts them back.
* Rectangles have their radii in Properties › Appearance (all corners, and each corner beside it). Shapes with more corners are edited on the canvas and in the Corners window; **Path › Expand Live Corners** bakes them into anchors.
* Object to Path keeps the corners as live corners on the new path, so they stay editable.

### Clones, symbols, path effects (Inkscape)

* **Clones**: Edit › Clone › *Create Clone* (`Alt+D`) makes a live copy: change the original's shape or style and every clone follows, while each clone has its own position, size and rotation. *Unlink Clone* (`Alt+Shift+D`) makes it a plain copy, *Select Original* (`Shift+D`) jumps back. Deleting an original turns its clones into plain copies. Clones are written to SVG as `<use>`.
* **Symbols** panel (`Ctrl+Shift+Y`): Object › *Objects to Symbol* (`Ctrl+Alt+Shift+M`) turns the selection into a symbol and leaves a clone in its place. The panel lists this document's symbols and a built-in **Game UI** set (heart, star, coin, gem, shield, lightning, check, close, play, pause, arrow, settings, lock, trophy, key, crosshair). Click one to place it in the middle of the view, or drag it onto the canvas; right-click a document symbol to rename or delete it.
* **Path Effects** panel (`Ctrl+&`): live effects on paths and shapes, stacked in order. **Add effect** opens a gallery (like SurfacePaint's generator picker): search, categories (Strokes, Shape, Fill & pattern), a picture of what each effect does, **tiles or a list** with descriptions, and a **size** slider; the view and size are remembered. From Inkscape: **Power Stroke** (any number of **width points**, listed in its card and dragged on the canvas with the **Width tool** (*Edit on canvas*); widths ease **Smooth** (Catmull-Rom), **Ease** or **Linear**; start and end caps **Zero width**, **Butt**, **Round**, **Square** or **Peak**), **Taper Stroke**, **Pattern Along Path** (another object drawn along this one, stretched or repeated), **Bend**, **Roughen**, **Dashed Stroke** (dashes fitted to each segment, hole factor, half dashes at the ends so corners get a whole one, equalized dashes), **Hatches** (rough zig-zag hatching across the shape: angle, spacing, randomness, growth, thickness each way and at the turns, bend, rough turns) and **Sketch** (overlapping pencil strokes with tremble, plus construction lines). VectorForge's own: **Drape** (each segment hangs between its nodes like a chain or cable: slack, gravity angle, stiffness, or hang the whole path from its two ends), **Ink Pool** (the width follows how sharply the path bends, thick on tight curves and thin on straight runs, with an optional calligraphy nib angle) and **Braid** (2–8 strands plaited or twisted along the path, with gaps where a strand goes under). Stroke effects turn the stroke color into the fill, like Inkscape; Dashed Stroke and Sketch on a shape with no stroke use its fill color as the stroke; Hatches are drawn in the stroke color. Removing the effect puts the colors back. The Node tool still edits the original path; *Apply* (or Object to Path) bakes the result.
* **Corner styles per corner**: a rectangle's Properties show *Corners*, one button per corner (click for its style menu), and *Style* sets all four (*Mixed* when they differ). Ctrl+click on a corner dot steps the style of the corner you clicked and selects it (on one of several selected corners, they all step together).
* **Custom corners**: the corner icon beside *Style* (also in each corner's menu and the corner options window) opens **Custom Corners**: paste or open an SVG of one corner tile (outer corner top left): a filled corner piece, or one open line from the top edge to the left edge. A box with 9-slice guides previews it in all four corners (turn and mirror buttons). Save it by name: it then shows in every corner style menu, and each document keeps a copy of the corners it uses.
* **Swatch bar** (bottom): **None** (white with a red slash) is always first and always pinned, then up to **10 pinned swatches** (Full White and Pure Black by default), a divider, the other colors, then the gradients. Pinned swatches are **25 % bigger** and swatches have **1 px** between them; both are in **Preferences › Interface › Swatch bar** with reset buttons. Click = fill, Shift+click = stroke; every swatch works for either. Right-click a swatch to apply, pin or unpin it. Every swatch in the app (swatch bar, Swatches panel, color boxes, the color picker's presets, gradient stops, menus) has the same rounded corners as the rest of the interface: **Preferences › Interface › Corner radius**.
* **Sections** (Blender's panels, SurfacePaint's bands): every list of settings — Properties, Fill and Stroke, the tool panels (Halftone, Clean Up, 3D, Text on Path), Swatches, Preferences, extension windows, path effects — is made of **cards a step lighter than the panel with a brighter header band**: the arrow on the left, the title, then a grip that shows on hover. **Click a header** (or Enter / Space) to fold or open it, **Ctrl+click** to fold or open every section there, **drag the grip** to reorder them. Folds and order are remembered per panel (and per Preferences page). Spacing follows a 4 px grid (4 between cards, 8 inside, 24 px headers), and the colors come from the theme, so light themes get the matching darker steps.
* **Stroke display** (stroke alignment; a dropdown in Properties › Appearance under the stroke, also in the control bar beside the stroke weight and in the Stroke panel): *Center*, *Inside* or *Outside* for closed shapes (open paths stay centered). SVG export keeps the look with a clip path (inside) or a mask (outside).
* **Stroke order** (Inkscape's *Order*; Properties › Appearance and the Stroke panel): six small buttons under *Corner* set which of the **fill**, the **stroke** and the **markers** is painted on top (each picture shows the three overlapped that way). An extra stroke has its own *Above / Under the fill*. Saved as SVG `paint-order`, both ways.
* **Blur X / Y** in Properties › Appearance: two linked boxes (one value blurs both ways); unlink them for Inkscape's **directional blur**.
* **Markers** (Properties › Appearance and the Stroke panel): pick one for the start, the middle nodes and the end of a stroke from 21 presets (arrows, tail, dimension end, bar, dots, squares, diamonds, stop, cross…), sized by the stroke width × *Size*. **Your own shape**: select it and use **Object › Objects to Marker** (also in the right-click menu), or *Custom path…* in the picker to paste SVG path data. Its right side points along the line. A shape drawn in one color follows the stroke's color; one with several keeps its own (the button beside it in the picker switches). Custom markers are saved in the document. Exported as SVG `<marker>`s, which open again as the same markers.
* **Resizing never stretches a stroke**: the new size goes into the nodes themselves (Inkscape's way), so lines, caps and corners keep their shape when you drag handles, type W / H or edit nodes. The stroke width stays what it was unless *Scale stroke width* (Commands bar) is on; it is off by default. Documents saved by older versions with stretched strokes are fixed as they open.
* **Select › Same…** (Inkscape's Select Same as one **panel**, dockable anywhere like every panel and kept open while you work; it counts the matches as the selection changes; also in the canvas menu's *Select Same*): select every object that matches the first selected one by any mix of **fill color, stroke color, stroke style, object type, opacity, blend mode and font**, looking **in the current group, in all groups, in the current layer, in the layers of the selection, in the whole document, in what the view shows, or among top-level objects only**, optionally including hidden and locked objects and adding to the selection. It counts the matches as you change it. The quick items (Same Fill and Stroke, Fill Color, Stroke Color, Stroke Style, Object Type) are still in the menu.
* **Path › Text Along a Path** (Inkscape's Put on Path, greyed out until exactly one text object and one path or shape are selected): the text runs along the path and follows it live. The **Text on Path** panel (it opens then; Window lists it) sets how the letters sit on the path, as Illustrator does: **Rainbow**, **Skew**, **3D Ribbon**, **Stair Step** or **Gravity**; the **start and end brackets** (also draggable on the canvas with the Selection tool), alignment between them, a **baseline offset**, **flip** to the other side and **fit to the path** (letter spacing stretched to fill the space between the brackets). Text that doesn't fit is hidden and the panel says so. *Remove from Path* (Path menu or the panel) makes it straight again where it began. SVG export writes a `<textPath>` for Rainbow, and placed letters for the other effects.
* **Object › Arrange…**: the selection on a grid (rows × columns, gaps, alignment in each cell) or on a circle / ellipse (radii, start and end angles, optionally turned to follow it), shown live before you press OK.
* **Edit › Find / Replace…** (`Ctrl+F`, a dockable panel; Ctrl+F opens it and puts the cursor in Find): search names, text, IDs, colors and fonts in the document, the current layer or the selection, by type, with exact / case / hidden / locked options. Find selects the matches; Replace all changes them.

**Live previews stay on.** A window with a live result on the artwork (extension dialogs, Hue Changer, Radial Menu,
Recolor, Icon Boxes…) keeps it when you click or press a shortcut elsewhere: it becomes an undo step named after the
window. Back in the window it turns into a preview again; if you did other edits in between, the result stays and the
window starts again from the artwork as it is now (Cancel takes back only what is still a preview).

### Custom extensions

**Extensions › Custom › Manage Extensions…**: add your own commands as small JavaScript files. **New…** opens the code
editor with a working sample, **Import file…** and **Paste** add one you have (a whole answer from an AI assistant works:
its code block is taken out), **Add example** installs one that comes with the app, and each can be turned off, edited,
exported as a `.vfext.js` file or removed (removing asks first). Extensions work the same way in every Forge Studio app
(MotionForge `mf`, SurfacePaint `sp`); here an extension calls `vf.register({ id, name, menu, run })`
and gets one object, `vf`, for everything: the selection and objects (as plain copies), creating, changing, grouping
and moving them, page-space geometry helpers (`bounds`, `fit`, `scale`, `rotate`…), color mapping, the document's
swatches (`vf.swatches`), PNG export, running any built-in command, Undo (`vf.commit` makes one step) and **dialogs built
from the app's own input boxes** with a live preview — including the app's **color sliders** (`colorslider` / `hsv`) and
**swatch chips** (`swatches`). **Shape operations** (`vf.path.boolean`, `offset`, `sweep`) make new paths from what objects
paint, and `vf.data` / `vf.setData` keep an extension's settings on an object so its effect can be edited again later.
Its commands appear under Extensions › Custom (in submenus by `menu`) and in quick search, where they can get shortcuts.

**Write an Extension with AI…** (Extensions › Custom): say what it should do, **Copy prompt** (the build instructions,
[docs/EXTENSIONS.md](docs/EXTENSIONS.md), with your request at the end), paste that into Claude, ChatGPT, Gemini or another
assistant, copy its whole answer and press **Paste answer**: the code opens in the editor, checked, ready to run.

**The code editor** holds long files (thousands of lines: only the lines in view are drawn) and shows mistakes **with their
line**: a syntax error is marked as you type (a red dot by the line number, a wavy line under the place, the list under the
code; click one to go there, F8 for the next). An error while a command runs names its line too: in the message, on the
extension's row in Manage Extensions (click it to open the code at that line) and in the code. `console.log` (or
`vf.log`) prints to the **Log** under the code and in Manage Extensions, with the line it came from. **Save and run**
(Ctrl+S) loads the new code at once and says which commands it added. Every syntax mistake is listed (with how many there
are), not only the first; the messages can be selected, and **Copy** / **Copy all** copy them as text. VectorForge has no AI
of its own: **Copy prompt for AI** copies a prompt with the code and its problems for your assistant (it says when it's
copied), and **Paste AI answer** puts the code from the assistant's answer in place (Ctrl+Z takes it back). Ctrl+F finds (match case, whole word, regular expressions), Ctrl+H replaces, Ctrl+G goes to a line.

Built-in ones written with this same API (editable copies under Add example): *Hue Changer*, *Sticker Outline*, *Long
Shadow / Extrude* and **Color Palette from Art** (Extensions › Color): the colors of the selection, near-same ones merged,
sorted by hue, lightness or use, as a row of labeled chips under the art and / or added to Swatches (as global colors if
you like). Also *Object Wrapper & Whiten*, a port of that Inkscape extension.

### Edit Colors

* **Edit › Edit Colors › Recolor Artwork…** (Illustrator's, as a hue changer): drag **Hue**, **Saturation** and **Lightness** to shift every color of the selection at once (fills, strokes, gradient stops), or **Colorize** to one hue; each original color is listed with its result and can be set on its own. Shown live; Apply or Cancel.

### Extensions (Inkscape's menu)

* **Offsets › Dynamic Offset** (`Ctrl+J`) and **Linked Offset** (`Ctrl+Alt+J`): a live offset with a diamond handle on the canvas; the linked one follows its source.
* **Trace Bitmap…** (`Alt+Shift+B`, Inkscape's with VectorCraft's Image Trace extras): it traces the **current selection
  and follows it** while open: every selected image, and any other art as the picture it draws (‹ › previews each;
  Apply traces them all in one undo step). **Presets** (Black and White Logo, Sketched Art, Silhouettes, Line Art,
  Technical Drawing, Outline, Edges, 3 / 6 / 16 Colors, Low / High Fidelity Photo, Shades of Gray, Brightness Steps,
  Pixel Art, Transparent Icon, Logo). **Single scan**: **Alpha channel** (icons on transparency, white ones too;
  a picture with transparency opens on it), Brightness cutoff (transparent pixels count as white, never black), Edge
  detection, Color quantization; **Multiple scans**: Colors, Brightness steps and Grays (stacked so neighbouring
  colors share their edges with no gaps, or cut out side by side). Each shape is filled with the **color sampled
  from the picture** (white artwork comes out #ffffff). The Rust tracer places outlines between pixels using the
  anti-aliasing, keeps sharp corners, uses lines for straight edges and fits few smooth cubic Béziers elsewhere
  (tens of nodes for a simple icon). **Corner threshold**, **Curve smoothness** and **Speckle filter** tune it.
  **Center lines** (thin lines become stroked open paths as wide as the lines, wider
  areas filled outlines); **Pixel art** (every pixel corner kept, or rounded with Curves). Clean-up: Invert, Blur
  first, Speckles, Smooth corners, Optimize, **Snap curves to lines**, Detail (the traced resolution). **Remove
  background**: the lightest color or one you pick, everywhere or **only where it reaches the edges**. The preview
  shows the result, the result over the original, or the original; live or with Update. *Replace the original*
  deletes what was traced. The Preset box names the preset the settings match (Custom once one is changed); the options are built once and
  only shown, hidden and refreshed as the preset or mode changes, so the box in use keeps its focus.
* **Generate from Path › Fill Between Paths**.
* **3D › Import 3D Model…**: open an **OBJ, FBX, glTF or GLB** model (Open model…, or drop it — with its textures or
  `.mtl` alongside — on the canvas or the window), turn it and light it, then place it with one click. The strip on top
  has **Yaw, Pitch, Roll, FOV, Scale** and Perspective / Orthographic; drag the view to turn the model (Shift: roll),
  **Alt+drag to move the light**, wheel to zoom, double-click to reset. *Light*: the sun's direction, strength and color,
  a fill light, **soft shadows** and a shadow-catching ground (softness, opacity). *Look*: the model's own materials,
  clay (one color) or toon (2–8 flat tones), flat shading. **Place as picture** renders it (Low / Medium / High: 1024,
  2048, 4096 px, with or without the ground shadow), cropped to what's drawn. **Place as vector** (Inkscape's 3D
  Polyhedron, grown up): **shaded polygons** (lit like the view; faces in one plane merged into one shape; optional
  flat tones), shaded polygons **with edges**, a **hidden-line** drawing, an **X-ray wireframe**, a **silhouette**, or a
  **trace of the render** (keeps the soft shading and the ground shadow). *Size on the page* sets the longer side.
  The scene uses three.js and the same loaders as SurfacePaint; it loads only when the window opens.
  The little bar in the view's corner switches on **handles on the model**: turn (rings, around the model's own
  axes), move (arrows) or scale it right in the view; the house button puts it back in the middle. The **View
  Selector** in the other corner (SurfacePaint's axis gizmo) shows the model's X, Y and Z: click a ball to look along
  that axis (again: from the other side), drag it to turn, double-click its middle for the starting view.
  A model too big to turn into shapes face by face offers **Trace the render** right away; the **▾** beside *Place
  as vector* picks any of the vector styles and places it in one go.
  Closing the window **keeps the model** for the rest of the session: open Import 3D Model again and it is still there (only restarting the app clears it).
* **Text › Lorem Ipsum…**: placeholder words, sentences or paragraphs — the classic text, Cicero's original passage, or
  short / long words; start with "Lorem ipsum dolor sit amet…", words per sentence, sentences per paragraph, case, no
  periods (for labels), and a *Variation* number (the same number, the same text; Shuffle for another). It goes into
  the selected text objects (each gets its own variation), a new text box in the middle of the view, or the clipboard.
  Live on the canvas while the settings change.
* **Color › CMYK Checker…** (Acrobat's Output Preview): a dockable panel that reads the **cyan, magenta, yellow and
  black ink** of whatever is under the pointer, plus the **total ink** (red past the press's limit) and a note for
  rich black or black-only. The page is read as drawn (opacity, blends, effects, over the page color) and converted
  through the **profile you pick**: Coated FOGRA39 (the default), seven more FOGRA papers (coated, uncoated, magazine), GRACoL and
  two SWOPs for the US, and newsprint (IFRA26, SNAP); each with its own ink limit (relative colorimetric, with black point compensation, Adobe's
  default) — sampled with Little CMS into a grid and blended tetrahedrally, within about 0.1 % ink of the color
  engine on average. Optional readout next to the pointer, one decimal, or the plain device formula for comparison.
  (`scripts/build_cmyk_luts.py` makes the grids again.) A home inkjet like an HP DeskJet takes RGB and separates the inks itself: pick
  *Home printer / no profile*, keep the art in RGB, and read the numbers as estimates.
* **Roblox › Radial Menu…** (the Radial Menu Generator; also *Object › Radial Array / Menu…* with nothing selected — with a selection that makes a radial array of it): a **live** radial menu, rebuilt from its recipe whenever a setting changes, with a live result while the window is open (*Make* keeps it as one undo step). *Ring*: slices (all the same width), start angle and sweep, inner and outer radius, gap, **corners** — outer and inner, the same on every slice (link them to change both; they are live corners, so they stay editable after Expand), fill and stroke. *Contents*: an **icon**, a **label** and a **keybind badge** in each slice, each optional and all on by default; **Upright** by default, or *Follow slice* / *Readable* (turned with the slice, never upside down); where they sit between the edges; per-slice icons (pick a slice, pick its icon), labels and badge texts (a line each). *Sub rings*: up to three, **inside or outside**, each with its **own count** and angles, **aligned** to the main slices, or a **fly-out** under one main slice; thickness and distance. *Roblox*: **Isolate slice** leaves only the first slice in a square the size of the whole menu with its center in the middle (export it as is — it is never trimmed): in Roblox copy the ImageLabel and set `Rotation = 360 / count × i`. **Sub rings** can hold icons and labels too (sized to fit the ring, per slice), and a **highlighted slice** (own fill and stroke, moved out a few px) makes hover / selected mockups. Selecting the menu (or anything in it) shows **Radial menu** in Properties: *Isolate slice*, **Edit…** (the same window, live), *Select menu* and **Expand** (keep the pieces as plain paths, text and groups).
* **Color › Hue Changer…**: changes the hue, saturation and brightness of every color in the selection, **each color on its own**, so the shading stays: a darker red piece becomes a darker green one. *Adjust*: **Shift** (hue wheel ±180°, saturation and brightness as relative steps), **Set hue** (one hue, each color keeping its shading) or **Match a color** (click one of the art's colors and pick what it becomes; the others move by the same amounts), plus **Contrast** and **Vibrance**. *Range* (Photoshop's Hue/Saturation): all colors, **reds / yellows / greens / cyans / blues / magentas**, a custom hue range or the colors you picked, with a soft edge, and a **brightness range** (only the shadows, midtones or highlights). *Colors*: leave a color out, or give it a color of its own. *Spread*: the same change for every object, **each object a step further** (a rainbow across the selection), or **variations** — copies beside the original, each turned another step (rarities, team colors). Set hue also **tints grays** (a clay render, a sketch), keeping their lightness. It is a **live effect**: the settings and original colors are kept on the artwork, so running Hue Changer on it again edits the same effect from the original colors (or turns it off with *Effect on*). A **hue map** shows where every hue goes, with before / after swatches; fills and/or strokes; live. It is written with the public extension API ([docs/examples/hue-changer.vfext.js](docs/examples/hue-changer.vfext.js)), so an assistant given the AI prompt can build the same thing; *Add example* installs an editable copy.
* **Stylize › Sticker Outline…**: up to three stacked outlines (white 8 px and black 4 px by default) and a soft **drop shadow** around the selection — one sticker for all of it or one per object — each a single rounded shape behind the artwork (strokes and text count), grouped with it. For Roblox-style badges and sticker icons.
* **Stylize › Long Shadow / Extrude…**: a flat **long shadow** (angle, length, color, fading out along its length) or an **extrusion** (depth; sides in a darker version of the artwork's color, or your own, with an optional edge line): the artwork slid along the angle, everything it covers made one shape behind it.
* **Roblox › Icon Boxes…** (Roblox icon prep; also does what the Inkscape *Object Wrapper & Whiten* extension does): groups each selected object (or the whole selection as one) with a **Size Box** behind it. **Fit each box to its object** (on by default) makes every box the object's current size plus the **padding** (0 by default) on every side, the artwork untouched; turned off, every box gets one **W × H** and the artwork is centered on it (and scaled to fit if you tick that). The artwork can keep its colors, go **white where it has only a fill or only a stroke** (the Inkscape rule: both or neither are left alone), go **all white** (pictures too, to tint in Roblox with ImageColor3) or **grayscale**. The box is **red (FF0000) at 0 % opacity** by default (an invisible size box), with its color, opacity and corner radius yours. Several icons are laid out on a grid (**4 across**, Gap), or stay where they are. Live preview; *Apply + Sprite Sheet…* goes straight on to packing them.
* **Roblox › Sprite Sheet…**: packs the selected objects (or every top-level object) into one PNG atlas (Rust skyline packing, tallest first) with padding, scale and a maximum size, and writes a Lua module of each sprite's `ImageRectOffset` / `ImageRectSize` beside it.

### Pathfinder and boolean operations

Path operations **keep the shapes' own curves**: Union, Difference, Intersection, Exclusion, Division, the
Pathfinders, Split Path, the knife / eraser and the Shape Builder trace every edge of the result back to the curve it
came from and keep that exact Bézier, cut only where the shapes cross (found on the real curves). Nothing is re-fitted,
so small shapes no longer puff up or lose their corners. Edges with no source curve (a knife stroke, an outline band)
are fitted smoothly.

*Shape modes* (Unite, Minus Front, Intersect, Exclude) stay **live** (children remain editable in Layers) until you
**Expand** them. *Pathfinders* (**Divide, Trim, Merge, Crop, Outline, Minus Back**) work like Illustrator's, alongside
Inkscape's whole Path menu: **Division**, **Cut Path** (the top path cuts the outlines below into open pieces), **Combine/Break Apart**,
**Split Path** (separate parts keep their holes), **Fracture** (every overlap becomes a piece), **Flatten** (hidden parts removed),
**Stroke to Path**, **Inset/Outset/Offset**, **Simplify** and **Reverse**. Results are fitted
back to smooth Béziers with sharp corners kept. The Inkscape ones are also buttons in the **Pathfinder** panel
(*Inkscape* section) and in Properties (*Shape modes* with two or more objects, *Path operations* — Break Apart,
Split Path, Stroke to Path — with one).

**Stroke to Path** makes every stroke a shape **exactly as it is drawn**: the main stroke and the extra ones, each
with its own width, display (inside / outside), caps, corners, dashes and variable width, on the outline its own
effects make (Offset Path, Transform, Roughen, Warp…); blur and shadow stay on as effects, and fills whose effects
change their outline are baked too. So a stroke offset inwards can be made a path and cut out of the object under it.
The converted path looks **identical** to the stroke at any size: its edge runs half the width from the shape's own
curves (precision follows the stroke width), with a few smooth nodes, and markers come along.

Objects made by extensions and generators (extension dialogs, Sticker Outline, the 3D importer, Trace Bitmap, Icon
Boxes, Stroke to Path and Shape Builder groups) get their **rotation center in their middle**.

### Artboards

The page is artboard 1; the **Artboard tool** (`Shift+O`, Illustrator's) adds more anywhere beside it. Drag on empty
canvas for a new one, click one to pick it (or its name above it), drag it to move it **with its artwork** (Alt+drag
moves a copy), drag its handles to resize it (Shift keeps proportions, Ctrl from the center). Delete removes the picked
artboard, Ctrl+D duplicates it with its artwork. The tool controls bar has a picker, the name, X / Y / W / H, New,
Duplicate, Delete, Fit and *Move artwork*. Artboards are snap targets (edges, corners, edge midpoints, centers, labelled
on the canvas), the status bar shows the artboard you're looking at, and **Export** has an *Artboard* area and a
*Batch › Artboards* list; previews keep each artboard's proportions.

Delete can remove every artboard: the page then goes away until you drag a new one on the canvas, and exports use what is drawn. Closing a document asks *Save* / *Save changes and exit* (closes, Recent keeps your latest changes, the file isn't written) / *Close without saving* (Recent goes back to the version you opened or saved) / *Cancel*. The grid has a *Stacking* setting (under the objects by default, or over them) in the document's grid settings and in Preferences, and grid changes are not undo steps. Recent and the New File window can *Move the file to the Recycle Bin…* for a project that is a file.

### Effects

**Extensions › Pixelate › Color Halftone…** (Illustrator's *Effect › Pixelate › Color Halftone*) opens the **Halftone
panel** (dockable like the others): the object is drawn as dots, one screen per ink, each turned to its own angle and
each dot as large as its ink is strong underneath. **Mono** (black dots, the default), CMYK (printed, with medium black
generation; 108°, 162°, 90°, 45°) or RGB (light); round, square or line dots; the largest dot in px (scales with the
object); **Paper** on or off (off: only the dots, on transparency). **Only the color sets the dots**: a half-transparent
part keeps the whole effect, and the dots are clipped to the object's shape with a hard edge. **Live preview** (on by
default, like Inkscape's) shows every change on the selection at once; off, change the settings and press **Apply**.
**Remove** takes the effect off.

The panel has grown into a small halftone studio. **Looks** (Newspaper, Comic / pop art, Four-color print, Risograph,
Screen print lines, Mezzotint, Engraving crosses, LED screen) set everything at once. *Inks*: Mono with **any ink and
paper color**, **Color dots** (pop art: each dot the color under it), CMYK or RGB. *Dots*: **round, square, diamond,
ellipse (aspect), line, cross, triangle, hexagon, ring or star**, the largest radius, **spacing**, and a rotation on top
of the screen angle. *Tone*: brightness, contrast, gamma, **dot gain**, **smallest dot** (clean highlights), invert.
*Screen*: a grid (AM) or **stochastic** (FM, scattered same-size dots), **jitter** (seeded, so it stays put), the
per-ink angles. **Expand to paths** turns the dots into real vector shapes — one compound path per ink (or per color),
the paper as a shape under them, all clipped by the object's outline — with the original hidden underneath.

**Stroke to Path** works the way Inkscape's does (`Inkscape::outline` in its source, rebuilt from how it behaves): the
dash pattern is applied first, the outline is made in the object's own coordinates with the stroke's **joins** (miter,
falling back to bevel past the miter limit; round; bevel) and **caps** (butt, round, square), overlaps are cleaned up
with a non-zero union, and inside / outside strokes are cut to the fill. A filled object becomes a group of **Fill** and
**Stroke**, a stroke-only one becomes a single path. Path operations (Union, Difference, Intersection, Exclusion, Division,
the Pathfinders) **don't take groups**: with a group, text or an open line without a fill in the selection they stop and say
why, so nothing disappears.

Other canvas behavior from Inkscape: an object is grabbed only by what is drawn (its fill, or near its stroke), not by the
empty inside of its box; the Node tool bends a segment wherever you drag a path's outline, even a path that isn't
selected yet; Shift+drag a Bézier handle keeps both handles pointing where they point and lengthens or shortens them
together; dragged nodes line up with other nodes on the same x or y (the edited path's own nodes too); guides snap to
nodes and light up (drawn inverted) under the pointer, and **Delete** (or Backspace) with the pointer over a guide, or right after clicking one, removes it (right-click still has its menu); the Pen's first node lights up and the pointer snaps to it when
a click would close the path, and the Pencil's start lights up when letting go would close the shape. The canvas has **scroll bars** (drag, click the track, or wheel over them). Handles and nodes are drawn the way
Preferences › Editing › *Handles & nodes* says: per kind (scale, rotate & skew, rotation center, diamonds, corner widgets,
nodes) a size, a paint (default, inverted in color, inverted black & white, black, white), an outline with its thickness and a
drop shadow. The pixel grid
shows from 4000 % (Preferences › Editing changes the zoom or turns it off). With the pointer over **Layers**, F2 or Enter
renames, ↑ / ↓ move the selection, Page Up / Down raise or lower, H hides and L locks the row under the pointer, Delete
deletes. **A locked layer can't be touched at all**: its objects can't be selected, edited, moved out or erased, nothing
can be dragged or moved into it, and the drawing tools refuse to draw while it is the active layer (the pointer shows
a no-entry cursor and a notice says to unlock it or pick another layer; the Type tool still edits text in other layers).
Anything added another way while it is active (a paste, an import, a placed symbol or Library item) goes into the
topmost unlocked layer instead, with a notice (a new layer when every layer is locked). **Libraries** keep **colors**, **text styles** and **styles** too (the buttons under the panel save them from the selection; click one to apply it).

### Panels

**Every window is a panel.** Preferences, Export, New Document, Recolor, Icon Boxes, Trace Bitmap, Arrange, the Corners
window, extension dialogs, even small questions: each opens floating with the panel header (title, ☰ menu, ×), sized
to what it holds, and docks, groups, folds and resizes like any other panel. Nothing darkens the app and nothing closes
because you clicked elsewhere: × closes a window (or its own Cancel / OK, or Esc while it has the focus). Windows with a
**live preview** (Recolor, Icon Boxes, Arrange, Corners, extension dialogs) take the preview off while you work
anywhere else in the app (a click or a shortcut) and put it back when you return to the window, so an unfinished
preview never ends up inside another edit. Window panels aren't saved in workspaces.

* **Properties** shows only what applies to the selection. With several objects selected, it shows their shared settings and edits apply to all of them. **Transform** (Illustrator's): a 3 × 3 **reference point**, X / Y (where that point is), W / H with a proportion link, rotation (with preset angles under ▾) and the flips; resizing and rotating keep the reference point in place, and for one object the point sits on the object's own (turned) frame. Then the shape's own settings (polygon/star, ellipse arc, character, compound shape, clip group, offset, radial array, image) and **Appearance**: Fill, Stroke, **Opacity** and, for rectangles, **Corner radius** (one box for all corners, the four corners beside it, corner styles). Opacity belongs to what is selected: a selected **group fades as a whole**, so its objects and their strokes never show through each other (a single object's stroke doesn't show over its own fill either). With nothing selected it shows the document and the style for new objects. Align and export are not here: they are the Align and Distribute panel and File › Export (Ctrl+Shift+E).
* **Libraries** (Illustrator's Libraries / VectorCraft's presets): objects, colors, text styles and styles you keep and reuse **in any project**, kept in the app's own storage outside any document.
  * **Adding**: the buttons under the panel save the selection as a **graphic** (**+**), its **style** (paint button), its fill **color** (color button; Shift or no fill: its stroke color) or the selected text's **text style** (font, size, weight, italic, line height, letter spacing, alignment and color; **T** button). Right-click an object › **Save to Library**, **drag objects from the canvas onto the panel**, or **drop SVG and picture files** on it (from your file manager, or the import button) to add graphics.
  * **Using**: drag a graphic onto the canvas to place it under the pointer, or double-click it to place it in the middle of the view. Click a color to fill the selection (Shift+click: its stroke), a text style to apply it to the selected text, a style to apply it; with nothing selected they set the colors / text settings for new objects.
  * **Linked copies**: a placed graphic is a plain copy; hold **Alt** while dropping it (or right-click › **Place linked copy**) for a **linked copy** (a group with a link icon in the Layers panel) that you can move, turn and resize. Right-click an item › **Update from selection** (or select a copy and press **Update item** in Properties' *Library link* section after editing it) saves the new objects into the item and **refreshes every linked copy**, keeping each copy's position, turn and size; copies in documents that were closed or in another tab follow when those come to the front. *Library link* also has **Reset** (back to the item, dropping edits), **Unlink** (a plain group) and **Show in Library**. A badge on each graphic counts its linked copies in the document in front; right-click › *Select placed copies*. SVG files keep the link. Clones inside an item stay clones when it is placed (their originals come along, hidden, when they weren't part of it).
  * **Organizing**: **groups** inside a library (the **⋯** menu › *New group…*, or right-click an item › *Move to group*), folded and unfolded by their heading; right-click a heading to rename or remove it (its items stay). **Drag items** onto another item to reorder them, onto a group heading to move them in, or onto the *Graphics* heading to take them out. Each section (Colors, Text styles, Styles, Graphics) folds too. The **Size** slider sets the thumbnail size; thumbnails or a list with sizes; search (names and groups).
  * **Libraries**: several (the dropdown; *New library…*, right-click it or use **⋯** to rename or delete). **⋯ › Export library (.vflib)…** saves a whole library as one file to move it to another computer or share it; **Import library or files…** (or dropping a .vflib on the panel) adds it as a new library, with its groups, and linked copies placed from it on another computer follow it here too.
* **Fill & Stroke** is one panel with folding sections: Color, Swatches, Gradient, Stroke and Transparency.
* **Color** is the color selector in place (Color, Gradient, Pattern, Image and None for the active fill or stroke; see *Components*). CMYK values are kept exactly and written to SVG as `icc-color(cmyk, …)`; imported CMYK colors come back as CMYK.
* **Swatches** (panel, remade) start with **50 colors** ordered like a gradient (grays from Full White to Pure Black, then the hue wheel) and **10 gradients** (including Rainbow and two radial ones), in two sections with a search box, pin markers and a pin counter. Click applies to the active property, Shift+click to the other; right-click: apply to fill/stroke, pin, rename, delete. **Right-click an object › Make a swatch › Fill / Stroke / Gradient** saves that paint as a swatch and pins it. Swatches are saved in the document; the pins in your preferences.
* **Global Colors** (Window › Global Colors; Illustrator's global swatches as a palette of their own): colors that stay linked. **New** makes one from the active fill or stroke (objects already in that color follow it at once); click a row to give the selection that color (Shift+click: the other of fill / stroke); **edit its color box and every fill, stroke and gradient stop linked to it changes, live**, as one undo step. Each row shows how many objects use it. With a linked object selected, a **Tint** slider (100 % = the color, toward white below) and **Unlink**. Right-click a row: select the objects using it, link objects already in that exact color, rename, duplicate, make it an ordinary swatch, delete (objects keep the color). In Swatches, right-click any color › **Make global**; global swatches have Illustrator's white corner, and applying one (also from the swatch bar) links. A paint given another color some other way (color picker, eyedropper) stops following.
* **Gradient** is the color selector's gradient part in place: type, rotation, invert, presets, the stop bar and the list of stops.
* **Stroke** has weight, caps, joins, miter limit, dashed lines with three dash/gap pairs, and Stroke to Path.
* **Transparency** has blend mode, opacity and blur, with separate X / Y blur (linked by default) for directional blur.
* **Transform** (its own panel, Window › Transform) is the same Transform block as Properties, plus shear and uniform scale by an amount around the reference point.
* **Align and Distribute** (Inkscape's; its own panel, with a dropdown for **Align**, **Grid** and **Circular**). **Grid** and **Circular** arrange the selection in rows and columns or on a circle (the same settings as Object › Arrange…, applied with the Arrange button). **Align**: relative to the last or first selected, the biggest or smallest object, the page, the drawing or the selection area, optionally moving the selection as a group; align edges and centers, plus edge-to-edge (objects just outside the anchor); distribute left / center / right / top / center / bottom and equal gaps, make gaps a set size, remove overlaps, exchange positions and randomize. The menu's Object › Align commands and any task-bar align buttons use the same settings.
* **Pathfinder** is described above.
* **Layers** (Inkscape × Illustrator): layers live at the top level only (no sublayers; nested layers from older files open as groups). A layer row has its expand arrow on the far left, then the layer icon (in the layer's color) and the name; objects show a **thumbnail on the same background as the canvas page** (it follows the document background). Right-click a row › **Go to** moves the view straight to that layer, group or object (it zooms out only if it doesn't fit; the canvas menu has it too). Every row ends with **blending & opacity** (one menu), **lock** and **visibility**, then a tall **tag bar** in the color of the layer it belongs to. Only layers have a tag color, picked in the **color selector** (click the bar, or right-click › Tag Color…). Locking a layer locks everything in it: nothing inside can be selected, edited or toggled. **Double-click** a row, or press **F2** with the pointer over the panel, to rename. **Layers are optional**: the panel can hold none, and objects then sit at the top level. The **Delete** key deletes the layers picked in the panel (like objects on the canvas); dragging far below the last layer still drops under it. The footer shows the layer count and **New Layer** / **Delete Layer**; **drag layers or objects onto those buttons** to duplicate or delete them (Photoshop), and both are in the right-click menu. Drag rows to reorder layers or to move objects between layers and groups; Ctrl/Shift+click picks several layers. **Clip groups** and **masks** (Object › Clip / Mask) show here too. Thumbnail size, object and layer row heights and the tag bar width are in **Preferences › Interface › Layers panel**, each a slider with a reset button (and *Reset all*).

### Components

Every input in the app is one of these (in `src/ui/components/`, each a class with `el` and `sync()`), so a box can be
swapped for another kind without rewriting the panel around it:

* **NumberBox** (`numbox.ts`): described under *Workspace › Number boxes*. Options: label or icon, unit, min/max/step,
  presets under ▾, the object property it shows (`prop`, for Ctrl+V), how dragging snaps (the canvas rotation's 15°),
  and `reset` (its default: the reset arrow at the far right). Bare `<input type=number>` elements made anywhere get
  the same behavior.
* **Dropdown** (`dropdown.ts`): **type in the box** to filter the list live; the top match is filled in with the rest
  selected, so the next key simply replaces it; Enter or leaving the box takes it, Esc goes back. The ▾ opens the
  whole list; ↑/↓ step through the options even with the list closed. Every `<select>` in the app becomes one by
  itself (the select stays hidden as the source of truth, so code reading `select.value` keeps working).
* **DropButton** (`dropbutton.ts`): a compact button showing the current choice (icon or color preview, name, ▾) that
  opens the same list to pick another, for short lists nobody types into (the status bar's canvas background).
* **Slider** (`slider.ts`, SurfacePaint's): the name and a number box on top, a thin line with a ring knob below.
  Press the line to jump there and drag on; drag the name to scrub; double-click the name to type; right-click (or the
  reset arrow that appears) goes back to the default. Typing past the end moves the end there for the session.
* **ColorInput** (`colorinput.ts`): *swatch › color › | › opacity %*. The swatch opens the color selector; a solid
  color shows as its **hex without “#”** (`FF8800`) and can be typed straight into the box in any format. Gradients,
  patterns and images show their name.
* **Color selector** (`colorselector/`, in a pop-up from any color box, or in place in the Color and Gradient panels):
  * **Color**: saturation × brightness square, hue and opacity bars, the **eyedropper** (the shared screen picker:
    anywhere on any monitor, other apps too; see *Screen picker* below), the
    color in the chosen **format — HSV (default), HEX, RGB, CMYK or HSL** (one setting for every color box in the
    app; any format can be typed anywhere), and a row of colors: *On this page*, *Swatches* or *Recent*.
  * **None** sits first, right beside Color.
  * **Gradient**: every kind (see *Gradient tool*) with its own settings under the type (point kinds list their
    color points with their reach instead of stops; stacked has a layer row), **rotation** (a number box: Ctrl+V a copied object's rotation works here too),
    **invert**, SurfacePaint's tools — **Pick** (a gradient off the screen: drag a line over any colors, on any monitor
    and in other apps, or click points along a path and double-click / Enter; it becomes at most the number of stops
    beside it, placed where the colors change most), **Even** (stops spaced out evenly), **Desaturate**, **Invert
    colors** and **Simplify** (drops stops the gradient can do without) —, **presets** (built-in, + saves yours,
    right-click removes), the stop bar (click to add, drag to move,
    drag down to remove; stops at the same spot make a hard edge that stays smooth when zoomed in, even turned) and the **list of stops** (location, color box, remove; it scrolls when long). While the
    pop-up edits an object's gradient, its **handles show on the canvas** (line, end points and the stops as squares
    beside it); the selected stop is shared between the canvas and the list.
  * **Pattern**: a preview of the object, 12 **presets** (in two colors you can change, background optional), or
    **Custom Pattern…**, a window that builds the tile from objects: drag them in from the canvas or the Libraries
    panel, or pick them (**Pick on Canvas**, **From Library**); lay them out in a row or a column with a gap, preview,
    then **Apply Pattern**. Copies are kept, so changing or deleting the originals changes nothing, and the selection
    is never used (the object being filled can't become its own pattern). Tile type (grid, brick rows, shifted columns), scale, spacing X / Y and
    where the tiles start (3 × 3 alignment), and rotation. **Edit on canvas** (Inkscape's pattern handles) outlines the first tile and
    the cells around it on the object, with handles that follow the pointer in any direction: the four-arrow square (or inside
    the tile) moves the tiles, the corner square sizes them (width and height at once; Ctrl keeps proportions), the circle turns
    them around the first tile's corner (Ctrl: 15°) and the diamond sets the spacing across and down. Alt+click a handle resets
    it, Esc / Enter or **Done editing** goes back to the tool you had. Each drag is one undo step.
  * **Image**: **Browse**, **drag & drop** onto the pop-up, or **paste** (Ctrl+V or the paste button). **Fill / Fit /
    Crop / Tile** (Tile has a size), **crop right in the pop-up** with Photoshop-style handles (8 handles, drag inside
    to move, Shift keeps the shape, rule-of-thirds while dragging, double-click for the whole picture), and
    adjustments: exposure, contrast, highlights, shadows, saturation, temperature, tint, hue shift, grayscale, sepia,
    invert, posterize, pixelate, blur and vignette, in a **scrolling frame** like the gradient's stops (the reset arrow
    is on its heading). The picture is kept in the document like placed images.
  * The pop-up always opens **right beside the button that opened it** (to its left when the button is on the
    right half of the window, to its right otherwise; lined up with its top, or its bottom when there's no room).
    Drag its title to move it out of the way (not remembered). Stop colors open a second pop-up next to the first.
    Esc or × closes it, and so does a click anywhere else — on the canvas too, unless it lands on an object or on a
    handle of the tool (so gradient handles stay usable). The **pin** beside × keeps it open through every canvas
    click. Its width, the stop list's height and the crop area's
    height are in **Preferences › Interface › Color selector**.
* Pattern and image fills render on the canvas, in PNG export and in **SVG export** (as `<pattern>`s; images with
  their adjustments applied). Each kind of fill also has its own opacity.

### Screen picker and the desktop app

* **One screen picker** (`components/screenpicker.ts`) for every eyedropper: the color selectors, the gradient editor's
  **Pick** and the Eyedropper tool. In **VectorForge.exe** (`desktop/shell/src/picker.rs`) every
  monitor is captured, then covered with that still picture, so a color can come from anywhere (other apps, other
  monitors, the desktop, any DPI) and **nothing underneath sees a hover or a click**. A magnifier with the pixel's hex
  follows the pointer; arrow keys move one pixel, Enter or a click picks, Esc / right-click cancels. Gradients: drag a
  line, or click points along a path and double-click / Enter (Backspace removes the last point). In a Chromium
  browser the browser's EyeDropper does the same (gradients: one color at a time, Esc ends).
* **Opening SVG files from Windows**: the exe opens the files it is started with (Explorer's *Open with*, a
  double-click). **File › Open SVG Files with VectorForge…** (also asked once on the first start) registers
  VectorForge for `.svg`, `.svgz` and `.vforge` (per user, no admin) and opens Windows' *Default apps* page on
  VectorForge, where you confirm it as the default for `.svg` (Windows lets only you do that). A file double-clicked
  while VectorForge is open goes to the running app (a new tab) instead of starting a second copy.
* File types set up by a version before Tauri, or while the exe was in another folder, are pointed at this exe when it starts.

### Snapping

**Drawing tools snap before you press** (Inkscape): with the Pen, Curvature, Rectangle, Ellipse, Polygon, Star, Line,
Arc, Spiral, Shapes or Type tool simply open, the snap marker follows the pointer and shows where a click would land, so
a shape can start exactly on a node, a path, a center or the artboard.

The magnet at the right end of the tool controls bar turns snapping on or off (`%`); the large ▸ beside it opens the options.
Snapping works **object to object, like Inkscape's**: the nodes and box points of what you move (or the node you drag, or the
point you draw) snap onto other objects' **cusp nodes**, **smooth nodes**, **line midpoints**, **paths** (anywhere along an
outline), **path intersections**, **bounding box corners**, **edge midpoints**, **object centers** and **shape & rotation centers**
(the true center of ellipses, stars, polygons, spirals, rings and gears, and each object's ◎), and the artboard's corners
and center; each kind can be turned off. The closest pair wins, and a marker with a label (*Cusp node to path*, *Bounding box
corner to line midpoint*…) shows what snapped to what. Then come **Alignment guides** (edges and centers of other objects),
**Spacing guides** (snaps to the middle between two neighbors and labels the gaps), **Ruler guides**, **Artboard**, **Grid**
(with its size; the grid shows while it's on), **Pixel** (whole pixels when nothing else snaps) and the snap distance. Hold Alt while dragging to ignore it.

**Grids** (View › Grid, Document Setup, Properties with nothing selected): 18 kinds: square, rectangular, uneven, nested, diagonal, four
isometric ones, dimetric, trimetric, slanted, free angles, triangles, hexagons, polar, spiral, thirds and golden ratio. Each document keeps its own:
spacing, subdivisions, origin, the color, opacity and thickness of minor and major lines. A grid stays readable at any zoom (it drops or
adds lines as you go), and shapes, nodes and **guides snap to it** while it shows, from further away than before. The **Paint Bucket** fills
grid cells: click one, or drag across several to join them into one shape (*Fill* in its bar: Automatic, Objects, Grid cells).
**Preferences › Canvas** sets the grid and checkerboard of new documents.

**Checkerboard**: colors and square size of the page's, and of the canvas around it, per document (Document Setup, or Properties with nothing selected).

**Handles & dragged points** (VectorCraft's Smart Guides, in the same options): every on-canvas handle snaps like a node:
the Gradient tool's ends, stops and line, mesh points, Bézier handles, envelope points, measurement ends, and the points the
drawing tools place. A dragged point first lands on the handle's own neighbors (the gradient's object center and box
midpoints, the other mesh or envelope points), then on nodes, crossings and box points, then:

* **Construction guides**: rays at a fixed angle step (5° to 90°, 15° by default) through the point the drag leaves from (a
  gradient's other end, a Bézier handle's node, a measurement's start, the Pen's last node, a rectangle's first corner). The
  point slides along a ray to where it meets an object's edge, center or a ruler guide, or where two rays cross; the ray is
  drawn dashed.
* **Perpendicular & tangent**: a segment from its start lands square onto a path, or just grazing a curve.
* **Gradient stops** snap along the line to the other stops, 0 / 25 / 50 / 75 / 100 % and halfway between two stops.
* **Measurements**: the ends, middles and lines of kept measurements are targets.
* **Handles** turns handle snapping off as a whole (drawing still snaps). Alt (Ctrl on envelope points, where Alt moves a
  corner alone) ignores snapping for one drag.

### Measure (M)

Drag between two points: length, angle (counter-clockwise from the x axis) and Δx / Δy in the **document's unit**, the
angle as an arc, and, like Inkscape, a dot where the line crosses an outline with the **length of every piece** between
crossings. Both ends snap (the end with construction guides through the start); Shift keeps 15° steps, Alt skips snapping,
Esc during a drag brings back the measurement before. Hover a path to **inspect** it (VectorCraft's Measure & Inspect):
open or closed, node count, path length, the length of the segment under the pointer (lit up) and the area it encloses.

**Keep Δx/Δy legs** also keeps the horizontal and vertical legs (three lines: a right triangle) and **As guides** makes kept
measurements **guide lines**: they run on across the canvas (dashed), and every tool snaps anywhere along them and **where
they cross** each other, the ruler guides and the art's outlines (past their ends too), so a shape can be measured and then
traced over with the Pen or Line tools. The guide-line button in the tool controls, each row in Layers and the right-click
menu turn measurements into guide lines and back.

Every finished measurement is **kept as a measurement layer** (tool controls › *Keep*; with Keep off, Enter keeps the one
shown). They are listed in **Layers › Measurements** (length, lock, hide, delete, double-click to rename, right-click for
Zoom to it, Swap ends, guides at its ends, Copy length), drawn over the art and never printed or exported. Drag an end or
the line with the Measure or Selection tool (it snaps; Shift: 15° / straight), Delete removes the picked one, dropping one
on a ruler removes it, and everything else snaps to them. Undo covers all of it.

### Gradient tool (G)

Drag across the selection to set a gradient; drag its ends, its **line (moves the whole gradient)** or its stops. Ends and
the line snap (see above), stops snap along the line; Shift keeps 45°. Delete removes the picked stop, ← / → nudge it 1 %
(Shift: 10 %). The tool controls have Halftone Maker's stop actions: **Add** (in the widest gap), **Remove**, **Move left /
right** (the picked color swaps places with its neighbor), **Reverse**, **Distribute** (even spacing) and **Harmonize** (the
in-between colors blended evenly from the first to the last).

**Gradient kinds.** The control bar's *Type* (and the fill pop-up's) offers **linear, radial, conic, reflected, diamond,
mesh, freeform, aurora, diffusion, repeating, stacked, hard-stop, duotone and grainy**; switching keeps the colors
(stops become color points and back; a new mesh takes the colors under its points). Each has its handles here:
* **Line kinds** (linear, reflected, repeating, hard-stop, duotone, grainy): the line and its stops. Reflected shows the
  mirrored half, repeating the next period, dashed. **Conic** turns around the start (a dashed circle shows its reach);
  **diamond** draws its outline and has a **side handle** for its width.
* **Stacked**: every layer's line shows; the edited one has its stops, the others are dashed — grab one of their ends
  to edit that layer.
* **Freeform, diffusion, aurora**: **color points**. Drag them (they snap to each other and the object's box),
  **double-click inside** to add one in the color already there, **drag the ring** of the picked point for its reach
  (diffusion, aurora), **Delete** removes it, and any swatch, the Color panel or the control bar's color box colors it.
* **Mesh** (Illustrator's mesh gradient, formerly the Mesh tool): drag points, click inside for a new row and column,
  Alt+click or Delete removes a line, rows and columns and the picked points' color in the control bar.

Freeform blends by distance so every point's color is exact on it (*Falloff*), diffusion melts soft glows of each
point's reach, aurora waves glowing curtains over its *Sky* color (*Waves*, *Shuffle*), repeating can *Mirror*,
duotone has *Middle* and *Sharpness*, grainy *Grain*, diamond *Shape*, stacked *Layers* (add, remove, opacity each).
The kinds SVG can't express export as a picture inside a `<pattern>` (tagged `data-vf-gradient`); PDF rasterizes them.

## Roblox & Motion pipeline

* **9-slice**: Extensions › Roblox › *9-Slice…* opens one window: drag the four center limits on the source, see it stretched (drag the corner or the sliders), choose a checkered, plain or colored background, OK. *Copy SliceCenter* gives the Roblox values (stroke padding included).
* **Export…** (`Ctrl+Shift+E`), laid out like Inkscape 1.4's: **Single File** (Document / Page / Selection / Custom area with x0 y0 x1 y1 in any unit, image size in px or DPI, Export Selected Only, background color, live preview, file name with a folder button, format and its settings) and **Batch Export** (Selection or Layers as ticked thumbnails, export rows of suffix / format / settings / DPI with Add Export, prefix, directory, overwrite). Presets (Roblox, Roblox UI 1× 2× 3×, Web, Photo, Print, SVG and your own) are under ⋯. PNG has **alpha edge-bleed** (Pixelfix-style), so Roblox `ImageLabel`s never show dark halos.
* **A focused box owns the wheel**: while a number box, a dropdown's text or any text field is focused, the wheel over
  it (its label, unit and arrow too) steps that box (a dropdown steps its option, or the highlight in its open list)
  and the panel or window around it doesn't scroll. When a step rebuilds the panel, the same field under the pointer
  keeps the focus and the wheel.
* **Number boxes follow a drag live everywhere**: a box shows the value being dragged, wheeled or typed even where the
  setting only takes it at the end, and Export's padding, New Document's sizes, Preferences' numbers, the Sprite
  Sheet's numbers and the stroke dashes now apply while you drag. Dropdowns and boxes stacked in a window keep their
  height when the window is made taller.
* **Export padding**: objects (Selection and Document areas, batch items, File › Export PNG) are cut to what they paint, so
  no empty border comes along; **Padding** X / Y (linked by the lock between them, 0 by default) adds room on purpose.
  Page, Artboard and Custom areas stay exactly their size (plus the padding).
* **Export window, more of Inkscape's**: it follows the canvas selection while open, **Show area on canvas** draws what will
  be written as dashed boxes, batch items with the same name get numbered (*Rectangle*, *Rectangle 2*…) instead of
  overwriting each other, ticking items keeps the list's scroll, and a batch shows its progress with **Cancel**. The single
  file name is remembered per document.
* **Windows resize like Windows windows**: every floating panel and window resizes from any edge or corner (no grip).
* **Where duplicates go** (Preferences › Editing › *Duplicates go*): **To the top** (the default: above everything in
  the same layer or group) or **Right above the selection** (each copy just above its original). Duplicate (Ctrl+D),
  Duplicate and Transform and dropping rows on the Layers panel's New Layer button follow it.
* **Windows remember their size**: a window you resize opens at that size next time (kept by its name, so *Icon Boxes*
  is one window whatever it's showing). Its ≡ menu has **Remember size** (on by default; off: it opens at its own size
  every time) and **Default size** (back to its own size now).
* **Export always asks where**: pressing Export in the Export window (and File › Export PNG) always opens the save or folder
  window, starting in the folder already chosen, so the place can be changed every time.
* **Notifications** (SurfacePaint's, in a card of their own over the canvas's bottom-right corner): a strip down the left
  edge drains with the time left, resting the pointer pauses it (*Paused*), the pin keeps it (*Pinned*, pin again to let it
  go), × closes it, the same message again counts up (×2, ×3) instead of piling up, and at most four show. Exports and saves
  carry **Open folder** (the file shown selected in Explorer, or the folder a batch went to) and **Copy path** in the exe.
  Preferences › Interface › Notifications sets the **shortest and longest time**: every notification's own time (from its
  length, a little longer with buttons or for errors, or what it asks for) is kept between the two. *Try it* shows one.
* **Real files**: Save, Save As, Save a Copy, Open and Export use Windows' own file and folder dialogs in `VectorForge.exe` (in Chromium browsers, the browser's pickers) instead of downloads. Ctrl+S writes back to the file. Preferences › Files sets the **default folder**; recent files show on the Start screen.
* **Default template** (Inkscape 1.4): File › Template › *Save as Default Template* — new empty documents start from it (it's the first choice in New Document).
* **Fonts**: new text is **System UI**, Bold, and System UI heads the font list. The Font field is the same typeable dropdown as every other one (type to filter and autofill, ↑/↓, Enter). Its list shows each installed font in its own face; the box stays in the interface font. Fonts are read from the Windows font folders in the exe (Local Font Access in Chromium); the list's last entry reads them again, and a font the document uses but this computer lacks shows as *missing*.
* **Rich text** (SurfacePaint's text editor): the Character section's box and the box on the canvas (double-click a text, or the Type tool) are one component. Select letters and give them their own **color**, **bold**, *italic* or underline (the B / I / U buttons, `Ctrl+B` / `Ctrl+I` / `Ctrl+U`, the color box beside them); with nothing selected the buttons and the color change the whole text. The text stays plain with the styles kept as character runs (`TextNode.runs`), drawn on the canvas, exported as styled `<tspan>`s and read back on import. Find & Replace keeps runs on their letters. Text along a path draws the text's own style.
* **Text boxes and lines**: click with the Type tool for point text (lines break where you press Enter), or **drag a box** for Inkscape-style flowed text whose lines also **wrap at the box's width** (Character › **Wrap**, 0 = point text; *Text box* / *Point text* switch). New text starts as **Sample Text**, already selected, so typing replaces it. Text is **edited in place**: what you see while typing is the text itself on the canvas (its font, fill, stroke and effects), with only the caret and the selected letters' highlight on top.
* **Fills and Strokes** (Figma's multiple fills and strokes): Appearance has two separate lists, the top row drawn on top and the bottom row the object's main fill / stroke. **+** adds one on top; each row has a drag grip (drag to reorder, onto the bottom row to make it the main one; **Alt+drag drops a copy** there, Alt+click puts one right above; right-click the grip for Duplicate / Remove), its paint (swatch and opacity, with the hex too when the panel is wide enough; any color, gradient, pattern or picture), a stroke's **own width** (the ≡ box), fx, an eye and remove. Six rows show, more scroll. Each stroke row's ▸ has that stroke's display, order, cap, corner and blur (dashes are shared); a stroke keeps its settings when it is reordered, made the main one or duplicated. SVG export writes each extra paint as a fill-only or stroke-only copy inside the object's group.
* **History** (Edit › History, Window › History; SurfacePaint's panel): every undo step of the open document, numbered, the current one highlighted (SurfacePaint's blue; Preferences › Interface › Highlights sets it, and the Alt+wheel pick color) and later ones greyed. Click any step to go back (or forward) to it; right-click for Undo, Redo and **Clear history** (also in the footer; asks first).
* **Large exports**: in `VectorForge.exe` a PNG can be **any size** (JPG up to 65,535 px a side, WebP 16,383: what those formats hold). In a browser, up to 32 768 px a side and 268 megapixels (VectorCraft's limits). Past 8192 × 8192 the picture is drawn in strips and a PNG is compressed strip by strip, so it never needs the whole picture in memory twice; the Export window says the limit under Image Size and warns before you export too large a size.
* Saved size presets have a **⋯ More** menu (also on right-click): Open, Edit… and Delete… (asks first). A picture opened from Home becomes a document of its own size.
* **Tabs load one at a time** (SurfacePaint's way): only the document in front is in memory; the tabs behind it are packed into compact text (history and selection kept, each shared piece once) and shown dimmed, and load again instantly when clicked. Right-click a tab: Load / Reload, Unload from memory, Close, Close Others. Preferences › Files turns it off.
* **Panels** get 30 px of room under their last item only while they scroll. Dragging a panel shows a card that glides after the pointer and says what letting go will do (Group with…, Dock left, Float here…); tab strips with too many tabs scroll sideways (wheel, or while dragging near their ends). Windows such as New Document, Document Setup and questions only float: moved and resized, never docked.
* **Effects on each fill and stroke** (VectorCraft's / Illustrator's Appearance): **fx** on a fill or stroke row adds Offset Path, Transform (move, scale, turn), Roughen, Bend or Gaussian Blur to that paint alone; ▸ shows its effects as sub-rows with their settings, on / off and remove. They move with the paint when it is reordered, and export to SVG and PDF.
* **Each stroke has its own settings**: open a stroke row's ▸ for its **Width**, **Blur**, **Display** (center / inside / outside), **Order** (above or under the fill), **Cap** and **Corner** (with the miter limit), then its effects. The canvas, SVG and PDF export all draw them. With the main stroke folded, Cap and Corner sit right under the Strokes list.
* **Reference point**: clicking one of the 9 dots also moves the **rotation center** there; **Reset** under the grid puts both back in the middle.
* **Mouse wheel over boxes**: a box only takes the wheel while it has the focus (a number box then steps its value, a dropdown its option); otherwise the wheel scrolls the panel as usual.
* **New icon columns**: drag a panel to the window's very left or right edge to start a new dock column folded to icons there (like the panel strip); the columns already there move one place in. Up to three columns a side.
* **Canvas scrollbars** match the app's: a square thumb with ▲ / ▼ (◀ / ▶) arrows that scroll while held; the track pages. Panel tab strips that overflow get **‹ ›** buttons.
* **Node tool**: a box selection also picks the **corner handles** of the corners it covers, so dragging one rounds only those (Preferences › Keyboard, on by default).
* **Export area outline** (the green box): the Export window's *Show area on canvas*, now off by default and drawn only while the Export window is open.
* Strokes **scale live** while resizing when *Scale stroke width* is on, no jump on release.
* **Keyboard** (Preferences › Keyboard): one list of **shortcuts** (commands, tools, tool keys, arrow nudges) and a second list of **modifier keys** (what Ctrl / Alt / Shift do with a click, drag or wheel), both rebindable. Constrain (15° steps, proportions, one axis, squares) is **Ctrl**, from the center is **Shift**, picking inside a group is **Alt**. Skew moves the dragged side by default (or both sides). **Reset changes** asks first, then puts everything back.
* **Colors for new objects**: new shapes take only the current fill and stroke colors, never blur, opacity, width or effects.
* **Rotation center snapping** (Snapping › Rotation center, on by default): the ◎ snaps to the box's corners, edge midpoints and center and to the objects' nodes, and glides along their outlines and the box's edges.
* **Exports**: PNG, JPG, WebP, **BMP**, **TIFF**, **ICO** (16–256 px), **PDF** (one page per artboard; shapes, gradients and text as vector outlines, pictures embedded, what PDF can't draw the same way as a sharp picture; File › Export PDF), Inkscape SVG, plain SVG and **SVGZ**.
* **Layers**: Shift+click an arrow to open or close everything inside it; imported, pasted and library objects come in folded. **File › Open Recent** (and the tab strip's right-click menu) reopens recent files.
* **Snapshots** (File › Snapshots, `Ctrl+Alt+S`; a dockable panel that follows the open document): save the current state with a thumbnail, restore it (one undo step), rename, delete, or compare one with now (drag the wipe). They're saved in the document (Preferences › Files sets how many).
* **Recent files in New Document**: the Recent tab lists the documents you worked on (thumbnails, when last edited) above the
  recent sizes. One that's already open in a tab, maybe behind the others, carries an **Open** tag; clicking it (or opening the
  same file again) goes to that tab and blinks it instead of opening a second copy.
* **New Document / Document Setup** (Illustrator's window): tabs for Recent, Saved, Roblox, Mobile, Web, Print and Textures; big preset cards on a checkered board; Preset Details on the right with the name (the icon beside it saves a preset), width and height with their unit written in the box and a unit dropdown, portrait / landscape, **bleed** (all four sides, linked or not; drawn as a red box around the page), background (transparent, white or a color) and Advanced Options: color mode (CMYK opens the Color panel in CMYK), raster resolution (the starting DPI for exports), preview mode (default, pixel, outline) and **seamless texture**. The **Textures** presets are Inkscape's seamless patterns: the page is shown tiled all around itself so the edges can be matched. Document Setup is the same window with Apply.
* **Motion bridge**: `BroadcastChannel("creative-suite-sync")` sends live updates (`vectorforge/update`, `/selection`, `/hello`) and answers `request-sync`. **File › Copy for Motion** (`Ctrl+Alt+Shift+C`) copies JSON with the layer tree, transforms, world anchor points, SVG `d` strings and anchor arrays.
* **Persistence**: autosave to the Origin Private File System (OPFS), named projects (`Ctrl+S` / `Ctrl+O`), `.vforge` files and OS file handlers. The app works fully offline once installed.

### SVG compatibility (import ⇄ export)

| Inkscape / SVG feature | Import | Export |
|---|---|---|
| `inkscape:groupmode="layer"`, `inkscape:label`, `sodipodi:insensitive`, `display:none` | ✅ | ✅ |
| `path` (all commands incl. arcs and packed flags), `rect` (rx/ry), `circle`, `ellipse`, `line`, `polyline`, `polygon` | ✅ | ✅ |
| `g`, nested `svg`, `a`, `switch`, `use` (incl. `symbol`) | ✅ (use → group) | groups |
| `transform` (matrix/translate/scale/rotate/skew; skew is baked into paths) | ✅ | ✅ |
| `linearGradient` / `radialGradient` with `xlink:href` chains, `gradientUnits`, `gradientTransform` | ✅ | ✅ |
| Presentation attributes, `style=""`, simple `<style>` class/tag rules, `currentColor` | ✅ | attributes |
| `opacity`, `fill/stroke-opacity`, `fill-rule`, dashes, caps, joins, miter limit | ✅ | ✅ |
| `filter` with `feGaussianBlur`, `mix-blend-mode` | ✅ | ✅ |
| `image` (data URIs; `image-rendering: pixelated`) | ✅ | ✅ |
| `text` / `tspan sodipodi:role="line"` (styled `tspan`s inside a line → rich text runs: fill, weight, italic, underline) | ✅ | ✅ |
| `sodipodi:namedview` page color and guides | ✅ | ✅ |
| Units (mm, cm, in, pt, pc) and `viewBox` scaling | ✅ | px |
| `clipPath` and `mask` (→ clip groups) | ✅ | ✅ |
| CMYK (`icc-color(…)`, `device-cmyk(…)`) | ✅ | ✅ |
| `sodipodi:type="arc"` ellipse arcs | path | ✅ (with Inkscape's arc attributes) |
| `pattern`, filters other than blur | ignored (shape is kept) | — |
| Text along a path | ignored (text kept straight) | ✅ `<textPath>` (Rainbow); the other effects as placed letters |
| Mesh gradients | — | as a picture fill (the mesh stays editable in the lossless SVG) |

*File → Export Inkscape SVG (lossless)* embeds the project JSON in `<metadata id="vectorforge-project">`,
so reopening the file in VectorForge restores live booleans, radial arrays, pivots and 9-slices exactly.
Inkscape still sees an ordinary layered SVG.

---

## Architecture

The drawing itself (`math/`, `model/`, most of `geometry/`, the paints, commands and SVG export) is in `packages/drawing/src` at the top of
the repository, shared with MotionForge and SurfacePaint and imported as `@forge/drawing/…`. The list below shows both together.

```
src/
  core/
    math/matrix.ts          affine matrices; pivot-preserving Transform ⇄ Mat
    model/                  types, factory, Store (doc + selection + snapshot undo/redo + events)
    geometry/
      path.ts               Bézier anchors, bounds, flattening, shapes, split/nearest
      svgpath.ts            full SVG path-data parser (arcs → cubics)
      boolean.ts            engine interface, ring-set wire format, JS fallback engine
      wasm.ts               lazy loader for wasm-geometry/pkg (import.meta.glob → JS fallback)
      fit.ts                polygon → Bézier fitting (Schneider) with corner detection
      corners.ts            Live Corners (round / inverted / chamfer on any anchor), live polygon & star
      compute.ts            per-node geometry/bounds caches, booleans, radial instances & wedges
    snapping/               spatial hash + smart/pixel/guide snapper
    renderer/               Canvas2D scene renderer (Path2D cache, layers for group opacity/blur/blend)
    tools/                  select (gizmo + corner widgets, text-on-path brackets), node, pen, drawing tools,
                            scissors/knife/eraser/path eraser, liquify (warp, twirl, pucker, bloat, wrinkle), mesh,
                            envelope warp, perspective warp, shape builder, gradient, eyedropper, measure, hand, zoom
    commands.ts             group, booleans, bake, z-order, align, combine, offset, join/break, simplify, radial…
    pathfinder.ts           Divide/Trim/Merge/Crop/Outline/Minus Back, division, stroke to path, cuts, shear
    editor.ts, viewport.ts  tool routing, hit testing, camera
  core/paint/               pattern presets and layout, image fill adjustments, mesh gradients (pure functions)
  ui/components/            NumberBox, Dropdown, Slider, ColorInput, the color selector and its pop-up, list pop-up,
                            object property references (props.ts), color formats, paint hosts
  ui/                       app shell + actions, menu bar, control bar, toolbox (flyouts), dock, panels/,
                            keymap (Inkscape/Illustrator schemes), themes, preferences, canvas view, dialogs
  io/                       SVG import/export, PNG export + encoder, OPFS projects, motion bridge
wasm-geometry/              Rust crate (wasm-bindgen + geo/i_overlay)
scripts/build_icons_and_atlases.py
```

Each node carries a revision number that is bumped up the ancestor chain when it changes (`Store.touch`, which also
bumps `Store.version`), and every cache (geometry, bounds, Path2D, world matrix) is keyed on it. The canvas engine
follows VectorCraft's architecture (see `docs/engine.md`):

* **Undo with structural sharing:** a state is one string per node plus one for the document's own fields. Nodes an
  edit didn't touch are the *same* string in both states, so a step costs what changed; undo keeps the objects of
  untouched nodes, so their caches stay warm. An idle check (and `localStorage['vf.checkHistory']=1` while testing)
  catches edits made in place without `touch`.
* **Viewport culling:** objects whose painted bounds (outline + stroke, markers, blur) miss the view aren't drawn.
* **Kept scene:** the pasteboard, page, art and grids are drawn into their own canvas; a frame that changes only
  overlays reuses it, a pan shifts it and draws only the strips that came into view.
* **Hit index:** hit units in paint order with world bounds in a uniform grid, rebuilt per document version.
* **Per-frame UI:** panels and bars refresh once per frame (`Store.onFrame`), not on every pointer move of a drag.
* **World matrices and bounds** are cached by identity (parent matrix, transform object, geometry key): no strings.

### Rust: the geometry / pixel engine and the desktop helper

**`wasm-geometry/`** (Rust → WebAssembly) is the app's engine; every function has a JS fallback, used only when the
module can't load. The compiled package is committed in `wasm-geometry/pkg` and bundled by every build, so the status
bar's badge says **WASM** (**JS** means it's missing).

| Function | Does | Used by |
|---|---|---|
| `boolean_op`, `normalize` | booleans with real non-zero / even-odd (`geo` / i_overlay) | Pathfinder, booleans, every region op |
| `offset_rings` | exact round-join Minkowski offset | Inset / Outset, dynamic and linked offsets |
| `simplify_ring` | Ramer–Douglas–Peucker | cleanup before fitting |
| `fit_ring` | points → Bézier anchors (Schneider, corners kept; same algorithm as `fit.ts`) | pencil, calligraphy, booleans, offsets, trace, blends |
| `stroke_polylines` | stroke area with joins, caps and miter limit (i_overlay's stroker), unioned | Stroke to Path, Outline, inside / outside strokes |
| `width_outline` | variable-width stroke outline | Width tool (drawing, SVG export) |
| `planar_regions` | every overlap region of a set of shapes, in one pass | Shape Builder |
| `split_components` | a ring soup as its connected pieces (each outline with its holes) | Shape Builder |
| `enclosed_regions` | the areas shapes enclose, gaps closed first (grow by half the gap, shrink back) | Shape Builder (Gaps) |
| `mesh_raster` | mesh gradient pixels (Catmull-Rom across the grid) | mesh fills |
| `halftone_dots`, `hard_mask` | halftone dot positions and inks; hard-edged coverage | Color Halftone |
| `mask_rings` | pixel-edge outlines of a mask | Trace Bitmap (JS fallback, pixel art) |
| `trace_bitmap`, `trace_field` | sub-pixel contours → corners → lines and Schneider Béziers; stacked color layers | Trace Bitmap |
| `pack_rects` | skyline packing, tallest first | Sprite Sheet export |
| `alpha_bleed` | Pixelfix-style edge bleed | PNG export for Roblox |
| `image_fx`, `pixelate` | the Image panel's adjustments, the same to the byte as the JavaScript ones | picture fills |
| `metaball_outline` | the blended field of a metaball group and its outline | Metaball |

`tests/wasm-engine.test.ts` loads the real module and checks it against the JS fallbacks (same curves, same pixels).

The desktop app links the same crate (with its `parallel` feature) and traces on every core.

Build it with `npm run wasm` (`scripts/build_rust.mjs`; `npm run wasm:test` runs the crate's
unit tests). It uses the rustup target (`wasm32-unknown-unknown`) when it is
installed; where it can't be downloaded it builds the standard library from `rust-src` with
`RUSTC_BOOTSTRAP=1 -Zbuild-std` (the rust-lang/rust `library/` folder of the same version works as `rust-src`).
`wasm-bindgen-cli` must match the version in `Cargo.lock`; `wasm-opt` is used when present.

## Python asset pipeline

```
python3 scripts/build_icons_and_atlases.py validate exports/            # size, viewBox, self-contained, no scripts, Roblox limits
python3 scripts/build_icons_and_atlases.py atlas exports/ --out build/atlas --max-size 1024 --padding 2
python3 scripts/build_icons_and_atlases.py pwa-icons --out public/icons [--source logo.svg]
```

`atlas` uses MaxRects to pack PNGs (and SVGs when `cairosvg`, `resvg` or `rsvg-convert` is available) into power-of-two
pages of at most 1024 px, applies the same alpha edge-bleed, and writes `atlas.json` plus a typed **Luau module**
with `ImageRectOffset`/`ImageRectSize` and an `Atlas.Apply(label, name)` helper. Only Pillow is required.

Copy and paste use SVG on the system clipboard, so you can paste between VectorForge, Inkscape, Illustrator, Figma and browsers.
In **MotionForge** the objects become layers you can animate, in **SurfacePaint** a vector decal (or a text decal). Copied back from
either they are whole objects again, and they carry MotionForge's keyframes with them while you edit.
Pasting inside VectorForge is lossless and lands at the pointer (Inkscape), and **Paste in Place** keeps the position.
You can also drop SVG, PNG or `.vforge` files onto the canvas.

## Tests

* `npm test` runs Vitest: matrix and pivot maths, path parsing (arcs and relative commands), flattening, booleans, offset,
  curve fitting, live corners (round/inverted/chamfer areas), live stars, Pathfinder areas, shear, join/break/reverse,
  key combos and schemes, radial generator, snapping and spatial index, an Inkscape SVG fixture (layers, units,
  gradients, `use`, text, images), lossless and plain round-trips, and group/ungroup world-space invariants.
* `npm run wasm:test` runs the Rust unit tests (boolean areas, fill rules, offset areas, RDP, bleed).
* `npm run smoke` runs headless-Chrome end-to-end checks against `npm run preview` (set `CHROME=/path/to/chrome`):
  Inkscape keys, live booleans, Pathfinder, corner widgets, hover rotation, every tool once, flyouts, themes,
  switching to the Illustrator scheme, and all panels. `tests/e2e-workspace.mjs` covers document tabs, docking/floating/strip
  panels by dragging, workspaces, the task bar, snapping options, rotate/skew mode, Cut Path / Split Path / Fracture / Flatten,
  ellipse arcs, the context menu, arranging tools, the Export and 9-slice windows, the command palette, snapshots,
  Preferences search, the Start screen, docks on all sides and moving the Tools panel and control bar.
* `tests/extensions.test.ts` covers math in fields, offsets, Fill Between Paths, clip groups, Trace Bitmap and CMYK; `tests/inkscape-more.test.ts` covers clones, symbols, Arrange and path effects.
* `tests/e2e-tools.mjs` also runs Calligraphy, Paint Bucket, Spray and Tweak once.
* `tests/trace.test.ts` covers Trace Bitmap's center lines, pixel art, edge detection, edge-only background removal,
  snapping curves to lines and every preset; `tests/e2e-trace.mjs` traces the selection as it changes (images and other
  art), every mode, applying to two images, a number box following a drag live and Icon Boxes' dropdown heights.
* `tests/snap-measure.test.ts` covers construction guides (and sliding to an edge), perpendicular snapping, handle snapping
  on/off, gradient stop values, measurements as snap targets and the notification time limits; `tests/e2e-measure.mjs`
  keeps a measurement, finds it in Layers, drags and snaps its end, undoes, deletes it, snaps a gradient's ends and a stop
  to 50 %, and pins, counts and closes a notification.
* `tests/e2e-penguides.mjs` covers the Pen's per-node Undo / Redo, moving and turning the mirror line, and Delete on the mirror line and on guides; `tests/e2e-extensions.mjs` loads the complete example from docs/EXTENSIONS.md as a custom extension, finds it in Extensions › Custom and runs its dialog; `tests/e2e-envelope.mjs` covers the live envelope warp on shapes and text; `tests/e2e-iconboxes.mjs` covers Icon Boxes' fitted boxes and defaults, a live preview coming off while you work elsewhere, and the Object Wrapper & Whiten example.
* `tests/e2e-part3.mjs` covers the contextual bar (hidden off screen, arranging, removing items), canvas scroll bars, handle looks, path operations refusing groups, artboards (tool, duplicate, delete, snapping label, export) and Color Halftone; `tests/halftone.test.ts` checks the halftone's inks.
* `tests/e2e-part2.mjs` covers emptying the panel strip, the command chooser, dock columns side by side and folded to icons, the task bar under the selection, grabbing objects only by what is drawn, bending unselected paths in the Node tool, Shift on Bézier handles, Stroke to Path and starting on Home after closing everything; `tests/stroke.test.ts` checks the stroke outline's caps, joins, miter limit, alignment and dashes by area.
* `tests/e2e-part1.mjs` covers the New Document and Align panel fit, number box caps / drag rate / spike filtering, tooltips, leaving modes with a double-click on empty space, node transform handles and node commands, selected live corners, object-to-object snapping, the per-tool controls bar and the contextual bar's property fields.
* `tests/components.test.ts` covers math with object references, color formats, image adjustments, pattern layout and
  image fill placement; `tests/e2e-components.mjs` drives the components in the browser (math and Ctrl+V references in
  number boxes, slider clicks, the color selector's four modes, gradient handles lent to the canvas, picture upload,
  dropdown autofill, adjustments, Esc, the pop-up opening beside its button, the Transform reference point, a group's
  own opacity, Properties without Align / Export, Grid mode in Align and Distribute, and the Corners window's live
  preview and Cancel).
* `tests/e2e-library.mjs` covers the Libraries panel (Save to Library, double-click and drag-out placing, dragging objects
  in, keeping libraries across sessions), the panel strip (icons, names, the expand arrow, rearranging by dragging, moving
  it to the left edge with pop-outs opening to the right), the swatch bar's place and order among the bars, the scrolling
  limit, Layers › Go to, reopening on Home after closing everything, and the WASM badge.
