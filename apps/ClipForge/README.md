# ClipForge

A video editor for game videos, in the Forge Studio suite: long-form videos for YouTube, short vertical ones for TikTok,
Shorts and Reels. It works like Premiere Pro, in one window: no pages to switch between and no node graphs. The plan is the
[ClipForge spec](https://claude.ai/artifact/Seb6YBLigTFtdBJBpyuPvS); this file says what you can do now.

## Just use it

Install it from the Forge Studio launcher (once it is released), or double-click `ClipForge.exe` beside `WebView2Loader.dll`.

## What it does (0.2.0: import and play)

- **Start screen**: pick a **starter** (Long form 1080p, 1440p or 4K at 60 fps; Short form vertical 1080 × 1920 at 30 fps), or
  **Custom size** (any width, height and frame rate from 23.976 to 120 fps). **Save as starter** keeps a size of your own under a
  name; it shows with the others, and Delete takes it off the list. *Show at start* off opens straight into Long form 1080p.
- **The window**: the **Bin** on the left, the **player** in the middle, **Effects** and **Properties** on the right, the
  **Timeline** below. Every panel docks on any side, floats, or goes into the panel strip, and Window › Reset Panel Layout puts
  them back. There are two workspaces to start from (Editing, Effects) and you can save your own.
- **Player**: one player by default, with **Source** and **Program** tabs over it; the split button shows them side by side
  and remembers it (click one to put it in front). The keys (Space, J / K / L, arrows, I / O, Shift+I / Shift+O to go to In
  and Out, Home / End) drive the one in front. Under it: a bar to click or drag through the clip, timecode, In and Out, frame
  steps, play and the length between In and Out.
- **Playing clips**: double-click a clip in the Bin (or press Enter on it, or drop it on the player) to open it in Source. It
  plays with its sound, the picture following the sound's clock so the two stay in sync; J / L play faster or backward
  (silent). Each clip keeps its own In, Out and playhead when you open another and come back. Decoding is WebCodecs, on the
  graphics card where the PC can: what plays depends on the PC (H.264, VP9 and AV1 almost everywhere, HEVC only with
  hardware support, ProRes not at all). **Safe zones** show where TikTok, Shorts and Reels draw their buttons and
  captions on a vertical video, and the title-safe box on a wide one.
- **Timeline**: video tracks above, audio tracks below. Drag a track's lower edge to make it taller or shorter, Shift+wheel over
  the track names to resize them all, drag the line between video and audio to share the height. Click or drag the ruler to move
  the playhead; Alt+wheel zooms. The bar has the tools (Selection, Ripple, Rolling, Razor, Slip, Slide, Hand), Snapping and zoom.
- **Bin**: Import… or drop files or whole folders anywhere in the window (nothing is copied). Videos show a picture and their
  length; move the pointer across one to scrub it. The tooltip says size, frame rate and codecs. A file that can't be read or
  decoded on this PC still shows, with a red mark and what is wrong. Delete takes a clip out of the project (the file stays).
- **Effects library**: video effects, transitions, sound and titles, with a search. They go on clips, which come next.
- **Properties**: the sequence's name, size and frame rate, and Save as starter.
- **Keys**: Premiere Pro's (V, C, B, N, Y, U, J / K / L, I / O, Space, Shift+Delete, Ctrl+K…). Preferences › Keyboard changes
  them and saves sets under your own names, like in every Forge app. **Shift+/** is quick search.

What isn't there yet is greyed out with when it comes (clips on the timeline and cutting, saving, export, effects).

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
preset), `sequence.ts` (starters, sizes, timecode), `transport.ts` (the Source and Program playheads, `active()` is the one the keys drive), `media.ts` (reading files with
Mediabunny: tracks, codecs, thumbnails), `clipview.ts` (one clip on one screen: frames at the playhead, sound on the sound
card's clock while playing), `panels/` (bin, player, effects,
properties, timeline), `icons.ts` (placeholders until ClipForge's own icon set arrives). Branding is in `brand/`
(`npm run brand`, `npm run icons`). End-to-end test: `tests/e2e-clipforge.mjs` at the top of the repository; its clips are in `tests/media/` (made with ffmpeg:
the frame number is the gray of the top-left block, the sound a tone).
