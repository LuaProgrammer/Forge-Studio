# Branding

Everything that names or pictures the app lives in this folder:

* `brand.json` — the name, the two-letter badge, tagline, description, colors and the desktop app id (notes inside).
* `logo.svg` — the app icon.
* `maskable.svg` — the same icon full bleed (maskable and Apple icons).
* `file-icon.svg` — the icon of project files.
* `app.ico`, `file.ico` — made by `npm run icons` for Windows shortcuts and file types.

After changing them run `npm run brand` (every build runs it too), and `npm run icons` to remake the PNG and ICO sizes
from these. The app reads `brand.json` directly (`src/brand.ts`), so window titles, the start screen, menus, the
status bar, the exe (`<name>.exe`) and the single-file page (`<name>.html`) all follow it.

Saved data keeps its own ids so files made before a rename still open: the `.vforge` extension, the `vectorforge`
project format and the `vf.*` settings keys.
