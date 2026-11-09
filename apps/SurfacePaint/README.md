# SurfacePaint

A local PBR texture painter for Roblox. It runs in your browser and keeps everything in this folder.


## Desktop app (no Python, every shortcut free)

Double-click **SurfacePaint.exe**: the app opens in its own window with the server built in. Browser shortcuts
(Ctrl+P, Ctrl+F, F5, F12…) no longer get in the way, so any key can be mapped; F11 toggles full screen. Exports
are encoded natively (much faster at 4K). `start.bat` still works if you prefer the browser. Source and build
notes: `desktop/README.md`.

## Start it

Double-click **start.bat**. A small server starts in a console window and SurfacePaint opens in its own Chrome or Edge window, maximized the first time. After that the window comes back the size you left it, and in full screen if you left it in full screen (F11). Keep the console open while you work; close it to stop.

The app window uses its own browser profile (the `.browser-profile` folder here), so it is a separate window from your normal browser. Your layout, shortcuts and preferences are also copied to `ui_state.json`, so they survive a new profile.

Change `"openBrowser"` in `settings.json` to `"tab"` to open a normal browser tab instead, or `"none"` to open it yourself at http://127.0.0.1:7420.

## Folders

| Folder | What goes there |
|---|---|
| `Library\Presets` | Assets that ship with SurfacePaint. **Read-only**: the app never writes here, so updates can replace it safely. |
| `Library\Custom Imports` | Your own assets. Everything you save from the app lands here, and you can drop files into its folders. |

Both hold the same folders, and the Assets panel lists your Custom Imports first, then the Presets:

| Inside Presets / Custom Imports | What goes there |
|---|---|
| `Materials` | PBR sets from Poly Haven, ambientCG or cgbookcase (PNG or JPG versions). Zips are unpacked automatically. Subfolders are fine. |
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

When SurfacePaint opens (and there is no unsaved work to recover) it shows the **start screen**, laid out like Substance's home screens: the workspaces down the left (**Texture Painting**, **Material Lab**, **Material Graph**, each with what it is for) and, on the right, the chosen workspace's title, its New / Open buttons and what to start from. For Texture Painting: your recent projects as pictures (click one to open it, right-click to remove it from the list), **New project** (its settings open right there, in the same panel: Back returns to the recent projects), **Open…**, and **Sample projects**. File › Start screen brings it back any time; untick *Show at start* (or Edit › Preferences) to get the New project window at start instead.

**Sample projects** are ready-made projects to try tools on, in `Library\Presets\Sample Projects`: **Meet Mat** (a head with sharp edges and bevels, a body and a base as three texture sets) and **Suzanne** (Blender's monkey head, one texture set). Each has baked curvature and occlusion, smart materials, a paint layer on top and camera presets. Opening one gives you a copy: Save puts it in Projects and the sample stays as it was.

**Camera presets** (the camera button at the top right, or Viewport › Camera presets) save named views of the model in the project, like Substance's: position the camera, then *Save current view as…* and name it. *Save current view as thumbnail camera* (or *Thumbnail camera* › pick one) makes a preset the project's **thumbnail camera**: the project's picture on the start screen is taken through it when you save. *Draw Library thumbnails through it* draws smart materials, materials, generators or filters through that camera (the central part of what it sees, on a dark checkerboard). Edit › Preferences › Thumbnails lists the same choices next to the sphere: the samples' cameras (*Meet Mat · Thumbnail*…) and, once the open project is saved, its own (*Name.sfp · thumbnail camera*). Smart materials use the Meet Mat thumbnail camera by default.

The start screen's recent projects can be shown as pictures or as a list (buttons at the bottom left), with a slider for the picture size.

The **New project** window: pick a model preset, a recent file, or press Select to choose any mesh. *Advanced settings* (remembered): project name, what each texture set starts with (a base material with its color, roughness and metallic, one paint layer, or nothing), UV unwrap (only when missing, or always new UVs), importing the file's own textures, mesh maps to bake right away (and their size), symmetry, the export size and a set of camera presets. **Texture sets** decide how the model is cut into parts that each have their own layers and export their own maps:

- **One per material** (like Substance): every Blender material is a set.
- **One per vertex color**: paint Color Attributes in Blender and export them with the mesh (OBJ: *Color Attributes*, glTF: *Vertex Colors*, FBX: *Vertex Colors*). Each color becomes a set.
- **Whole model as one**: one set, one stack of layers. To still mask parts on it, bake the **ID** map with *Vertex color* (or *Material*) as the color source and use a Color selection mask.

Change it any time with **Split by** at the top of the Texture set list; your layers come along. Ctrl or Shift+click sets to select several: new layers, materials and smart materials then go into each, and layers made that way stay linked so editing one edits its twins.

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

The start screen's left column picks what you want to do: **Texture Painting** (your model, as before), **Material Lab**, for making tiling materials from layers, like Substance Sampler, or **Material Graph**, for making them from nodes, like Substance Designer. Material Lab and Material Graph show their recent material files, templates to start from (with pictures) and the materials of yours in the Library made in that workspace; *Continue* carries on with the draft when it was made there. They also open from **File › Material Lab** and **File › Material Graph**.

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
- **Instances**: right-click a layer › *Create instance* (or **+** › *Instance of the selected layer*) repeats it above, following every change to the original, with its own channels, blending, opacity and either *The original's mask* or *Its own*. An instance of a material, image, scatter, paint or fill layer reuses what the original built (the procedural material, the scatter, the picture), so it costs almost nothing; an instance of a filter runs that filter again on what is under the instance. *Instance of* is the same kind of block, with the same list and picker. *Select the original* jumps to the layer whose settings it follows.
- **Material Graph** (its own workspace, like Substance Designer): *File › Material Graph*, or the start screen's **Material Graph** page (*New graph*, or a template: *Blank graph*, *Tiles*, *Cracked earth*, *Rusty metal*). Laid out like Designer: the **graph fills the top**, the 3D preview and the 2D view sit under it (3D / Both / 2D and F1–F4 as everywhere), **Properties** on the right, no layer stack. It has **its own panel layout**: the dock shows a **Nodes** tab (open by default) beside Assets and none of the painting panels; leaving Material Graph puts your layout back as it was.
  - **Nodes tab**: a compact node library like Designer's: categories down the left (*All nodes*, *Inputs*, *Patterns*, *Noises*, *Shapes*, *Adjustments*, *Channels*, *Filters*, *Blending*, *Output*, with counts), small pictures on the right (each filter shown working on a cloud noise), a search box. Click a node to add it in the middle of the view, or **drag it** to where you want it.
  - **Every section resizes**: drag the edge between the graph and the previews, between the 3D and 2D views, the side panel's edge, and (in Material Lab) the line between Layers and Properties; each layout remembers its sizes, a double-click on an edge puts it back.
  - **Shift+A** (or Tab, a double-click on the background, **+**) opens the **quick search** at the pointer: type to filter (names that start with what you typed first), arrows and Enter, or a click; the list is grouped by category. Dropping a wire on nothing opens it too, offering **only the nodes that fit** (from an output: nodes that take an input; from an input: nodes that give an output), and the node you pick comes already linked.
  - **Click** a node to select it: the **2D view shows what it makes** (with its name; *Show the material* goes back to the material's channels). **Double-click** it anywhere on the card (or Enter, or right-click › *Settings*) to put its **settings in Properties**: that node gets a **blue outline** (and a cog), which stays while you click and select other nodes, until another node is double-clicked; with none, Properties shows the graph's counts and its keys.
  - **Several at once**: Shift / Ctrl click adds or takes away; drag on the background to select a box of cards (Shift / Ctrl: add to it); **Ctrl+A** selects all, Esc none. Dragging any selected card moves them all; **Ctrl+D** duplicates them (linked among themselves as before, and to the same nodes outside); **Delete** removes them. Properties and the 2D view show the first one selected (the thicker outline). Hovering a card gives it a thin white outline.
  - **Groups** (Designer's frames): **Ctrl+G** groups the selected cards into a colored frame drawn round them, which moves with them; its label is large and readable even zoomed far out; drag its title bar to move the whole group, click it to select the group, double-click it to rename; right-click it to rename, recolor, select its nodes or ungroup (**Ctrl+Shift+G** ungroups the selected cards; Delete with only the group selected removes the frame, not the nodes).
  - The **grid**: a background grid that moves and zooms with the view; cards **snap to it** (the magnet in the graph's bar, remembered; hold **Ctrl** while dragging for the opposite). **Middle or right drag** moves the view, the wheel zooms (out to 3%; when zoomed far out the cards are drawn as plain boxes with no pictures, to stay fast, as in Designer), **Home** frames the graph (**numpad .**: the selected cards).
  - The **gear** in the graph's bar opens the **graph settings** (with the same sliders as everywhere in SurfacePaint: drag, Shift for fine steps, type a value, the arrow resets it), the graph's **look**: presets (*SurfacePaint*, *Designer* with red title bars and square corners, *Light*, *Blueprint*, *Flat*) and every part of it: background, grid on / off, grid color and strength, node body, title bar, border, text and selection colors, **corner roundness**, **border thickness**, the **connector dot size** (bigger by default; the output square follows), wire colors (gray values, colors) and thickness. It is kept for next time.
  - Nodes are cards with a **big picture** of what each one makes, joined by wires (gray values and colors each in their own color). Only the **circles** take wires (dragging anywhere else on a card moves it); hovering a circle lights up its name in blue. Drag from a card's output circle (right of its picture) to another card's input (its circle or its row) to link them; drag a linked input's circle away to unlink it; drag out of a **free input's circle** to go **backwards**: drop it on a card to link that card in, or on nothing to add a node that feeds that input (it lands to the left). **Right-click a circle to disconnect it** (an input from its feeder, an output from everything it feeds). Links that would make a loop are refused.
  - **Putting a node into a link** (like Blender): **double-click a wire** and pick a node (only nodes that take an input and give an output are offered), or drop a node from the Nodes tab on a wire, or drag an unlinked card over a wire (it lights up) and let go: the node goes between the two, and the cards after it move along to make room.
  - **Blender's node keys** (with the pointer over the graph): **M** mutes the selected cards (a muted card passes its first linked input straight through, drawn faded with a struck-out name); **H** collapses them to their title bar like Blender (only their linked circles stay, on the bar's edges; the small **arrow at the left of a card's title** collapses or expands that one card); **G** grabs the selection so it follows the pointer until a click puts it down (Esc or a right click puts it back; a lone card over a wire goes into it), **Shift+D** copies the selection and grabs the copies; **Ctrl+C / Ctrl+V** copy and paste cards and the links among them (also into another graph); **Ctrl+X** dissolves the selection (the cards go, what fed them is joined to what they fed); **F** links the selected cards left to right into the first free input that fits; **L** adds the cards that feed the selection, **Shift+L** the cards it feeds, **Ctrl+I** inverts the selection; **Alt + right drag** (or **Ctrl + right drag**, or *Cut links* in the menu followed by a left drag) draws a line and cuts every link it crosses. A wire you drag **snaps to the nearest circle in reach** (an input, or an output when dragging back from an input) and only links when you let go. **Ctrl+F** (*Find a node…*) lists the graph's cards; type to filter and pick one, and the view **glides** to it and selects it. Right-click the background for Blender's menu with every general command and its key: Add, Find, Paste, Cut links, *Select* (all, none, invert, linked), *View* (frame the graph or the selection), and Mute, Collapse, Grab, Link, Copy, Duplicate, Dissolve, Group, Ungroup and Delete for the selected cards. Right-click a **wire** for *Add a reroute* (a small dot, the *Reroute* node, to bend a wire round cards), *Add a node here…* or *Cut the link*. The same commands are in the card's right-click menu.
  - **Swapping links**: pull a wire off a linked input's circle and drop it on another input that already has a link, and the two swap places.
  - **Favorites and Recent** (the Nodes tab and Shift+A): right-click a node to star it; the Nodes tab has *Favorites* and *Recent* lists, and the quick search shows your favorites and the last eight nodes you added above the rest while nothing is typed.
  - **Picture detail** (the gear): the pictures on the cards can be built at 64, 128 or 256 pixels, smaller for big graphs and sharper for small ones; it is remembered.
  - **Undo / Redo** keep the view where it is. Right-click a card for *Settings*, *Rename*, *Duplicate*, *Group*, *Unlink its inputs*, *Delete*.
  - **Levels** (like Designer's): Properties shows the **histogram** of what comes in (colors channel by channel over the brightness), with triangles under it for the **black, mid and white points in** (drag them; the mid keeps its place between the other two; arrow keys nudge) and triangles under a black-to-white bar for **out black and white**; **Auto level** puts the points at the darkest and lightest values coming in, **Reset** puts everything back; the exact numbers are under it. Levels works on colors too, channel by channel.
  - **Height from normal**: the reverse of *Normal from height*. It sums the slope read from the normal along eight lines out to a *Reach* and averages them, so it gets the shapes back (about 0.98 match on a noise round trip) but leaves very large areas flat; give it the *Strength* the normal was made with. The header of the graph also shows how long the last build of the pictures took (for example `6 nodes · 29 ms`).
  - **Curve** (like Designer's): Properties shows a **curve editor** over the histogram of what comes in. **Click** on the curve to add a point, **drag** a point to move it (the two end points only move up and down), **right-click** it (or Delete) to remove it, **double-click** it to put it back; the curve is smooth and never overshoots. For a color input the **All / R / G / B** tabs give each channel its own curve on top of the master one. *Reset* puts the shown curve back, *Reset all* every curve.
  - A **new node** (from the Nodes tab, the quick search, a wire) is selected and its settings open in Properties right away. **Hovering a wire** makes it thicker and blue (double-click it to put a node in).
  - Nodes: *Color*, *Value*, *Picture* (from the Library or your computer), *Material channel* (one channel of a built-in procedural), every texture generator; *Gradient* (linear, mirrored, edges, axial, radial, circular; turned and repeated) and *Shape* (square, disc, paraboloid, bell, gaussian, cone, pyramid, thorn, gradation, waves, capsule, crescent; one or a grid); *Levels*, *Auto levels*, *Histogram scan*, *Histogram range*, *Histogram shift*, *Threshold*, *Clamp*, *Quantize*, *Pow*, *Contrast / luminosity*, *Color to mask*, *Highpass*, *Invert*, *Grayscale*, *Gradient map*, *Hue / saturation*, *Color variation*; *Channel extract*, *RGB merge*, *Switch*; *Directional blur*, *Directional warp*, *Emboss*, *Edge detect*, *Swirl*, *Sharpen*, *Make it tile*, *Blur*, *Warp* (by a noise or a linked *By*), *Slope blur* (along a linked *Slope*), *Per-tile variation* (shapes from a linked *Shapes*), *Grow / shrink*, *Bevel*, *Mirror*, *Transform*, *Edges / cavities*, *Occlusion from height*, *Normal from height*; *Blend* (background, foreground and an optional mask, every blend mode, now also Difference, Divide, Color dodge, Color burn and Soft light, in Material Lab's layers too), *Height blend* (one height over another, or the mask of where it wins); and the **Material output** (base color, roughness, metallic, height, occlusion, normal). A color linked into a gray input gives its brightness.
  - A graph material saves as a `.sfp` (it opens back in Material Graph), exports its maps and goes to the Library like any Material Lab material, so it paints on models too. (Underneath it is Material Lab's engine: a Graph layer over a plain base, which keeps the channels the output does not get.)
- **Gradients** (Gradient map, Colorize, and anything else in the app with a gradient: one shared editor, `ui/gradient.ts`) are edited like Inkscape's: a big bar with an **arrow under each color**. **Double-click** the bar to put a color there (the color already at that spot); click an arrow to pick it, **drag** it along to move it (Shift: steps of 0.05), drag it **down off the bar** to remove it (or Delete / the bin; two colors stay at least); the arrow keys nudge the picked one. The picked color's swatch and hex sit **beside its position slider**. *Reverse* flips it, *Even* spaces the colors out. Up to 16 colors.
  - **Edit gradient…** opens the **Gradient Editor** window (like Substance Designer's), moved by its title bar, Esc or × closes it: the bar with its arrows, **Desaturate**, **Invert positions**, **Invert colors**, *Even*, *Reset*; **Gradient smoothness** (0: straight lines between the keys, 1: eased into and out of each one); the picked **key**'s position and the app's full color picker (square, hue, RGB / HSV / HSL, hex, eyedropper) right in the window; and the **gradient eyedropper**: set the **Precision** (how many keys: 2 to 16) and click **Pick gradient**: it says *Grabbing colors…*; nothing is taken while you only move the pointer. **Press** where the line starts, **drag** over the colors you want and **let go** where it ends: the button goes back to *Pick gradient* and the colors become the gradient (a strip at the top shows what you have passed over; right-click or Esc cancels). The press has to be in SurfacePaint's window, but the drag can leave it and go **anywhere on the screen**: the window keeps the pointer while the button is down. The colors under the line become the gradient: placed by how far along the line they are, with keys where the colors change most. (In a browser, without the desktop app, you pick the colors one by one with the browser's eyedropper and Esc ends.) The window and the panel's editor stay in step.
- Click a layer for its settings, double-click to rename, drag to reorder, the eye hides it; **Ctrl+D** duplicates, **Delete** removes, **Ctrl+Z / Ctrl+Y** undo and redo. *Material* settings at the bottom: random seed, normal strength and occlusion strength. *Size* is what it is built and exported at (512 to 4K; a 512 preview is built while you drag).
- **Save to Library** puts it with your materials (Custom), to use on models like any other material; it stays editable: right-click it › *Edit in Material Lab*, or *Edit in Material Lab* under a fill layer's Material settings. Until the server gets a folder of its own for them, the file is `Library\Custom Imports\Smart Materials\<name>.smart.json`. **Export maps** asks where to save the six PNG maps (starting in the Exports folder, or the last folder you used; OpenGL normal), then offers *Open folder*.
- **Material files**: **Ctrl+S** (or the 💾 button beside the name, or File › Save) saves the material as a file to keep, carry on later or give to a friend; **Ctrl+Shift+S** / File › Save as… picks another place. It is a `.sfp` file (like projects, so the app's Open window, recent files and double-click all work), holding the layers, every picture they use, the maps of the Library materials in it and a small preview. Open it with File › Open…, *Open…* on the start screen's Material Lab page, or from *Recent files* there (Texture Painting's list keeps to projects). On a computer without those pictures or materials, opening it puts them in the Library (`Custom Imports\Decals\Shared` and `Custom Imports\Materials\<name>`) and the layers use them. Without the desktop app's save window it downloads the file instead.
- Unsaved changes show as ● beside the name in the title bar; starting or opening another material asks first (Save, Don't save, Cancel). Save to Library also counts as saved.
- Your material is also kept as a draft, so leaving Material Lab (×) loses nothing.
- **One workspace at a time**: opening Material Lab closes the open project (asking to save it first) and leaving Material Lab frees everything it built, so the graphics memory holds only what you are working on. Opening or starting a project leaves Material Lab.

## Blender to SurfacePaint to Roblox

1. Export your mesh from Blender as FBX, OBJ, GLB or glTF (for a .gltf with separate files, pick the .gltf by path, or upload it together with its .bin and textures).
2. In SurfacePaint, **File › New**, pick the file (Browse… opens the Windows picker), choose a texture size.
3. Paint. Every time you export again from Blender to the same file, SurfacePaint reloads the mesh and keeps your layers.
4. **File › Export textures** writes `_ALB`, `_NOR`, `_RGH`, `_MET` and `_EmissiveMask` PNGs plus a Luau snippet into `Exports\<name>\`.

If the mesh had no UVs (or you pressed *Generate new UVs*), tick **Mesh with these UVs** when exporting and import that `.obj` into Studio, so the textures line up.

## The window

The default layout matches Substance Painter 9/10: the Assets panel on the left, the 2D and 3D views in the middle, and the Texture set list, Layers / Texture set settings and Properties on the right. Display settings, History and Log sit in the side bar on the far right.

- **Move any panel** by dragging its tab. Over another panel, over a floating window or over the viewport a **compass** appears in the middle: drop on its center to join that panel as a tab (over the viewport: float it), or on an arrow to dock above, below or beside it (over the viewport: dock at its left, right or bottom). Over a tab strip the other tabs slide aside and the tab drops right there, which also **reorders** tabs. Drop on the side bar to tuck it away, or anywhere else over the viewport to float it.
- **Window › Workspace** switches between layouts (Substance default, Substance classic, Properties on the left, Big viewport) and saves your own.
- Closed panels come back from the **Window** menu.
- F1 shows 2D + 3D, Shift+F2 3D only, F3 2D only, F4 swaps them. With both showing, **drag the bar between the two views** to change their sizes (double-click it to reset; the split is remembered). The sun button in the 3D header turns the emissive glow preview on and off.
- **Painting / Baking**: the two icons next to the view selector in the top bar (or Ctrl+B).
- **Channel solo**: the colored dots in the 3D header show one channel at a time (click again for the material).
- **Texel density**: Texture set settings › Mesh & UV shows pixels per unit and has a *Texel density* view (blue blurrier, red sharper). UV overlap, UV checker and Texel density are toggles: press again to return to your previous view.
- **Roblox daylight** (Display settings): an approximation of Studio's default lighting.
- **Post effects** (Display settings): depth of field, color grading and a vignette for screenshots. They never change the exported maps.
- The bottom-left status line shows the triangles, texture set, selected layer and whether there are **unsaved changes**.
- **Glow under other layers**: a base color painted or filled on top hides the emission underneath, in the viewport and in the exported emissive map. Untick *Layers on top cover the glow below* in Display settings for Substance's behavior (emission shows through layers that paint no emissive).
- **Environments**: Display settings lists the skies in `Library\Presets\HDRIs` (18 Poly Haven skies are included) and `Library\Custom Imports\HDRIs` (drop your own .hdr or .exr files in there).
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

Every value box takes typed numbers, also past the end of its slider, up to 10× its end. Only true percentages such as opacity, flow and hardness stay between 0 and 100. With the box selected, the mouse wheel steps the value (Shift: 10 steps). Above the slider's end the wheel only goes down.

**Reset arrows:** a value that differs from its default shows a small blue arrow next to its name. Click it to put that one value back (sliders, number boxes, color boxes and the brush angle; layer changes can be undone as usual).

## Properties

Two panels. **Tool properties** always shows the active tool: for the painting tools the stroke and material previews, the tool's own options, then **Brush** (size, flow, stroke opacity, spacing, jitter, pressure…), **Alpha** (the brush shape) and **Material** in one column (each section folds away). Decals, the geometry mask, the sun and the picker show their own options. **Layer properties** shows whatever is selected in the layer stack: a paint or fill layer's **Color** (Original, Grayscale or Tint, then Hue, Saturation and Value: it recolors the layer as it is blended in, without repainting) and its layer effects, fill settings, folders, masks and mask effects. A fill layer's **Material** section works like Substance's: the row of channel switches (color, height, rough, metal, nrm, emiss, op) picks what the layer changes, then the material slot, then one slot per channel. A channel is a plain color or value until you drop an image on its slot from the Assets panel (an alpha, a decal, or a material, whose map for that channel is used) or click the slot to pick one; the **Projection** section then tiles, turns and moves it like a pattern, and value channels get Black / White / Invert. Picking a tool never hides the layer's settings, and selecting a layer never hides the tool's. Older saved layouts get the new panel above Tool properties. Symmetry is in the top bar.

## Assets

The Assets panel works like Substance's: *All libraries* at the top, the search box (the chip shows the type you are filtering; × clears it) and a row of type tabs: all assets, favorites, smart materials, materials, alphas, decals, environments, smart masks and brush presets. Docked wide at the bottom, the search sits on the left and the tabs on the right. The bottom row switches between thumbnails and a list, sets the thumbnail size, rescans and opens your Custom Imports folder.

- **Thumbnails** are drawn once and kept in `Library\.cache\thumbs`, named by what they show (the asset's settings, the preview model and the version of the drawing code). The shelf only loads those small pictures; a missing one is drawn the first time it scrolls into view, and only that picture changes on screen. A changed preset, another preview model or an app update simply asks for new pictures. Resting the mouse on a material, smart material, generator or filter shows it drawn large.
- **Add assets** (the **+** at the bottom, or drag files from Explorer onto the panel): drop what you downloaded and SurfacePaint sorts it. Texture maps of one material (base color, normal, roughness… or a .zip download) become a material, a picture on its own a decal (or a brush alpha when it is gray), .hdr / .exr files an HDRI. Every guess (and each map's channel) can be changed before *Import*; files are copied into `Library\Custom Imports`.
- **Update a saved preset**: right-click a layer › *Update smart material*, a mask › *Update smart mask*, or a generator / filter's menu › *Update the preset it came from*. Your own presets are written over; a shipped one gets your version beside it in Custom Imports.
- **Right-click** any asset to add it to your **favorites** or give it **tags**. Typing a word finds names and tags; `#rust` finds only that tag.
- **Brush presets**: *Save as preset…* at the top of the Brush tab keeps the brush, its alpha, the material and the tool in `Library\Custom Imports\Brushes`. Double-click one to use it.
- **Smart masks**: right-click a layer's mask › *Save as smart mask…* keeps its generators, fills, levels and filters in `Library\Custom Imports\Smart Masks`. Drag one onto a layer (or double-click with a layer selected) to put that mask on it.

## Painting tools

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
- **Preferences** (Edit › Preferences): wireframe color and strength, UV line color and strength, path color, and the color and size of path control points.
- **Symmetry**: **L** switches it on and off (the *Symmetry* button in the top bar). **X / Y / Z** pick the mirror planes and **✳** adds radial copies around an axis (wheels, gears, buttons); they can be combined. The ⌄ beside them opens the settings: each plane's exact offset from the model center, the radial axis, its origin, the number of copies and the **angle span** (360° spreads them all the way round, less fans them over that angle), and how it shows in the viewport: line color, planes, the **intersection** line where each plane cuts the model, the radial axis, the drag handles and their size, and whether the mirrored cursors hide while you paint. Drag a plane's colored handle (on its outer edge) to move it, or the white handle at the top of the radial axis to move the axis; hold Shift for fine steps. Brush strokes, lines, paths, polygon fill and decals all follow it.
- **Polygon fill › Select: Rectangle / Lasso**: drag a shape; every face inside it is filled (*Only faces you can see* leaves hidden ones alone).

## Layers

- **Blend modes**: the full Substance list (Normal, Disable, Replace, Multiply, Divide, Darken, Lighten, Linear dodge, Subtract, Difference, Exclusion, Signed addition, Overlay, Screen, burns and dodges, the lights, Tint, Saturation, Color, Value and the three normal-map modes). Folders also have Passthrough.
- **Mask effects** blend with the same full list (apart from the normal-map modes).
- **Default names** count on from the highest one in the stack (Layer 3 after Layer 2), and start at 1 again when none is left.
- **Transform** (Properties, every paint layer, fill layer and folder): offset, rotation and scale in the UV square, mirror X / Y, *Repeat* or *Empty* where the content leaves a gap, and *Move the mask too*. A folder's transform moves everything inside it. On a paint layer, *Apply to the paint* moves the pixels for good so new strokes land under the cursor again.
- **Texture set resolution**: the size beside each set in the Texture set list is a menu; each set can have its own size (Texture set settings › Size changes the selected set, *Use this size for every set* all of them).
- **Texture sets in the viewport**: hovering a set in the list hatches it in blue on the model. Hold **Ctrl+Alt** over the model to see which set is under the cursor; **Ctrl+Alt+click** paints that set. With a brush over another set, a note at the bottom says so. Right-click a set › *Focus the camera on it*.
- **Folders** show a two-tone rounded folder icon with the fold arrow inside, at the left of the row beside the eye (a wide click target); click it (or double-click the row) to fold or unfold. Its color tag colors the icon (white without one). New folders, smart materials included, start folded; *Group into folder* keeps the grouped layers in view.
- **Sub-layers**: a layer with mask effects has an arrow on the left, beside its eye, that shows or hides them (double-clicking the row does too).
- **Dropping assets on the model**: with several texture sets, the set under the cursor is outlined as a wireframe while you drag a material, smart material, smart mask, generator or filter; it lands in that set, which becomes the one being painted. Hold Ctrl to apply a material only to the part under the cursor.
- **Particle brush**: an elapsed timer shows at the top of the 3D view while particles run. **Ctrl+Z** while it runs stops it; what it painted so far stays as one undo step (Ctrl+Z again removes it).
- **Colors** are one compact row like Substance's: the color bar, its hex, pick from the model, pick from the screen, and the palettes behind their own button.
- **Ctrl+Alt+click** a texture set on the model also turns the camera to it.
- **Mirrored decals** (placed with symmetry on) are one decal that also paints its reflection in the same layer, like Substance: the reflection can't be selected or edited, it follows the decal. *Stop mirroring* in the decal's settings takes it away. Mirrored pairs from older projects are folded into one when they are opened.
- **Fill normal as a color**: with no normal map, a fill layer's Normal channel is one color (#8080FF is flat; more red tilts it right, more green up), like Substance's uniform normal.
- **Layer effects** (right-click › *Add layer effect*, or the Effects tab): Hue / saturation, Levels, Brightness / contrast, Blur, Sharpen, Warp and Invert on the layer's own paint or fill, before it blends. Layers with effects show a purple **fx**.
- **Fill projection**: UV, tri-planar, planar, spherical or cylindrical (with the axis). **Tiling** X and Y (like Substance's UV transformations: with the lock closed Y follows X; open it to stretch a material one way; typed negative values mirror it), rotation and offset X / Y.
- **New generators**: Light (the lit side), Edge wear chipped / soft, Sun bleach, Grime streaks and **Ink lines** (toon outline on creases and part borders). Right-click the empty layer list › *Add ink outline layer* sets one up in one click.
- **Opacity channel / holes**: tick *Opacity* in the brush or fill material and paint or fill it below 50%: the model gets a hole there. Ticking it switches **Texture set settings › Alpha mode** to Transparency (Roblox's SurfaceAppearance.AlphaMode). The viewport cuts clean holes (alpha clip, threshold *Clip below*) and draws the inside of the mesh, slightly darker. Export puts opacity into the alpha of the _ALB (ColorMap) PNG.
- **4K**: texture sets go up to 4096 × 4096. SurfacePaint shows roughly how much graphics memory that needs; if the graphics card runs out, it says so and your autosave is safe.

## Shortcuts

Help › Controls lists every key. **Edit › Preferences › Shortcuts** lets you change any of them: click the key box and press the new key (Backspace removes it, Esc cancels). Some keys the browser keeps for itself (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+U), so New project is Ctrl+Alt+N and Ungroup is Ctrl+Shift+G. F2 (or double-clicking a layer's name) renames it. Rest the mouse on any thumbnail (a layer, its mask, a mask effect, a Library card, a picker item or an image slot) to see a large preview beside it.

## Polygon fill

Tool 4 lights up the faces under the cursor, in the 3D view and in the 2D (UV) view (blue by default; change it in Edit › Preferences). **Polygon** fills the quad or n-gon as modeled, **Edge loop** the ring of quads along the edge nearest the cursor, like Alt+click in Blender. Click (or drag across several) to fill them with the current material; Shift erases. **W** (or the Wireframe button) shows the mesh edges. Choose what a click selects: Triangle, Face (flat area up to an edge angle), UV island, Mesh piece, or Part. On a fill layer it paints the layer's mask, so you can put a library material on exactly the polygons you want.

## Decals and text

With symmetry on, a decal and its mirrored copy are cut at the mirror plane so the halves meet in the middle; turning that mirror off removes the copy.

**Decals with maps**: a folder in `Library\Custom Imports\Decals` holding one picture's maps (`Sign_Color.png`, `Sign_Opacity.png`, `Sign_NormalGL.png`, `Sign_Roughness.png`, height, metallic, emissive…) shows as **one** decal named after the folder. Placing it (or picking it for the selected decal) brings every map: the color map is the picture, the opacity map cuts its shape, and roughness, normal, height, metallic and emissive come from their maps. The Add assets window imports such a set as one decal (it guesses so when there is an opacity map).

**Decal material** is laid out like the Fill properties: channel switches at the top (color, height, rough, metal, nrm, emiss, op), then a block for each channel that is on. A channel you switch on paints **From picture** (the picture's colors for base color, its brightness for the others); drop an image on its block (or click it) to paint that channel from the image instead, and base color can also be one color. **op** is the cut-out: an opacity picture that trims the decal's shape. *Quick set* (Sticker, Paint, Engraved, Embossed, Glow sign) sets several at once. A picture without maps of its own paints only its colors, and picking another picture for a decal drops the maps the previous one brought.

Tool 5 (or D). Pick an image (a Decal or Alpha from the shelf, or **Import image…**) or switch the source to **Text**, then click the model. Text can use the built-in fonts or any font installed on this PC (they are listed from your Windows Fonts folders), with bold, italic, outline, letter spacing, several lines and a bend along an arc.

- **Planar** projects straight along the surface, like a stencil. *Only the surface it sees first* keeps it off parts hidden behind.
- **Wrap** follows the surface like a sticker, around curves.
- **2D** places it in the UV square: click the 2D view.

It handles like an image layer in Photoshop:

- Drag inside the frame to move it (Shift keeps it on one axis in 2D). On the model it slides over the surface without twisting.
- Drag a corner to scale it evenly; hold **Shift** to stretch it freely. Drag a side handle to stretch one direction (Shift keeps the proportions).
- Hold **Alt** to scale from the center instead of the opposite side.
- Move the cursor just outside a corner until it turns into a curved arrow, then drag to rotate; **Shift** snaps to 15°.
- The exact values are in Properties.
- Clicking off a selected decal only lets go of it; the next click places a new one.
- **Paints into** (Material) switches the decal, or the brush, to one channel in a click: Color, Normal (relief only: it paints height, which becomes the normal map), Roughness, Metal or Glow, or back to All.
- **Text in a mask**: click a layer's mask thumbnail first, then place text or an image. It stays editable (and movable) in the mask, painting white or black, until you bake it.
- With symmetry on (L), a mirrored copy is made on its own "mirror X" layer, and it follows every edit of the original while both exist. A decal stays live on its paint layer (brush strokes on that layer go over it, the eraser removes it) until you **Bake** it. Del removes the selected decal, Esc lets go of it.

**Tiling:** set *Picture* to **Repeat** (or **Mirror**) to repeat one image across the decal: *Across* and *Down* set the number of tiles, *Gap* the space between them, and *Row shift* moves every other row (50% gives a brick or honeycomb layout). One round hole tiled this way makes a car grille; a rivet makes a row of rivets. With proportions kept, the frame grows so each tile keeps the image's shape.

**Text along a path:** in the Path tool, tick *Write text along the path*. The brush size sets the letter height and the material its color.

## Anchor points

Right-click a layer › **Add anchor point** to capture the stack as it looks at that layer. Masks above can then read it: **Add effect › Anchor reference** (a channel's value, or the edges / cavities of painted height), or pick the anchor as **Micro details** in an Edges, Cavities or Edge wear generator, so wear follows the bolts and seams you painted.

## Selecting several things

- **Layers**: Ctrl+click adds or removes, Shift+click selects a range, Ctrl+A selects all. Blend, opacity and visibility changes reach every selected layer; fill and mask settings reach the ones of the same kind. Delete, Duplicate and Group into folder work on the whole selection.
- **Copy and paste layers** with Ctrl C / Ctrl V, also into another texture set. Right-click a texture set › *Copy layers*, then right-click another › *Paste layers on top* or *Replace layers with copied*.
- Right-click a folder › **Ungroup** (Ctrl+Shift+G) puts its layers back in the stack.
- **Alt+click** an eye, a channel box or a bake box to keep only that one on (Alt+click again to bring the rest back), like Substance.

## Messages

Messages at the bottom of the viewport show how long they stay with a thin line that runs out; resting the mouse on one keeps it. Exports say where the files went, with **Open folder**, for 5 seconds.

## Paths

With 3 points or more, click back on the first point to **close** the path (there is no Closed checkbox any more); it stays selected so you can keep editing it (*Open it* in the Path section opens it again). Selecting a path (in the list or by clicking its line) puts it straight into editing: an open path carries on from its last point when you click the model, a closed one only has its points edited (clicking off it lets go). With symmetry on, a path keeps the symmetry it was drawn with: its outline, filled inside and text are mirrored (text on a mirrored copy still reads the right way round).

Tool 3. Paths are live on paint layers and in masks, like Substance's paint along path: what you draw shows on the model while you edit, and moving a point repaints it. Paint and erase over them freely; **Bake** turns a path into ordinary paint.

- Click the model to add points; drag points to move them (they turn orange under the cursor).
- Click on the line to insert a point, then drag it to bend the curve. **Alt+click** a point to switch it between a curve and a sharp corner (hold Alt over it for a hint), Ctrl-click to delete it, Shift-drag the line to move the whole path.
- **Path type** (a dropdown with icons, for the selected path; the tool's tab shows the pen icon):
  - **Paint**: the brush and its alpha as one stroke along the path (taper start / end).
  - **Ribbon**: the alpha along the path, in one of the styles in the *Style* dropdown: **Stamps** (one after another, each turned with the path; *Spacing* in stamp sizes, evened out on a closed path so the stamps go round in equal steps and none doubles up at the start), **Tiled** (a strip that bends with the curve, repeated along it: *Tile length*, *Spacing*; a closed path gets a whole number of tiles) or **Stretched** (once over the whole path). Strips have *Image orientation* (along, reversed, turned left / right) and *Flip image*; their width is the brush size. A fourth style, **Crack**, carves a crack along the path like Substance's crack paths: *Crack type* (rock: jagged; ceramic: thin, in straight runs; wood: long splinters), *Thickness*, *Irregularity* (how much it wanders and how jagged its edges are), *Irregularity scale*, *Stratification* (walls going down in steps, like layered stone) and its *shift*, and a *Seed* (with a dice button). The crack's depth is its coverage, so it is painted with a low height: *Carve with height* sets that up. It stays live like any path.
  - **Fill**: the inside filled (an open path is closed with a straight line); *Line around it* adds the brush along the edge, and *Line distance* pushes that line outwards (or inwards).
  - **Smudge**: smudges the layer along the path when you press Enter or *Smudge along it* (one undo step; the path goes).
  - **Text**: text along the path, with its own **Text size** (% of the model's size; the brush size no longer changes it) and *Keep it on the path* (on by default: text that would run off the end shrinks to the path's length, and *Shift along* stays within it). Text and ribbon strips are laid along the curve texel by texel, so they bend with the path even across big flat faces (a low-poly cube's side), instead of acting like a flat projection. The Path section also shows the path's **Length**.
  Paint, Ribbon and Fill can *Erase instead*.
- **Path material**: chips choose the channels the path paints (color, height, rough, metal, emissive, opacity). Each channel is a plain value or a **picture** (click or drop one on it: a Library map, an alpha, a decal or a file from your PC), tiled over the texture (*Picture tiling*). The **Alpha** slot takes any picture too, also a file from your PC; pictures from your PC are saved inside the project.
- While a path is selected, changing the brush size, shape, material or the path settings restyles it.
- Enter (or Done) finishes the path. Click any path's line later to edit it again; the Tool section lists the layer's paths with show/hide and delete.
- Parts of a path behind the model are drawn faintly, so you can tell which side you are editing.
- The Stroke options: *Draw along the line* (brush dabs, with dash, gap and tapers), *Closed loop*, *Fill the inside* (fills the closed shape with the current material or mask value) and *Erase along the path* (removes paint, or paints black in a mask, wherever the path goes, and stays live too).
- Every change can be undone.

## Masks

Right-click a layer's mask slot, or use the mask and effect buttons above the layer list. A mask is a stack of effects: Generator (edges, cavities, AO, thickness, dirt, edge wear, facing direction, position gradient, noise), Paint, Fill (a value or a grayscale image), Levels, Filter (blur, threshold, contrast), Color selection (picks parts from the baked ID map) and Compare mask (reuses another layer's mask). Drag one layer onto another layer's mask slot to use the shape you painted on it as that mask. Dropping a layer onto the middle of another asks what to do: use it as a mask, as an inverted mask, put both in a new folder, or just move it above or below.

**Generators and filters are Library assets**, as in Substance Painter. A generator or filter in a mask shows a big slot with its picture and name: click it for a grid of every generator (or filter) in the Library, with a search box. The ≡ menu at the right of its header saves the current settings as your own preset (into `Library\Custom Imports\Generators` or `Filters`), or resets it. A new, empty generator or filter opens its picker straight away. Layer effects use the same grid (*Add filter…*). In the Assets panel the Generators and Filters tabs list them all: double-click one, or drag it onto a layer, to add it to that layer (a generator goes in the mask; a filter goes on the layer's content, or in its mask when the mask is selected). A preset only stores settings; the generator or filter itself is part of the app, and `base` in the file says which one it uses.

**Invert** a mask by double-clicking its thumbnail (or Invert mask in its menu or Properties). It flips the whole mask with one switch instead of adding a filter; the thumbnail shows a small "inv" badge. Projects from older versions that inverted with an Invert filter on top get the switch instead when you open them.

**Painting on a fill layer without a mask** adds a white mask (the fill stays visible) and the brush paints black into it to cut the fill away; press X to paint white. The polygon fill tool still starts from a black mask, so the polygons you click show the fill.

**Delete** removes the selected effect (or the selected mask), never the whole layer, when one of those is selected.

The effects under a layer fold away like a folder: click the small arrow with the count. Only the active layer's effects are open by default.

## Geometry mask

Limits a layer or folder to some mesh parts (the objects or MeshParts in your file, such as Head or Body), like Substance's geometry mask. Pick the **Geometry mask** tool (**7** or **K**), select a layer, then hover the model: each part lights up, red if a click will hide the layer there, blue if a click brings it back. **Shift+click** keeps only that part. Properties lists the same parts as a checklist with **Select all**, **Clear all** and **Invert**. Right-click a layer › *Geometry mask…* opens it too, and a small green icon on the layer row shows that a mask is set.

It never changes the pixels: hidden parts show the layers below, and turning a part back on brings the layer back. Brush strokes skip hidden parts, triangle by triangle, so paint cannot bleed across a seam onto them. A folder's geometry mask reaches everything inside it, and the setting is saved with the project.

The geometry mask needs several parts in one texture set. With **Split by: One per material** each set usually holds one part already. If parts share UV space (Meet MAT's parts do), they share the same texels, so where they overlap a hidden part still shows the paint of the part you keep. The panel warns when that happens.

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

## Working on the code

The app is TypeScript in `app\src`, bundled into `app\dist` (already built, so you only need Python to run it).
To change it, install Node.js, then:

```
cd app
npm install
npm run build      (or: npm run watch)
```

The server (`server\server.py`) uses only Python's standard library.
