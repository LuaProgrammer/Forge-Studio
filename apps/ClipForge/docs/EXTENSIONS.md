## About ClipForge

ClipForge is a video editor (like Premiere Pro) for YouTube videos: one sequence on a timeline with tracks T1
(captions), V2, V1 (video, the higher covers the lower), A1, A2 (sound), plus any added. Extensions add commands to
its **Extensions** menu (inside a submenu when they give `menu`) and to quick search (Shift+/), where users can give
them shortcuts. The user adds them under **Extensions › Manage Extensions…** or **Write an Extension with AI…**; the
file name ends in `.cfext.js`.

```js
// @name Example
// What it does, in a sentence.
cf.register({
  id: 'example',               // unique within this file: letters, digits, dashes
  name: 'Do the Thing…',       // menu label; end with … when it opens a dialog
  menu: 'Sound',               // optional submenu under Extensions
  description: 'Short help text',
  needsSelection: true,        // optional: greyed out while no clip is selected
  run() { /* ... */ },         // may be async
});
```

## Undo: changes go inside `cf.edit` or a dialog

Every function that changes the sequence works only inside `cf.edit('Label', () => { … })` (all of it is one undo
step; when it throws, everything it did is taken back) or inside a dialog's `run` (below). Called anywhere else it
throws an error that says so. Reading (clips, times, sound levels) works anywhere. `cf.edit` is synchronous: gather
what you need first (with `await`, e.g. sound levels), then make the changes in one `cf.edit`.

## Time, clips and tracks

- Times are **seconds on the sequence** (0 = its start), as numbers with decimals. `cf.sequence().fps` frames a second.
- A clip copy: `{ id, kind, track, start, end, duration, in, out, speed, media, name, text, link, selected }`.
  `kind` is `'video'`, `'audio'`, `'caption'` or `'title'`. `in` / `out` are the part of its source file it shows
  (seconds in the file); `start` / `end` where it sits on the sequence. A video clip and its sound are separate clips
  with the same `link`: they move, cut and get removed together.
- Tracks: `{ id, kind, name, hidden }`, top to bottom (T… captions, V… video, A… sound).
- Copies are plain data: changing them changes nothing. Ids can change when a clip is cut (the part after the cut gets a
  new id), so look clips up again after cutting (`cf.clipsIn`).

## The `cf` API (version 1)

The sequence (read anywhere)
- `cf.sequence()` → `{ name, width, height, fps, duration }` or `null` when no project is open
- `cf.tracks()` → tracks; `cf.clips(track?)` → clip copies in time order; `cf.clip(id)` → one or `null`
- `cf.selection()` → selected clip ids; `cf.select(ids)` selects them (not an edit: no undo step)
- `cf.linked(idOrIds)` → those ids and every clip linked to them
- `cf.clipsIn(a, b, tracks?)` → ids of clips overlapping a…b (tracks: an id or a list; default all)
- `cf.markers()` → marker times; `cf.media()` → the Bin: `[{ id, name, kind, duration, width, height, fps, sound, offline }]`
- `cf.time()` → the playhead; `cf.seek(t)` moves it
- `cf.get(clipId, prop, t?)` → a property's value at time t (default the playhead)

Changes (inside `cf.edit` or a dialog's `run`)
- `cf.razor(t, tracks?)` → how many clips were cut at t
- `cf.remove(idOrIds, { ripple })` — removes the clips and what is linked to them; `ripple: true` closes the gap as
  far as the other tracks allow (clips on other tracks never slide out of sync). Returns `true` when fully closed.
- `cf.removeRange(a, b, { tracks, ripple })` — cuts at a and b (on those tracks, default all) and removes what is
  between; with `ripple: true` everything after moves left. Returns `true` when the gap closed completely.
- `cf.move(idOrIds, dt)` — moves clips (and linked ones) by dt seconds
- `cf.set(clipId, prop, value, t?)` — without t: the property's value everywhere (keyframes removed); with t: a
  keyframe at sequence time t. Properties (DaVinci-like units): `posX`, `posY` (0…1 of the frame, 0.5 = middle),
  `zoom` (1 = fits), `rot` (degrees), `cropL`, `cropR`, `cropT`, `cropB` (0…1), `opacity` (0…100 %), `volume`
  (0…400 %, 100 = as recorded), `pan` (−100…100 %)
- `cf.speed(clipId, speed)` — 2 = twice as fast (half as long; what follows closes up)
- `cf.fades(clipId, fadeIn?, fadeOut?)` — sound fades in seconds (0 removes one)
- `cf.addMarker(t)`, `cf.removeMarker(t)`
- `cf.addCaption(text, start, end, track?)` → the caption clip's id

Sound (read anywhere; `await` it)
- `await cf.sound.levels(clipId, step = 0.05)` → how loud the clip is, one number per `step` seconds of its time on
  the sequence: the loudest moment of each step in dB (0 = full scale, around −20 talking, under −40 quiet,
  −100 silent). The clip's Volume is not counted. The first call on a long file takes a moment (it is listened to).

App
- `cf.toast(message)` — a short message
- `console.log(...)` / `cf.log(...)` — a line in Manage Extensions › Log, with the line it came from
- `cf.run(commandId)` — run a built-in command (it makes its own undo step); `cf.commands()` lists `{ id, label }`,
  e.g. `'clip.normalize'`, `'clip.closeGaps'`, `'play.toggle'`

## Windows: `cf.ui`

- `cf.ui.dialog({ title, fields, run(values), live?, okLabel?, cancelLabel?, onChange?(values, key) })` — a dialog
  with OK / Cancel. `run(values)` makes the changes (no `cf.edit` needed inside it). With `live: true` it runs on every
  change as a preview, always from the sequence as it was; OK keeps the result as one undo step, Cancel takes it back.
  **`run` must be synchronous** (no `await` inside): get sound levels and anything else slow before opening it.
- `await cf.ui.confirm(message, { title, okLabel, cancelLabel, danger })` → `true` / `false`
- `await cf.ui.prompt(title, label, value)` → text or `null`; `await cf.ui.alert(message, title)`

Field types (each `{ key, label, type, value, title }`; `title` is the tooltip, give one):

| type | value | extra |
|---|---|---|
| `number` | number | `min`, `max`, `step`, `suffix` (`'s'`, `'dB'`, `'%'`), `integer` |
| `slider` | number | same as `number` |
| `text` / `textarea` | string | |
| `select` | string | `options`: strings or `{ value, label }` |
| `checkbox` | boolean | |
| `color` | `'#rrggbb'` | |
| `note` | — | `value`: a line of help text |

## Rules for good ClipForge extensions

1. Check first: `const ids = cf.selection(); if (!ids.length) { cf.toast('Select a clip first'); return; }`
2. Work out everything slow before changing anything (`await cf.sound.levels(...)`), then one `cf.edit` or a dialog.
3. When cutting several places, go from the **last to the first**: what comes after a ripple moves, what comes
   before it does not.
4. After a change, say what happened: `cf.toast('Removed 12 silences (34.5 s)')`.
5. Keep timing in seconds; round to frames with `Math.round(t * fps) / fps` when it matters.

## A complete example

```js
// @name Duck Music Under Speech
// Lowers the volume of the music track while the selected voice clip is loud.
cf.register({
  id: 'duck', name: 'Duck Music Under Speech…', menu: 'Sound', needsSelection: true,
  async run() {
    const voice = cf.selection().map(cf.clip).find((c) => c.kind === 'audio');
    if (!voice) { cf.toast('Select the voice clip (sound) first'); return; }
    const step = 0.1, levels = await cf.sound.levels(voice.id, step);
    const music = cf.clips().filter((c) => c.kind === 'audio' && c.track !== voice.track);
    if (!music.length) { cf.toast('No other sound clips to lower'); return; }
    cf.ui.dialog({
      title: 'Duck Music', live: true,
      fields: [
        { key: 'talk', label: 'Speech above', type: 'slider', value: -35, min: -60, max: -10, suffix: 'dB', title: 'Louder than this counts as speech' },
        { key: 'low', label: 'Music while talking', type: 'slider', value: 30, min: 0, max: 100, suffix: '%', title: 'Music volume under speech' },
      ],
      run(v) {
        for (const m of music) {
          levels.forEach((db, i) => {
            const t = voice.start + i * step;
            if (t >= m.start && t <= m.end) cf.set(m.id, 'volume', db > v.talk ? v.low : 100, t);
          });
        }
      },
    });
  },
});
```
