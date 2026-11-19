# Branding

Everything that names or pictures the app lives in this folder:

* `brand.json` — the name, the two-letter badge, tagline, description, colors and the desktop app id (notes inside).
* `logo.svg` — the app icon.

After changing them run `npm run brand` (every build runs it too), and `npm run icons` to remake the PNG icon sizes
from the logo. The app reads `brand.json` directly (`src/brand.ts`), so window titles, the start screen, menus, the
status bar, the exe (`<name>.exe`) and the single-file page (`<name>.html`) all follow it.

Saved data keeps its own ids so files made before a rename still open: the `.vforge` extension, the `vectorforge`
project format and the `vf.*` settings keys.
