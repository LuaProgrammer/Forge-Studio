# Forge Studio

Three creative apps for Windows that are growing into one suite: same controls, same look, files that work across all of them.

| App | For | Start it |
|---|---|---|
| **VectorForge** | Vector art and game UI | `apps/VectorForge/VectorForge.exe` |
| **MotionForge** | Keyframe animation, sprite sheets and video | `apps/MotionForge/MotionForge.exe` |
| **SurfacePaint** | Painting and making 3D textures | `apps/SurfacePaint/SurfacePaint.exe` |

Each exe needs the `WebView2Loader.dll` beside it. Each app has its own README in its folder.

## Coming from the separate folders

* **VectorForge and MotionForge** keep settings, open tabs and recent files in `%APPDATA%`, so the exes here pick up where the old
  ones stopped. Projects you saved stay where you saved them.
* **SurfacePaint** keeps your things in its own folder. With SurfacePaint closed, copy these from the old folder into
  `apps/SurfacePaint` (let Windows merge the folders and replace files): `Projects`, `Library\Custom Imports` (into `Library`),
  `Models`, `Exports`, `settings.json` and `ui_state.json`. Some may not exist; that is fine.

Close an app before starting its other copy: the two count as the same program.

## Where this is going

1. ✅ All three apps in one repository, working as they did.
2. One document format: fills, strokes, gradients and effects defined once, so every app reads and writes them. What an app doesn't
   know is kept when it saves.
3. Shared controls: VectorForge's dropdown, number box, slider, color picker, rich text, docking, layers list and panel sections;
   its gradient editor with SurfacePaint's smoothness and large window; SurfacePaint's start screen; one dark gray look with an
   accent color per app.
4. A small launcher, and linked files that update wherever they are used.
5. A video editor, built from those parts and MotionForge's timeline.

## Working on it

```
npm run setup     # once: what each app needs
npm run check     # types, tests, and that the shared parts are still the same
npm run build     # the web apps
npm run exe       # the Windows exes (VectorForge, MotionForge)
```

Add an app's name for only that one: `npm run check -- MotionForge`. History from before the move is in each app's folder
(`git log -- apps/VectorForge`); downloaded materials SurfacePaint no longer ships were left out of it.
