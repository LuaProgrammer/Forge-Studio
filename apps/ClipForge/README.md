# ClipForge

A video editor for game videos, in the Forge Studio suite: long-form videos for YouTube, short vertical ones for TikTok,
Shorts and Reels. It works like Premiere Pro, in one window: no pages to switch between and no node graphs. The plan is the
[ClipForge spec](https://claude.ai/artifact/Seb6YBLigTFtdBJBpyuPvS); this file says what you can do now.

## Just use it

Install it from the Forge Studio launcher (once it is released), or double-click `ClipForge.exe` beside `WebView2Loader.dll`.

## What it does (0.10.0: cutting, saving, recording, captions, export, effects, a clip's Properties, MotionForge animations, sound and speed)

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
  the playhead (Shift: it snaps); the wheel scrolls sideways, Ctrl+wheel up and down, Alt+wheel zooms. The bar has the tools,
  undo and redo, Snapping and zoom. The button beside a track's name hides a video track in Program or mutes a sound track.
- **Placing clips**: drag a clip from the Bin onto a track (where it will land shows while you drag; Ctrl while letting go
  inserts and pushes the rest later), or open it in Source and press **,** (insert) or **.** (overwrite): Source's In to Out
  goes in at the sequence's In, or at the playhead, on V1 and A1. A video goes in with its sound, linked: they move, trim and
  cut together (Alt acts on one alone; Clip › Link / Unlink, Ctrl+L). Double-click a clip on the timeline to open it in Source.
- **Cutting** (Premiere's tools and keys): **Selection** (V) clicks, Shift+clicks or drags a box around clips, moves them
  (onto another track too; they overwrite what they land on, Ctrl while letting go inserts) and trims their ends (Ctrl:
  ripple trim). **Ripple edit** (B) trims and moves everything after; **Rolling edit** (N) moves the cut between two clips;
  **Razor** (C) cuts where you click (Shift: every track); **Slip** (Y) shows another part of the clip in the same place;
  **Slide** (U) moves a clip between its neighbors; **Hand** (H) scrolls. **Delete** lifts (the gap stays), **Shift+Delete**
  ripple deletes; click an empty stretch between clips to select the gap, then Delete closes it. Clip › Close All Gaps, Add Edit
  (Ctrl+K: cut at the playhead), Up / Down to the previous or next cut, **M** for a marker. **Snapping** (S) pulls what you drag
  to cuts, the playhead, In and Out and markers. Everything that moves later clips moves every track the same amount, and
  only as far as the other tracks have room, so sound never drifts from its picture. **Ctrl+Z** / **Ctrl+Shift+Z** undo and
  redo every edit; Esc during a drag puts it back.
- **Program** plays the sequence: the clip on the highest video track that isn't hidden, fitted into the frame, and the sound
  of every track that isn't muted, with the picture following the sound's clock. Playing stops at the last clip.
- **Bin**: Import… or drop files or whole folders anywhere in the window (nothing is copied). Videos show a picture and their
  length; move the pointer across one to scrub it. The tooltip says size, frame rate and codecs. A file that can't be read or
  decoded on this PC still shows, with a red mark and what is wrong. Delete takes a clip out of the project (the file stays; not while it is on the timeline).
- **Effects library**: video effects (Blur, Sharpen, Color correct, Brightness and contrast, Mirror, Vignette), transitions
  (Cross dissolve, Dip to black, Dip to white, Wipe, Push, Zoom), sound (Noise removal, EQ, Normalize, Fade in, Fade out) and titles (Basic title, Lower
  third, Captions), with a search. **Drag** one onto a clip on the Timeline (the clip it lands on lights up; a transition goes on
  the nearest cut), or **double-click** it to add it to the selected clips (a transition goes on the cut nearest the playhead, a
  title in at the playhead on a free video track). Effects stays in front so you can add several. Crop, Transform and Zoom to
  region are already on every clip (Properties › Motion).
- **Properties** of the selected clip, like DaVinci Resolve's Inspector: **Motion** (Position X and Y as a share of the frame:
  0.5 is the middle, 0 the left or top edge, 1 the right or bottom; Zoom, 1 fits the frame; Rotation in degrees; Crop left,
  right, top and bottom as shares of the picture), **Opacity** (%), **Speed** (%; 200 % plays twice as fast in half the time and
  what comes after moves up; the sound follows), the clip's **transitions** (kind and length, Remove), each **effect** (on / off,
  ×, its values) and **Sound** (Volume in whole percent, Pan, Fade in and out in seconds). Every value with a **◆** takes
  keyframes: click ◆ at the playhead to start, change the value somewhere else to add the next one, ◀ ▶ jump between them, ◆
  on a keyframe takes it away. Values drag, type or take math like the other Forge apps; one drag or one typed value is one undo
  step. With nothing selected, Properties shows the sequence's name, size and frame rate, and Save as starter.
- **Speed** (step 9):
  - **Smart rendering**: when the picture of an export is only plain cuts of video files that already are what the export
    asks for (the same codec, size and frame rate, nothing changed on them, each starting on a key frame), their pictures are
    copied into the file as they are: nothing is encoded again, no quality is lost, and it takes a fraction of the time. The
    sound is still mixed. Otherwise the export encodes as before, and its message says why it couldn't copy. **Same as the
    footage (fastest)** is the preset that matches your files.
  - **Proxies**: for heavy footage (4K, high frame rates, HEVC / AV1 / VP9 above full HD), and for any file Program can't keep
    up with while playing, ClipForge makes a small copy in the background (a P in the Bin; a bar while it is made) and shows
    it in Source and Program. Exports always use the originals. Clip › Make Proxy makes one by hand; View › Use Proxies
    switches them off. They go to a Proxies folder beside the project (Videos › ClipForge Proxies before it is saved).
  - **The frame cache**: Program keeps the pictures it has drawn, and while you wait it draws the ¾ second on each side of the
    playhead ahead of time, so scrubbing back and forth there is instant. Any edit starts it again.
  - **Make vertical copy** (Sequence menu, or the button in Properties with nothing selected): a wide sequence also becomes a
    9:16 one for Shorts, TikTok and Reels. The phone button under Program shows it: drag across the picture to move the frame,
    and keyframe its place in Properties › Vertical copy so it follows the action. Exports to the Shorts / TikTok / Reels preset
    use it; captions are placed in the 9:16 frame.
- **Sound** (step 8): sound clips show their **waveform** on the Timeline (drawn by loudness, so quiet speech still shows in a
  low track), and a sound file shows its whole waveform in Source with In to Out lit. The yellow **volume line** across a sound
  clip drags up and down (one undo step; a dashed line means the volume is keyframed: change it in Properties), and the small
  squares at its ends drag in to **fade** in or out. **Normalize** (G, Clip › Normalize sound, or the button in Properties ›
  Sound) sets Volume so the loudest moment reaches −1 dB. **Audio meters** beside the Timeline show how loud Source and Program
  are, left and right, with a peak line and a light that turns red above 0 dB (click it to clear). **Noise removal** (Effects ›
  Sound) turns down steady background noise: ClipForge learns the noise from the clip's quietest moments, so a second or two of
  just room tone somewhere in the file helps; **EQ** has a low cut (80 Hz suits most voices), bass, middle and treble. Both are
  heard while playing and in exports exactly the same, and their values take keyframes.
- **MotionForge animations** are clips: import a `.mfproj` (Import…, or drop it in) and put it on a video track like a video.
  It is drawn by MotionForge's own renderer, as vectors, at the size it shows on the frame (sharp at any zoom, no video in
  between), see-through where the animation has no background, with its sound layers heard on the linked sound clip and in
  exports. **Effects › Animations** has ready-made ones (Subscribe button, Lower third, Countdown 3 · 2 · 1): double-click or
  drag one in at the playhead. **Properties › Animation** changes its words on that clip only, and **Edit in MotionForge**
  (also Clip › Edit in MotionForge) opens it in MotionForge through the Forge Studio launcher; an animation kept only in the
  project (a preset, or a file dropped in) is saved as a `.mfproj` first. A file on the disk is **followed**: save it again in
  MotionForge and every clip of it shows the new version. 3D models in an animation don't show in ClipForge yet (the Bin says so).
- **Titles** are clips on a video track: type their words in Properties (Enter for a new line), choose *Title* (big, in the
  middle) or *Lower third* (a name and what they do on a band), then move, trim, fade and keyframe them like any clip.
- **How it is drawn**: Program and export use the same WebGL compositor on the graphics card: every video track from V1 up,
  each clip placed, cropped, colored and blended in one pass (blur in two), so effects cost little while playing and export
  keeps the speed it had: the slow part of exporting is decoding and encoding, which run on the graphics card where the PC lets
  them, and nothing waits for a second copy of the picture.
- **Keys**: Premiere Pro's (V, C, B, N, Y, U, J / K / L, I / O, Space, Shift+Delete, Ctrl+K…). Preferences › Keyboard changes
  them and saves sets under your own names, like in every Forge app. **Shift+/** is quick search.

- **Projects** (`.cfproj`): File › **Save Project** (Ctrl+S), **Save Project As…** (Ctrl+Shift+S), **Open Project…** (Ctrl+O), or
  drop a `.cfproj` on the window. A project holds the sequence, the timeline, markers, hidden and muted tracks, and links to the
  media: nothing is copied. Clips brought in with **Import…** in the desktop app are linked by their place on the disk (and read
  piece by piece, so long videos needn't fit in memory); clips dropped in are known by name and size only. A clip whose file
  isn't found shows **offline** (striped red); **File › Find Missing Media…**, or dropping the files in, brings them back by
  name and size. The status bar and the window title show • while there are unsaved changes; New and Open ask **Save
  changes?** first. Home › **Recent** lists the projects saved or opened in the desktop app, and **Work from last time** when
  ClipForge closed with changes that weren't saved (they are kept when it closes, and every minute).

- **Recording** (Window › Record, or Sequence › Record / Stop recording; ClipForge.exe only): a **microphone** and the
  **desktop sound** (what your speakers or headset play: games, calls, music), each to its own WAV file, started together so
  they line up. A headset that hands Windows 8 channels (a G733's virtual 7.1) is folded down to ordinary stereo, and the
  silences Windows leaves when nothing plays are filled in, so the desktop file stays in step with the microphone. Meters
  show both while it records. The files go in a **Recordings** folder beside the project (Videos › ClipForge Recordings
  until it is saved), into the Bin, and onto free audio tracks where the playhead was (new tracks are added when none is
  free). *Play the sequence while recording* lets commentary land on its pictures; with the desktop sound recorded too, the
  sequence plays silently so its own sound isn't recorded again.
- **Tracks**: Sequence › Add Video Track (on top) and Add Audio Track (at the bottom); they are saved with the project.
- **Captions** (transcripts): the **Captions** track at the top of the timeline. Sequence › **Add Caption at the playhead**
  (or double-click an empty place on the Captions track) and type its words in Properties; Program shows them over the
  picture (white letters, a dark edge) while they last. **Drag a caption in Program** to put it anywhere in the frame (the
  middle pulls it); Properties sets its size and place exactly (*Usual place* puts it back). They are clips: move, trim,
  cut, ripple and undo them like any other. File › **Import Captions (SRT)…** and **Export Captions (SRT)…** (what YouTube reads).
- **Speech to Text…** (Sequence menu): what the selected clips, the sequence between In and Out, or the whole sequence say
  becomes captions with their times, long sentences split, on a Captions track with room (a second one is added when the
  first has captions there). It is Whisper, running on your PC (the graphics card through WebGPU where it can, else the
  processor): Base (about 150 MB), Small (about 500 MB) or Large turbo (about 1.6 GB, a good graphics card) is downloaded
  from Hugging Face the first time; after that it works offline and your sound never leaves the PC.

- **Export** (File › Export…, Ctrl+M): pick a **preset**: YouTube 1080p, 1440p or 4K, Shorts / TikTok / Reels (1080 × 1920),
  a high quality master (HEVC at the sequence's size) or sound only (WAV). Sizes and bitrates follow YouTube's own upload
  recommendations (checked Dec 2026; they live in one small file, `src/presets.ts`): H.264 with the index at the front of the
  file, a keyframe every half second, AAC 384 kbps at 48 kHz (Opus where the PC has no AAC encoder; YouTube takes both).
  Export the whole sequence or just In to Out. **Captions**: YouTube presets put them in a separate `.srt` beside the video
  (viewers can switch them off), the vertical preset burns them into the picture; each export can choose. Exports run in the
  background (keep editing; the status bar shows progress and ■ stops it) and queue one after the other, so a YouTube video and
  its vertical copy go in one go. The graphics card encodes where the PC lets it. In the desktop app the file is written to
  the disk as it is made; File › Show the Last Export in Its Folder.
- Captions left in the usual place at the same time stack, the higher Captions track above.

What isn't there yet is greyed out with when it comes. Not yet in export: smart rendering (copying unchanged stretches
without encoding them again), and a vertical copy that crops instead of adding black bars.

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
preset), `sequence.ts` (starters, sizes, timecode), `transport.ts` (the Source and Program playheads, `active()` is the one the keys drive), `edit.ts` (the sequence's clips and every edit, with undo; no screen), `project.ts` (the `.cfproj` file), `captions.ts` (drawing captions, SRT), `presets.ts` (export presets), `export.ts` (rendering and encoding), `panels/exports.ts` (the Export window and queue), `speech.ts` + `speech-worker.ts` (Whisper), `panels/record.ts` (the Record panel; the recording itself is `desktop/app/src/record.rs`), `programview.ts` (the sequence on the Program screen), `media.ts` (reading files with
Mediabunny: tracks, codecs, thumbnails), `clipview.ts` (one clip on one screen: frames at the playhead, sound on the sound
card's clock while playing), `panels/` (bin, player, effects,
properties, timeline), `icons.ts` (placeholders until ClipForge's own icon set arrives). Branding is in `brand/`
(`npm run brand`, `npm run icons`). End-to-end test: `tests/e2e-clipforge.mjs` at the top of the repository; its clips are in `tests/media/` (made with ffmpeg:
the frame number is the gray of the top-left block, the sound a tone).

## Extensions

**Extensions › Manage Extensions…**: add your own commands as small JavaScript files, the same way as in every Forge Studio
app. **New…** opens the code editor with a working sample; **Import file…**, **Paste** (an AI assistant's whole answer
works) and **Add example** add one; each can be turned off, edited, exported as a `.cfext.js` file or removed. An extension
calls `cf.register({ id, name, menu, run })` and gets one object, `cf`, for the sequence: clips, tracks, markers and the playhead, cutting, removing (with ripple), moving, clip properties and keyframes, captions, and how loud a clip is over time (one undo step per command, or a dialog with a live preview on the timeline). Its commands show in the
Extensions menu and in quick search, and can get shortcuts.

**Write an Extension with AI…**: say what it should do, **Copy prompt** (how extensions work, ClipForge's whole API from
[docs/EXTENSIONS.md](docs/EXTENSIONS.md), and your request), paste it into any AI assistant, copy its answer and press
**Paste answer**: the code opens in the editor, checked, ready to run.

The code editor holds long files and shows mistakes with their line: syntax errors as you type (a red dot by the line
number, a wavy line, the list under the code), errors while a command runs in the message, on the extension's row and
in the code; `console.log` prints to the Log with its line. Save and run (Ctrl+S), Ask AI to fix…, Ctrl+F / Ctrl+H find
and replace, Ctrl+G go to a line.

Built in: **Cut the Silences…** (Extensions › Sound): select talking clips (a video counts through its sound) and the quiet stretches are taken out and the gaps closed — how quiet, how long, and how much quiet to keep around the words; the cut shows on the timeline while you choose, and the linked video is cut with it.
