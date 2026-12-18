# ClipForge

A video editor for game videos, in the Forge Studio suite: long-form videos for YouTube, short vertical ones for TikTok,
Shorts and Reels. It works like Premiere Pro, in one window: no pages to switch between and no node graphs. The plan is the
[ClipForge spec](https://claude.ai/artifact/Seb6YBLigTFtdBJBpyuPvS); this file says what you can do now.

## Just use it

Install it from the Forge Studio launcher (once it is released), or double-click `ClipForge.exe` beside `WebView2Loader.dll`.

## What it does (0.1.0: the frame)

- **Start screen**: pick a **starter** (Long form 1080p, 1440p or 4K at 60 fps; Short form vertical 1080 × 1920 at 30 fps), or
  **Custom size** (any width, height and frame rate from 23.976 to 120 fps). **Save as starter** keeps a size of your own under a
  name; it shows with the others, and Delete takes it off the list. *Show at start* off opens straight into Long form 1080p.
- **The window**: the **Bin** on the left, the **player** in the middle, **Effects** and **Properties** on the right, the
  **Timeline** below. Every panel docks on any side, floats, or goes into the panel strip, and Window › Reset Panel Layout puts
  them back. There are two workspaces to start from (Editing, Effects) and you can save your own.
- **Player**: one player by default; the split button shows **Source** and **Program** side by side and remembers it. Under it:
  timecode, Mark In / Out, frame steps and play. **Safe zones** show where TikTok, Shorts and Reels draw their buttons and
  captions on a vertical video, and the title-safe box on a wide one.
- **Timeline**: video tracks above, audio tracks below. Drag a track's lower edge to make it taller or shorter, Shift+wheel over
  the track names to resize them all, drag the line between video and audio to share the height. Click or drag the ruler to move
  the playhead; Alt+wheel zooms. The bar has the tools (Selection, Ripple, Rolling, Razor, Slip, Slide, Hand), Snapping and zoom.
- **Bin**: Import… or drop files anywhere in the window. Videos show a frame and their length, pictures their picture.
- **Effects library**: video effects, transitions, sound and titles, with a search. They go on clips, which come next.
- **Properties**: the sequence's name, size and frame rate, and Save as starter.
- **Keys**: Premiere Pro's (V, C, B, N, Y, U, J / K / L, I / O, Space, Shift+Delete, Ctrl+K…). Preferences › Keyboard changes
  them and saves sets under your own names, like in every Forge app. **Shift+/** is quick search.

What isn't there yet is greyed out with when it comes (cutting, saving, export, effects).

## Develop

```
npm ci            # once
npm run dev       # the page, at http://localhost:5173
npm run build     # dist/
npm run exe       # ClipForge.exe (Tauri 2 on packages/desktop/shell)
npm test          # unit tests
```

The look, panels, menus, shortcuts editor, quick search, Preferences and start screen are the suite's (`packages/controls`).
ClipForge's own parts are in `src/`: `main.ts` (the window, commands, start screen), `keys.ts` (commands and the Premiere
preset), `sequence.ts` (starters, sizes, timecode), `transport.ts` (the playhead), `panels/` (bin, player, effects,
properties, timeline), `icons.ts` (placeholders until ClipForge's own icon set arrives). Branding is in `brand/`
(`npm run brand`, `npm run icons`). End-to-end test: `tests/e2e-clipforge.mjs` at the top of the repository.
