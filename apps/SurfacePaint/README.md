# SurfacePaint

A local PBR texture painter for Roblox. It runs in your browser and keeps everything in this folder.


## Renaming the app

The name, logo, sample head and asset file extensions live in `brand/brand.json`; see **REBRAND.md** for the full list
(including the program icon and what needs the desktop app rebuilt).

## Desktop app (no Python, every shortcut free)

Double-click **SurfacePaint.exe**: the app opens in its own window with the server built in. Browser shortcuts
(Ctrl+P, Ctrl+F, F5, F12…) no longer get in the way, so any key can be mapped; F11 toggles full screen. Exports
are encoded natively (much faster at 4K). `start.bat` still works if you prefer the browser. Source and build
notes: `desktop/README.md`.

## Start it

Double-click **start.bat**. A small server starts in a console window and SurfacePaint opens in its own Chrome or Edge window, maximized the first time. After that the window comes back the size you left it, and in full screen if you left it in full screen (F11). Keep the console open while you work; close it to stop.

The app window uses its own browser profile (the `.browser-profile` folder here), so it is a separate window from your normal browser. Your layout, shortcuts and preferences are also copied to `ui_state.json`, so they survive a new profile.

Change `"openBrowser"` in `settings.json` to `"tab"` to open a normal browser tab instead, or `"none"` to open it yourself at http://127.0.0.1:7420.

## Sharing assets

Every Library asset you make can travel as **one file**, like Substance's .sbsar and .spsm: right-click it in the Assets
panel › **Export as file…** and pick a folder. The file carries the asset, every Library picture it uses (a smart
material's texture materials, a decal's pictures, a brush's shape) and its preview.

| File | Holds |
|---|---|
| `.spsm` | a smart material |
| `.spmat` | a material (from Material Lab or Material Graph, or one of your texture sets) |
| `.spmsk` | a smart mask |
| `.spgen` / `.spflt` | a generator or filter preset |
| `.spbsh` | a brush preset |

To add one, **drop it on the window** (or on the Assets panel's **+** window), or use **Library › Import asset files…**.
It goes into `Library\Custom Imports` with the pictures it carries (ones you already have are not copied twice), and
shows up in the Assets panel at once. A name you already have gets a number: *Rusty Steel (2)*.

## Folders

| Folder | What goes there |
|---|---|
| `Library\Presets` | Assets that ship with SurfacePaint. **Read-only**: the app never writes here, so updates can replace it safely. |
| `Library\Custom Imports` | Your own assets. Everything you save from the app lands here, and you can drop files into its folders. |

Both hold the same folders, and the Assets panel lists your Custom Imports first, then the Presets:

| Inside Presets / Custom Imports | What goes there |
|---|---|
| `Materials` | Your PBR texture sets (from Poly Haven, ambientCG, cgbookcase…: PNG or JPG versions). Zips are unpacked automatically. Subfolders are fine. None ship with the app: its materials are procedural. |
| `Smart Materials` | Layer stacks (`*.smart.json`). |
| `Smart Masks` | Saved masks (`*.smart-mask.json`). |
| `Alphas` | Grayscale brush shapes (white paints). |
| `Decals` | Transparent PNGs. |
| `HDRIs` | `.hdr` or `.exr` skies for viewport lighting. |
| `Brushes` | Brush presets. |
| `Export Presets` | Your export map layouts. |
| `Generators` | Generator presets (`*.generator.json`): which generator and its settings, with an optional `.png` thumbnail beside it. |
| `Filters` | Filter presets (`*.filter.json`) for masks and layer effects. |

Projects saved before this layout still open: their old Library paths are found in the new folders.
| `Model Presets For texture tests` | Meshes offered as presets in the New project window. |
| `Models` | Optional place for meshes. Any path on your PC works. |
| `Projects` | Saved projects (`.sfp`), plus `.autosave`. |
| `Exports` | One subfolder per export, ready to upload to Roblox. |

Press the refresh button in the shelf after adding library files.

## Starting a project

The **menu bar** (File, Edit, Mode, Window, Viewport, Library, Help) starts at the left edge: the app's name is already in the window's own title bar, so it is not repeated there.

When SurfacePaint opens (and there is no unsaved work to recover) it shows the **start screen**, laid out like Substance's home screens: the workspaces down the left (**Texture Painting**, **Material Lab**, **Material Graph**, each with what it is for) and, on the right, the chosen workspace's title, its New / Open buttons and what to start from. For Texture Painting: your recent projects as pictures (click one to open it, right-click to remove it from the list), **New project** (its settings open right there, in the same panel: Back returns to the recent projects), **Open…**, and **Sample projects**. Nothing is loaded behind it: the window is empty apart from the menu bar and the status bar (no panels, no project name) until you open or start something. File › Start screen brings it back any time; untick *Show at start* (or Edit › Preferences) to get the New project window at start instead.

The start screen has a **Search** box over everything on the page (projects, samples, templates, materials; **/** jumps to it). Recent projects come in groups, **Pinned** (right-click › *Pin to the top*), **Today**, **This week** and **Earlier**, and a project whose file has been moved or deleted since shows under **Missing**, to locate or remove. A **Continue** banner at the top opens what you were working on: the project set aside in its tab, or the last one (in Material Lab and Material Graph, the material in its tab or the last draft). **Drop** a project, material file or model on it to open it. Keys: arrows move between cards, Enter opens, Delete takes a recent project off the list, **1** / **2** / **3** switch workspaces.

**Sample projects** are ready-made projects to try tools on, in `Library\Presets\Sample Projects`: **Mascot Head** (a round head with eye sockets, a carved smile, panel seams, beveled ear pods and a top knob, as three texture sets: Head, Eyes and Trim; smart materials are previewed on it) and **Suzanne** (Blender's monkey head, one texture set). Each has baked curvature and occlusion, smart materials, a paint layer on top and camera presets. Opening one gives you a copy: Save puts it in Projects and the sample stays as it was.

**Camera presets** (the camera button at the top right, or Viewport › Camera presets) save named views of the model in the project, like Substance's: position the camera, then *Save current view as…* and name it. *Save current view as thumbnail camera* (or *Thumbnail camera* › pick one) makes a preset the project's **thumbnail camera**: the project's picture on the start screen is taken through it when you save. *Draw Library thumbnails through it* draws smart materials, materials, generators or filters through that camera (the central part of what it sees, on a dark checkerboard). Edit › Preferences › Thumbnails lists the same choices next to the sphere: the samples' cameras (*Mascot Head · Thumbnail*…) and, once the open project is saved, its own (*Name.sfp · thumbnail camera*). Smart materials use the **preview mascot** by default.

**The preview mascot** is the model smart material thumbnails are drawn on, and you can swap it for your own. It is a
normal project file, `Projects\preview-mascot.sfp`, seen through its camera preset named *Thumbnail* (or the one marked
as its thumbnail camera; with none, a front view at an angle). While that file does not exist, the built-in head
(`Library\Presets\Sample Projects\Mascot Head.sfp`) stands in as the backup. To change it:

- **File › Make this the preview mascot…** saves a copy of the open project as the mascot (the one there before is kept
  as `preview-mascot.sfp.bak`).
- **Edit › Preferences › Thumbnails › Edit the mascot** opens it to repaint it or change its cameras; if you have none
  yet, it opens the built-in head under the mascot's name, and **Ctrl+S** makes it yours.
- Or put any project called `preview-mascot.sfp` in the Projects folder yourself. Delete or rename it to go back to the
  built-in head. Thumbnails are drawn again when the file changes (also when you come back to the window after
  changing it in Explorer).

The start screen's recent projects can be shown as pictures or as a list (buttons at the bottom left), with a slider for the picture size.

The **New project** window: pick a model preset, a recent file, or press Select to choose any mesh. *Advanced settings* (remembered): project name, what each texture set starts with (a base material with its color, roughness and metallic, one paint layer, or nothing), UV unwrap (only when missing, or always new UVs), importing the file's own textures, mesh maps to bake right away (and their size), symmetry, the export size and a set of camera presets. **Texture sets** decide how the model is cut into parts that each have their own layers and export their own maps:

- **One per material** (like Substance): every Blender material is a set.
- **One per vertex color**: paint Color Attributes in Blender and export them with the mesh (OBJ: *Color Attributes*, glTF: *Vertex Colors*, FBX: *Vertex Colors*). Each color becomes a set.
- **Whole model as one**: one set, one stack of layers. To still mask parts on it, bake the **ID** map with *Vertex color* (or *Material*) as the color source and use a Color selection mask.

Change it any time with **Split by** at the top of the Texture set list; your layers come along. Ctrl or Shift+click sets to select several: new layers, materials and smart materials then go into each, and layers made that way stay linked so editing one edits its twins.

## Snapshots

**File › Snapshots…** (Ctrl+Alt+S) keeps named copies of the whole project to come back to. Take one before a big
change; later **Restore** it (optionally snapshotting the current state first, so the step back can be undone too), or
**Compare** it with the project now: drag across the picture to wipe between them, seen through the same camera.
Snapshots are saved inside the project file, and each is about the size of the whole project, so a project keeps up to
**4** (Edit › Preferences › Files, 1 to 10). A new one past the limit replaces the oldest, after asking. The window
shows each one's picture, date and size.

## Checking UVs

The 2D view's **UV check** menu (in its top bar) lays an overlay over the current texture set's UVs, with a legend in the
corner:

- **Seams**: island borders. Orange edges are cuts through the mesh, gray ones are the mesh's own open edges; the legend
  counts the UV islands.
- **Stretch**: how much each triangle is squashed one way, blue (none) to red (3× and more), and how much of the UV area
  is stretched more than 1.5×.
- **Texel density**: texels per model unit against the set's average, blue (a quarter: blurrier) to red (four times:
  sharper), with the average and the range.
- **Overlaps**: red where islands lie on top of each other and share texels (painting there changes every overlapping
  place: fine for mirrored copies made on purpose).

## Painting in the 2D view

- **Strokes stay on their islands and cross seams.** Each stamp paints only the UV island under it, so islands packed
  close together take no paint from each other, and where a stroke reaches an island's border it carries on onto the
  island on the other side of that seam (turned and sized to match), so there is no hard cut at seams. Brush settings ›
  *2D view* › *UV islands*: *Stay on islands, cross seams* (the default), *Only the start island*, or *Anywhere* (the old
  behavior).
- **Linked cursors**: hovering the 2D view shows a blue ring where the brush is on the model, and hovering the model
  shows it in the 2D view (View › *Link the 2D and 3D cursors*).
- **Clone** works in the 2D view too: Ctrl+click a source there (or on the model), then paint.
- **Background**: the small swatch button in the 2D view's bar picks what shows around the UV square and in the empty
  space between the islands: the usual dark, dark or light checkers (a fixed size on screen, like Photoshop's), dark
  gray, white, or the **environment** (the current HDRI's panorama; the studio's sky colors otherwise). In UV Editing
  the same menu can hide the texture so the background shows under the UVs.
- **Pixel art**: *Pixels* in the 2D view's bar (or View › *Pixel view*) shows crisp texels in both views, with a texel
  grid in the 2D view once you zoom in (View › *Texel grid in pixel view*). Brush › *Pixel brush* paints hard-edged
  stamps of whole texels (in the 2D view they also sit on texel centers).
- **Selections** (the **Select** tool, S): drag a **rectangle** or **lasso** (in the 2D view it selects part of the UV
  square; on the model, the faces inside the shape), click an **island**, or use the **magic wand** on a color (it
  compares like Fill by color). Shift adds, Ctrl takes away. While a selection is active, painting, fills and gradients
  in both views stay inside it (smudge is not limited); it shows dimmed outside with a dashed border in both views, and a
  chip over the 2D view says so (✕ drops it). The tool's settings have *All*, *None*, *Invert*, *Grow*, *Shrink*, and
  *Fill* / *Clear* (the selection filled with the material below, or erased, on the selected layer). A selection
  belongs to the texture set: switching sets drops it.

## UV Editing

**UV Editing** is a workspace of its own: its tab sits next to Texture Painting while a project is open (the 2D view's
**Edit UVs** button opens it too). It works on the same project, so nothing is set aside: the Texture Painting tab goes
back and applies. Paint, painted masks and baked mesh maps follow every change, so you can rework UVs on a model you have
already painted (edits here clear the paint history). The painting tools are replaced by the UV tools while you are in
it, and it has its own panel layout (UV status on the left, the texture set list and UV tools on the right). Switching
texture sets keeps you in it, on the new set.

- **Tools** (left strip): **Select** (Q: click or box-select, drag to move; the box's corners scale, and just outside
  a corner the cursor turns into a curved arrow to rotate, with the angle shown beside the pointer); Shift moves
  straight or turns in 15° steps. **Mark seams** (S): click or drag over edges in the 3D or 2D view (again clears).
  Double-click an edge to mark (or clear) its whole **edge loop**. **Relax brush** (B): brush over the 2D view and the
  points there settle toward their true shape (size with [ and ], strength in Fix). Clicking the model selects there.
  Shift / Ctrl+click add / toggle, Ctrl+A all, Esc none, Ctrl+Z / Ctrl+Shift+Z undo and redo inside the workspace
  (seams and pins included).
- **Selection modes**: **Islands** (1), **Points** (2) and **Edges** (3), in the tool bar and the Selection section. The
  tools move, turn and scale points or edges as well as islands; the selection carries over when you switch. In Edges
  mode a double-click selects the loop, and *Edges → seams* / *Select seams* turn selections into seams and back.
  **Pins** (P, Alt+P to unpin): pinned points stay where they are when you Unwrap, Unfold or Fix stretch (two or more
  pins hold the island's shape between them).
- **UV status**: *Show* colors the islands by **Problems** (red too big, blue too small, yellow stretched, magenta
  overlapping or outside the square, orange selected, gray locked), or each triangle by **Stretch** or **Density**, on
  the model too. Click a problem chip to select those islands. *Show the texture* off hides the painted texture so the 2D
  view's background shows under the UVs; the *Background* swatches are the same choices as the 2D view's button. Stretch counts both squashing one way and parts of an
  island that are bigger or smaller than the rest of it.
- **Fix**: **Fix stretch** lays the stretched islands (or the selected ones) flat again keeping their size; an island
  still past the *Stretch goal* gets a seam from its worst spot to its border and is laid flat again (up to *Most new
  seams* times), then overlaps are moved to free space (or the set is packed again when there is no room). **Fix
  overlaps** moves islands lying on others to free space at their size. **Match density** evens out texel density.
- **Arrange**: quarter turns, flips, **Straighten** (smallest box, long side across), **To rectangle** (a strip such as a
  belt, tread or trim becomes a straight rectangle, sides by their 3D length), **Stack similar** (copies of a part on top
  of each other). **Align** islands to each other's left, right, top, bottom or middle (one island: to the square), or
  points into a straight line; **Spread** spaces three or more evenly.
- **Unwrap**: **Unwrap** lays islands flat again cut only at seams (the whole set gets packed); closed parts, parts with
  handles (a torus) and tubes that would stay stretched get the seams they need automatically. **Unfold** relaxes islands
  inside their cuts. *Keep sizes (ARAP)* (on) keeps triangles at their real size as well as their shape; off is
  angle-only (LSCM, slower). Seams can also come **from the UV cuts** the mesh has.
- **Auto seams**, like RizomUV's: pick a method, then **Mark seams** (adds them) or **Auto unwrap** (replaces the set's
  seams, unwraps and packs). **Pelt** (organic: one island per part, cut out to its tips), **Mosaic** (about N nearly
  flat patches), **Box** (hard surface: by the box side each face points to), **Sharp edges** (with an angle),
  **Between parts**, and **xatlas** (its own seams and layout).
- **Pack**: Margin (pixels between islands) and Padding (pixels from the edges) at the set's texture size, defaulting
  to 2 px at 256 up to 32 px at 4096 (padding half of that); Rotate and Match density first are optional; packing goes
  around locked islands (Lock / Unlock in Selection). **Tight (by shape)** packs by the islands' outlines so small ones
  fill the gaps around big ones; it keeps the box layout when that fills more of the square.
- **Apply** (top right, Enter) keeps the UVs and goes back to painting. The project keeps the mesh's original UVs (and
  your seams) until you choose **Apply as the original UVs** in the arrow menu, so **Revert to original** (UV status)
  works across saves. The menu also saves the mesh as a new OBJ or glTF file (one material per texture set) and has
  *Cancel*, which goes back to the UVs from before the session.

## Smart materials

The Smart materials group in the shelf holds layer stacks built from your library materials (worn painted metal, mossy rock, grimy tiles…). Drag one onto the model or the layer stack, or double-click it. It arrives as a folder you can open and tweak. If its masks need baked maps (curvature, ambient occlusion), SurfacePaint bakes them for you first. Right-click any folder or fill layer › **Save as smart material…** to keep your own in `Library\Custom Imports\Smart Materials`.

## Procedural materials

The **Procedural** group at the top of the Materials shelf holds materials that SurfacePaint builds on the graphics card from small node graphs (noises, cells, bricks, weaves, scratches, warps, blurs, levels, gradient maps, slope blur, normal and occlusion from height), like Substance's built-in materials but our own: Painted Metal Worn, Rusted Steel, Brushed Metal, Diamond Plate, Concrete, Brick Wall, Cobblestone, Floor Tiles, Wood Planks, Woven Fabric, Carbon Fiber, Leather, Textured Plastic, MatFinish Powder Coated (satin paint with an orange-peel bump, optional metallic flake), Sci-fi Panels and Dirt Ground.

- Drop one on the model or the layer list like any material: it becomes a fill layer with base color, roughness, metal, height, normal and occlusion.
- **Material settings** (Properties, under Material) are its parameters: colors, wear, sizes, counts, relief, *Random seed* (the button gives another variation) and *Reset settings*. While you drag a slider a quick preview is built, and the full size once you let go. (The panels no longer rebuild under the pointer while a slider is held, so these sliders drag normally.)
- **Texture size**: the tiles are built at the texture set's size, or at 512 to 4K. Everything in them is measured in the tile, not in pixels, so any size looks the same, just sharper. They are seamless and repeat with the Projection's Scale (UV or tri-planar), so a 1K or 2K tile repeated a few times stays sharp on a 4K texture set.
- Projects and smart materials keep the settings, not pictures: the tiles are built again when opened.
- **Hide repetition** (Projection, for any fill with pictures, image materials too): every repeat of the tile gets its own random shift and the repeats blend at the joins, so a tiling texture stops showing a grid.

### Material Lab

The start screen's left column picks what you want to do: **Texture Painting** (your model, as before), **Material Lab**, for making tiling materials from layers, like Substance Sampler, or **Material Graph**, for making them from nodes, like Substance Designer. Material Lab and Material Graph show their recent material files, templates to start from (with pictures) and the materials of yours in the Library made in that workspace; *Continue* carries on with that workspace's material. **Material Lab and Material Graph are separate**: each keeps its own material (with its file, unsaved changes, undo and draft), so opening a graph never asks about the material in Material Lab, and going back to Material Lab finds it as you left it (Ctrl+Z still works). Save prompts say which workspace they are about (*Material Lab: save changes to …?*), and only come up when another material would replace one with unsaved changes in that same workspace. They also open from **File › Material Lab** and **File › Material Graph**.

- **Start from** a template (Blank, Carbon fiber, Brushed metal, Worn painted metal, Floor tiles, Herringbone parquet, Cracked concrete), *Continue where you left off*, or one of *Your materials*.
- The viewport shows a **3D preview** (cloth, sphere, cube, cylinder, plane or **one of your preview models**, with the tile repeated 1× to 8× and the height pushed out if you like) lit by the studio or **any HDRI in your Library** (*Sky* shows it behind, softly blurred), and **the tile itself** with a tab per channel (base color, normal, roughness, metallic, height, occlusion), *Solo* (only the selected layer), *Mask* (where the selected layer shows, in black and white: its mask with its own strokes, scattered shapes or fill pattern), *Compare* (a line to drag: left of it is the material without the selected layer, right of it with) and *Tiled 3×3* to check the edges meet. With a Paint layer selected, left drag paints instead (the ring shows the brush). Right drag (or Alt + left) turns the preview like the 3D view, left drag (or Shift + right) turns the light, the wheel zooms; **F1** shows the 3D preview and the tile side by side, **F2** only the tile, **F3** only the 3D preview and **F4** swaps the two sides, as in Texture Painting; the tile view navigates like Texture Painting's 2D view (the same code): the wheel zooms about the cursor, right or middle drag moves it (left drag too, unless a Paint layer is selected), **Alt + left drag turns it** (Shift: 15° steps), **F** (or a double-click, when not painting) frames it again. The **axis selector** sits in the preview's top right too, like in the 3D view. *3D*, *Both* and *2D* choose the views.
- **Layers** stack from the bottom up; each one changes the whole material under it. **+** opens the **Add a layer** panel: every kind of layer as a card with its picture (built-in procedurals, generators, Library materials) or its icon, grouped, with a search box at the top (every word you type must match the name, description or group; Enter adds the first card). A generator or procedural card adds the layer with it already chosen. The kinds:
  - *Image to material…*: a photo (from your Library's decals and alphas, a file, or dropped on the view) made into a material: **Make it tile** blends its edges across (seam width and irregularity), *Even out lighting* takes the light and shade out of the color, and height and roughness are worked out from it (strength, detail size, large shapes, dark parts high or low, roughness in dark and light parts). Photos from files go into `Library\Custom Imports\Decals`.
  - *Paint layer*: paint straight on the tile, in 2D or on the 3D preview, with a color, roughness, metallic and height; brush size, hardness and flow, *Paint* or *Erase*, *Clear strokes*. Every stroke is kept (erase strokes take away from the ones before them). With a Paint layer selected the pointer is the plain arrow with the brush cursor, as when painting a model: a ring over the tile, and on the 3D preview the same ring (with its hardness disc) lying on the shape, as big as the brush paints there; it hides while you turn the view. On the tile, as in Texture Painting's 2D view: **Shift + drag** paints a straight line (15° steps, Ctrl: any angle) and **Shift + click** a line on from where the last stroke ended; **Ctrl + right drag** sets the brush size (sideways) and hardness (up / down), **Ctrl + left drag** the flow. Strokes cross the edges seamlessly and are kept as points, so they build at any size.
  - *Scatter*: copies of a shape (disc, leaf, pebble) or a Library picture strewn over the material: count, size, rotation and position randomness, brightness variation, and **Only in low spots** to gather them in the gaps (grout, cracks); they get their own color, roughness, metallic and height.
  - *Material*: plain values, a **built-in procedural** material (with all its settings) or a **Library material** (its pictures repeated). You can also drag a material from the Assets panel onto the layers.
  - *Fill with a texture generator*: square, circle, hexagon and triangle tiles (count, shape size, roundness, bevel, scale, random size / position / rotation / brightness, row or column offset, pattern rotation, like Substance's tile generator), planks, bricks, herringbone, basket weave, **twill (carbon fiber)** and its strip direction, weave, hexagons, checker, stripes, fingerprint, scratches; and clouds, Perlin noise, fractal sum, gaussian spots, white noise, anisotropic noise, cells, crystals, cracks, grunge, stains, leaks and concrete. Every generator has *Balance*, *Contrast* and *Invert*. The fill writes into the channels you pick, either as values from low to high (two colors, two roughnesses…) or as a mask for one set of values. *Pattern from* › *Another layer* uses a layer below's pattern instead of a generator of its own.
  - *Filters*: **Transform** (offset, rotation, scale and skew; quarter turns and whole-number scales stay seamless), **Channel switch** (copy one channel into another: base color into height, height into roughness…), **Colorize** (a gradient from any channel), **Levels**, **Hue / saturation**, **Color variation**, **Blur** and **Warp** (*Bend by* a noise or another layer), plus the five shared with Texture Painting: **Slope blur** (smears downhill along the height, each channel itself, a noise or another layer: blur, erode or grow), **Per-tile variation** (finds every separate tile, plank or stone in the height and gives each its own brightness, hue and tilt, or a random gray or gradient, like Substance's Flood fill), **Grow / shrink** (thicker or thinner shapes, or outlines), **Bevel** (rounds or chamfers the raised shapes' edges in the height) and **Mirror** (left onto right, top onto bottom, four ways or a kaleidoscope; the halves and four ways stay seamless, a kaleidoscope's *Seamless* option (on by default) makes it repeat without a seam: it uses an even number of segments (an odd count is rounded up) and turns the picture after folding it; turn it off to turn the folded wedges themselves).
  - *Wear & weather*: edge wear, dirt in cavities, dust on top, rust patches, puddles and moss: ready-made layers with masks.
- **Parameters** (Material Lab and Material Graph): every setting in Properties (a layer's, a graph node's, or a generator's) shows a small **gear-arrow button** right beside its name while the pointer is anywhere over that setting (for X / Y slider pairs, one above each slider); click it, or right-click the setting, to open the **Expose Parameter** dialog before anything is exposed. There you set the **Identifier**, the **Label** (the name shown), a **Group**, a **Description** (a tip in Texture Painting), the **Default** and, for numbers, **Min**, **Max** and **Step**. An exposed setting's name is shown in **bold blue**, and it is listed in the **PARAMETERS** section under Properties (only visible once something is exposed), grouped by layer, node or your group name. Both copies stay in step; click the button again (or right-click) to **Edit parameter…** or **Remove from Parameters**. Parameters with the same label are numbered: *Opacity*, *Opacity_1*, *Opacity_2*… (identifiers get the same suffix). The list is saved with the material (in `.sfp` and the Library); parameters whose layer, node or generator setting is gone drop out by themselves. **In Texture Painting**, a material from Material Lab (the Library keeps its layers or graph, not pictures) lists its parameters under *Material parameters*, with their labels, groups, ranges and tips, next to the random seed: sliders, toggles, colors and dropdowns, changing one builds the tiles again, and *Reset parameters* puts them back. Layer opacity and blend mode can't be exposed.
- **Variations** (the grid button next to Save in the top bar, in both workspaces): a window with nine pictures of the material with other random seeds (the first is the one it has now). Click one to use it (Ctrl+Z goes back), *More* gives nine others.
- Every layer has its **channels**, a **blend mode** and **opacity**, and a **mask**: a generator, the height under it (high spots, or low spots inverted), its edges, its cavities, a channel or **another layer**, with a range and *Breakup* to roughen the edges.
- **Using one layer in many places** (instead of copying it, like Designer's node branches): wherever a setting says *Another layer* (a mask, a Fill's *Pattern from*, Warp's *Bend by*, Slope blur's *Slope from*), pick a layer below and what to *Use its*: **where it shows** (its mask with its own coverage: painted strokes, scattered shapes, a fill used as a mask), **its pattern** (a fill's generator, a scatter's or paint layer's coverage, an image's brightness, a material's height) or a channel of the material right after it. The layer shows as a block like a channel slot (its picture, name and what it is): click it for the list of layers below, where each option you pass is **outlined in the layer stack** with its name lit up, or press its **picker** button and click the layer in the stack itself (the layers you can use get a dashed outline, the rest are grayed; Esc or a right-click cancels). Hovering the block outlines the layer it uses. It is built once and shared, so changing that layer changes everything that uses it. Only layers below can be used (so nothing loops); a link to a layer that was deleted or moved above shows **⚠ missing link** on the row and acts as if there were none. A **hidden** layer still feeds the layers that use it, so a pattern can be a source only (its row says *source*), and its settings list what uses it (*Used by…*).
- **Instance Links**: right-click a layer › *Create Instance Link* (or **+** › *Instance Link of the selected layer*) repeats it above, following every change to the original, with its own channels, blending, opacity and either *The original's mask* or *Its own*. An Instance Link of a material, image, scatter, paint or fill layer reuses what the original built (the procedural material, the scatter, the picture), so it costs almost nothing; one of a filter runs that filter again on what is under the link. *Linked to* is the same kind of block, with the same list and picker. Saved materials keep working (the layer type inside the file is unchanged). *Select the original* jumps to the layer whose settings it follows.
- **Material Graph** (its own workspace, like Substance Designer): *File › Material Graph*, or the start screen's **Material Graph** page (*New graph*, or a template: *Blank graph*, *Tiles*, *Cracked earth*, *Rusty metal*). Laid out like Designer: the **graph fills the top**, the 3D preview and the 2D view sit under it (3D / Both / 2D and F1–F4 as everywhere), **Properties** on the right, no layer stack. It has **its own panel layout**: the dock shows a **Nodes** tab (open by default) beside Assets and none of the painting panels; leaving Material Graph puts your layout back as it was.
  - **Nodes tab**: a compact node library like Designer's: categories down the left (*All nodes*, *Inputs*, *Patterns*, *Noises*, *Shapes*, *Adjustments*, *Channels*, *Filters*, *Blending*, *Simulations*, *Output*, with counts), small pictures on the right (each filter shown working on a cloud noise), a search box. Click a node to add it in the middle of the view, or **drag it** to where you want it.
  - **Searching settings**: a node's Properties have a search box over its settings (type part of a name: only the matching settings and their group headings stay); the graph's look menu (the gear) has one too.
  - **Tile generator** and **Tile sampler** (*Patterns*, like Designer's): a grid of tiles, each a built-in shape (*Square, Disc, Paraboloid, Bell, Gaussian, Thorn, Pyramid, Brick, Gradation, Waves, Half bell, Ridged bell, Crescent, Capsule, Cone*, reshaped by *Pattern specific*) or **whatever you link into its six Pattern inputs**: a Shape node, a Picture (your own image), a noise, any node (*Pattern* › *Image input*; *Auto* picks it as soon as one is linked; *Pattern input number* and *distribution*: random or by number). Their settings, grouped as in Designer: *Tiling* (X / Y amount, seed), *Size* (interstice or size mode, size random X / Y, middle size), *Scale* (scale, random, seed), *Position* (offset per row, offset random and seed, vertical offset, position random X / Y, global offset), *Rotation* (90° steps, random 90° steps, quincunx flip, free rotation and random), *Symmetry* (random mirroring: horizontal, vertical or both), *Mask* (random, invert), *Color* (gray, luminance random, by number, by scale) and *Blending* (add, max, add / sub, over the *Background* input). The **Tile sampler** adds Designer's map inputs, each read at a tile's center: *Scale map* (with multiplier and X / Y / both), *Rotation map*, *Displacement map*, *Vector map* (moves tiles, and with *Scale vector map multiplier* stretches them), *Mask map* (threshold, invert), *Color map* and *Pattern distribution map* (which of the pattern inputs each tile uses), plus *Color parametrization mode* (color map, scale, row, column or pattern index). Image patterns are no longer drawn upside down in the Tile generator and Tile sampler (an SVG or picture linked in now faces the way its own card shows; graphs that turned it with a Transformation 2D can drop that). The **Tile sampler works in color**: color patterns keep their colors, the *Color map* tints each tile with its color, and a color *Background* stays in color (put a *Grayscale* node after it for gray).
  - **Weave generator** (*Patterns*, like Designer's): strips across and up crossing over and under: **Plain**, **Twill** (over *n*, under *n*), **Basket** (*n* strips together) or **Satin**; X / Y amount and width (below 1 leaves gaps), *Roundness* (flat strips to round threads), *Crossing bend*, *Under height*, *Height random*. Its *Output* gives the height, or masks for the strips that show going across or up, a random gray per strip, or every strip (the gaps see-through: for Opacity).
  - **Shape splatter** (*Patterns*, like Designer's): one shape per grid cell (*Amount* × *Amount*), thrown about (*Position random*), sized, turned, mirrored and given a height at random, and layered (*Max*, *Layered*: each over the ones under it, or *Add*). The shape is a built-in one or what you link into **Pattern 1–4** (picked at random); a *Mask map* places shapes only where it is light, a *Scale map* sizes them, a *Background* goes under them. Outputs: height, a random gray per shape, or a mask.
  - More patterns: **Scales** (arc pavement: rows of round scales, each over the row above), **Polygon** (3 to 16 sides), **Star**, **Triangle grid**, **Chain-link mesh** (a wire fence; its *Mask* output is the opacity), **Starburst** and **Chevron**. Each has *Output*: height, mask, or a random gray per shape.
  - **Creases** (*Noises*): folded, ridged noise with sharp crease lines (crumpled paper, cloth folds, leather, rock); *Sharpness*, *Warp*, *Invert*.
  - **Normal combine** (*Filters*): a detail normal map over a base one, **Detail oriented** (reoriented normal mapping: the detail bends along the base), **Whiteout** or **Linear**, with *Detail strength*.
  - **Sub-graphs** (a graph inside a node): select some cards and press **Ctrl+Alt+G** (or right-click › *Collapse into a sub-graph*). What fed them from outside becomes the node's inputs (up to 8) and what they fed comes out of it. Inside, **Input** nodes stand for what is linked in (each has a name, gray or color, and a value for when nothing is linked) and **Result** nodes for what it gives. A node has one output, so the Sub-graph node gives its first Result and a small **Sub-graph result** node linked after it gives any other (collapsing adds them where needed; the sub-graph is still built only once). Open one with the blue arrow on its card, **Ctrl+Enter**, or *Open the sub-graph* in its Properties: the cards inside show what really comes in, and the path in the graph's header (*Brick Wall › Sub-graph*) leads back. Its Properties also list the settings of every node inside, so you can tune it without opening it. Right-click the card to **expand it back into nodes** or to **save it to the Nodes tab** (*Sub-graphs*; right-click one there to remove it), from where it can be added to any material as its own copy. Sub-graphs can hold sub-graphs. Settings inside one cannot be exposed as material Parameters, and collapsing nodes that had exposed settings removes those Parameters.
  - **Timing** (the stopwatch in the graph's header): each card shows how long it takes to build at the material's size (up to 2K), and the header the whole graph's time. Cards well above the graph's average are tinted, amber from 1.75× and red from 3×, so you can see what makes a graph slow.
  - **Only what changed is rebuilt**: in Material Lab and Material Graph each node's result is kept (up to 192 MB of video memory, freed when you leave), so changing a setting redraws that node and the ones after it, not the whole graph; nodes nothing uses are not drawn at all.
  - **Flood fill** (*Filters*, like Designer's): finds every separate light shape (across the tile's edges too) and gives each its own **random gray**, **random color**, **gradient** (*Angle*, *Angle random*), **box size**, **box center**, or a **Pattern** fitted into it (turned and sized at random). *Flood fill to gradient* and *Flood fill mapper* are the same node set up for those jobs. The shapes must be apart (black between them), as in Designer.
  - More generators: **Fibers**, **Fur**, **Truchet**, **Uneven bricks** (random lengths, rows can lean: Material Maker's uneven and skewed bricks), **Wire mesh** (woven grille; *Mask* output for Opacity), **Splatter circular** (discs on rings, with a spiral), **Studs** and **Inlets** (the classic Roblox top and bottom surfaces), and the noises **Dirt** and **Fluid** (marbled swirls, with *Veins*).
  - **Lava** (*Noises*): cooled crust plates on glowing molten rock, with *Cooling*, *Crack width*, *Flow* and three colors. Its *Output* gives the height, the heat (a mask), the base color, the emission or the roughness, all lined up: use one card per output.
  - Shape effects: **Shape stroke** (an outline in or out of the edge), **Shape glow** and **Shape drop shadow** (over a Background).
  - More filters: **Vector warp** and **Vector morph** (push or smear along a vector map), **Pixelate**, **Fold creases** (straight folds across a height, ridges and valleys: the filter twin of *Creases*), **Dust / moss** (a mask of where dust, snow or moss settles: flat tops, slopes facing one way, and the hollows) and **Edge wear** (chips along raised edges: the wear mask, or the height with the chips cut in).
  - **Every section resizes**: drag the edge between the graph and the previews, between the 3D and 2D views, the side panel's edge, and (in Material Lab) the line between Layers and Properties; each layout remembers its sizes, a double-click on an edge puts it back.
  - **Shift+A** (or Tab, a double-click on the background, **+**) opens the **quick search** at the pointer: type to filter (names that start with what you typed first), arrows and Enter, or a click; the list is grouped by category. Dropping a wire on nothing opens it too, offering **only the nodes that fit** (from an output: nodes that take an input; from an input: nodes that give an output), and the node you pick comes already linked.
  - **Click** a node to select it: the **2D view shows what it makes** (with its name; *Show the material* goes back to the material's channels). **Double-click** it anywhere on the card (or Enter, or right-click › *Settings*) to put its **settings in Properties**: that node gets a **blue outline** (and a cog), which stays while you click and select other nodes, until another node is double-clicked; with none, Properties shows the graph's counts and its keys.
  - **Several at once**: Shift / Ctrl click adds or takes away; drag on the background to select a box of cards (Shift / Ctrl: add to it); **Ctrl+A** selects all, Esc none. Dragging any selected card moves them all; **Ctrl+D** duplicates them (linked among themselves as before, and to the same nodes outside); **Delete** removes them. Properties and the 2D view show the first one selected (the thicker outline). Hovering a card gives it a thin white outline.
  - **Wires can be selected**: click one (Shift or Ctrl + click adds or takes one away; a box drag also selects every wire with any part inside the box; **Alt + left drag** draws a line and selects every wire it crosses, Shift or Ctrl adds them to the selection, also *Select links* in the right-click menu). Selected wires show in the accent color. **Delete** cuts them, **X** swaps them (two or more trade where they come from; a single wire moves to its card's next input and the wire there takes its place, like flipping a Blend's background and foreground; zip ties follow), and with two or more selected the **Cable manage** pop-up ties exactly those wires together.
  - **Zip ties** (*Cable manage*): select two or more cards and a **Cable manage** button appears over them (also in the graph's right-click menu: *Cable manage the selection* / *every wire*). It bundles the wires that run together: several wires coming into one card get a tie just before it, one output feeding several cards a tie just after it. The wires then run side by side through a small green clip, in the order of their ends so the bundle never crosses itself. Drag a clip to move the bundle; double-click it (or right-click › *Cut this zip tie*) to cut it. Ties are saved with the graph and undo like any edit.
  - **Groups** (Designer's frames): **Ctrl+G** (or right-click › *Group selected*) puts a new colored frame round the selected cards, wherever they are: some inside other frames, some outside, it binds them all. A frame is a free box: what it holds is every card, and every smaller frame, whose **center** is inside it, worked out as you go. So dragging a card out of a frame takes it out of the group, and dropping one in (or resizing the frame round it) puts it in. Drag the **strip along a frame's top** (14 px on screen; it lights up and the pointer becomes a hand) or its name to move the frame with everything inside it, nested frames and their cards too. Drag its **edges or corners** to resize it. The name sits on top of the box like Designer's and follows the zoom, kept between the **Label size** limits in the graph settings (the gear › *Frames*: smallest and largest, in screen pixels). Click the strip or name to select the frame, double-click the name to rename it; right-click the frame to rename, recolor, select what it holds, group the selection or ungroup. **Ctrl+Shift+G** removes the selected frame, or the innermost frame round each selected card; Delete with only a frame selected removes the frame, not the nodes. Frames saved before this are fitted round their nodes once when opened.
  - The **grid**: a background grid that moves and zooms with the view; cards **snap to it** (the magnet in the graph's bar, remembered; hold **Ctrl** while dragging for the opposite). **Middle or right drag** moves the view, the wheel zooms (out to 3%; when zoomed far out the cards are drawn as plain boxes with no pictures, to stay fast, as in Designer), **Home** frames the graph (**numpad .**: the selected cards).
  - The **gear** in the graph's bar opens the **graph settings** (with the same sliders as everywhere in SurfacePaint: drag, Shift for fine steps, type a value, the arrow resets it), the graph's **look**: presets (*SurfacePaint*, *Designer* with red title bars and square corners, *Light*, *Blueprint*, *Flat*) and every part of it: background, grid on / off, grid color and strength, node body, title bar, border, text and selection colors, **corner roundness**, **border thickness**, the **connector dot size** (bigger by default; the output square follows), wire colors (gray values, colors) and thickness. It is kept for next time.
  - Nodes are cards with a **big picture** of what each one makes, joined by wires (gray values and colors each in their own color). Only the **circles** take wires (dragging anywhere else on a card moves it); hovering a circle lights up its name in blue. Drag from a card's output circle (right of its picture) to another card's input (its circle or its row) to link them; drag a linked input's circle away to unlink it; drag out of a **free input's circle** to go **backwards**: drop it on a card to link that card in, or on nothing to add a node that feeds that input (it lands to the left). **Right-click a circle to disconnect it** (an input from its feeder, an output from everything it feeds). Links that would make a loop are refused.
  - **Putting a node into a link** (like Blender): **double-click a wire** and pick a node (only nodes that take an input and give an output are offered), or drop a node from the Nodes tab on a wire, or drag an unlinked card over a wire (it lights up) and let go: the node goes between the two, and the cards after it move along to make room. A card dragged over a wire goes into it whenever its output is still free and it has a free input, even if its other inputs are linked (the wire lights up first), like Blender.
  - **Blender's node keys** (with the pointer over the graph): **M** mutes the selected cards (a muted card passes its first linked input straight through, drawn faded with a struck-out name); **H** collapses them to their title bar like Blender (only their linked circles stay, on the bar's edges; the small **arrow at the left of a card's title** collapses or expands that one card); **G** grabs the selection so it follows the pointer until a click puts it down (Esc or a right click puts it back; a lone card over a wire goes into it), **Shift+D** copies the selection and grabs the copies; **Ctrl+C / Ctrl+V** copy and paste cards and the links among them (also into another graph); **Ctrl+X** dissolves the selection (the cards go, what fed them is joined to what they fed); **F** links the selected cards left to right into the first free input that fits; **L** adds the cards that feed the selection, **Shift+L** the cards it feeds, **Ctrl+I** inverts the selection; **Alt + right drag** (or **Ctrl + right drag**, or *Cut links* in the menu followed by a left drag) draws a line and cuts every link it crosses. A wire you drag **snaps to the nearest circle in reach** (an input, or an output when dragging back from an input) and only links when you let go. Dragging a wire or cards **near or past the graph's edge scrolls the view that way** (faster the further out), so a card off screen can be reached without zooming out. **Ctrl+F** (*Find a node…*) lists the graph's cards; type to filter and pick one, and the view **glides** to it and selects it. Right-click the background for Blender's menu with every general command and its key: Add, Find, Paste, Cut links, *Select* (all, none, invert, linked), *View* (frame the graph or the selection), and Mute, Collapse, Grab, Link, Copy, Duplicate, Dissolve, Group, Ungroup and Delete for the selected cards. Right-click a **wire** for *Add a reroute* (a small dot, the *Reroute* node, to bend a wire round cards), *Add a node here…* or *Cut the link*. The same commands are in the card's right-click menu.
  - **Swapping links**: pull a wire off a linked input's circle and drop it on another input that already has a link, and the two swap places.
  - **Favorites and Recent** (the Nodes tab and Shift+A): every node has a **star beside it**, gray until you click it, then yellow (right-click still works too); the Nodes tab has *Favorites* and *Recent* lists, and the quick search shows your favorites and the last eight nodes you added first. **Q** opens a list of just your favorites at the pointer (type to filter, Enter or a click adds one).
  - **Picture detail** (the gear): the pictures on the cards can be built at 64, 128 or 256 pixels, smaller for big graphs and sharper for small ones; it is remembered.
  - **Undo / Redo** keep the view where it is. Right-click a card for *Settings*, *Rename*, *Duplicate*, *Group*, *Unlink its inputs*, *Delete*.
  - **Levels** (like Designer's): Properties shows the **histogram** of what comes in (colors channel by channel over the brightness), with triangles under it for the **black, mid and white points in** (drag them; the mid keeps its place between the other two; arrow keys nudge) and triangles under a black-to-white bar for **out black and white**; **Auto level** puts the points at the darkest and lightest values coming in, **Reset** puts everything back; the exact numbers are under it. Levels works on colors too, channel by channel.
  - **Height from normal**: the reverse of *Normal from height*. It sums the slope read from the normal along eight lines out to a *Reach* and averages them, so it gets the shapes back (about 0.98 match on a noise round trip) but leaves very large areas flat; give it the *Strength* the normal was made with. The header of the graph also shows how long the last build of the pictures took (for example `6 nodes · 29 ms`).
  - **Curve** (like Designer's): Properties shows a **curve editor** over the histogram of what comes in. **Click** on the curve to add a point, **drag** a point to move it (the two end points only move up and down), **right-click** it (or Delete) to remove it, **double-click** it to put it back; the curve is smooth and never overshoots. For a color input the **All / R / G / B** tabs give each channel its own curve on top of the master one. *Reset* puts the shown curve back, *Reset all* every curve.
  - A **new node** (from the Nodes tab, the quick search, a wire) is selected and its settings open in Properties right away. **Hovering a wire** makes it thicker and blue (double-click it to put a node in).
  - Nodes: *Color*, *Value*, *Picture* (from the Library or your computer), *Material channel* (one channel of a built-in procedural), every texture generator; *Gradient* (linear, mirrored, edges, axial, radial, circular; turned and repeated) and *Shape* (square, disc, paraboloid, bell, gaussian, cone, pyramid, thorn, gradation, waves, capsule, crescent; one or a grid); *Levels*, *Auto levels*, *Histogram scan*, *Histogram range*, *Histogram shift*, *Threshold*, *Clamp*, *Quantize*, *Pow*, *Contrast / luminosity*, *Color to mask*, *Highpass*, *Invert*, *Grayscale*, *Gradient map*, *Hue / saturation*, *Color variation*; *Channel extract*, *RGB merge*, *Switch*; *Directional blur*, *Directional warp*, *Emboss*, *Edge detect*, *Swirl*, *Sharpen*, *Make it tile*, *Blur*, *Warp* (by a noise or a linked *By*), *Slope blur* (along a linked *Slope*), *Per-tile variation* (shapes from a linked *Shapes*), *Grow / shrink*, *Bevel*, *Mirror*, *Transform*, *Edges / cavities*, *Occlusion from height*, *Normal from height*; *Blend* (background, foreground and an optional mask, every blend mode, now also Difference, Divide, Color dodge, Color burn and Soft light, in Material Lab's layers too), *Height blend* (one height over another, or the mask of where it wins); and the **Material output** (base color, roughness, metallic, height, occlusion, normal). A color linked into a gray input gives its brightness.
  - **Save to Library window**: *Save to Library* (Material Lab and Material Graph) opens a window with a preview where you set the **name**, a **description**, **tags**, the **size** and whether it is a **favorite**. It tells you if the name makes a new Library material or replaces one of yours; after saving under a new name it can remove the old one (a rename; the old file goes to the Recycle Bin). **Update an existing material** (beside *Save by name*) shows a material slot: click it for a picture grid of your Library materials (with their names, by where they were made), pick one and Save overwrites it with this material, keeping its name, tags and favorite. The preview **shape list** shows each model once (Mascot Head, Suzanne, your models), not one entry per thumbnail camera; the 3D preview turns its own camera anyway.
  - **Where a material came from**: Library materials saved from Material Lab say *Material Lab* and offer *Edit in Material Lab*; ones from the graph say *Material Graph* and offer *Edit in Material Graph Editor*.
  - **Controls at a glance**: with no node open, Properties lists the graph's controls grouped (*Adding and linking*, *Selecting*, *Editing*, *Moving around*, *Views*) as two columns, the keys on the left and what they do on the right. Other long help texts in the app (the tool panels, the New project dialog, Material Lab's paint layer) are bullet points too.
  - **Space out**: select some cards (or none for the whole graph), right-click › *Space them out* / *Space out every node* (also in the background menu): the cards are pushed apart until none overlaps another, with a gap all round so the wires between them show. Each overlap is fixed the short way (sideways or up and down), so the layout keeps its shape, and cards you didn't select stay put. The gap is **Space out gap** in the graph's look menu (the gear › *Spacing*), in percent of a card's width: 35% by default, about a third of a card. It goes down to −60%: a negative gap draws the cards closer instead, shrinking the selection toward its middle (keeping its shape) until neighbors overlap by that much, and pushing apart any pair that overlaps more. Built-in materials opened as graphs are spaced out this way when they open. Ctrl+Z undoes it.
  - **Built-in materials as graphs**: every built-in procedural material (Painted Metal Worn, Brick Wall, Wood Planks and the rest) opens in Material Graph as ordinary nodes you can change, rewire and save to your Library like any graph. Open one from the start screen (Material Graph › *Built-in materials*), from a Library material's right-click menu (*Edit in Material Graph*), or from a painted layer's Material parameters (*Edit in Material Graph*, which keeps the settings you gave it). The graph builds exactly the same maps as the built-in one. Its settings that go straight into a node (colors, counts, sizes…) become the graph's **Parameters**; a setting the material works other values out of (like Wear) is baked into those nodes' numbers, which you can change directly. For this, Cells, Bricks, Weave and the new **Dots** generator have an *Output* choice (one channel, or *All channels* to pull apart with Channel extract, which now also offers Alpha), and Anisotropic noise has a *Roughness*.
  - **Emission and Opacity** on the Material output (Roblox's SurfaceAppearance supports both): link a color into *Emission* for glowing parts (lava, screens, neon) and a gray into *Opacity* for see-through parts (white solid, black gone: fences, leaves, lace). The preview glows and cuts out, the 2D view gets *Emission* and *Opacity* tabs, Save to Library carries both maps into Texture Painting (a fill layer switches its emission and opacity channels on), and Export writes them. For Roblox: Opacity's *Export* puts it **in the base color's alpha** (set AlphaMode to Transparency; by default it is written both ways), and Emission's *Export as a mask* writes its brightness as gray for **EmissiveMask** (the glow color then comes from EmissiveTint, its strength from EmissiveStrength). Material Lab's layers do not make these maps; only Graph layers do.
  - **Material output settings** (double-click the output card), after Designer's output attributes: a *Material* section with the **output size**, **normal strength** and **occlusion strength**; then for each map an **Enabled** switch (off: the graph leaves that map to the material under the Graph layer and Export skips it), what it is while **not linked** (keep the material under it, or a value of your choice; for Normal, flat), and the exported **file name** (the file is `<material>_<name>.png`). Roughness can read a linked **glossiness** map (turned over into roughness) and **export as glossiness**; Normal has the **normal format** (OpenGL Y+ or DirectX Y−), used both to read the linked normal and to write the exported one. An *Export maps…* button is at the bottom.
  - A graph material saves as a `.sfp` (it opens back in Material Graph), exports its maps and goes to the Library like any Material Lab material, so it paints on models too. (Underneath it is Material Lab's engine: a Graph layer over a plain base, which keeps the channels the output does not get.)
- **Gradients** (Gradient map, Colorize, the Gradient tool, and anything else in the app with a gradient) are edited with the editor all three apps share: click the bar to add a color, drag its mark to move it (Shift: in steps), drag it away or press Delete to remove it, double-click it for its color; a row per color with its position and value; **Reverse**, **Even**, **Desaturate**, **Invert colors** and **Simplify**; presets, with **+** to save your own (right-click one of yours to remove it).
  - **Smoothness** eases the colors into and out of each stop instead of going straight from one to the next.
  - **Pick** takes a gradient off the screen: click it, then press and drag over the colors you want (out of SurfacePaint's window too) and let go. The number beside it is how many colors it gets at most.
  - The button at the end of the tools opens the gradient in a **large window**: a big bar and the picked color's position with the whole color picker. Move it by its title, Esc closes it.
- Click a layer for its settings, double-click to rename, drag to reorder, the eye hides it; **Ctrl+D** duplicates, **Delete** removes, **Ctrl+Z / Ctrl+Y** undo and redo. *Material* settings at the bottom: random seed, normal strength and occlusion strength. *Size* is what it is built and exported at (512 to 4K; a 512 preview is built while you drag).
- **Save to Library** puts it with your materials (Custom), to use on models like any other material; it stays editable: right-click it › *Edit in Material Lab*, or *Edit in Material Lab* under a fill layer's Material settings. Until the server gets a folder of its own for them, the file is `Library\Custom Imports\Smart Materials\<name>.smart.json`. **Export maps** asks where to save the six PNG maps (starting in the Exports folder, or the last folder you used; OpenGL normal), then offers *Open folder*.
- **Material files**: **Ctrl+S** (or the 💾 button beside the name, or File › Save) saves the material as a file to keep, carry on later or give to a friend; **Ctrl+Shift+S** / File › Save as… picks another place. It is a `.sfp` file (like projects, so the app's Open window, recent files and double-click all work), holding the layers, every picture they use, the maps of the Library materials in it and a small preview. Open it with File › Open…, *Open…* on the start screen's Material Lab page, or from *Recent files* there (Texture Painting's list keeps to projects). On a computer without those pictures or materials, opening it puts them in the Library (`Custom Imports\Decals\Shared` and `Custom Imports\Materials\<name>`) and the layers use them. Without the desktop app's save window it downloads the file instead.
- Unsaved changes show as ● beside the name in the title bar; starting or opening another material asks first (Save, Don't save, Cancel). Save to Library also counts as saved.
- Your material is also kept as a draft, so leaving Material Lab (×) loses nothing.
- **One workspace at a time**: opening Material Lab closes the open project (asking to save it first) and leaving Material Lab frees everything it built, so the graphics memory holds only what you are working on. Opening or starting a project leaves Material Lab.

### New in Material Graph (Designer-style nodes)

- **2D view background** (Material Lab and Material Graph): the swatches in the 2D view's bottom right corner (the same component as UV Editing's: default, dark or light checkers, gray, white, environment) choose what shows around the tile and through its see-through parts; remembered. Spline points, the transform frame and other overlays stay inside the 2D view.
- **Every blend mode everywhere**: the Blend node, Material Lab's layer blend, the Tile generator's and Shape splatter's blending, and Texture Painting's layers and mask effects all list the full set: Normal, Replace, Disable, Average, Multiply, Divide, Inverse divide, Darken, Linear burn, Color burn, Darker color, Lighten, Screen, Color dodge, Add, Lighter color, Luminous add, Glow, Overlay, Soft light, Hard light, Vivid light, Linear light, Pin light, Hard mix, Subtract, Inverse subtract, Difference, Exclusion, Signed add, Negation, Reflect, Tint (hue), Saturation, Color, Value and the three normal-map modes (graph and layers). Masks skip only the normal-map ones.
- **Transformation 2D** (was *Transform*): rotation, scale, offset, skew and mirrors, a **tiling mode** (none, horizontal, vertical or both, with a **matte color** around), **filtering** (bilinear or nearest) and quick buttons (90° cw, 180°, 90° ccw, Mirror H/V, ×2, /2, Reset). Select the node and its **frame** shows in the 2D view: drag inside to move (Ctrl: sixteenths), a corner to scale (Shift: evenly), a side to stretch, just outside a corner to turn (Shift: 15° steps).
- **Stretch X / Y** on shapes: Shape, Polygon, Star, Starburst, Scales, Shape splatter, Studs, Inlets, Splatter circular, Spiral, Bubbles and Rings squash or widen each shape (Y follows X until the pair's lock is opened).
- **More variations**: Shape adds Ring, Star, Cross, Diamond, Polygon, Heart, Hemisphere, Rounded square, Triangle, Torus and Dome square (with Thickness and Sides); Gradient adds Square, Diamond, Spiral, Conical mirrored, Smooth, Sine waves and Steps; Weave generator adds Herringbone twill, Diamond twill, Rib, Oxford, Steep twill and Random.
- **New generators**: Fibers 1, Fibers 2, Fibers: wavy hair, felt and streaks (density, length, width, softness, angle and its randomness, waviness, layers, max or add); Weave 2 (cords); Cube 3D; Waveform; Spiral; Crosshatch; Bubbles; Rings; Mosaic (squares split at random); Knit.
- **New filters**: Multi-directional warp (average, max, min or chain, with an Intensity input), Non-uniform directional warp, Non-uniform blur, Anisotropic blur, Radial (zoom) blur, Spin blur, Cartesian to polar, Polar to cartesian, Distance, Histogram select, Replace color, Gradient dynamic, Pinch / bulge, Ripple, Tile random offset; Normal invert, Normal normalize and Normal intensity (Channels); Dissolve (Blending).
- The **Picture** node is now called **Image**.

### Simulations, Formula and more (Material Graph)

The **Simulations** category of the Nodes tab holds nodes that grow or wear a pattern step by step. They work at a fixed size of their own, so the cards, the previews and a 4K export show the same result, and they wrap round the tile's edges.

- **Reaction diffusion** (Simulations): coral, brain, fingerprint, spots, holes, worms and scattered spots, or your own feed and kill. *Line up* turns it into zebra stripes, *Growth* stops it while it is young, *Pattern map* changes from one pattern to another over the tile, and *Where it grows* keeps it inside a mask.
- **Erosion** (Simulations): rain cuts gullies into the linked height (rain, gully size, wear, settling, straightness, slumping, steepness; *Hard rock* protects parts). Gives the height, the **water flow**, the **settled rock** and the **wear**, for coloring.
- **Crack growth** (Simulations): dried mud, glaze, broken glass from a hit, or branching. Cracks stop where they meet another and younger ones are thinner; *Even plates* sets how alike the plates are. Gives the cracks, a height with curled edges, the distance to a crack, or the plates (into Flood fill). Drawn as lines: sharp at any size.
- **Phasor noise** (Noises): clean ripples that split and join, with six profiles (dune, sharp ridge, round cords…), bent by a *Direction map* and sized by a *Size map*; also gives Gabor noise.
- **Voronoi pro** (Noises): first and second distance, F2 − F1, true edge distance, finished stones (gap, bevel, roundness, height random), a random gray or color per cell, the cell's position, or a linked picture's color at each cell; four ways to measure distance, size random and smooth cells.
- **Water level** (Filters): floods a height up to a level, with ripples, depth color, a dark wet edge and foam. Gives the height, water mask, depth, wet ground, base color and roughness.
- **Formula** (Adjustments): type your own math for every pixel from up to four inputs (`a b c d`), the position and four sliders (`k1` to `k4`), with named values over several lines. Mistakes are told in words as you type; examples and a list of what you can write are in Properties.
- **Other output** (Channels): another output of the card linked into it, with the same settings (an Erosion's flow beside its height, a Water level's color, height and roughness). Right-click a card › **Add another output of it**. It works with every node that has a *Gives* or *Output* setting. A card and its Other output cards go into a sub-graph together.
- **The start screen switches at once**: the pictures of the starting points are drawn in the background the first time and kept on disk, so the Material Lab and Material Graph pages no longer wait for them.
- **Starting points** (start screen › Material Graph): **Brain coral**, **Canyon rock**, **Sand dunes**, **Dragon skin**, **Dried mud** and **Swamp**, each built with these nodes.

### Splines and paths (Material Graph)

The **Splines & paths** category of the Nodes tab has Substance Designer's spline tools. Splines are their own kind of wire (orange-yellow sockets); linked into an ordinary picture input, a spline shows its **Preview** (thin lines and its points).

- **Make them**: **Spline (Poly Quadratic)** (points that pull the curve toward them; each has Height, Smoothness and Thickness, listed under *Points properties*), **Spline (Cubic)** (points with Bézier handles), **Spline (Drawn)** (freehand strokes), **Spline Circle** (circles, ellipses, arcs), **Spline Shape** (ready-made paths: star, polygon, heart, rounded rectangle, wave, zigzag, spiral, infinity, flower, gear, arrow, cross, drop, crescent, lightning), **Text to Spline** (any installed font, bold/italic, size, spacing, line height, rotation; letters and their holes), **SVG Path to Spline** (paste a path's `d`, or *Load an .svg file…* for its paths, rectangles, circles and polygons) and **Mask to Spline** (traces the light shapes of a picture). Makers with a spline linked in add theirs after it (*Append input spline*).
- **SVG node** (Inputs): an SVG drawn exactly as the browser draws it (fills, strokes, colors, opacity, text, transforms), at 512–4096 px, over a background color or as an alpha mask, proportions kept or stretched (no Repeat setting: tile it with a Transformation 2D node). **SVG to Spline** reads the same full documents (paths, rectangles, circles, ellipses, lines, polygons, groups and their transforms) and puts the splines exactly where the SVG node draws the shapes.
- **SVG editor window** (*✎ SVG editor…* in an SVG or SVG to Spline node's Properties): a floating window like the code window, with its own view (wheel zooms around the pointer, middle drag or Space + drag pans, **5** fits the page, **3** the selection, **1** is 100%) and its own undo (Ctrl+Z, Ctrl+Shift+Z). **Apply** (Ctrl+S) puts the drawing into the node (one undo step in the graph), **Done** (Ctrl+Enter) applies and closes, **Cancel** asks once before dropping changes. The stage has the same background swatches as the 2D views, an optional grid with snapping, *Wrap preview* (the drawing repeated around the page, as the tile repeats) and the page size.
  - Tools down the left: **S** Select (Shift+click, box select, Ctrl+click inside groups; drag moves, corners scale, Shift or Ctrl in proportion, Alt from the center; sides stretch, Shift or Ctrl on a side scales in proportion too; just outside a corner turns; X, Y, W, H typed in the bar), **N** Nodes (drag nodes and handles, box select nodes, double-click a curve to add one; Cusp / Smooth / Symmetric, line the selected nodes up, Line / Curve, Add, Delete, Break, Join), **R** Rectangle, **E** Ellipse (Ctrl: square / circle, Shift: from the center), **\*** Star and polygon (corners, spoke, rounded, randomized), **I** Spiral (turns, divergence, inner radius), **B** Pen (Bézier: click corners, drag curves, click the first point to close, Backspace removes the last point), **P** Pencil (smoothed), **C** Calligraphy (brush strokes as filled shapes, thinner when fast), **T** Text, **A** Spray (copies of the selection, with scale and turn jitter), **D** Dropper, **M** Shape builder (Illustrator's: the selected shapes are cut into the regions their outlines make; drag across regions to merge them, Alt + drag deletes them, a click cuts one out). Every icon is a filled two-tone icon like the rest of the app.
  - **Snapping** like Illustrator's smart guides: a moving object's edges, middles and center line up with other objects, the page and path nodes, with pink guide lines and a label of what it snapped to; drawing tools, dragged nodes and box handles snap their point. The arrow beside **Snap** (%) opens Inkscape's snap menu: bounding box corners, edge middles, object centers, nodes, the page, smart guides, the grid (while shown), and the reach in pixels. Alt while moving skips snapping.
  - **Panels you can move**, like Painter's: Layers on the left, Fill and stroke, Text, Path, Corners, Align and Repeat on the right, each a tab. Drag a tab onto other tabs to group it, onto the top or bottom half of a panel to stack it there, onto a column, or anywhere else to float it (the float button does that too; a floating panel's button docks it back). Columns resize at their edge; the layout is remembered.
  - **Layers**: big rows with a picture of each object, a folder icon for groups (the arrow opens and closes them) and a path or text icon for the rest; show / hide and lock buttons; click to select (Shift or Ctrl adds), double-click to rename, drag to reorder or onto the middle of a folder to put it inside (it stays where it is on the page).
  - **Text** (T): the same text as Texture Painting's text and decals, in the Text panel: rich text with colors, bold, italic and underline per letter, any installed font, alignment, outline, letter spacing, line height, bend along an arc, gradient fill, drop shadow and glow, plus a size. Select a text and a path to run the text along the path (with a shift along it). Plain SVG text from a file can be turned into rich text.
  - **Live corners** like Illustrator's: in the Node tool every corner has a dot; drag it to round that corner (or every selected one). The rounding stays editable (the path keeps its sharp base). *Corners › Round* rounds the selected nodes or every corner of the selected shapes.
  - **Fill and stroke**: each has a dropdown (None, Flat color, Linear gradient, Radial gradient) and always its color below it (picking a color turns a None fill on). Gradients use the app's own gradient editor (any number of colors, Reverse, Even, and *Edit gradient…* for the Gradient Editor window with its color picker and Pick gradient), plus angle, or radius and center, and what happens beyond the ends; fill and stroke opacity. The stroke also has width, dashes, caps, joins, Inkscape's start / end markers (arrow, triangle, dot, square, diamond, bar) and **custom strokes** like Illustrator's brushes: width profiles (taper both ends, taper start / end, bulge, teardrop, ink, pinched) and patterns repeated along the line (dots, rounded dashes, chevrons, zigzag, wave, stitches, cross stitch, chain, arrows, hearts). **Draw a custom stroke…** opens a pad to draw your own: drag across the band for a width profile, or draw a motif in the box (closed loops fill, open strokes get a thickness) with its length and gap, with a live preview. **Paste an SVG** into the motif box (Ctrl+V while the pad is open, the *Paste SVG* button, or *Load .svg…*): whole SVG documents or bare path data, from Inkscape, Illustrator, Figma or a text editor; filled shapes keep their shape and stroked ones become their outline. Anything the browser can draw comes through: when the shapes cannot be read as vectors (text, embedded pictures, unusual markup) the pasted SVG is drawn and its outline traced. Shapes copied in the SVG editor (Ctrl+C) go to the system clipboard as SVG too, so they paste here or in other apps. The first piece fills the box and sets its length. Every piece, drawn or pasted, can be clicked and changed with the app's transform box: drag to move, corners scale (Shift: freely), sides stretch, just outside a corner turns it (Shift: 15° steps); Ctrl+D duplicates, Delete removes. A custom stroke stays live: edit the line and it follows. Then opacity, blur and blend mode for the object.
  - Every tool has the same hover card as Texture Painting's tools (what it does, how to use it, its key).
  - **Path** (Union, Difference, Intersection, Exclusion, Division, Cut out, Combine, Break apart, Outline stroke (dashes included), Object to path, Reverse, Simplify, Outset / Inset by an offset, Roughen; results are fitted back into smooth curves with real corners), **Align** (to the selection, the page, the first or last selected, the biggest or smallest object: align edges and centers, center on the page; distribute left / right / top / bottom edges, centers, or equal gaps (or a set Gap); same width, height or size; stack across or down; exchange positions; remove overlaps; scatter at random), **Repeat** (Radial copies around the page or the selection, Grid, Mirror, **Wrap copies**: copies across the page edges so the tile repeats without seams, Jitter). Ctrl+G / Ctrl+Shift+G group, Ctrl+C / X / V, Ctrl+D, arrows nudge, [ ] turn 15°, H / V flip, Page Up / Down / Home / End order. Code, Load and Save are in the top bar.
- **SVG code window**: **</> Code…** in Properties (or the editor's top bar) opens the SVG as formatted, colored XML in a window in the middle of the screen, with line numbers, a live validity check, Format, Copy, Load/Save .svg and Apply (Ctrl+S).
- **More spline nodes**: **Spline Weave** (plain, twill 2/2 and 2/1, satin, basket, herringbone, oxford; threads X/Y, over/under heights, thickness, waviness, weft and/or warp), **Spline Offset / Outline** (parallel copies on either side, or a closed outline with round ends for Spline Fill), **Splines from Flow** (streamlines following a vector or angle map) and **Paths from Texture Painting** (in Texture Painting, right-click a path in the viewport's Paths list › *Copy as UV splines* or *Copy all*, then *Paste copied paths* on the node).
- **Draw splines on the 3D preview**: with a Spline (Drawn), Poly Quadratic or Cubic node selected and ✎ Draw on, drag on the 3D preview: the stroke follows the shape's UVs.
- Node pictures now keep up while you drag a point, a handle or a slider (they used to wait until you stopped).
- **Woven fabric (splines)** is a Material Graph starting point (start screen › Material Graph): weft and warp threads from two Spline Weave nodes, whose point heights take them over and under, laid out as yarn by Spline Mappers, colored indigo and cream where each is on top.
- **Draw and edit them in the 2D view**: select a Poly Quadratic, Cubic or Drawn node and its points show over its result. Drag a point (Ctrl snaps to a 1/32 grid), click the curve to add a point there, double-click to add one at the end, right-click (or Alt+click) to remove one; Cubic points have handles (Alt breaks the pair). **✎ Draw** (or **D** over the 2D view) sketches freehand: a Poly Quadratic takes the stroke's shape, a Drawn node collects strokes (*Clear* in Properties).
- **Change them**: Spline 2D Transform, Spline Append (with flips), Spline Merge List, Spline Select (one, a range, trimmed start/end), Spline Sample Height and Spline Sample Thickness (from a picture, in texture space or along the spline), Spline Warp (pushed sideways by a picture), Spline Bridge (2 Splines) and Spline Bridge (List) (splines running across, or in-between copies), Scatter Splines on Splines.
- **Draw with them**: **Spline Render** (lines over a background: thickness in image units, pixels or from the spline, flat/round/bell/ridge profile, solid, gradient or height style, random luminance, random cut segments, Max or Add), **Spline Fill** (all together with holes, nonzero or even-odd, or each spline with its own value), **Spline Mapper** (Grayscale and Color: a picture laid along the splines as a plane, half cylinder or cylinder, with twist; gives color, height, UV or an ID per spline), **Scatter on Spline** (Grayscale and Color: built-in patterns or up to four Pattern inputs, by amount or spacing, duplicates, size from thickness, start/end attenuation, offsets, rotation with the tangent, random luminance, mask random), **Spline Flow Mapper** (a vector map following the splines, for Vector warp) and **Spline Bridge Mapper** (a picture laid across a list of splines).


## Blender to SurfacePaint to Roblox

1. Export your mesh from Blender as FBX, OBJ, GLB or glTF (for a .gltf with separate files, pick the .gltf by path, or upload it together with its .bin and textures).
2. In SurfacePaint, **File › New**, pick the file (Browse… opens the Windows picker), choose a texture size.
3. Paint. Every time you export again from Blender to the same file, SurfacePaint reloads the mesh and keeps your layers.
4. **File › Export textures** writes `_ALB`, `_NOR`, `_RGH`, `_MET` and `_EmissiveMask` PNGs plus a Luau snippet into `Exports\<name>\`.

If the mesh had no UVs (or you pressed *Generate new UVs*), tick **Mesh with these UVs** when exporting and import that `.obj` into Studio, so the textures line up.

## The window

**Workspace tabs** (like Photoshop's document tabs) sit in the menu bar: **Texture Painting**, **Material Lab** and **Material Graph**, each shown while something is open in it, with its name and a ● for unsaved changes. Click one to switch. The workspaces you are not in are **unloaded**: a painting project is packed into memory (what Save would write) and its video memory freed, then opened again when you click its tab (its undo history starts over); if it has unsaved changes it is also autosaved, so it can be recovered. Material Lab and Material Graph keep their material and undo and free their video memory when you leave. Opening Material Lab or Material Graph from anywhere sets the painting project aside instead of closing it. **Drag a tab** sideways to reorder the tabs (the others slide out of the way; the order is kept; right-click for Move left / right, Reset the order and Close). **UV Editing** has a tab while it is open: switching to Texture Painting keeps it, closing it (Apply, Cancel or ✕) removes it. Material Lab and Material Graph have no close button of their own any more: their tab's ✕ closes them. **✕** (or a middle-click) closes a tab, asking about unsaved changes; the grid button at the left shows the start screen with everything kept. The **+** after the tabs opens the start screen to start a new project or material.

**Quick search** (**Shift+/**, also Help › Quick search; **Ctrl+Shift+P** opens it on Actions): one box over everything. It finds every menu command, tool, shortcut command, panel and Preferences page (with its shortcut). It also finds the **layers** of the texture set (with their masks, mask effects and decals: Enter selects one), every **setting Properties shows** for what is selected (Enter opens its section and group, scrolls to it and lights it up, even behind another tab), and the Library's **assets** (a material adds a fill layer, a smart material a folder, a decal becomes the decal's picture, an alpha the brush shape). Every word you type must match. **Tab** steps through All, Actions, Layers, Settings and Assets; ↑ ↓ and Enter pick; what you ran recently comes first.

The quick search box, the shortcuts editor (Preferences › Shortcuts: presets, **Save as…** under your own name, Change, +, ↺, Find by key, Reset all) and the sections' ⋯ menu (Reset to defaults, Open only this one, Fold all, Open all) and ? help are the same in every Forge app. Where Properties is wide (docked at the top or bottom, or a wide window) its sections sit side by side.

**Tooltips** are the app's own: they show after a short rest (at once when moving from one to the next), with shortcuts drawn as keys.

**Icons**: the program icon (`desktop/app/icons/icon.ico`, from `brand/logo.png`) is now inside `SurfacePaint.exe` too, so Explorer, the taskbar and the title bar show the new logo (the exe still on the old one was the only place it was missing); the `.sfp` project icon is `project.ico` (also in `app/src/icons`). After changing the logo run `tools/brand_icons.py`, then rebuild the exe (`desktop/README.md`) or run `tools/patch_exe_icon.py` (REBRAND.md). Windows may keep showing the old icon for a while from its icon cache: restart Explorer or rename the exe once.

**Status bar** (the strip along the bottom): **right-click** it to choose what it shows. The list has the active tool, triangle count, texture set and size, layer count, current layer, save state (with the autosave time), undo and redo steps, hidden parts, view layout, GPU memory, library size, server connection and the **version** (`SurfacePaint 0.2.0`; hover it for the build time). Each entry toggles with a click and the menu stays at the same spot, so you can switch several in a row; pointing at an entry makes that item blink in the bar. *Show all* turns everything on and *Reset* returns to the default set. The choice is kept between sessions. The version comes from `app/package.json` when the app is built.

**Slow jobs** (opening, saving, exporting, baking, switching workspaces, Save to Library) show a moving bar with what is happening above the status bar, and the busy pointer.

The **picked tool** in the tool strip sits on a darker square (20 % black) with its icon in the theme's accent color.

**Icons**: SurfacePaint has its own program icon and an **SFP** project-file icon (from `brand/`). The window logo and
the project-file icon are live; the icon built into `SurfacePaint.exe` changes the next time the desktop app is rebuilt
on Windows (REBRAND.md). If Explorer still shows the old project-file icon, it is Windows' icon cache.

The window is laid out like VectorForge's and MotionForge's, and starts arranged like Substance Painter 9/10: Assets on the left, the 3D and 2D views in the middle, and Texture sets, Layers / Set settings and Properties on the right. Display, History and Log are icons on the panel strip.

- **Move any panel** by dragging its tab. Near the top or bottom of another panel the panels move apart and the lit room is where it docks; over its middle, or among its tabs, it joins as a tab. It can dock on all four sides, up to three columns deep on the left and right; on the **panel strip** it becomes an icon (click it and the panel pops out); anywhere else it floats as a window. Over the views a **compass** offers the four sides. The **≡** on a panel has the same choices as a menu.
- **» above a column** folds it to icons and opens it again. The strip's own » shows its panels in full; drag its edge for names beside the icons. Double-click a panel's bar to fold just that panel.
- **The Tools panel, the panel strip and the tool bar move too**: drag their grips (the dots). The Tools panel has one, two or three columns (its »); drag a tool to reorder it, or onto another to share a button (hold that button, or right-click it, for the rest). **•••** opens *All Tools*, where tools are added and taken off.
- **The tool bar** on top has the settings you change most for the tool in hand (size, flow, opacity, spacing, shape); Properties has all of them. With a fill or decal layer selected it says where a stroke would go.
- **Workspaces** (the button at the right end of the menu bar, or *Window › Workspace*): *Substance default*, *Substance classic* (Assets below), *Properties on the left*, *Compact* (two sections on the right, the rest behind icons) and *Big viewport* (every panel an icon). Each remembers how you leave it; *Reset* puts it back, *New workspace…* saves your own. Texture Painting, UV Editing, Material Lab and Material Graph each have their own.
- **Sections** inside Properties fold with a click (Ctrl+click: all of them; **Alt+click**: open that one and fold the others; the ≡ beside the search: fold or open all) and move by the grip at their right end. A folded section says what is in it at the right end (*size 40, flow 90 %*, *original*, *2 effects*).
- **Rows are tighter** than before 0.16 (slider rows 32 px apart instead of 40, smaller previews). *Preferences › Interface › Roomy rows* brings the old spacing back, and **Interface size** (80 % to 150 %) scales everything; the 3D and 2D views stay sharp.
- *Preferences › Interface › Drop snapping* sets how hard dragged panels, tools and layers are pulled into place.
- Closed panels come back from the **Window** menu.
- Help › *Check for updates* looks for a newer version; the button that appears in the menu bar hands the update to Forge Studio's launcher (see the suite's README).
- F1 shows 2D + 3D, F2 2D only, F3 3D only, F4 swaps them, with the pointer over the viewport; **anywhere else F2 renames** the selected layer (the same in Material Lab, where F2 over the previews shows only the tile, and in Material Graph, where F2 over the graph renames the selected node, like Blender). With both showing, **drag the bar between the two views** to change their sizes (double-click it to reset; the split is remembered). The sun button in the 3D header turns the emissive glow preview on and off.
- **Painting / Baking**: the two icons next to the view selector in the top bar (or Ctrl+B).
- **Channel solo**: the colored dots in the 3D header show one channel at a time (click again for the material).
- **Texel density**: Texture set settings › Mesh & UV shows pixels per unit and has a *Texel density* view (blue blurrier, red sharper). UV overlap, UV checker and Texel density are toggles: press again to return to your previous view.
- **Roblox daylight** (Display settings): an approximation of Studio's default lighting.
- **Post effects** (Display settings): depth of field, color grading and a vignette for screenshots. They never change the exported maps.
- The bottom-left status line shows the triangles, texture set, selected layer and whether there are **unsaved changes**.
- **Glow under other layers**: a base color painted or filled on top hides the emission underneath, in the viewport and in the exported emissive map. Untick *Layers on top cover the glow below* in Display settings for Substance's behavior (emission shows through layers that paint no emissive).
- **Environments**: Display settings lists the skies in `Library\Presets\HDRIs` (18 Poly Haven skies are included) and `Library\Custom Imports\HDRIs` (drop your own .hdr or .exr files in there).
- **Lighting** (one setup shared by every 3D view: Texture Painting's viewport and the Material Lab and Material Graph previews, so a material looks the same everywhere). The defaults are brighter and have more depth than before: a stronger sun (3.2) over a softer fill from the environment (0.8), **soft shadows** from the sun (*Shadows* and *Shadow softness* in Display settings; they also fall in the Lab and Graph previews), and the **Neutral** tone curve, which keeps your base colors as painted instead of washing them out (*Exposure 1* is now equally bright on every tone curve). Picking an HDRI:
  - *Balance the sky's brightness* (on) brings a dim or bright sky to the studio's level, so a dark sky no longer leaves the model dark (most skies were 2–5× dimmer than the studio).
  - *Sun from the sky* (on): when the sky has a sun (or a strong lamp or softbox), the sun moves to where it is in the picture and turns with the sky, so shadows and highlights match the background. *Put the sun on the sky's sun* puts it back after you move it. The sky's own sun is taken out of its soft light (the picture behind keeps it), so it is not counted twice.
  - *Sun takes the sky's color*: a sunset sky gives a warm sun, a cold sky a cooler one.
  - The background color is shown exactly as picked whatever the tone curve.
  - Projects saved before this get the new defaults once when opened (values you had changed yourself stay as they were). In Material Lab and Material Graph, dragging the light with a sunny sky turns the sky and its sun together.
- **Sun tool** (6 or U): click a spot on the model and the sun turns to shine straight onto it. Its strength and height are in the tool bar and Display settings; untick *Follow environment* to keep it fixed when you rotate the sky.

## Brush

**Colors**: the eyedropper in the color picker (and the eyedropper button beside *Pick from model*) takes a color from anywhere on the screen, also outside SurfacePaint's window: click the pixel; right-click or Esc cancels. In the desktop app the click is only used for picking.

**Brush keys, as in Substance Painter:** Ctrl + right-drag changes the size (sideways) and hardness (up and down); Ctrl + left-drag changes the flow (sideways) and angle (up and down), in the 3D and 2D views, with the values shown by the cursor. With the Clone tool, a Ctrl+click that does not move still sets the source. **D** turns **Lazy mouse** on and off: the brush trails the cursor on a string (its length is *Lazy distance* in the Brush section) for smooth, steady lines; the string shows while you paint. The Decal tool is on **5**.

**Straight lines:** Shift+drag draws a straight line (15° steps; hold Ctrl for any angle) and Shift+click continues from where the last stroke ended, in the 3D view and in the 2D view.

**Snapping** (the magnet in the top bar, or **Shift+Tab**): brush starts and line ends, path points, and decals and text land on the nearest mesh vertex or wireframe edge in the 3D view, or on a UV island border or corner in the 2D view, when one is within reach. A small yellow mark shows where (a square on a corner, a circle on an edge). Right-click the magnet (or its arrow) to choose what it snaps to and how far it reaches. A moved decal snaps by its center.

With an alpha picked, the cursor shows that alpha on the surface, turned the way the next stamp will land (brush Angle included). **Material › Paints into** sends the brush to one channel in a click; *Normal* paints relief only.

## Navigating while you edit

With the decal or path tool, the view headers get **Hand** (drag to pan) and **Zoom** (drag up to zoom in) buttons, so you can move around a decal or text without touching it. Holding **Space** pans with any tool.

## Number boxes

Every value box takes typed numbers, also past the end of its slider, up to 10× its end. Only true percentages such as opacity, flow and hardness stay between 0 and 100. With the box selected, the mouse wheel steps it (Shift: 10 steps). Sliders all work the same way, like Substance's: **drag the name** to scrub the value (relative to where it was), or drag the bar; **Shift** while dragging is fine control, **Ctrl** snaps to twentieths of the slider; **double-click** the name or bar to type a value; **right-click** resets it to its default (on settings that can be exposed as parameters, the right-click menu has *Reset to default*).

**Reset arrows:** a value that differs from its default shows a small blue arrow next to its name. Click it to put that one value back (sliders, number boxes, color boxes and the brush angle; layer changes can be undone as usual).

## Properties

One panel. Its sections follow **the last thing you picked**, named at the top with the way to it (*Rusty metal › Mask › Edge wear*; click a step to select it).

| Picked | Sections |
| --- | --- |
| Paint layer | The tool's own options (Path, Clone…), Brush, Alpha, Screen stencil, Material, Color adjustments, Layer effects, Layer UV transform |
| Fill layer | Texture / UV, 3D Projection / Transform, Material, Adjustments, Color adjustments, Layer effects |
| Decal | Texture / UV, 3D Projection / Transform, Material, Finish, then its layer's Color adjustments and Layer effects |
| Mask, or paint in it | The tool's own options, Mask (with the **Paint value**), Brush, Alpha, Screen stencil |
| Mask effect | That effect's settings |
| Folder | Folder, Layer UV transform |
| Sun light, Hide parts, Geometry mask, Select | That tool's settings, until you pick a layer again (a button at the top goes back to them) |

**Filter tabs** under the search (like Substance's): *All*, then *Tool*, *Mask*, *Effect*, *Brush*, *Alpha*, *Texture*, *Projection*, *Material* and *Layer*, only those the selection has. A tab shows only its sections; clicking it again (or All) shows them all. Each kind of selection remembers its tab (the brush tab on paint layers, All on fills…). In All, scrolling lights the tab of the section at the top. Searching always looks through every section, whatever the tab. Narrow panels show the tabs as icons.

**Brush keeps seven settings in view** (Size, Flow, Stroke opacity, Spacing, Hardness, Angle, Follow path); the rest fold into groups that say what is in them while folded: *Size and flow limits*, *Shape and jitter*, *Surface* (*Wrap, 120°*), *Pen pressure*, *Lazy mouse* and *Edges only* (their on / off switch is on the group's heading: on opens it, off folds it), *2D view* and the *Stroke recorder*. A dot marks a group changed from its defaults. *Screen stencil* has its switch on its heading too. The save button on Brush's heading saves a brush preset.

**Brush, Alpha and Screen stencil show only where strokes land.** A fill or decal layer holds no strokes: the first one on a fill goes into its mask, and the selection goes there too; on a decal it makes a paint layer above it. Until then the brush's size and flow are in the tool bar. A fill's or decal's *Layer UV transform* shows once it is in use, or when you search for it. The search box filters the settings of whatever is selected.

A fill layer's **Material** section works like Substance's: the row of channel switches (color, height, rough, metal, nrm, emiss, op) picks what the layer changes, then one slot per channel. A channel is a plain color or value until you drop an image on its slot from the Assets panel (an alpha, a decal, or a material, whose map for that channel is used) or click the slot to pick one; **Texture / UV** then flips, tiles, turns and moves it, and value channels get Black / White / Invert. **Color adjustments** (Original, Grayscale or Tint, then Hue, Saturation and Value) recolor a layer as it is blended in, without repainting. Arrangements from before 0.15, when Tool properties was a panel of its own, open with the one panel in its place. Symmetry is in the top bar.

## Assets

The Assets panel works like Substance's: *All libraries* at the top, the search box (the chip shows the type you are filtering; × clears it) and a row of type tabs: all assets, favorites, smart materials, materials, alphas, decals, environments, smart masks and brush presets. Docked wide at the bottom, the search sits on the left and the tabs on the right. The bottom row switches between thumbnails and a list, sets the thumbnail size, rescans and opens your Custom Imports folder.

- **Thumbnails** are drawn once and kept in `Library\.cache\thumbs`, named by what they show (the asset's settings, the preview model and the version of the drawing code). The shelf only loads those small pictures; a missing one is drawn the first time it scrolls into view, and only that picture changes on screen. A changed preset, another preview model or an app update simply asks for new pictures. Resting the mouse on a material, smart material, generator or filter shows it drawn large.
- **Add assets** (the **+** at the bottom, or drag files from Explorer onto the panel): drop what you downloaded and SurfacePaint sorts it. Texture maps of one material (base color, normal, roughness… or a .zip download) become a material, a picture on its own a decal (or a brush alpha when it is gray), .hdr / .exr files an HDRI. Every guess (and each map's channel) can be changed before *Import*; files are copied into `Library\Custom Imports`.
- **Update a saved preset**: right-click a layer › *Update smart material*, a mask › *Update smart mask*, or a generator / filter's menu › *Update the preset it came from*. Your own presets are written over; a shipped one gets your version beside it in Custom Imports.
- **Right-click** any asset to add it to your **favorites** or give it **tags**. Typing a word finds names and tags; `#rust` finds only that tag.
- **Brush presets**: *Save as preset…* at the top of the Brush tab keeps the brush, its alpha, the material and the tool in `Library\Custom Imports\Brushes`. Double-click one to use it.
- **Smart masks**: right-click a layer's mask › *Save as smart mask…* keeps its generators, fills, levels and filters in `Library\Custom Imports\Smart Masks`. Drag one onto a layer (or double-click with a layer selected) to put that mask on it.

## Painting tools

**Drag a tool** up or down the tool strip to put it where you like (right-click: *Reset the order*).
Hover a tool in the tool strip for a card that explains it and how to use it (it stays open while the mouse is on it).

- **Straight lines**: Shift+drag draws a straight line along the surface, in 15° steps (hold Ctrl for any angle). Shift+click continues from where the last stroke ended.
- **Pen pressure curve** (Brush tab): drag the two points, or pick Linear, Soft, Firm or S-curve.
- **Seams**: *Paint across UV seams without gaps* (on by default) carries each stroke a few pixels past its UV island so no line shows at a UV split.
- **Screen stencil** (Alpha tab): tile an image over the view; the brush only paints where it is white, like spray paint through a stencil.
- **Particles** now really simulate: rain, drips, dust, splatter and sparks fly, fall, bounce and run with gravity (world down or screen down), drawn as they move, and paint where they land or slide. The stroke finishes when the last particle settles.

- **Projection** (8 or J): pick an image (a decal, a material's color map or any file). It sits over the 3D view and painting puts it onto the model under the brush. Hold **S**: left drag moves it, right drag scales, middle drag turns it. Base color comes from the image; the other channels from the Material tab.
- **Clone** (9 or O): Ctrl+click to choose where to copy from, then paint. It copies what you see there (all layers). *Aligned* keeps the same offset between strokes.
- **Smudge** (0 or N): smears the selected layer's paint along the stroke.
- **Particles** (Q): drips that run down the surface, rain streaks, dust that settles on surfaces facing up, or splatter. They leave the brush material.
- **Procedural brushes**: the Alpha section (and the brush-shape menu in the top bar) has **Images**, **Procedural** and **Stamps**. Procedural brushes are drawn from settings instead of a file: *Shapes* (circle, square, polygon, star, ring, cross), *Noise and grunge* (clouds, grunge, speckles, spray, cells) and *Scratches and lines* (scratches, brushed lines, cracks). The **orange gear** next to the brush opens its settings (size, softness, counts, seed…); every change redraws the brush at once, and brush presets keep it.
- **Height stamps**: rivet, bolt, screw, dent, plate, panel seam, vent and hole paint raised or **sunk** detail into Height (the app turns height into normal detail). Picking one switches the brush to Height only; picking another brush puts your channels back. Raised / Sunk, Depth and **Stamp mode** are behind the gear: with Stamp mode on (it starts off), each click places one stamp, and dragging while the button is down sizes and turns it (the brush size comes back afterwards). Stamp mode works with any brush shape (Alpha section). Procedural brushes carry a small orange gear on their thumbnails and have their own **Procedural brushes** category in the Assets panel (double-click one to use it).
- **Your own Library assets** (Custom Imports) can be deleted: right-click the card › *Delete (to the Recycle Bin)*. Presets cannot be deleted. Right-click a material, smart material, generator or filter card › *Preview model* (or Edit › Preferences › Thumbnails) to draw their thumbnails on the sphere or on a model of your own (*Add a model…*: a .glb, .obj or .fbx copied into Library\Custom Imports\Preview Models); each kind has its own choice.
- **Generators** added after the first set: **Auto stitch** (rows of stitches along part seams, UV seams, borders and creases, no bake needed), **Peel paint** (bare patches, their lifted rims, or the paint left), **3D linear gradient** (between any two points of the model's box: linear, mirrored or repeating bands), **Dripping rust** (drips running from creases with stains at the source), **Mask editor** (edges, cavities, occlusion, direction, gradient and noise mixed in one mask) and an upgraded **Light** (any angle, edge highlights, breakup). **Dirt** now also fills creases, can gather on faces turned one way, is wiped off edges and has a second, finer grunge. Generators with a direction can use a *Custom angle* (turn and height).
- **Noise and wear generators** after Substance's library: **Perlin noise** (with a *Fractal* switch: octaves and roughness; presets *Perlin Noise* and *Perlin Noise Fractal*), **Voronoi** (distance, borders, flat cells or distance to the borders, disorder, *Fractal*; presets *Voronoi* and *Voronoi Fractal*), **Anisotropic noise** (thin streaks along a direction; *Radial* makes rays or rings around it, preset *Anisotropic Noise Radial*), **Clouds** (soft, puffy or wispy), **Directional noise** (soft noise smeared along a direction, with waviness), **Fiberglass edge wear** (edges fraying into fibers) and **Metal edge wear** (thin bright edges with fine scratches, kept out of occluded corners; the *Metal Edge Wear* preset now uses it). **Dripping rust** has a *Taper* (wide at the source, a point at the tip); the *Dripstone Rust* preset uses it. In Substance these noises are procedural textures; here they are generators, so they work in masks and with fills.
- **Image input** (every generator, under *Input*): a baked map (curvature, occlusion, thickness, height), another layer's mask, or a picture from the Library (tiled). Use it as a **Mask** (the generator only where the input is white), as the **Curvature** (edge wears, edges, dirt and the stitches' detail follow it instead of the baked curvature: paint or generate your own edges), **Add** it, or **Cut out** with it; with its own contrast, brightness and invert. A generator reading another layer's mask updates when that mask changes.
- **Auto stitch** gained Substance's stitch settings: *Stitch size* (scales the whole pattern), *Path position* (slides the stitches along the seam), *Stitch roundness* (square ends to capsules), *Puffiness* (flat to puffy thread height) and *Jitter* (each stitch a little out of line), plus a seed. Its mask mode is the *Stitch along* switches; Substance's Curvature / Custom input slots are not there.
- **Edit › Preferences › Cache** lists the copies the app keeps to be quicker (for now the little pictures of model files on the New project form). Tick what to clear, or *Clear all caches*; projects, settings and shortcuts are never touched. Library thumbnails live in the server's own cache folder and are not cleared from here.
- **Exporting** asks where to save every time, starting in the export folder you chose (the Exports folder unless you picked another). Turn it off in Edit › Preferences › Exporting.
- **Levels** (mask effect and layer effect) is a Substance-style editor: the input's histogram as waves, draggable black / midtone / white handles and output handles (double-click one to reset it), with the values to type in. The layer effect also picks the color component (RGB, R, G or B).
- **Alt+click a mask thumbnail** to see that mask on the model and in the 2D view; Alt+click it again or press Esc to go back.
- **Anchor points** show as their own row under the layer (double-click to rename, × or right-click to remove), and folders can have one too (it captures the stack after everything in the folder).
- **Filters**: besides blur, sharpen, levels, hue / saturation, brightness / contrast, warp, invert and threshold there are **high pass**, **posterize**, **edge detect**, **emboss**, **grain**, **pixelate**, **bevel** (slopes the edges of white shapes, straight or rounded, inwards or outwards), **stylization** (painterly flat patches with sharp edges, optional fewer tones) and **transform** (offset, rotation and scale, tiled or not), **slope blur** (smears the picture downhill along its own light and dark, or along a noise: blur, erode or grow), **per-tile variation** (every separate light shape gets its own brightness, hue and tilt, or a random gray or gradient: Substance's Flood fill), **grow / shrink** (thicker or thinner shapes, or an outline) and **mirror** (left onto right, top onto bottom, four ways or a kaleidoscope, in the UV square), as layer effects and as mask filters (warp now works in masks too). The Library has presets for them (*Slope Blur*, *Slope Blur Noise*, *Per-tile Variation*, *Random Tile Gray*, *Grow Shrink*, *Outline*, *Mirror*, *Kaleidoscope*). *MatFinish Powder Coated* is a material in Substance, not a filter, so it is in the Procedural materials.
- The **Invert** buttons (channel map levels and the Levels filter) are a dual-tone icon: a half-dark square with a circle and an arrow in the opposite tones.
- **Ctrl+X** cuts layers (paste with Ctrl+V); menus show your current shortcut for each command, so they follow the keys you change in Preferences.
- **Merge layers** (Ctrl+E, or right-click): with several layers selected they become one paint layer; with one selected it merges down into the layer below. Masks, mask effects, layer effects, blend modes and opacity are baked in, so the result looks the same (undo brings the layers back).
- **Axis selector** (top right of the 3D view, like Blender): click X, Y or Z (or the faint opposite balls) to look straight along that axis, click it again for the other side; drag it to orbit; double-click its middle for the default view.
- **X / Y sliders** (tiling, offset, scale, tiles, size, radius, decal repeats…; in Material Lab the Material and Image layers' tiling, whole numbers each way) share one row, like Substance's Tiling: X on the left, Y on the right and a **lock** between them; closed, the two move together (closing it sets Y to X). Gravity and wind stay as X, Y and Z rows. The tile generator's lock is its old *Same in X and Y* setting, and the layer transform's lock is on while the scale is the same both ways.
- **Dropdowns follow the mouse wheel** everywhere: rest the pointer on one for a moment and scroll to step through its choices (no need to open it); scrolling a panel past a dropdown still scrolls the panel.
- **Themes** (Edit › Preferences › Interface, or Window › Theme): *Forge Dark* (the default, the dark gray all the suite's apps share), *Graphite* (darker), *Midnight blue*, *Nordic slate*, *Plum*, *Forest*, *Mocha*, *Deep ocean*, *Vampire*, *Solar dark*, *Crimson*, *Olive drab*, *Carbon* (high contrast) and *Steel* (a lighter dark), and the light themes *Light*, *Paper* (warm), *Frost* (cool), *Sakura* (pink) and *Mint* (green). Section headings in the panels (Color, Transform, Layer effects…) sit on a brighter band with a line above and below, so they stand apart. The colored ones tint the panels and bring their own accent color; the light ones turn the panels light and the text dark. The 3D and 2D views stay as they are, and the interface *Brightness* slider still works on top of any theme. **Custom themes:** the *Custom…* tile makes your own (name, tint hue and strength, lightness, accent color, light or dark), changed live as you go; the pencil on one of yours edits or deletes it, and they show in Window › Theme too. A theme's **accent** is the theme color everywhere: every blue in the interface (buttons, the active tool, selections, sliders, focus rings, the curves and levels editors) takes its hue.
- **Preferences** (Edit › Preferences): wireframe color and strength, UV line color and strength, path color, and the color and size of path control points.
- **Symmetry**: **L** switches it on and off (the *Symmetry* button in the top bar). **X / Y / Z** pick the mirror planes and **✳** adds radial copies around an axis (wheels, gears, buttons); they can be combined. The ⌄ beside them opens the settings: each plane's exact offset from the model center, the radial axis, its origin, the number of copies and the **angle span** (360° spreads them all the way round, less fans them over that angle), and how it shows in the viewport: line color, planes, the **intersection** line where each plane cuts the model, the radial axis, the drag handles and their size, and whether the mirrored cursors hide while you paint. Drag a plane's colored handle (on its outer edge) to move it, or the white handle at the top of the radial axis to move the axis; hold Shift for fine steps. Brush strokes, lines, paths, polygon fill and new decals all follow it. Symmetry is for what comes next: if the selected layer has a decal without a mirrored copy, turning symmetry on **asks** whether it should get one, and turning it off leaves existing copies alone. *Preferences › Editing › Symmetry* changes that to **Always** (placed decals gain and lose their copy together with symmetry) or **Never**.
- **Polygon fill › Select: Rectangle / Lasso**: drag a shape; every face inside it is filled (*Only faces you can see* leaves hidden ones alone).

## Layers

With the pointer over the list, F2 or Enter renames the selected layer (Tab goes on to the next one), ↑ / ↓ move the selection (Shift adds), Page Up / Page Down move it up or down in its folder, H hides the layer under the pointer, Delete deletes. Shift+click a folder's icon, or the arrow of a layer's effects, to open or close them all.

- **Blend modes**: the full Substance list (Normal, Disable, Replace, Multiply, Divide, Darken, Lighten, Linear dodge, Subtract, Difference, Exclusion, Signed addition, Overlay, Screen, burns and dodges, the lights, Tint, Saturation, Color, Value and the three normal-map modes). Folders also have Passthrough.
- **Mask effects** blend with the same full list (apart from the normal-map modes).
- **Default names** count on from the highest one in the stack (Layer 3 after Layer 2), and start at 1 again when none is left.
- **Layer UV transform** (Properties, every paint layer, fill layer and folder): offset, rotation and scale in the UV square, **Flip layer horizontal (U)** and **vertical (V)**, *Repeat* or *Empty* where the content leaves a gap, and *Move the mask too*. A folder's transform moves everything inside it. On a paint layer, *Apply to the paint* moves the pixels for good so new strokes land under the cursor again.
- **Texture set resolution**: the size beside each set in the Texture set list is a menu; each set can have its own size (Texture set settings › Size changes the selected set, *Use this size for every set* all of them).
- **Texture sets in the viewport**: hovering a set in the list hatches it in blue on the model. Hold **Ctrl+Alt** over the model to see which set is under the cursor; **Ctrl+Alt+click** paints that set. With a brush over another set, a note at the bottom says so. Right-click a set › *Focus the camera on it*.
- **Folders** show a two-tone rounded folder icon with the fold arrow inside, at the left of the row beside the eye (a wide click target); click it (or double-click the row) to fold or unfold. Its color tag colors the icon (white without one). New folders, smart materials included, start folded; *Group into folder* keeps the grouped layers in view.
- **Sub-layers**: a layer with mask effects has an arrow on the left, beside its eye, that shows or hides them (double-clicking the row does too).
- **Dropping assets on the model**: with several texture sets, the set under the cursor is outlined as a wireframe while you drag a material, smart material, smart mask, generator or filter; it lands in that set, which becomes the one being painted. Hold Ctrl to apply a material only to the part under the cursor.
- **Particle brush**: an elapsed timer shows at the top of the 3D view while particles run. **Ctrl+Z** while it runs stops it; what it painted so far stays as one undo step (Ctrl+Z again removes it).
- **Colors** are one compact row like Substance's: the color bar, its hex, pick from the model, pick from the screen, and the palettes behind their own button.
- **Ctrl+Alt+click** a texture set on the model also turns the camera to it.
- **Flip and mirror are two different things.** **Flip horizontal (U)** and **Flip vertical (V)** (in *Texture / UV*, and in the tool bar while a decal is
  selected) turn the picture over inside its frame: nothing moves and nothing is added. **Mirror across 3D axis** (*3D Projection / Transform*: Off, X, Y or Z) paints a copy on
  the other side of the model; pointing at an axis shows its mirror plane first. The viewport's **X**, **Y** and **Z** are always symmetry, with a decal selected too.
- **Finish** (a decal's settings): what it is made of. **Sticker**: border, **Corner Fold** Intensity, Angle and Curl, **Sticker Damage** with Intensity
  and Scale, edge wear, scratches, torn edges, wrinkles, creases, bubbles, thickness, roughness, sun fading, yellowing, dirt, paper color and a random seed.
  **Embroidery**: the picture sewn with up to 12 threads (each color can be swapped), in nine **stitches** (rows, satin columns, three-strand *braids*, *ropes*, chain stitch,
  fishbone, basket weave, cross stitch, French knots) with a satin, braid, rope or chain **edge** that follows the outline of every color, in a color of its own if you like.
  Thread Thickness, Length or Stitch Size, Angle, Smooth Areas, Imperfections, twist, fuzz, relief, puff, sheen, and a cloth patch with a thick sewn rim behind it. The threads
  have **normals** of their own, equally strong at any decal size. Both finishes paint real height and roughness, work on pictures,
  drawings and text, have presets to start from, and can be changed at any time.
- **Mirrored decals** (placed with symmetry on) are one decal that also paints its reflection in the same layer, like Substance: the reflection can't be selected or edited, it follows the decal. *Mirror across 3D axis › Off* in the decal's settings takes it away. Mirrored pairs from older projects are folded into one when they are opened.
- **Two sections, two spaces** (decals, fill layers and pictures in masks alike). **Texture / UV** (marked *2D*) is the picture itself, in U and V: its slot, the flips,
  tiling, offset, *UV rotation* and shape. **3D Projection / Transform** (marked *3D*) is how it is laid on the model, in X, Y and Z: the mode, and for a decal its **Position**,
  **Rotation** and **Size** as numbers (Rotation Z spins it on the surface) and *Mirror across 3D axis*. Each has a reset in its heading once something differs.
- **Fill normal as a color**: with no normal map, a fill layer's Normal channel is one color (#8080FF is flat; more red tilts it right, more green up), like Substance's uniform normal.
- **Layer effects** (right-click › *Add layer effect*, or the Effects tab): Hue / saturation, Levels, Brightness / contrast, Blur, Sharpen, Warp and Invert on the layer's own paint or fill, before it blends. Layers with effects show a purple **fx**.
- **Fill projection**: UV, tri-planar, planar, spherical or cylindrical (with the axis). **Tiling U / V** (like Substance's UV transformations: with the lock closed V follows U; open it to stretch a material one way), offset U / V, UV rotation, and the flips, which turn over every tile in its own place. Older projects that flipped with a tiling below zero look the same and show the flip.
- **Turning and moving a 3D fill** (*3D Projection / Transform*, fill layers and pictures in masks): **Rotation** X, Y and Z (degrees) turns the whole projection for tri-planar, planar, spherical and cylindrical; spherical and cylindrical also have **Position**, where their middle is, as a share of the model's size. There is no Scale (that is the Tiling). At zero everything looks as it did. A **gizmo** on the model does the same with the mouse: rings turn, and for spherical and cylindrical *Move* / *Turn* switches to arrows. Shift snaps to the decal gizmo's angle and grid steps; each drag is one undo step. *Gizmo in the 3D view* hides it.
- **New generators**: Light (the lit side), Edge wear chipped / soft, Sun bleach, Grime streaks and **Ink lines** (toon outline on creases and part borders). Right-click the empty layer list › *Add ink outline layer* sets one up in one click.
- **Opacity channel / holes**: tick *Opacity* in the brush or fill material and paint or fill it below 50%: the model gets a hole there. Ticking it switches **Texture set settings › Alpha mode** to Transparency (Roblox's SurfaceAppearance.AlphaMode). The viewport cuts clean holes (alpha clip, threshold *Clip below*) and draws the inside of the mesh, slightly darker. Export puts opacity into the alpha of the _ALB (ColorMap) PNG.
- **4K**: texture sets go up to 4096 × 4096. SurfacePaint shows roughly how much graphics memory that needs; if the graphics card runs out, it says so and your autosave is safe.

## Shortcuts

Help › Controls lists every key. **Edit › Preferences › Shortcuts** lets you change any of them: click the key box and press the new key (Backspace removes it, Esc cancels). Some keys the browser keeps for itself (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+U), so New project is Ctrl+Alt+N and Ungroup is Ctrl+Shift+G. F2 (or double-clicking a layer's name) renames it. Rest the mouse on any thumbnail (a layer, its mask, a mask effect, a Library card, a picker item or an image slot) to see a large preview beside it.

## Gradient (T)

Drag across the model (or the 2D view) to lay a gradient. It stays **live** until you apply it: drag its **ends** (they
snap to the surface; Alt drags one off it) or the **middle diamond** to move it, and change everything in Properties:
**Linear / Radial / Reflected**, the **colors** (the same gradient editor as the node graph: stops, smoothness, the Gradient
Editor window) or **Brush material** (only its opacity fades), **Start / End opacity**, **Reverse**, **Smooth**. **Colors on the canvas** (like a vector program's gradient annotator): a rail runs beside the line with a swatch per
color. Drag a swatch along it to move it, drag it away to remove it, right-click (or double-click) it to change its color, also
while you hold it; click the rail or the gradient line to add one; Delete removes the selected one. While the gradient is live, **Ctrl+Z / Ctrl+Y** step through each edit
(drawing it, moving an end or the middle, adding, moving, recoloring or removing a color, any setting); undoing past the
first drops it, and Redo brings it back. **Enter**
applies it (so does a new gradient, another tool, another layer or saving) as one undo step; **Esc** drops it. The gradient and its handles stay in the view you
started it in: dragging past its edge (over the other view or the panels) stops at the edge. **Shift** snaps the
angle in steps of **Snap angle** (15° by default, in Properties; also while dragging an end), **Ctrl** erases with it. With no layer selected a new paint layer **Gradient n** takes it. In 3D the fade runs
through the whole texture set as it looks on screen (symmetry mirrors it); drawn in the 2D view it follows the UVs. On a mask
it paints grays.

**Texture style** (for cartoon and print looks, live like everything else): **Steps** turns the fade into hard bands, like cel
shading. **Pattern** turns it into coverage that gets denser toward the end: **Halftone** (dots that grow, as round dots,
squares, diamonds, lines, crosses, rings, or **your own picture** as the dot: a see-through PNG uses its alpha, otherwise the
side that differs from its border), **Hatching** (pen lines that cross in more directions as it darkens), **Dither** (ordered
pixels), **Stipple** (scattered dots) and **Grain** (a rough, painterly edge). Set the **Cells** (how fine), **Angle**, line
width or dot size, **Softness**, **Lay out** in UV or on the **Model** (projected from its sides, no breaks at UV seams),
**Invert**, and **One color** (every dot in the end color instead of the gradient's color under it).

## Vector tools (Path tool)

- **Shapes**: Path Properties › *Shape* › **Rectangle**, **Ellipse**, **Polygon** or **Star**, then drag a box on the model
  (Shift: square / circle). A shape stays a shape: change its kind, sides or points, star depth, **corner rounding**,
  rotation, width and height; drag a point to resize it, Shift + drag its line to move it, Ctrl+A for the transform box.
  *Free path* turns it into ordinary points. The path type decides what it paints (Fill for a solid shape, Paint for its
  outline).
- **Stroke styles** (Paint type): **Solid / Dashed / Dotted** with dash length and gap, a **width profile** (thick or thin in
  the middle, wavy) and **end caps** on open paths (arrow, round, bar).
- **Combine** with the paths below it on the same layer or mask: **Add**, **Subtract**, **Intersect**, **Exclude**.
- **Edges**: **Expand** (Fill: grows or shrinks the shape over the surface), **Feather** (soft edge, in texture pixels),
  **Invert** (everywhere but the path).
- **Path commands**: **Outset copy / Inset copy** (a parallel copy at the offset distance: all round a closed path, beside an
  open one) and **Use as vector mask** (a closed path moves into the layer's mask as a white filled shape, a black mask is
  made when there is none; it stays editable there, with Expand, Feather and Invert).
- **Snapping** (the magnet, Shift+Tab): path points also snap to the other paths' points, and line up with them across or
  down, with blue guide lines.
- **Slice** (for tire treads and other rings): a plane cuts the model and a **cyan cut line** shows where, on the current
  texture set's shown parts. Choose the plane's **axis** (X, Y, Z or **View**, the camera's direction) and its **Position**
  (0 is the model's center). **Make path** turns the longest cut into a closed path in one click; **Pick a spot** then a
  click on the model cuts through that spot instead. **Make rings** adds parallel rings, *Rings each side* on both sides of
  the plane at *Ring spacing* apart (one undo step). With the magnet on, path points snap onto the cut line.

## Dragging things into place

Whatever you drag (a panel, a tool, a layer, a mask effect, a material from Assets), a small card follows the pointer and the things
around it **slide aside: the room that opens lights up, and that is where it lands**. Over the middle of a folder it goes in; over the
middle of a layer you are asked what to do with it; a mask slot takes a layer as the mask. A material goes between layers, or onto
the middle of a fill layer to replace its material. **Ctrl** drops a copy of a mask effect. **Esc** calls a drag off.

## Sliders, number boxes and dropdowns

The same ones as in VectorForge and MotionForge.

- **Sliders**: drag the bar, the name or the number (**Shift** fine, **Ctrl** coarse). The pointer never stops at the screen's edge.
  Right-click or the small arrow goes back to the default. Typing a value past the end moves the end there.
- **Number boxes take math**: `120/3`, `(50+12)*2`. Click the number, type, **Enter**.
- **Dropdowns**: the arrow opens the list; click the name and type to find an option (*scr* for Screen). The wheel over one steps through it.
- A box you are typing in stays put while pictures and materials finish loading.

## Drawing decals (SVG and VectorForge)

**Ctrl+V** with objects copied in VectorForge, MotionForge or any app that copies SVG makes them a decal (click the model to
place it; with a decal selected it takes that one's place). Or **File › Import drawing as a decal…**, the decal tool's *Import
drawing…*, or drop an .svg or .vforge on the model. One plain text comes in as a text decal you can type in. Copied layers
still paste with Ctrl+V: whichever you copied last.

**Ctrl+C on a selected decal** (or *Copy for VectorForge or MotionForge* in its menu) copies it out: a drawing as the objects it
came from with your color swaps, a text as text with its outline, shadow, glow and gradient, a picture as a picture. Edit it
there, copy, and paste it back over the decal. A bent text goes out straight.

The vector is kept with the decal and drawn again for the size it has, so it stays as sharp as the texture can be however much
you scale it (text decals too). What is left is the texture set's own size: on a 1024 set a small logo has few texels, so raise
the set to 2048 or 4096 for fine print. The empty page around a new drawing is left out, so its frame fits what is drawn.
**SVG colors** in its Properties lists every color it uses, and each
can be swapped (the picture is drawn again; one undo step).

## Brush shapes

The brush shape menu (top bar) groups the shapes: Basic shapes, Grunge and wear, Hard surface, Height stamps, Nature and
symbols, then your imported ones; four to a row, searchable.

## Fill by color (V)

Click a color on the model or in the 2D view: every texel close to it takes the brush material (or the mask value). **Compare**
*What you see* (all layers) or *This layer*; **Channel** color, roughness or metallic; **Tolerance** and **Softness**; **Connected
only** keeps it to the patch around the click (it stops at UV seams), otherwise every match in the texture set fills. Shift+click erases.

## Hide parts (Y)

Click a mesh part to hide it from the view; Shift+click keeps only that part (again: all of them). Hovering a part, on the model or in the list, highlights it. Hidden parts are not drawn,
clicks and the brush go through to what is behind, and no stroke, fill or gradient lands on them. A material dropped on the model while parts are hidden goes only onto the shown parts (a geometry mask leaves the hidden ones
out); Ctrl + drop still puts it on one part. Your layers still reach them and exports are unchanged. **Alt+H**, the *parts hidden* chip at the top left of the 3D view, or the eyes in Properties bring them
back; opening another model shows everything. Not saved with the project.

## Edges only (Brush)

**Brush › Edges only** makes the brush and eraser paint just the edges, the cavities or both under them, read from the texture
set's baked curvature (a *Bake curvature* button shows when it is missing). **Level** is how sharp a spot must be, **Softness**
fades in the ones just below it.

## Interface details (November 2026)

- **Scroll bars** are flat gray bars (10 px) with a square thumb and arrow buttons at both ends; **check boxes** are drawn by the app (a dark square that fills with the accent color and a tick), the toggle rows' boxes too.
- **Section heads** (in panels, the new project form's *Project settings* and *Advanced settings*, and every other foldable group) are one style: a band with an arrow, a little lighter than the panel, lighter again under the pointer.
- **New project**: the meshes are picture cards (each model drawn once in the background and remembered), recent ones first, then the model presets and the models folder.
- **Pictures from the Library** (a decal's image, the brush shape, the Projection image, the Screen stencil, a generator's tile or input picture) sit in a big slot: click it to pick another from a floating panel (Alphas / Decals), × takes it away, and Library pictures can be dropped on it. The long picture grids are gone.
- **Material channel** nodes (Material Graph) and Material Lab's procedural material layers pick their material from a slot with its picture, which opens the material picker.
- The **Select** tool is gone from the tool strip. **Polygon fill**'s selectors (Triangle, Polygon, Edge loop, Face, UV island, Mesh piece, Part) are one dropdown. The slice **cut line** starts hidden.
- **Paths**: the list in Properties is gone; the list at the top left of the 3D view has each path's bake and delete buttons (and *Bake all paths*). *Remove last*, *Clear* and *New path* are gone (Delete removes points, the list deletes paths, clicking the model starts a new one).
- The **path transform box** is the decal frame (drawn on the model in the path's plane, just above its highest point): round corner handles, white side handles, faintly visible through the model. The path's line is laid onto the surface every few millimeters and lifted off it, so no part of it hides inside the model.
- **Polygon fill** with Rectangle or Lasso: nothing lights up under the pointer; while you drag, the faces inside the shape light up.
- **Properties** of a painting tool: the buttons under the brush preview jump down to their section (the one-column button is gone), and as you scroll the button of the section at the top lights up, like Substance's.
- **Text decals**: the color shows the selected letters' color (the first of them), or the first letter's with nothing selected; coloring with nothing selected recolors the whole text (resetting it too, and the text box follows).
- **Typing past a slider's end** (like Substance): type a bigger value than the slider goes to (Scale 4 on a slider that ends at 2) and that slider then goes up to 4 for the rest of the session, also when you come back to it later. Opacity, flow and other 0–100% values stay capped.
- **New decals**: with the decal tool, a click anywhere outside the selected decal (its frame, handles and rotate zone) places a new decal on a new layer of its own, even while a decal layer is selected.
- Scrolling panels end with a little room under the last row; the tool tabs glide quickly to their section; in the viewport's path list, bake and delete sit at the right end of each row.
- The mouse wheel over a layer's **blend mode** steps through the blend modes (rest on it a moment first, like the dropdowns).
- One click on a **folder icon** folds or unfolds it; it never shows a box around it.
- **Folders**: a two-tone folder that lights up under the pointer (no button around it). **Drag several selected layers** at once; a folder you drag over lights up to show they will go inside.
- **Decal frames** show faintly through the model again (their handles stay usable behind it).
- **UV tools** scroll when they do not fit.

## Layer materials

- **Decal layers** keep their decal's material in the layer's **Properties** (channels, quick set, SVG colors, and *Generators follow*), each decal layer its own, like a fill layer.
- **Paint layers** keep their own **brush material**: select another paint layer and the brush takes its material; the one you left remembers what it had (saved with the project). It is edited in Properties.

## Polygon fill

Tool 4 lights up the faces under the cursor, in the 3D view and in the 2D (UV) view (blue by default; change it in Edit › Preferences). **Polygon** fills the quad or n-gon as modeled, **Edge loop** the ring of quads along the edge nearest the cursor, like Alt+click in Blender. Click (or drag across several) to fill them with the current material; Shift erases. **W** (or the Wireframe button) shows the mesh edges. Choose what a click selects: Triangle, Face (flat area up to an edge angle), UV island, Mesh piece, or Part. On a fill layer it paints the layer's mask, so you can put a library material on exactly the polygons you want.

## Decals and text

With symmetry on, a decal and its mirrored copy are cut at the mirror plane so the halves meet in the middle; *Mirror across 3D axis › Off* removes the copy.

**Decals with maps**: a folder in `Library\Custom Imports\Decals` holding one picture's maps (`Sign_Color.png`, `Sign_Opacity.png`, `Sign_NormalGL.png`, `Sign_Roughness.png`, height, metallic, emissive…) shows as **one** decal named after the folder. Placing it (or picking it for the selected decal) brings every map: the color map is the picture, the opacity map cuts its shape, and roughness, normal, height, metallic and emissive come from their maps. The Add assets window imports such a set as one decal (it guesses so when there is an opacity map).

**Decal material** is laid out like the Fill properties: channel switches at the top (color, height, rough, metal, nrm, emiss, op), then a block for each channel that is on. A channel you switch on paints **From picture** (the picture's colors for base color, its brightness for the others); drop an image on its block (or click it) to paint that channel from the image instead, and base color can also be one color. **op** is the cut-out: an opacity picture that trims the decal's shape. *Quick set* (Sticker, Paint, Engraved, Embossed, Glow sign) sets several at once. A picture without maps of its own paints only its colors, and picking another picture for a decal drops the maps the previous one brought.

Tool 5 (or D). Pick an image (a Decal or Alpha from the shelf, or **Import image…**) or switch the source to **Text**, then click the model. New text is **System UI**, bold. The **Font** box opens a list you can type to search (↑/↓, Enter; the mouse wheel over the box steps through it), each name drawn in its own face: System UI, the built-in fonts, then every font installed on this PC (read from your Windows Fonts folders each time the app starts, so restart it after installing one); a font a project uses but this PC lacks is marked *missing*. The same box is used for text on a path and the SVG editor's text; new text there and in Text to Spline starts in System UI too. Text has bold, italic, outline, letter spacing, several lines and a bend along an arc.

- **Planar** projects straight along the surface, like a stencil. *Only the surface it sees first* keeps it off parts hidden behind.
- **Wrap** follows the surface like a sticker, around curves.
- **2D** places it in the UV square: click the 2D view.

It handles like an image layer in Photoshop:

- Drag inside the frame to move it (Shift keeps it on one axis in 2D). On the model it slides over the surface without twisting.
- Drag a corner to scale it evenly; hold **Shift** to stretch it freely. Drag a side handle to stretch one direction (Shift keeps the proportions).
- Hold **Alt** to scale from the center instead of the opposite side.
- Move the cursor just outside a corner until it turns into a curved arrow, then drag to rotate; **Shift** snaps to 15°. The angle shows beside the pointer while you turn it (the same readout as UV Editing and the path transform box, which also rotates from just outside its corners now).
- Dragged over the model it keeps facing the same way, also across UV islands and over the top of a head (it used to flip there).
- **Rich text**: select some letters in the text box and give them their own **color**, **bold**, **italic** or **underline** (Ctrl+B / I / U); with nothing selected the buttons and the color change the whole text. **Effects**: gradient fill, drop shadow (color, distance, angle, softness, opacity) and glow (color, size, strength).
- **Decal layers**: each decal gets a *Decal layer* (Properties says so). The brush never paints onto the decal itself: painting there makes a paint layer on it, drawn as its sub-layer, so the decal stays editable. Generators in a decal layer's mask follow **the decal** (its outline stands in for the model's curvature, so edge wear, stitches and ink lines run along the letters); the *Decal layer* section of the decal properties switches them back to **the model**.
- The exact values are in Properties.
- Clicking off a selected decal only lets go of it; the next click places a new one (Properties then shows what the **next decal** starts with).
- **The picture field** is one slim row (thumbnail, name, and *Drawing (SVG)*, *Picture* or *From the Library*), with **Paste**, **Import…** and **Library** under it. *Paste* takes what you copied: a drawing or objects from VectorForge or MotionForge, an SVG, a picture (a screenshot, a copied image) or plain text (a text decal). If Windows doesn't let it read the clipboard, Ctrl+V does the same. *Import…* takes pictures and drawings alike. Pictures and drawings can also be dropped on the field from the shelf or from Explorer. Ctrl+V with a copied picture and the decal tool active makes it the decal's picture too.
- **The decal bar** sits beside a selected decal's frame (in the 3D or 2D view, following the camera): **Flip horizontal (U)**, **Flip vertical (V)**, **Fit to the picture** (when the frame was stretched), **Duplicate** (a copy beside it, on a layer of its own), **Bake** and **Delete**. It steps aside while you drag. *Preferences › Editing › Decal bar* turns it off.
- **Several decals on one layer, or in a mask**, are rows under it in Layers: click one to select it, the eye hides it, and its menu (or a right-click) moves it to another layer, bakes, copies or deletes it.
- **Paints into** (Material) switches the decal, or the brush, to one channel in a click: Color, Normal (relief only: it paints height, which becomes the normal map), Roughness, Metal or Glow, or back to All.
- **Text in a mask**: click a layer's mask thumbnail first, then place text or an image. It stays editable (and movable) in the mask, painting white or black, until you bake it.
- With symmetry on (L), a new decal also paints its mirrored copy, which follows every edit. A decal stays live on its paint layer (brush strokes on that layer go over it, the eraser removes it) until you **Bake** it. Del removes the selected decal, Esc lets go of it.

**Tiling** (*Texture / UV*): set it to **Repeat** (or **Alternate flip**, which turns every other tile over) to repeat one image across the decal: *Tiles U* and *Tiles V* set the number of tiles, *Gap* the space between them, and *Row shift* moves every other row (50% gives a brick or honeycomb layout). One round hole tiled this way makes a car grille; a rivet makes a row of rivets. With proportions kept, the frame grows so each tile keeps the image's shape.

**Text along a path:** in the Path tool, tick *Write text along the path*. The brush size sets the letter height and the material its color.

## Anchor points

Right-click a layer › **Add anchor point** to capture the stack as it looks at that layer (every channel, and the layer's
mask). The anchor starts with its layer's name (rename it from its row or its properties). Like Substance, only layers
**above** an anchor can read it:

- a **fill layer's channel**: click the channel slot › *Anchor points* (the channel takes the stack at the anchor);
- the **Fill** mask effect: its *Grayscale* slot opens a categorized list (Uniform, Anchor points, Alphas, Decals), with the
  anchor's channel or its mask;
- **Add effect › Anchor reference** (a channel's value, or the edges / cavities of painted height);
- **Micro details** in an Edges, Cavities or Edge wear generator, so wear follows the bolts and seams you painted.

Selecting the anchored layer lists everything that reads it (click one to go there); readers have **Go to anchor point**. An
anchor moved above a reader no longer feeds it (the reference shows as broken until it is moved back below).

## Selecting several things

- **Layers**: Ctrl+click adds or removes, Shift+click selects a range, Ctrl+A selects all. Blend, opacity and visibility changes reach every selected layer; fill and mask settings reach the ones of the same kind. Delete, Duplicate and Group into folder work on the whole selection.
- **Copy and paste layers** with Ctrl C / Ctrl V, also into another texture set. Right-click a texture set › *Copy layers*, then right-click another › *Paste layers on top* or *Replace layers with copied*.
- Right-click a folder › **Ungroup** (Ctrl+Shift+G) puts its layers back in the stack.
- **Alt+click** an eye, a channel box or a bake box to keep only that one on (Alt+click again to bring the rest back), like Substance.

## Messages

Messages at the bottom of the viewport show the time left with a **draining bar** in their color (blue, green for done, red for a problem) over a faint track. They stay at least 4 seconds, longer for long messages, 7 or more with a button. Resting the mouse on one pauses it (the bar dims and stripes, with ⏸). Each has **✕** to close it and a **pin** to keep it until you close it. The same message again counts up (**×2**) and restarts instead of stacking; problems and successes have an icon.

## Paths

While the Path tool is on, a **Paths** list sits in the 3D view's top left corner, like Substance Painter's: click the
heading to fold or unfold it. It lists the layer's paths, newest on top; **click one to edit it** (it is outlined; click
it again to let it go), its eye shows or hides it (Alt+click: only that one), and right-click gives Edit, Hide, Bake,
Bake all paths and Delete.

With 3 points or more, **Ctrl+click** the first point to **close** the path (a plain click there grabs it, so a path never closes by accident; a hint by the pointer says so) (there is no Closed checkbox any more); it stays selected so you can keep editing it (*Open it* in the Path section opens it again). Selecting a path (in the list or by clicking its line) puts it straight into editing: an open path carries on from its last point when you click the model, a closed one only has its points edited (clicking off it lets go). With symmetry on, a path keeps the symmetry it was drawn with: its outline, filled inside and text are mirrored (text on a mirrored copy still reads the right way round).

Tool 3. Paths are live on paint layers and in masks, like Substance's paint along path: what you draw shows on the model while you edit, and moving a point repaints it. Paint and erase over them freely; **Bake** turns a path into ordinary paint.

- Click the model to add points; drag points to move them (they turn orange under the cursor).
- **How it flows** (like Substance's pen): press **3**; the cursor becomes a two-toned pen. Click the model for the first point; a **dashed preview** shows the next stretch of curve as you move. Each click adds a point. **Enter** finishes: the points go away and the path stays live. Click its line to bring the points back and carry on from the last one. Hover the **first point** and hold **Ctrl** (it turns orange, the pen shows a ring, the preview stops) and click to close the loop; points can still be added on its line. Delete points until only two are left and a closed path opens again, so you can keep drawing from its last point. Click the model when no path is selected to start a new one.
- **Delete** / **Backspace** removes the point under the cursor, or else the last point.
- The Path section's **How to use** (hover the ?) lists all of this and the keys.
- Click on the line to insert a point, then drag it to bend the curve. **Alt+click** a point to switch it between a curve and a sharp corner (hold Alt over it for a hint), Ctrl-click to delete it, Shift-drag the line to move the whole path.
- **Path type** (a dropdown with icons, for the selected path; the tool's tab shows the pen icon):
  - **Paint**: the brush and its alpha as one stroke along the path (taper start / end).
  - **Ribbon**: the alpha along the path, in one of the styles in the *Style* dropdown: **Stamps** (one after another, each turned with the path; *Spacing* in stamp sizes, evened out on a closed path so the stamps go round in equal steps and none doubles up at the start), **Tiled** (a strip that bends with the curve, repeated along it: *Tile length*, *Spacing*; a closed path gets a whole number of tiles) or **Stretched** (once over the whole path). Strips have *Image orientation* (along, reversed, turned left / right) and *Flip image*; their width is the brush size. **Rotation** (−180° to 180°) turns the pattern: every stamp turns that much further, and on strips the picture turns inside each tile (what turns past a tile's edges is cut). A fourth style, **Crack**, carves a crack along the path like Substance's crack paths: *Crack type* (rock: jagged; ceramic: thin, in straight runs; wood: long splinters), *Thickness*, *Irregularity* (how much it wanders and how jagged its edges are), *Irregularity scale*, *Stratification* (walls going down in steps, like layered stone) and its *shift*, and a *Seed* (with a dice button). The crack's depth is its coverage, so it is painted with a low height: *Carve with height* sets that up. It stays live like any path.
  - **Fill**: the inside filled (an open path is closed with a straight line); *Line around it* adds the brush along the edge, and *Line distance* pushes that line outwards (or inwards).
  - **Smudge**: smudges the layer along the path when you press Enter or *Smudge along it* (one undo step; the path goes).
  - **Text**: text along the path, with its own **Text size** (% of the model's size; the brush size no longer changes it) and *Keep it on the path* (on by default: text that would run off the end shrinks to the path's length, and *Shift along* stays within it). Text and ribbon strips are laid along the curve texel by texel, so they bend with the path even across big flat faces (a low-poly cube's side), instead of acting like a flat projection. The Path section also shows the path's **Length**.
  Paint, Ribbon and Fill can *Erase instead*.
- **Path material**: chips choose the channels the path paints (color, height, rough, metal, emissive, opacity). Each channel is a plain value or a **picture** (click or drop one on it: a Library map, an alpha, a decal or a file from your PC), tiled over the texture (*Picture tiling*). The **Alpha** slot takes any picture too, also a file from your PC; pictures from your PC are saved inside the project.
- While a path is selected, changing the brush size, shape, material or the path settings restyles it.
- Enter (or Done) finishes the path. Click any path's line later to edit it again; the Tool section lists the layer's paths with show/hide and delete.
- Paths, their points and the preview are hidden where the model covers them (no x-ray): you only see the side you are working on.
- The Stroke options: *Draw along the line* (brush dabs, with dash, gap and tapers), *Closed loop*, *Fill the inside* (fills the closed shape with the current material or mask value) and *Erase along the path* (removes paint, or paints black in a mask, wherever the path goes, and stays live too).
- Every change can be undone.

## Masks

Right-click a layer's mask slot, or use the mask and effect buttons above the layer list. A mask is a stack of effects: Generator (edges, cavities, AO, thickness, dirt, edge wear, facing direction, position gradient, noise), Paint, Fill (a value or a grayscale image), Levels, Filter (blur, threshold, contrast), Color selection (picks parts from the baked ID map) and Compare mask (reuses another layer's mask). Drag one layer onto another layer's mask slot to use the shape you painted on it as that mask. Dropping a layer onto the middle of another asks what to do: use it as a mask, as an inverted mask, put both in a new folder, or just move it above or below.

**Generators and filters are Library assets**, as in Substance Painter. A generator or filter in a mask shows a big slot with its picture and name: click it for a grid of every generator (or filter) in the Library, with a search box. The ≡ menu at the right of its header saves the current settings as your own preset (into `Library\Custom Imports\Generators` or `Filters`), or resets it. A new, empty generator or filter opens its picker straight away. Layer effects use the same grid (*Add filter…*). In the Assets panel the Generators and Filters tabs list them all: double-click one, or drag it onto a layer, to add it to that layer (a generator goes in the mask; a filter goes on the layer's content, or in its mask when the mask is selected). A preset only stores settings; the generator or filter itself is part of the app, and `base` in the file says which one it uses.

**Quick mask** (**Shift+Q**, or the mask button at the top of Layers): paint where something should go before it exists, like Substance's. A see-through red layer goes on top with its black mask selected, and the brush paints white (X paints black; any painting tool works). Shift+Q again (or ✓ on the chip at the top of the 3D view) puts it away and keeps the mask: **the next layer, fill, material, smart material or folder you add gets it as its mask**. × on the chip throws it away. It is never saved or exported (exporting puts it away first).

**Invert** a mask by double-clicking its thumbnail (or Invert mask in its menu or Properties). It flips the whole mask with one switch instead of adding a filter; the thumbnail shows a small "inv" badge. Projects from older versions that inverted with an Invert filter on top get the switch instead when you open them.

**Painting on a fill layer without a mask** adds a white mask (the fill stays visible) and the brush paints black into it to cut the fill away; press X to paint white. The polygon fill tool still starts from a black mask, so the polygons you click show the fill.

**Delete** removes the selected effect (or the selected mask), never the whole layer, when one of those is selected.

The effects under a layer fold away like a folder: click the small arrow with the count. Only the active layer's effects are open by default.

## Geometry mask

Limits a layer or folder to some mesh parts (the objects or MeshParts in your file, such as Head or Body), like Substance's geometry mask. Pick the **Geometry mask** tool (**7** or **K**), select a layer, then hover the model: each part lights up, red if a click will hide the layer there, blue if a click brings it back. **Shift+click** keeps only that part. Properties lists the same parts as a checklist with **Select all**, **Clear all** and **Invert**. Right-click a layer › *Geometry mask…* opens it too, and a small green icon on the layer row shows that a mask is set.

It never changes the pixels: hidden parts show the layers below, and turning a part back on brings the layer back. Brush strokes skip hidden parts, triangle by triangle, so paint cannot bleed across a seam onto them. A folder's geometry mask reaches everything inside it, and the setting is saved with the project.

The geometry mask needs several parts in one texture set. With **Split by: One per material** each set usually holds one part already. If parts share UV space, they share the same texels, so where they overlap a hidden part still shows the paint of the part you keep. The panel warns when that happens.

## Exporting

**File › Export textures** (Ctrl+Shift+E) asks where to save: the **Exports folder** next to SurfacePaint, your **Desktop**, or **Choose folder…** for any folder (Windows' own folder picker). Untick *Put the files in a folder named …* to drop the maps straight into the folder you chose. SurfacePaint remembers your last choice.

**Preset** picks the map layout: *Roblox SurfaceAppearance* (with the README and Luau snippet), Unity mask map, Unreal ORM, glTF metallic-roughness, a Roblox set with a packed ORM, or your own. *Edit as a new preset…* lets you name each output file (`{name}` = model, `{set}` = texture set) and choose what goes into its R, G, B and A; it is saved in `Library\Custom Imports\Export Presets`.

## Baking

When baking with high polys, **Match by mesh name** bakes each low poly part only from the high poly objects with the same name (Wheel_low ↔ Wheel_high). Curvature can add **Detail from normal map**.


**Mode › Baking** (Ctrl B), laid out like Substance 3D Painter:

- **Mesh map bakers** (left): tick the maps to bake (Alt+click a box: only that one). Click *Common settings* or a map for its settings.
- **Mesh map settings**: output size, antialiasing, dilation, high poly meshes and ray distances, or the selected map's own settings, with **Restore defaults**.
- **Baking log** (bottom): the baking process, and the high poly parameters used.
- On the viewport: **Baking visualization** (show or hide the high poly and the cage; click a baked map to see it on the model), the map shown at the top right, and **Bake selected textures** (the arrow next to it bakes only the current texture set) and **Return to painting mode** at the bottom.

Without a high poly the low poly bakes itself, which is what edge wear and dirt need. Baking shows the 3D view only; painting brings your layout back.

**Pre-baking while making the project**: *New project › Advanced settings* has *High poly meshes* (*Add high poly…*, several files allowed) and a list of every mesh map to bake (Normal, AO, Curvature, Thickness, Position, ID, World space normal, Height, Bent normals, Opacity) at a chosen size. The project opens, the high polys are loaded, and the ticked maps are baked from them. Closing asks Save / Save changes and exit (keeps the recovery copy) / Don't save / Cancel. A recent project on the Start screen can be moved to the Recycle Bin (new in the server: needs the rebuilt SurfacePaint.exe).

## Working on the code

The app is TypeScript in `app\src`, bundled into `app\dist` (already built, so you only need Python to run it).
To change it, install Node.js, then:

```
cd app
npm install
npm run build      (or: npm run watch)
```

The server (`server\server.py`) uses only Python's standard library.

## Preferences

Edit › Preferences has categories down the left (**Interface**, **Editing**, **Viewport**, **Files**, **Shortcuts**) and the chosen one's settings on the right; it reopens on the category you last used. The search box looks through every category at once: matches are listed under each category's name, the tabs show how many each has (click one to jump to its matches), and Esc clears the search.

**Interface › Appearance** also has **Corner radius** (0 square, 3 as designed, up to 10 soft: every button, field, card, menu and window follows), **Menu borders** (a light edge round menus, dropdowns, pop-ups, tooltips and windows) and **UI scale** (90 to 150 %: the whole interface, with the 3D view kept sharp).

**Files › Autosave every** (1 to 30 minutes, 4 by default, or Off): while a project has unsaved changes, a recovery
copy is written this often; after a crash it is offered when the app starts. It never overwrites your project file, and
**Don’t save** deletes it: changes you throw away never come back.

## Speed

- **Opening a project** no longer redraws the half-loaded project every frame while its layers arrive: it is composited once when it is in (about 40 % faster on a three-set sample in testing).
- **Layer thumbnails** are read back from the graphics card without holding up the frame.
- **Saving** encodes up to three layers at a time, and hands pixels straight to the server's encoder.
- Material graphs keep each node's result between builds (see *Material Graph*).

## Extensions

**Extensions › Manage Extensions…**: add your own commands as small JavaScript files, the same way as in every Forge Studio
app. **New…** opens the code editor with a working sample; **Import file…**, **Paste** (an AI assistant's whole answer
works) and **Add example** add one; each can be turned off, edited, exported as a `.spext.js` file or removed. An extension
calls `sp.register({ id, name, menu, run })` and gets one object, `sp`, for the layers of the texture set in front: their Color settings, fill layers’ color, roughness and adjustments, visibility, channel opacity and variants (one undo step per command, or a dialog with a live preview). Its commands show in the
Extensions menu and in quick search, and can get shortcuts.

**Write an Extension with AI…**: say what it should do, **Copy prompt** (how extensions work, SurfacePaint's whole API from
[docs/EXTENSIONS.md](docs/EXTENSIONS.md), and your request), paste it into any AI assistant, copy its answer and press
**Paste answer**: the code opens in the editor, checked, ready to run.

The code editor holds long files and shows mistakes with their line: syntax errors as you type (a red dot by the line
number, a wavy line, the list under the code), errors while a command runs in the message, on the extension's row and
in the code; `console.log` prints to the Log with its line. Every syntax mistake is listed, not only the first, and the
messages can be selected and copied (Copy, Copy all). Save and run (Ctrl+S), Copy prompt for AI (a prompt with the code
and its problems for your own AI assistant: the app has no AI of its own) and Paste AI answer, Ctrl+F / Ctrl+H find
and replace, Ctrl+G go to a line.

Built in: **Material Variations…** (Extensions › Variants): colorways of the selected layers saved as variants — the hue turned a step further each time, with saturation, a brightness swing and (fill layers) a roughness spread; preview any of them while choosing. Variants now also remember a fill layer's adjustments (hue, roughness…), so those are part of a colorway.
