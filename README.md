# Forge Studio

Three creative apps for Windows that are growing into one suite: same controls, same look, files that work across all of them.

## Download

### [⬇ Forge Studio for Windows](https://github.com/LuaProgrammer/Forge-Studio/releases/latest/download/ForgeStudio.zip)

Unpack it into a folder of its own and start **ForgeStudio.exe**. It installs the apps you want, keeps them up to date, and
opens your recent projects from all three.

Or take one app by itself (unpack it and start its exe):

| App | For | |
|---|---|---|
| **VectorForge** | Vector art and game UI | [Download](https://github.com/LuaProgrammer/Forge-Studio/releases/latest/download/VectorForge.zip) |
| **MotionForge** | Keyframe animation, sprite sheets and video | [Download](https://github.com/LuaProgrammer/Forge-Studio/releases/latest/download/MotionForge.zip) |
| **SurfacePaint** | Painting and making 3D textures | [Download](https://github.com/LuaProgrammer/Forge-Studio/releases/latest/download/SurfacePaint.zip) |

Windows 10 or 11, 64-bit. The programs aren't signed, so Windows may say it doesn't know them the first time: *More info*,
then *Run anyway*. [All versions](https://github.com/LuaProgrammer/Forge-Studio/releases) are kept.

### Updates

Each app looks for a new version of itself a moment after it starts and shows a button in its menu bar when there is one (the
launcher too). Nothing is downloaded until you press **Update**, and nothing is sent. *Preferences › Interface* turns the looking off.

An update replaces the program's own files only. SurfacePaint keeps your projects, imported assets, models, exports and settings
in its folder: they are never touched.

In the launcher, click an app for its own page: what changed in every version, a button to go back to an earlier one, *Uninstall*, and
its recent projects. Uninstalling removes the program's own files; projects and settings stay and are found again when you install it.
A launcher started from a Git copy of this repository installs the apps into `Forge Studio Apps` beside the copy (*Change…* at the
bottom picks another folder) and brings SurfacePaint's projects, imported assets and settings along from the copy.

**If you cloned this repository**, start `ForgeStudio.exe` in its top folder: it finds the apps in `apps/`, and its *Update all*
does a `git pull`.

## Coming from the separate folders

* **VectorForge and MotionForge** keep settings, open tabs and recent files in `%APPDATA%`, so the exes here pick up where the old
  ones stopped. Projects you saved stay where you saved them.
* **SurfacePaint** keeps your things in its own folder. With SurfacePaint closed, copy these from the old folder into
  `apps/SurfacePaint` (let Windows merge the folders and replace files): `Projects`, `Library\Custom Imports` (into `Library`),
  `Models`, `Exports`, `settings.json` and `ui_state.json`. Some may not exist; that is fine.

Close an app before starting its other copy: the two count as the same program.

## Passing work between the apps

**Copy in one app, paste in another** (Ctrl+C, Ctrl+V). Whole objects travel, not a picture of them:

| From → to | What arrives |
|---|---|
| VectorForge → MotionForge | Layers with every fill, stroke, gradient and effect, ready to animate |
| MotionForge → VectorForge | The current frame as objects. Edit them, copy them back, and they have their keyframes again |
| VectorForge or MotionForge → SurfacePaint | A sharp vector decal with swappable colors. A single plain text becomes a text decal you can type in |
| SurfacePaint → VectorForge or MotionForge | The selected decal: its objects (with your color swaps), its text, or its picture |

Other apps that take SVG (Inkscape, Illustrator, Figma) can paste the same copy. `.vforge` files open in all three apps, and
MotionForge exports the current frame as `.vforge` or `.svg` (File menu).

Each app remembers, inside the objects, what the others have no place for: a boolean made in VectorForge is one again when it
comes back from MotionForge, unless its shape was changed there. A message says what could only be shown simplified.

## Where this is going

1. ✅ All three apps in one repository, working as they did.
2. ✅ One drawing format (`packages/drawing`): fills, strokes, gradients and effects defined once, so every app reads and writes
   them. What an app doesn't know is kept.
3. Shared controls (`packages/controls`), one at a time. ✅ Number box, slider, dropdown, dragging things into place, docking with
   the panel strip and workspaces, the Tools panel, movable bars, section cards, the color picker, the gradient editor (with SurfacePaint's smoothness and large window), the rich text box, the layers list, the
   start screen, and one dark gray look with an accent color per app. ✅ Improved (Dec 18): one desktop side for every exe (`packages/desktop`, `packages/wasm-geometry`), one
   shortcuts editor with presets, quick search (Shift+/) everywhere, Properties' filter tabs, ? help, ⋯ menu and side-by-side sections in all three apps, and one copy of
   the menus and Preferences for VectorForge and MotionForge (SurfacePaint's own still).
4. ✅ A small launcher with downloads and updates. ✅ Linked files that follow the file on disk: in VectorForge (File › Place Linked File…); MotionForge,
   SurfacePaint and ClipForge next.
5. ClipForge, a video editor like Premiere Pro (dark yellow), built from those parts and MotionForge's timeline. Planned in the
   [ClipForge spec](https://claude.ai/artifact/Seb6YBLigTFtdBJBpyuPvS). ✅ Step 2, the frame (0.1.0: `apps/ClipForge`). ✅ Step 1:
   MotionForge's model and renderer are `packages/motion`, the time ruler is shared. ✅ Step 3, import and play (0.2.0). ✅ Step 4,
   cutting (0.3.0): clips on the timeline, Premiere's tools, ripple delete, linked sound, undo, the sequence playing in Program.
   ✅ Saving projects (0.4.0: `.cfproj`, media linked, offline clips found again). ✅ Recording (microphone and desktop sound) and captions with speech to text (0.5.0). ✅ Step 5, export (0.6.0: platform presets, captions burned in or as .srt, background queue). ✅ Step 6, effects and a clip's Properties (0.7.0: DaVinci-like values, keyframes, transitions, titles, speed, a WebGL compositor shared by Program and export). ✅ Step 7, MotionForge animations as live clips (0.8.0: `.mfproj` files and animated presets drawn as vectors, followed when saved again, Edit in MotionForge through the launcher). ✅ Step 8, sound (0.9.0: waveforms, the volume line and fade handles, Normalize, Audio meters, Noise removal and EQ). ✅ Step 9, speed (0.10.0: smart rendering, proxies, the frame cache, Make vertical copy). All the spec's build steps are built; next: what the user finds when testing.
6. ✅ Extensions in every app (Dec 19): one system in `packages/controls` (Manage Extensions, Write with AI, the code editor with errors by line), each app with its own API and a starter (VectorForge Color Palette from Art, MotionForge Wiggle / Shake, SurfacePaint Material Variations, ClipForge Cut the Silences).

## Working on it

```
npm run setup     # once: what each app needs
npm run check     # types, tests, and that the shared parts are still the same
npm run build     # the web apps
npm run exe       # the Windows exes (VectorForge, MotionForge, the launcher)
```

To put what is on `main` up for download: write what is new at the top of `releases/news.json`, push, then press *Run workflow* on the
repository's [Release](https://github.com/LuaProgrammer/Forge-Studio/actions/workflows/release.yml) page.

Add an app's name for only that one: `npm run check -- MotionForge`. History from before the move is in each app's folder
(`git log -- apps/VectorForge`); downloaded materials SurfacePaint no longer ships were left out of it.
