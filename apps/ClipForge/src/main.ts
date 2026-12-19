// ClipForge: a video editor in the Forge Studio suite (spec: README.md › The plan). Premiere's way of working in one
// window: the Bin, the player in the middle, the Effects library and Properties, the Timeline below. The frame, panels,
// menus, shortcuts, quick search, Preferences and start screen are the suite's (packages/controls); this file puts
// ClipForge's own parts into them.
import '@forge/controls/controls.css';
import '@forge/controls/workspace.css';
import '@forge/controls/frame.css';
import '@forge/controls/sections.css';
import '@forge/controls/startscreen.css';
import '@forge/controls/shortcuts.css';
import '@forge/controls/quicksearch.css';
import '@forge/controls/codeeditor.css';
import '@forge/controls/extensions.css';
import '@forge/controls/filterbar.css';
import '@forge/controls/menu.css';
import './styles.css';
import './icons';
import { h } from '@forge/controls/dom';
import { MenuBar, type BarItem } from '@forge/controls/menu';
import { openQuickSearch } from '@forge/controls/quicksearch';
import { preferencesBody } from '@forge/controls/prefs';
import { setSectionMemory } from '@forge/controls/sections';
import { displayKey, shortcutsEditor } from '@forge/controls/shortcuts';
import { StartScreen } from '@forge/controls/startscreen';
import { PanelHost, type Layout, type ToolsSlot, type WorkspacePrefs } from '@forge/controls/workspace';
import { movableBar, placeBar, stripZone } from '@forge/controls/barmove';
import { launchFiles, listen, native, onClose } from '@forge/desktop';
import { FileLinks } from '@forge/controls/filelinks';
import { EXT, projectOf, readProject, signature } from './project';
import { BRAND, VERSION } from './brand';
import { icon } from './icons';
import { comboOf, keys, later, type Command } from './keys';
import { addTrack, cut, dur, endOf, freeAudio, newId, onCut, TRACKS, type Clip } from './edit';
import { CAPTION, fromSrt, newCaption, toSrt } from './captions';
import { captionsFromSpeech, LANGUAGES, SPEECH_MODELS, soundFor, transcribe } from './speech';
import { Dropdown } from '@forge/controls/dropdown';
import { recordPanel, type RecFile } from './panels/record';
import { exportsQueue } from './panels/exports';
import { binDrag, binPanel, filesOf, media } from './panels/bin';
import { effectsPanel, type Item } from './panels/effects';
import { metersPanel } from './panels/meters';
import { AFX_ORDER, TRANSITION_LENGTH } from './clipprops';
import { presetById } from './motionpresets';
import { canBeVertical, showingVertical } from './vertical';
import { extApi, extMenu, installExtensions } from './extensions';
import { autoProxy, hasProxy, makeProxy, onProxy, proxyMode, setProxyFolder, slowFiles } from './proxies';
import { analyze, peakIn } from './soundinfo';
import { playerPanel } from './panels/player';
import { propertiesPanel } from './panels/properties';
import { clipsOf, timelinePanel, TL, TOOLS } from './panels/timeline';
import { forget, STILL_LENGTH, type Media } from './media';
import { PREFS, setPrefs } from './prefs';
import { removeStarter, saveStarter, seq, setSequence, starters, STARTERS, RATES, onSequence, type Starter } from './sequence';
import { T, active, focus, program, source } from './transport';

setSectionMemory(() => PREFS, setPrefs);
document.documentElement.style.setProperty('--accent', BRAND.accentColor);
document.documentElement.style.setProperty('--accent-hi', BRAND.accentColor2);

// ───────────── small things every part uses
const tell = (msg: string) => {
  // One message at a time: a new one takes the old one's place (they used to show on top of one another).
  for (const old of document.querySelectorAll('.cf-toast')) old.remove();
  const t = h('div', { class: 'cf-toast', role: 'status' }, msg);
  document.body.append(t); setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3000);
};
/** A window over the app (Preferences, About). Esc or × closes it. */
function modal(title: string, body: HTMLElement, wide = false): () => void {
  const close = () => { back.remove(); document.removeEventListener('keydown', esc, true); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('[data-own-keys]') && !document.querySelector('.sk-rec')) { e.preventDefault(); close(); } };
  const back = h('div', { class: 'cf-modal-back' }, h('div', { class: `cf-modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-label': title },
    h('div', { class: 'cf-modal-head' }, h('b', {}, title), h('button', { type: 'button', class: 'cf-x', title: 'Close (Esc)', onclick: () => close() }, '×')), body));
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', esc, true);
  document.body.append(back);
  return close;
}

// ───────────── the project in front (saving and opening are further down)
/** The project in front: its file (a path in the desktop app, a file handle in a browser) and what was last saved. */
const doc: { path: string | null; name: string | null; handle: FileSystemFileHandle | null; saved: string } = { path: null, name: null, handle: null, saved: '' };
const current = () => projectOf(media, VERSION);
const dirty = () => !!seq.cur && signature(current()) !== doc.saved;
function markSaved() { doc.saved = seq.cur ? signature(current()) : ''; drawStatus(); }
const baseName = () => (doc.name ?? seq.cur?.name ?? 'Untitled').replace(new RegExp(`\\.${EXT}$`, 'i'), '');

// ───────────── the panels
const player = playerPanel(tell);
const lengthOf = (m: Media) => (m.kind === 'image' ? STILL_LENGTH : m.duration ?? 0);
/** The part of a clip that goes on the timeline: In to Out as marked in Source (the whole clip without them). */
const rangeOf = (m: Media): [number, number] => {
  const open = player.views.source.media === m, a = (open ? source.markIn : m.markIn) ?? 0, b = (open ? source.markOut : m.markOut) ?? lengthOf(m);
  return [a, Math.max(a + 1 / (seq.cur?.fps ?? 30), b)];
};
const timeline = timelinePanel({ find: (id) => bin.find(id), range: rangeOf, dragged: () => binDrag.m, open: (m) => player.open(m), tell, dropItem: (it, to) => applyItem(it, to), caption: (c, track, t) => (c ? editCaption(c.id) : addCaption(t, track)) });
const bin = binPanel((m) => { player.open(m); }, (m) => (cut.clips.some((c) => c.media === m.id) ? `${m.name} is on the timeline: delete its clips first` : null), tell);
player.setFinder(bin.find);
// How long each clip's source is (pictures can be any length), so trims stop at the end of the footage.
cut.lim.source = (c) => { const m = bin.find(c.media); return !m || m.kind === 'image' ? Infinity : m.duration ?? Infinity; };
const meters = metersPanel();
const effects = effectsPanel((it) => applyItem(it)), props = propertiesPanel(tell, (id) => bin.find(id), (m) => void editInMotionForge(m), (ids) => void normalize(ids));
/** Where an effect goes: a clip (dropped on it), a cut (a transition dropped there), or a place (a title dropped there). */
export type FxTarget = { clip?: string; edge?: 'tin' | 'tout'; at?: number; track?: string };
const pictureClips = () => cut.clips.filter((c) => (c.kind === 'video' || c.kind === 'title') && cut.sel.has(c.id));
/** A video track with room from `t` for `len` s, above V1 when it can be (titles and animations go over the picture). */
function freeVideo(t: number, len: number, want?: string) {
  const free = TRACKS.filter((k) => k.kind === 'video' && (!want || k.id === want) && !cut.clips.some((c) => c.track === k.id && c.start < t + len && endOf(c) > t));
  return want && free.length ? want : free.find((k) => k.id !== 'V1')?.id ?? (free.length && !want ? free[0].id : addTrack('video'));
}
/** One of ClipForge's animated presets at `t`: kept in the Bin once (the same preset again uses it), placed whole. */
async function placeAnimation(it: Item, t: number, want?: string) {
  const p = presetById(it.id); if (!p) return;
  let m = media.find((x) => x.preset === it.id && !x.path);
  if (!m) { try { m = await bin.addMotion(p.make(), p.name, p.id); } catch (e) { tell(`${it.name} couldn’t be drawn: ${(e as Error).message}`); return; } }
  const len = m.duration ?? 3, track = freeVideo(t, len, want), a = m.acodec ? freeAudio(cut, t, t + len)[0] ?? addTrack('audio') : null;
  const placed = clipsOf(m, t, [0, len], track, a);
  cut.run(`Add ${it.name.toLowerCase()}`, () => { cut.place(placed); cut.sel = new Set(placed.map((c) => c.id)); cut.gap = null; });
  timeline.reveal(track); tell(`${it.name}: change its words in Properties › Animation`);
}
/** Volume set so each sound clip's loudest moment reaches −1 dB (a clip with keyframed volume has them all scaled). */
async function normalize(ids?: string[]) {
  const list = (ids ?? [...cut.sel]).map((id) => cut.byId(id)).filter((c): c is Clip => !!c && c.kind === 'audio');
  if (!list.length) { tell('Select a clip with sound first'); return; }
  tell('Listening to the sound…');
  const want: [string, number][] = [];
  for (const c of list) { const m = bin.find(c.media), i = m && await analyze(m); const pk = i ? peakIn(i, c.in, c.out) : 0; if (pk > 1e-4) want.push([c.id, Math.pow(10, -1 / 20) / pk]); }
  if (!want.length) { tell('Nothing to normalize: the clips are silent (or their sound can’t be read)'); return; }
  cut.run('Normalize', () => {
    for (const [id, gain] of want) {
      const c = cut.byId(id); if (!c) continue; const p = c.p?.volume;
      if (p?.k?.length) { const top = Math.max(...p.k.map((k) => k.v)), f = (gain * 100) / Math.max(1, top); c.p!.volume = { v: Math.min(400, Math.round(p.v * f)), k: p.k.map((k) => ({ ...k, v: Math.min(400, Math.round(k.v * f)) })) }; }
      else c.p = { ...(c.p ?? {}), volume: { v: Math.min(400, Math.round(gain * 100)) } };
    }
  });
  const capped = want.some(([, g]) => g > 4);
  tell(`Normalized ${want.length} clip${want.length > 1 ? 's' : ''}${capped ? ' (some were too quiet to reach −1 dB: Volume stops at 400 %)' : ''}`);
}
/** Make vertical copy: the 9:16 frame in the middle, shown in Program to place (and keyframe) at once. */
function makeVertical() {
  if (!canBeVertical()) { tell('Only a wide sequence can have a vertical copy'); return; }
  if (!cut.vertical) cut.run('Make vertical copy', () => { cut.vertical = { x: { v: 0.5 } }; });
  setPrefs({ showVertical: true }); focus(program); player.redraw(); player.views.program.changed();
  cut.sel.clear(); cut.gap = null; cut.tell(); panels.open('properties', true);
  tell('Vertical copy made: drag across Program to move its frame, ◆ in Properties to keyframe it. Exports to a vertical preset use it');
}
/** Selects the clip an item went on, so Properties shows it (a panel beside Effects, or behind it as a tab: Effects stays in front to add more). */
function showSettings(id: string) { cut.sel = cut.linked([id]); cut.gap = null; cut.tell(); if (!panels.isOpen('properties')) panels.open('properties'); }
/** The Effects library's items, double-clicked (on the selection) or dropped (on `to`). */
function applyItem(it: Item, to: FxTarget = {}) {
  if (!seq.cur) { tell('Start a project first'); return; }
  const t = to.at ?? program.t;
  if (it.kind === 'later') { tell(`${it.name}: ${it.tip}`); return; }
  if (it.kind === 'caption') { addCaption(t); return; }
  if (it.kind === 'anim') { void placeAnimation(it, t, to.track); return; }
  if (it.kind === 'title') {
    const len = 5, track = freeVideo(t, len, to.track);
    const c: Clip = { id: newId(), media: '', kind: 'title', track, start: t, in: 0, out: len, text: '', style: it.id === 'lower' ? 'lower' : 'title' };
    cut.run(`Add ${it.name.toLowerCase()}`, () => { cut.place([c]); cut.sel = new Set([c.id]); cut.gap = null; });
    panels.open('properties', true); timeline.reveal(track); requestAnimationFrame(() => props.editTitle());
    return;
  }
  if (it.kind === 'transition') {
    // The cut it goes on: where it was dropped, or the one nearest the playhead (among the selected clips, else all).
    let id = to.clip, edge = to.edge;
    if (!id) {
      const pool = pictureClips().length ? pictureClips() : cut.clips.filter((c) => c.kind === 'video' || c.kind === 'title');
      let best = Infinity;
      for (const c of pool) {
        const nextTo = (x: number) => cut.clips.some((o) => o !== c && o.track === c.track && Math.abs(o.start - x) < 1e-4);
        for (const [e, x] of [['tin', c.start], ['tout', endOf(c)]] as const) { if (e === 'tout' && nextTo(endOf(c))) continue; if (Math.abs(x - t) < best) { best = Math.abs(x - t); id = c.id; edge = e; } }
      }
    }
    const c = id && cut.byId(id);
    if (!c || !edge) { tell('Put clips on a video track first: a transition goes on a cut'); return; }
    cut.run(`Add ${it.name.toLowerCase()}`, () => { const k = cut.byId(c.id)!; k[edge!] = { kind: it.id, dur: Math.min(TRANSITION_LENGTH, dur(k)) }; });
    showSettings(c.id); tell(`${it.name} at ${edge === 'tin' ? 'the start' : 'the end'} of the clip: its length is in Properties`);
    return;
  }
  const targets = to.clip ? [cut.byId(to.clip)!] : [...cut.sel].map((x) => cut.byId(x)!).filter(Boolean);
  if (it.kind === 'sound') {
    const snd = cut.clips.filter((c) => c.kind === 'audio' && cut.linked(targets.map((x) => x.id)).has(c.id));
    if (!snd.length) { tell('Select a clip with sound first (or drop it on one)'); return; }
    if (it.id === 'volume') { showSettings(snd[0].id); tell('Volume and Pan are in Properties › Sound'); return; }
    if (it.id === 'normalize') { void normalize(snd.map((c) => c.id)); return; }
    cut.run(it.name, () => { for (const c of snd) { const k = cut.byId(c.id)!; k[it.id as 'fadeIn' | 'fadeOut'] = Math.min(1, dur(k)); } });
    showSettings(snd[0].id); tell(`${it.name}: one second (Properties › Sound)`); return;
  }
  if (it.kind === 'afx') {
    const snd = cut.clips.filter((c) => c.kind === 'audio' && cut.linked(targets.map((x) => x.id)).has(c.id));
    if (!snd.length) { tell('Select a clip with sound first (or drop it on one)'); return; }
    cut.run(`Add ${it.name.toLowerCase()}`, () => { for (const c of snd) { const k = cut.byId(c.id)!; k.fx = [...(k.fx ?? []).filter((e) => e.kind !== it.id), { id: newId('e'), kind: it.id, on: true, p: {} }].sort((a, b) => AFX_ORDER.indexOf(a.kind) - AFX_ORDER.indexOf(b.kind)); } });
    if (it.id === 'denoise') for (const c of snd) { const m = bin.find(c.media); if (m) void analyze(m); }
    showSettings(snd[0].id); tell(`${it.name} added${snd.length > 1 ? ` to ${snd.length} clips` : ''}: its settings are in Properties`);
    return;
  }
  const pics = targets.filter((c) => c.kind === 'video' || c.kind === 'title');
  if (!pics.length) { tell('Select a clip first (or drop the effect on one)'); return; }
  if (it.kind === 'motion') { showSettings(pics[0].id); tell(it.tip); return; }
  cut.run(`Add ${it.name.toLowerCase()}`, () => { for (const c of pics) { const k = cut.byId(c.id)!; k.fx = [...(k.fx ?? []), { id: newId('e'), kind: it.id, on: true, p: {} }]; } });
  showSettings(pics[0].id); tell(`${it.name} added${pics.length > 1 ? ` to ${pics.length} clips` : ''}: its settings are in Properties`);
}
// ───────────── captions: written here, read from SRT files, or made by speech to text
/** A new caption at `t` (3 s, or up to the next one), selected, with its words ready to type in Properties. */
function addCaption(t = program.t, track = 'T1') {
  const next = cut.clips.filter((c) => c.track === track && c.start > t + 1e-6).sort((a, b) => a.start - b.start)[0];
  const len = Math.max(1 / (seq.cur?.fps ?? 30), Math.min(CAPTION.length, next ? next.start - t : CAPTION.length));
  if (cut.at(track, t)) { const c = cut.at(track, t)!; editCaption(c.id); return; }
  const c = newCaption(t, len, '');
  cut.run('Add caption', () => { cut.place([c]); cut.sel = new Set([c.id]); cut.gap = null; });
  editCaption(c.id);
}
function editCaption(id: string) { cut.sel = new Set([id]); cut.gap = null; cut.tell(); timeline.reveal(cut.byId(id)?.track ?? 'T1'); panels.open('properties', true); requestAnimationFrame(() => props.editCaption()); }
player.onEditCaption(editCaption);
// Export: a window, then a queue that runs in the background (progress and Stop in the status bar).
const exporter = exportsQueue({
  modal, tell, find: (id) => bin.find(id),
  now: () => ({ seq: seq.cur, clips: cut.clips, off: cut.off, vertical: cut.vertical, end: cut.end(), markIn: program.markIn, markOut: program.markOut, name: baseName(),
    folder: !native() ? Promise.resolve('') : doc.path ? Promise.resolve(doc.path.replace(/[\\/][^\\/]*$/, '')) : native()!.os.getPath('videos') }),
});
async function importSrt() {
  const n = native(); let text = '', name = '';
  if (n) { const [p] = await n.os.showOpenDialog('Import captions', { filters: [{ name: 'Captions', extensions: ['srt', 'vtt'] }] }); if (!p) return; text = await (await n.filesystem.readBlob(p)).text(); name = p.split(/[\\/]/).pop()!; }
  else { const f = await new Promise<File | null>((ok) => { const i = h('input', { type: 'file', accept: '.srt,.vtt' }) as HTMLInputElement; i.onchange = () => ok(i.files?.[0] ?? null); i.click(); }); if (!f) return; text = await f.text(); name = f.name; }
  const caps = fromSrt(text, program.markIn ?? 0);
  if (!caps.length) { tell(`No captions in ${name}`); return; }
  cut.run('Import captions', () => cut.place(caps));
  tell(`${caps.length} caption${caps.length > 1 ? 's' : ''} from ${name}`);
}
/** Speech to text: what the chosen clips say becomes captions, on a Captions track with room for them. */
function speechDialog() {
  const sel = cut.clips.filter((c) => cut.sel.has(c.id) && c.kind === 'audio'), io = program.markIn !== null && program.markOut !== null;
  const what = new Dropdown({ editable: false, title: 'Which sound to listen to', options: [
    ...(sel.length ? [{ value: 'sel', label: `The selected clips (${sel.length} with sound)` }] : []),
    ...(io ? [{ value: 'io', label: 'The sequence between In and Out' }] : []),
    { value: 'all', label: 'The whole sequence' }], value: sel.length ? 'sel' : io ? 'io' : 'all' });
  const model = new Dropdown({ editable: false, title: 'Bigger models hear better and take longer (downloaded once, the first time)', options: SPEECH_MODELS.map((m) => ({ value: m.id, label: m.name })), value: PREFS.speechModel ?? SPEECH_MODELS[0].id, onChange: (v) => setPrefs({ speechModel: v }) });
  const lang = new Dropdown({ editable: false, title: 'The language spoken (telling it helps with short clips)', options: LANGUAGES.map(([v, l]) => ({ value: v, label: l })), value: PREFS.speechLanguage ?? '', onChange: (v) => setPrefs({ speechLanguage: v }) });
  const say = h('p', { class: 'hint cap-say' }, 'Runs on this PC: the first time it downloads the model (and its runtime) from Hugging Face; after that it works offline. Your sound never leaves the PC.');
  const bar = h('div', { class: 'cap-bar' }, h('i'));
  let job: ReturnType<typeof transcribe> | null = null;
  const go = h('button', { type: 'button', class: 'cf-btn primary', title: 'Listen and write the captions' }, 'Transcribe') as HTMLButtonElement;
  const row = (label: string, el: HTMLElement) => h('div', { class: 'prow' }, h('label', {}, label), el);
  const close = modal('Speech to text', h('div', { class: 'cap-speech' }, row('Listen to', what.el), row('Model', model.el), row('Language', lang.el), say, bar,
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'cf-btn', title: 'Close (stops it)', onclick: () => { job?.stop(); close(); } }, 'Close'), go)));
  const pct = (v: number) => { (bar.firstChild as HTMLElement).style.width = `${Math.round(v * 100)}%`; };
  go.onclick = async () => {
    go.disabled = true; pct(0);
    const k = what.value, list = k === 'sel' ? sel : cut.clips.filter((c) => c.kind === 'audio');
    const from = k === 'sel' ? Math.min(...sel.map((c) => c.start)) : k === 'io' ? program.markIn! : 0, to = k === 'sel' ? Math.max(...sel.map(endOf)) : k === 'io' ? program.markOut! : cut.end();
    if (!(to > from) || !list.length) { say.textContent = 'There is no sound there to listen to.'; go.disabled = false; return; }
    try {
      say.textContent = 'Getting the sound ready…';
      const audio = await soundFor(list, from, to, (id) => bin.find(id));
      const files = new Map<string, number>();
      job = transcribe(audio, model.value, lang.value, (e) => {
        if (e.kind === 'load' && e.p?.file && e.p.total) { files.set(e.p.file, (e.p.loaded ?? 0) / e.p.total); const v = [...files.values()]; pct(v.reduce((a, b) => a + b, 0) / v.length); say.textContent = `Downloading the model the first time: ${Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100)} %`; }
        if (e.kind === 'listen') { pct(1); bar.classList.add('busy'); say.textContent = `Listening to ${Math.round(to - from)} s of sound (on the ${e.device === 'webgpu' ? 'graphics card' : 'processor: slower'})…`; }
      });
      const said = await job.done;
      bar.classList.remove('busy');
      const track = cut.clips.some((c) => c.track === 'T1' && c.start < to && endOf(c) > from) ? (TRACKS.find((t) => t.kind === 'caption' && !cut.clips.some((c) => c.track === t.id && c.start < to && endOf(c) > from))?.id ?? addTrack('caption')) : 'T1';
      const caps = captionsFromSpeech(said, from, to, track);
      if (!caps.length) { say.textContent = 'Nothing was said there (or nothing it could make out).'; go.disabled = false; return; }
      cut.run('Speech to text', () => { cut.place(caps); cut.sel = new Set(caps.map((c) => c.id)); cut.gap = null; });
      timeline.reveal(track); close();
      tell(`${caps.length} caption${caps.length > 1 ? 's' : ''} on ${TRACKS.find((t) => t.id === track)?.name ?? track}: check them, and fix any word with a double-click`);
    } catch (e) {
      bar.classList.remove('busy');
      say.textContent = (e as Error).message === 'Stopped' ? 'Stopped.' : `It didn’t work: ${(e as Error).message}${navigator.onLine ? '' : ' (the first time it needs the internet to download the model)'}`; go.disabled = false;
    }
  };
}
async function exportSrt() {
  const text = toSrt(cut.clips);
  if (!text) { tell('There are no captions to export'); return; }
  const n = native(), name = `${baseName()}.srt`;
  if (n) { const p = await n.os.showSaveDialog('Export captions', { defaultPath: name, filters: [{ name: 'SubRip captions', extensions: ['srt'] }] }); if (!p) return; await n.filesystem.writeBinaryFile(p, new TextEncoder().encode(text)); tell(`Saved ${p.split(/[\\/]/).pop()}`); return; }
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); tell(`Downloaded ${name}`);
}
// Recordings go in a Recordings folder beside the project (Videos › ClipForge Recordings until it is saved).
/** A path inside a folder, with the folder's own separator (Windows' \\; / where the desktop server is tested). */
const inFolder = (dir: string, name: string) => { const sep = dir.includes('\\') || !dir.includes('/') ? '\\' : '/'; return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`; };
const recFolder = async () => (doc.path ? inFolder(doc.path.replace(/[\\/][^\\/]*$/, ''), 'Recordings') : inFolder(await native()!.os.getPath('videos'), 'ClipForge Recordings'));
const recorder = recordPanel({
  tell, folder: recFolder,
  started: (play, quiet) => { const at = program.markIn ?? program.t; focus(program); if (play) { program.quiet = quiet; program.seek(at); program.play(1); } return at; },
  done: placeRecording,
});
/** A finished recording: into the Bin, and onto free audio tracks where it began (tracks are added when none is free). */
async function placeRecording(files: RecFile[], at: number) {
  program.stop(); program.quiet = false;
  if (!files.length) return;
  const got = await bin.addPaths(files.map((f) => f.path));
  for (let i = 0; i < 100 && got.some((m) => !m.ready && !m.problem); i++) await new Promise((r) => setTimeout(r, 100));
  const ok = got.filter((m) => m.ready);
  if (PREFS.recPlace !== false && ok.length && seq.cur) {
    cut.run('Record', () => {
      const used = new Set<string>(), made: string[] = [];
      for (const m of ok) {
        const len = m.duration ?? 0, track = freeAudio(cut, at, at + len).find((t) => !used.has(t)) ?? addTrack('audio');
        used.add(track);
        const cs = clipsOf(m, at, [0, len], null, track); cut.place(cs); made.push(...cs.map((c) => c.id));
      }
      cut.sel = new Set(made); cut.gap = null;
    });
  }
  tell(`Recorded ${ok.map((m) => m.name).join(' and ')}${PREFS.recPlace !== false ? ': it is on the timeline' : ': it is in the Bin'}`);
}

// ───────────── the window: menu row, docks around the player, status bar
const badge = h('span', { class: 'cf-badge', title: BRAND.name }, BRAND.badge);
const menuRow = h('header', { class: 'cf-menu' }, badge);
const status = h('footer', { class: 'cf-status' });
const center = h('div', { class: 'center' }, h('div', { class: 'cf-stage' }, player.el));
const main = h('div', { class: 'main' }, center);
const home = h('div', { class: 'cf-home' });
const app = document.getElementById('app')!;
app.replaceChildren(menuRow, h('div', { class: 'bar-dock top' }), main, h('div', { class: 'bar-dock bottom' }), status, home);

const column = (width: number, ...groups: string[][]) => ({ width, groups: groups.map((tabs) => ({ tabs, active: tabs[0] })) });
const WORKSPACES: Record<string, Layout> = {
  // The Audio meters sit beside the Timeline, narrow (as in Premiere).
  editing: { left: column(280, ['bin']), right: column(300, ['effects', 'properties']), bottom: { width: 300, groups: [{ tabs: ['timeline'], active: 'timeline', height: 95 }, { tabs: ['meters'], active: 'meters', height: 5 }] }, strip: [], open: [], floats: [] },
  effects: { left: column(280, ['bin'], ['effects']), right: column(320, ['properties']), bottom: column(260, ['timeline']), strip: [], open: [], floats: [] },
};
const LAYOUT_VERSION = 1;
const panels = new PanelHost<Layout>([
  { id: 'bin', title: 'Bin', icon: 'bin', el: bin.el, fill: true },
  { id: 'effects', title: 'Effects', icon: 'effects', el: effects.el, fill: true },
  { id: 'properties', title: 'Properties', icon: 'sliders', el: props.el },
  { id: 'timeline', title: 'Timeline', icon: 'timeline', el: timeline.el, wide: true, fill: true },
  { id: 'record', title: 'Record', icon: 'record', el: recorder.el },
  { id: 'meters', title: 'Audio meters', icon: 'meters', el: meters.el, fill: true },
], {
  builtins: WORKSPACES, comeHome: true, park: true, dockSize: { side: 300, row: 300 },
  floatSize: (id) => (id === 'timeline' ? { w: 900, h: 320 } : { w: 320, h: 460 }),
  load: () => (PREFS.workspace?.v === LAYOUT_VERSION ? PREFS.workspace as WorkspacePrefs<Layout> : null),
  save: (w) => setPrefs({ workspace: { ...w, v: LAYOUT_VERSION } }),
  modal: (title, body) => modal(title, body),
});
center.prepend(panels.top); center.append(panels.bottom);
main.insertBefore(panels.left, center);
// The panel strip moves by its grip like in the other apps, and shows only while it holds panels.
const stripWrap: HTMLElement = movableBar('strip', panels.strip, (at, pos, slot) => panels.setStrip(at === 'float' ? { stripAt: 'float', stripPos: pos } : { stripAt: 'dock', stripSlot: (slot ?? 2) as ToolsSlot }), (x, y) => stripZone({ main, left: panels.left, strip: stripWrap }, x, y));
main.append(stripWrap, panels.right);
document.body.append(panels.layer);
// The panel strip shows only while it holds panels (as in MotionForge).
const placeStrip = (l: Layout) => { const ss = l.stripSlot ?? 2; placeBar(stripWrap, l.stripAt === 'float' ? 'float' : 'left', l.stripPos); stripWrap.dataset.slot = String(ss); if (l.stripAt !== 'float') stripWrap.dataset.at = ss <= 1 ? 'left' : 'right'; stripWrap.hidden = !l.strip.length; };
panels.onLayout = placeStrip;
panels.render(); placeStrip(panels.layout);

// ───────────── commands (menus, quick search and the keyboard all run these)
const C = (id: string, label: string, cat: string, run: () => void, more: Partial<Command> = {}): Command => ({ id, label, cat, run, ...more });
const hasSeq = { enabled: () => !!seq.cur, why: () => 'Start a project first' };
const hasSel = { enabled: () => !!seq.cur && (cut.sel.size > 0 || !!cut.gap), why: () => 'Select clips (or a gap) on the timeline first' };
/** Put Source's clip (In to Out) into the sequence at Program's In or playhead, on V1 and A1 (Premiere's `,` and `.`). */
function fromSource(insert: boolean) {
  const m = player.views.source.media;
  if (!m || !m.ready) { tell('Open a clip in Source first (double-click it in the Bin)'); return; }
  const t = program.markIn ?? program.t, clips = clipsOf(m, t, rangeOf(m), 'V1', 'A1');
  if (!clips.length) { tell(`${m.name} has nothing to place`); return; }
  cut.run(insert ? 'Insert' : 'Overwrite', () => { if (insert) cut.insert(clips); else cut.place(clips); cut.sel = new Set(clips.map((c) => c.id)); cut.gap = null; });
  program.markIn = program.markOut = null; program.seek(t + dur(clips[0]));
}
function deleteSel(ripple: boolean) {
  if (cut.gap && !cut.sel.size) { const g = cut.gap; let whole = true; cut.run('Close gap', () => { whole = cut.closeGap(g); cut.gap = null; }); if (!whole) tell('Other tracks have clips in the way: the gap closed as far as it could'); return; }
  const ids = [...cut.sel]; let whole = true;
  cut.run(ripple ? 'Ripple delete' : 'Lift', () => { if (ripple) whole = cut.rippleDelete(ids); else cut.lift(ids); });
  if (!whole) tell('Other tracks have clips in the way: the gap closed as far as it could');
}
const goEdit = (dir: 1 | -1) => { const t = program.t, e = cut.edits(); const x = dir > 0 ? e.find((v) => v > t + 1e-6) : e.filter((v) => v < t - 1e-6).at(-1); if (x !== undefined) { program.stop(); program.seek(x); } };
keys.add([
  C('file.new', 'New Project…', 'File', () => goHome('new'), { icon: 'newDoc' }),
  C('file.home', 'Home', 'File', () => goHome(), { icon: 'workspace' }),
  C('file.open', 'Open Project…', 'File', () => void openDialog(), { icon: 'bin' }),
  C('file.save', 'Save Project', 'File', () => void save(false), hasSeq),
  C('file.saveAs', 'Save Project As…', 'File', () => void save(true), hasSeq),
  C('file.relink', 'Find Missing Media…', 'File', () => void relink(), { enabled: () => media.some((m) => m.offline), why: () => 'Nothing is missing' }),
  C('file.import', 'Import…', 'File', () => void bin.importDialog(), { ...hasSeq, icon: 'import' }),
  C('file.export', 'Export…', 'File', () => exporter.open(), { enabled: () => !!seq.cur && cut.clips.length > 0, why: () => 'Put something on the timeline first', icon: 'import' }),
  C('file.revealExport', 'Show the Last Export in Its Folder', 'File', () => exporter.reveal(), { enabled: () => !!native() && !!(window as unknown as { __lastExport?: { path?: string } }).__lastExport?.path, why: () => 'Nothing exported yet (desktop app)' }),
  C('edit.undo', 'Undo', 'Edit', () => { const l = cut.undo(); if (l) tell(`Undid: ${l}`); }, { enabled: () => cut.canUndo(), why: () => 'Nothing to undo' }),
  C('edit.redo', 'Redo', 'Edit', () => { const l = cut.redo(); if (l) tell(`Redid: ${l}`); }, { enabled: () => cut.canRedo(), why: () => 'Nothing to redo' }),
  C('edit.selectAll', 'Select All (timeline)', 'Edit', () => { cut.sel = new Set(cut.clips.map((c) => c.id)); cut.gap = null; cut.tell(); }, hasSeq),
  C('edit.deselect', 'Deselect All', 'Edit', () => { cut.sel.clear(); cut.gap = null; cut.tell(); }, hasSeq),
  C('edit.keys', 'Keyboard Shortcuts…', 'Edit', () => openPrefs('keyboard')),
  C('edit.prefs', 'Preferences…', 'Edit', () => openPrefs(), { icon: 'settings' }),
  ...TOOLS.map(([id, label]) => C(`tool.${id}`, `${label} tool`, 'Tools', () => { TL.tool = id; timeline.redraw(); }, { check: () => TL.tool === id })),
  C('clip.rippleDelete', 'Ripple Delete', 'Clip', () => deleteSel(true), hasSel),
  C('clip.lift', 'Lift (delete, keep the gap)', 'Clip', () => deleteSel(false), hasSel),
  C('clip.addEdit', 'Add Edit at the playhead', 'Clip', () => { const t = program.t; cut.run('Add edit', () => { if (cut.sel.size) cut.razor(t, null, cut.sel); else cut.razor(t); }); }, hasSeq),
  C('clip.insert', 'Insert from Source', 'Clip', () => fromSource(true), hasSeq),
  C('clip.overwrite', 'Overwrite from Source', 'Clip', () => fromSource(false), hasSeq),
  C('clip.link', 'Link / Unlink', 'Clip', () => {
    const sel = cut.clips.filter((c) => cut.sel.has(c.id)), linked = sel.some((c) => c.link);
    cut.run(linked ? 'Unlink' : 'Link', () => { const l = `l${Date.now().toString(36)}`; for (const c of sel) c.link = linked ? undefined : l; });
    tell(linked ? 'Unlinked: they move and cut on their own' : 'Linked: they move and cut together');
  }, { enabled: () => cut.sel.size > 0, why: () => 'Select clips on the timeline first' }),
  C('caption.add', 'Add Caption at the playhead', 'Clip', () => addCaption(), { ...hasSeq, icon: 'title' }),
  C('caption.import', 'Import Captions (SRT)…', 'File', () => void importSrt(), hasSeq),
  C('caption.speech', 'Speech to Text…', 'Clip', speechDialog, { ...hasSeq, icon: 'title' }),
  C('caption.export', 'Export Captions (SRT)…', 'File', () => void exportSrt(), { enabled: () => cut.clips.some((c) => c.kind === 'caption' && !!c.text?.trim()), why: () => 'Write some captions first' }),
  C('record.toggle', 'Record / Stop recording', 'Clip', () => { panels.open('record', true); void recorder.toggle(); }, { icon: 'record', check: () => recorder.recording() }),
  C('seq.addVideo', 'Add Video Track', 'Clip', () => { const id = addTrack('video'); cut.tell(); tell(`Added ${id} (on top)`); }, hasSeq),
  C('seq.addAudio', 'Add Audio Track', 'Clip', () => { const id = addTrack('audio'); cut.tell(); tell(`Added ${id}`); }, hasSeq),
  C('clip.normalize', 'Normalize sound', 'Clip', () => void normalize(), { icon: 'volume', enabled: () => cut.clips.some((c) => cut.sel.has(c.id) && c.kind === 'audio'), why: () => 'Select a clip with sound first' }),
  C('clip.makeProxy', 'Make Proxy', 'Clip', () => { const ms = [...new Set(cut.clips.filter((c) => cut.sel.has(c.id) && c.kind === 'video').map((c) => bin.find(c.media)).filter((m): m is Media => m?.kind === 'video'))]; for (const m of ms) makeProxy(m); tell(ms.length ? `Making ${ms.length > 1 ? `${ms.length} proxies` : 'a proxy'} in the background` : 'Select a video clip first'); }, { icon: 'film', enabled: () => cut.clips.some((c) => cut.sel.has(c.id) && c.kind === 'video' && bin.find(c.media)?.kind === 'video'), why: () => 'Select a video clip on the timeline first' }),
  C('view.proxies', 'Use Proxies', 'View', () => { setPrefs({ proxies: proxyMode() === 'off' ? 'auto' : 'off' }); player.views.program.forget(); player.views.source.proxyChanged(); bin.redraw(); tell(proxyMode() === 'off' ? 'Proxies off: Source and Program show the original files' : 'Proxies on: made for heavy files, used while editing (never in exports)'); }, { check: () => proxyMode() === 'auto' }),
  C('clip.editMotion', 'Edit in MotionForge', 'Clip', () => { const m = motionOfSel(); if (m) void editInMotionForge(m); }, { icon: 'motion', enabled: () => !!motionOfSel(), why: () => 'Select a MotionForge clip (an animation) on the timeline first' }),
  C('clip.closeGaps', 'Close All Gaps', 'Clip', () => { let n = 0; cut.run('Close all gaps', () => { n = cut.closeAllGaps(); }); tell(n ? `Closed ${n} gap${n > 1 ? 's' : ''}` : 'No gaps across all tracks'); }, hasSeq),
  C('play.prevEdit', 'Go to previous edit', 'Playback', () => goEdit(-1), hasSeq),
  C('play.nextEdit', 'Go to next edit', 'Playback', () => goEdit(1), hasSeq),
  C('play.toggle', 'Play / Stop', 'Playback', () => active().toggle(), hasSeq),
  C('play.back', 'Play backward (faster each press)', 'Playback', () => active().shuttle(-1), hasSeq),
  C('play.stop', 'Stop', 'Playback', () => active().stop(), hasSeq),
  C('play.fwd', 'Play forward (faster each press)', 'Playback', () => active().shuttle(1), hasSeq),
  C('play.prevFrame', 'Back one frame', 'Playback', () => active().step(-1), hasSeq),
  C('play.nextFrame', 'Forward one frame', 'Playback', () => active().step(1), hasSeq),
  C('play.start', 'Go to start', 'Playback', () => { active().stop(); active().seek(0); }, hasSeq),
  C('play.end', 'Go to end', 'Playback', () => { const a = active(); a.stop(); a.seek(a === program ? cut.end() : a.length()); }, hasSeq),
  C('play.goIn', 'Go to In', 'Playback', () => { const a = active(); a.stop(); a.seek(a.markIn ?? 0); }, hasSeq),
  C('play.goOut', 'Go to Out', 'Playback', () => { const a = active(); a.stop(); a.seek(a.markOut ?? a.length()); }, hasSeq),
  C('play.source', 'Show Source', 'Playback', () => focus(source), { check: () => active() === source }),
  C('play.program', 'Show Program', 'Playback', () => focus(program), { check: () => active() === program }),
  C('mark.in', 'Mark In', 'Marker', () => active().mark('in'), hasSeq),
  C('mark.out', 'Mark Out', 'Marker', () => active().mark('out'), hasSeq),
  C('mark.clear', 'Clear In and Out', 'Marker', () => active().mark('clear'), hasSeq),
  C('mark.add', 'Add Marker (again: remove it)', 'Marker', () => { const t = program.t; cut.run('Marker', () => cut.toggleMarker(t)); }, hasSeq),
  C('view.snap', 'Snapping', 'View', () => { TL.snap = !TL.snap; timeline.redraw(); }, { check: () => TL.snap }),
  C('view.zoomIn', 'Zoom In (timeline)', 'View', () => timeline.zoom(1.5), hasSeq),
  C('view.zoomOut', 'Zoom Out (timeline)', 'View', () => timeline.zoom(1 / 1.5), hasSeq),
  C('view.zoomFit', 'Zoom to Sequence', 'View', () => timeline.zoom('fit'), hasSeq),
  C('view.twoPlayers', 'Source and Program side by side', 'View', () => { setPrefs({ twoPlayers: !PREFS.twoPlayers }); player.redraw(); }, { check: () => !!PREFS.twoPlayers, icon: 'split' }),
  C('view.safe', 'Safe Zones', 'View', () => { setPrefs({ safeZones: !PREFS.safeZones }); player.redraw(); }, { check: () => !!PREFS.safeZones, icon: 'safe' }),
  C('view.vertical', 'Show Vertical Copy', 'View', () => { if (!cut.vertical) { makeVertical(); return; } setPrefs({ showVertical: !PREFS.showVertical }); focus(program); player.redraw(); player.views.program.changed(); }, { check: () => showingVertical(), icon: 'phone', enabled: () => canBeVertical(), why: () => 'Only a wide sequence has a vertical copy' }),
  C('seq.makeVertical', 'Make Vertical Copy', 'Sequence', () => makeVertical(), { icon: 'phone', enabled: () => canBeVertical() && !cut.vertical, why: () => (cut.vertical ? 'This sequence has its vertical copy already: View › Show Vertical Copy' : 'Only a wide sequence can have a vertical copy') }),
  C('seq.removeVertical', 'Remove Vertical Copy', 'Sequence', () => { cut.run('Remove vertical copy', () => { cut.vertical = null; }); player.redraw(); }, { enabled: () => !!cut.vertical }),
  ...(['bin', 'effects', 'properties', 'timeline', 'record', 'meters'] as const).map((id) => C(`window.${id}`, { bin: 'Bin', effects: 'Effects', properties: 'Properties', timeline: 'Timeline', record: 'Record', meters: 'Audio meters' }[id], 'Window', () => panels.toggle(id), { check: () => panels.isOpen(id) })),
  C('window.reset', 'Reset Panel Layout', 'Window', () => panels.resetWorkspace()),
  C('app.quick', 'Quick Search…', 'Help', () => quick('all'), { icon: 'effects' }),
  C('app.actions', 'Quick Actions…', 'Help', () => quick('action')),
  C('help.about', `About ${BRAND.name}`, 'Help', about),
]);
// Extensions (the suite's: packages/controls/src/extensions.ts; ClipForge's `cf` in extensions.ts).
const extHost = installExtensions({ tell, findMedia: (id) => bin.find(id), media: () => media });
const MENUS: [string, BarItem[]][] = [
  ['File', ['file.new', 'file.open', 'file.save', 'file.saveAs', null, 'file.import', 'file.relink', null, 'caption.import', 'caption.export', null, 'file.export', 'file.revealExport', null, 'file.home']],
  ['Edit', ['edit.undo', 'edit.redo', null, 'edit.selectAll', 'edit.deselect', null, 'edit.keys', 'edit.prefs']],
  ['Clip', ['clip.rippleDelete', 'clip.lift', 'clip.addEdit', null, 'clip.insert', 'clip.overwrite', null, 'clip.link', 'clip.closeGaps', null, 'clip.normalize', 'clip.makeProxy', 'clip.editMotion']],
  ['Sequence', ['play.toggle', 'play.start', 'play.end', 'play.prevEdit', 'play.nextEdit', null, 'view.zoomIn', 'view.zoomOut', 'view.zoomFit', null, 'view.snap', { label: 'Tools', sub: TOOLS.map(([id]) => `tool.${id}`) }, null, 'seq.addVideo', 'seq.addAudio', null, 'seq.makeVertical', 'seq.removeVertical', null, 'caption.add', 'caption.speech', 'record.toggle']],
  ['Marker', ['mark.in', 'mark.out', 'mark.clear', null, 'play.goIn', 'play.goOut', null, 'mark.add']],
  ['View', ['play.source', 'play.program', null, 'view.twoPlayers', 'view.safe', 'view.vertical', null, 'view.proxies']],
  ['Extensions', extMenu],
  ['Window', ['window.bin', 'window.effects', 'window.properties', 'window.timeline', 'window.record', null, 'window.reset']],
  ['Help', ['app.quick', 'app.actions', null, 'help.about']],
];
const ICONS_OF = Object.fromEntries([...keys.actions.values()].filter((c) => c.icon).map((c) => [c.id, c.icon!]));
const menubar = new MenuBar(keys, MENUS, ICONS_OF);
menuRow.append(menubar.el);

function quick(kind: string) {
  openQuickSearch({
    kind, kinds: [{ k: 'all', l: 'All' }, { k: 'action', l: 'Actions' }, { k: 'media', l: 'Media' }],
    placeholder: 'Search commands, tools and media…', searchIcon: icon('effects', 14), show: displayKey,
    recent: { get: () => PREFS.quickRecent ?? [], set: (r) => setPrefs({ quickRecent: r }) },
    entries: () => [
      ...[...keys.actions.values()].map((c) => ({ label: c.label.replace(/…$/, ''), path: c.cat, key: keys.label(c.id), run: () => keys.run(c.id), disabled: c.enabled ? !c.enabled() : false, icon: c.icon ? icon(c.icon, 15) : null })),
      ...media.map((m) => ({ kind: 'media', label: m.name, path: 'Bin', run: () => { player.open(m); const x = bin.el.querySelector<HTMLElement>(`[data-media="${m.id}"]`); x?.scrollIntoView({ block: 'nearest' }); }, icon: icon(m.kind === 'audio' ? 'volume' : 'film', 14) })),
    ],
  });
}

// ───────────── Preferences
function openPrefs(page?: string) {
  const body = preferencesBody({
    start: page ?? PREFS.prefsTab, remember: (id) => setPrefs({ prefsTab: id }), rows: '.prow, label.check',
    pages: [
      { id: 'interface', name: 'Interface', build: () => {
        const startBox = h('input', { type: 'checkbox' }) as HTMLInputElement; startBox.checked = PREFS.startScreen !== false;
        startBox.onchange = () => setPrefs({ startScreen: startBox.checked });
        return [h('h3', {}, 'Start'), h('label', { class: 'check', title: 'Off: ClipForge opens straight into a Long form 1080p project' }, startBox, h('span', {}, 'Show the start screen when ClipForge opens')),
          h('h3', {}, 'Icons'), h('p', { class: 'hint' }, 'The icons are placeholders until ClipForge’s own set arrives.')];
      } },
      { id: 'keyboard', name: 'Keyboard', build: () => [h('h3', {}, 'Shortcuts'), shortcutsEditor({
        sets: keys.sets, comboOf, changed: () => keys.reindex(), resetAll: () => keys.sets.resetAll(),
        groups: ['File', 'Edit', 'Tools', 'Clip', 'Playback', 'Marker', 'View', 'Extensions', 'Window', 'Help'],
        rows: () => [...keys.actions.values()].map((c) => ({ id: c.id, label: c.label.replace(/…$/, ''), group: c.cat, keys: () => keys.keysFor(c.id), set: (k: string[]) => keys.setKeys(c.id, k), changed: () => keys.sets.changed(c.id), reset: () => { keys.sets.reset(c.id); keys.reindex(); } })),
      })] },
    ],
  });
  modal('Preferences', body.el, true); body.focus();
}
function about() {
  modal(`About ${BRAND.name}`, h('div', { class: 'cf-about' }, h('img', { src: './icons/favicon.svg', alt: '', width: 64, height: 64 }),
    h('div', {}, h('b', {}, `${BRAND.name} ${VERSION}`), h('p', {}, `A ${BRAND.description}`), h('p', { class: 'hint' }, 'Part of Forge Studio, with VectorForge, MotionForge and SurfacePaint.'))));
}

// ───────────── start screen: starters, and sizes of your own
async function newProject(s: Pick<Starter, 'name' | 'w' | 'h' | 'fps' | 'preset'>) {
  if (!await canLeave()) return;
  cut.reset(); for (const m of media.splice(0)) forget(m); bin.redraw(); player.clear(); doc.path = doc.name = null; doc.handle = null;
  setSequence({ name: 'Sequence 1', w: s.w, h: s.h, fps: s.fps, preset: s.preset, length: 60 });
  program.stop(); source.stop(); T.markIn = T.markOut = null; T.seek(0);
  leaveHome(); markSaved(); tell(`New project: ${s.w} × ${s.h} at ${s.fps} fps`);
}
const customForm = () => {
  const v = { name: 'My size', w: 1920, h: 1080, fps: 60 };
  const num = (k: 'w' | 'h', label: string) => { const i = h('input', { type: 'number', class: 'cf-text num', value: String(v[k]), min: '16', max: '8192', title: `${label} in pixels`, 'data-own-keys': '' }) as HTMLInputElement; i.onchange = () => { v[k] = Math.max(16, Math.min(8192, Math.round(+i.value / 2) * 2 || v[k])); i.value = String(v[k]); }; return i; };
  const rate = h('select', { title: 'Frames per second' }, ...RATES.map((r) => h('option', { value: String(r), selected: r === 60 }, `${r} fps`))) as HTMLSelectElement;
  rate.onchange = () => { v.fps = Number(rate.value); };
  const name = h('input', { type: 'text', class: 'cf-text', value: v.name, title: 'A name, to keep it as a starter', 'data-own-keys': '' }) as HTMLInputElement;
  name.addEventListener('keydown', (e) => e.stopPropagation());
  return h('div', { class: 'cf-custom' },
    h('div', { class: 'prow' }, h('label', {}, 'Width'), num('w', 'Width')), h('div', { class: 'prow' }, h('label', {}, 'Height'), num('h', 'Height')),
    h('div', { class: 'prow' }, h('label', {}, 'Frame rate'), rate), h('div', { class: 'prow' }, h('label', {}, 'Name'), name),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'cf-btn primary', title: 'Start a project with this size and frame rate', onclick: () => newProject({ w: v.w, h: v.h, fps: v.fps, name: name.value, preset: v.h > v.w ? 'shorts' : 'master' }) }, 'Create'),
      h('button', { type: 'button', class: 'cf-btn', title: 'Keep this size and frame rate as a starter with this name', onclick: () => { saveStarterFrom(name.value, v); } }, 'Save as starter')));
};
const saveStarterFrom = (name: string, v: { w: number; h: number; fps: number }) => {
  saveStarter({ w: v.w, h: v.h, fps: v.fps, name: name.trim() || `${v.w} × ${v.h}`, preset: v.h > v.w ? 'shorts' : 'master' }); tell('Saved: it is in the Starters list'); screen.go('new', 'starters');
};
const screen: StartScreen = new StartScreen({
  name: BRAND.name, logo: h('img', { src: './icons/favicon.svg', alt: '' }),
  memory: { get: () => PREFS.home, set: (v) => setPrefs({ home: v }) },
  first: () => 'new',
  atStart: { get: () => PREFS.startScreen !== false, set: (on) => setPrefs({ startScreen: on }), title: 'Off: ClipForge opens straight into a Long form 1080p project' },
  keys: () => document.body.classList.contains('cf-on-home') && !document.querySelector('.cf-modal-back, .qs'),
  drop: (files) => { const proj = files.find((f) => f.name.toLowerCase().endsWith(`.${EXT}`)); if (proj) { void openFile(proj); return true; } void (async () => { if (!seq.cur) await newProject(STARTERS[0]); bin.add(files); })(); return true; },
  pages: [
    { id: 'new', name: 'New project', desc: 'Start from a size, or set your own', icon: 'newDoc', tabs: [{ id: 'starters', name: 'Starters', icon: 'sequence' }, { id: 'custom', name: 'Custom size', icon: 'custom' }],
      full: (tab) => tab === 'custom',
      body: (tab) => tab === 'custom' ? [customForm()] : [
        ...screen.group('Starters', starters().map((s) => ({
          name: s.name, sub: `${s.w} × ${s.h} · ${s.fps} fps`, icon: s.h > s.w ? 'vertical' : 'horizontal', img: null,
          title: `${s.name}: ${s.w} × ${s.h}, ${s.fps} fps${s.mine ? '\nYours · Delete takes it off the list' : ''}`, open: () => newProject(s),
          forget: s.mine ? () => { removeStarter(s.id); screen.draw(); } : undefined,
        }))),
      ] },
    { id: 'recent', name: 'Recent', desc: 'Projects you saved or opened', icon: 'history', body: recentPage },
  ],
});
home.append(screen.el);
function goHome(page?: string) { program.stop(); source.stop(); document.body.classList.add('cf-on-home'); if (page) screen.go(page); else screen.open(); }
function leaveHome() { document.body.classList.remove('cf-on-home'); panels.render(); requestAnimationFrame(() => { timeline.redraw(); player.redraw(); }); }

// ───────────── status bar, keys, drops
const drawStatus = () => {
  const s = seq.cur;
  const unsaved = !!s && dirty();
  document.title = s ? `${unsaved ? '• ' : ''}${baseName()} – ${BRAND.name}` : BRAND.name;
  status.replaceChildren(h('span', { title: doc.path ?? (doc.name ? doc.name : 'Not saved yet (Ctrl+S)') }, s ? `${doc.name ? baseName() : 'Not saved'}${unsaved ? ' •' : ''} · ${s.name} · ${s.w} × ${s.h} · ${s.fps} fps` : 'No project'), h('span', { class: 'cf-gap' }),
    h('span', { title: 'Shortcuts preset (Preferences › Keyboard)' }, `${keys.sets.presets().find((p) => p.id === keys.sets.current())?.name ?? 'Premiere Pro'} keys · Shift+/ quick search`),
    exporter.box, h('span', { class: 'cf-ver', title: native() ? 'The desktop app' : 'In a browser' }, `${BRAND.name} ${VERSION}`));
};
onSequence(drawStatus); drawStatus();
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  // Boxes you type in keep their keys; a ticked box or a button doesn't (Ctrl+Z right after ticking one still undoes).
  const typing = t?.closest('textarea, select, [contenteditable="true"], input') as HTMLInputElement | null;
  if (t && ((typing && !(typing.tagName === 'INPUT' && ['checkbox', 'radio', 'button', 'range'].includes(typing.type))) || t.closest('.cf-modal-back, .qs, .xw-back'))) return;
  if (document.body.classList.contains('cf-on-home') && !['app.quick', 'edit.prefs', 'edit.keys'].some((id) => keys.keysFor(id).includes(comboOf(e) ?? ''))) return;
  if (keys.handle(e)) e.stopPropagation();
});
window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.types.includes('Files') || document.body.classList.contains('cf-on-home')) return;
  e.preventDefault();
  void filesOf(e.dataTransfer).then((f) => {
    const proj = f.find((x) => x.name.toLowerCase().endsWith(`.${EXT}`)); if (proj) { void openFile(proj); return; }
    const offline = media.filter((m) => m.offline).length, added = bin.add(f); panels.open('bin', true);
    if (f.length && !added.length) tell(offline > media.filter((m) => m.offline).length ? 'Found: the missing clips are back' : 'Those are in the Bin already');
  });
});
// Ctrl+W closes nothing (the suite's decision); Space never scrolls the page.
window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') e.preventDefault(); }, true);

// ───────────── projects: saving, opening, recents, unsaved work
const FILTER = [{ name: 'ClipForge project', extensions: [EXT] }];
const pickerTypes = [{ description: 'ClipForge project', accept: { 'application/json': [`.${EXT}`] } }];
type Picker = { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle>; showOpenFilePicker?: (o: unknown) => Promise<FileSystemFileHandle[]> };
/** Save (as: always ask where). The desktop app writes the file itself; a browser uses its file picker, or downloads it. */
async function save(as: boolean): Promise<boolean> {
  if (!seq.cur) return false;
  const text = JSON.stringify(current(), null, 1), n = native(), w = window as unknown as Picker;
  try {
    if (n) {
      let path = as ? '' : doc.path ?? '';
      if (!path) path = await n.os.showSaveDialog('Save project', { defaultPath: `${baseName()}.${EXT}`, filters: FILTER });
      if (!path) return false;
      if (!path.toLowerCase().endsWith(`.${EXT}`)) path += `.${EXT}`;
      await n.filesystem.writeBinaryFile(path, new TextEncoder().encode(text));
      doc.path = path; doc.name = path.split(/[\\/]/).pop()!; remember(path);
      const loose = media.filter((m) => !m.path).length;
      if (loose) tell(`Saved ${doc.name} · ${loose} clip${loose > 1 ? 's were' : ' was'} dropped in, so the project knows only ${loose > 1 ? 'their names' : 'its name'}: when it opens, File › Find Missing Media… finds ${loose > 1 ? 'them' : 'it'} (Import… links files by place)`);
      else tell(`Saved ${doc.name}`);
    } else if (w.showSaveFilePicker) {
      if (as || !doc.handle) doc.handle = await w.showSaveFilePicker({ suggestedName: `${baseName()}.${EXT}`, types: pickerTypes });
      const out = await doc.handle.createWritable(); await out.write(text); await out.close();
      doc.name = doc.handle.name; tell(`Saved ${doc.name}`);
    } else {
      const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: `${baseName()}.${EXT}` }) as HTMLAnchorElement;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); doc.name = a.download; tell(`Downloaded ${a.download}`);
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return false;
    modal('The project wasn’t saved', h('p', { class: 'cf-msg' }, (e as Error).message || String(e))); return false;
  }
  markSaved(); return true;
}
/** Leaving the project in front (New, Open): unsaved changes are saved or let go first. False: stay. */
function canLeave(): Promise<boolean> {
  if (!dirty()) return Promise.resolve(true);
  return new Promise((done) => {
    let close = () => {};
    const btn = (label: string, title: string, primary: boolean, run: () => void) => h('button', { type: 'button', class: `cf-btn${primary ? ' primary' : ''}`, title, onclick: () => { close(); run(); } }, label);
    close = modal('Save changes?', h('div', { class: 'cf-ask' }, h('p', {}, `“${baseName()}” has changes that aren’t saved.`), h('div', { class: 'row end' },
      btn('Cancel', 'Stay in this project', false, () => done(false)),
      btn('Don’t save', 'Let the changes go', false, () => done(true)),
      btn('Save', 'Save the project, then go on', true, () => void save(false).then(done)))));
  });
}
/** Open: a project from a file picker (or Windows' dialog in the desktop app). */
async function openDialog() {
  const n = native(), w = window as unknown as Picker;
  if (n) { const [p] = await n.os.showOpenDialog('Open project', { filters: FILTER }); if (p) await openPath(p); return; }
  if (w.showOpenFilePicker) { try { const [hd] = await w.showOpenFilePicker({ types: pickerTypes }); await openFile(await hd.getFile(), hd); } catch { /* cancelled */ } return; }
  const pick = h('input', { type: 'file', accept: `.${EXT}` }) as HTMLInputElement;
  pick.onchange = () => { const f = pick.files?.[0]; if (f) void openFile(f); }; pick.click();
}
async function openPath(path: string) {
  const n = native()!;
  let text: string;
  try { text = await (await n.filesystem.readBlob(path)).text(); } catch { forget_(path); tell(`Couldn’t read ${path}: it may have moved`); return; }
  await openText(text, path.split(/[\\/]/).pop()!, path, null);
}
const openFile = async (f: File, hd: FileSystemFileHandle | null = null) => openText(await f.text(), f.name, null, hd);
async function openText(text: string, name: string, path: string | null, handle: FileSystemFileHandle | null, keepUnsaved = false) {
  let r: ReturnType<typeof readProject>;
  try { r = readProject(text); } catch (e) { modal('This project can’t be opened', h('p', { class: 'cf-msg' }, (e as Error).message)); return; }
  if (!await canLeave()) return;
  program.stop(); source.stop(); player.clear();
  const probing = bin.restore(r.media);
  r.apply();
  Object.assign(doc, { path, name, handle }); if (path) remember(path);
  leaveHome(); markSaved(); if (keepUnsaved) doc.saved = '';
  await probing;
  cut.tell(); timeline.redraw(); markSaved(); if (keepUnsaved) { doc.saved = ''; drawStatus(); }
  const lost = media.filter((m) => m.offline).length;
  tell(lost ? `Opened ${name}: ${lost} file${lost > 1 ? 's are' : ' is'} missing. File › Find Missing Media… (or drop ${lost > 1 ? 'them' : 'it'} in)` : `Opened ${name}`);
}
/** Find Missing Media: pick the files (or drop them in); each is matched to a missing clip by its name and size. */
async function relink() {
  const n = native(), lost = media.filter((m) => m.offline);
  if (!lost.length) return;
  if (n) { const paths = await n.os.showOpenDialog(`Find ${lost.length === 1 ? lost[0].name : `${lost.length} missing files`}`, { multiSelections: true }); if (paths.length) await bin.addPaths(paths); }
  else { const pick = h('input', { type: 'file', multiple: true }) as HTMLInputElement; pick.onchange = () => bin.add([...(pick.files ?? [])]); pick.click(); return; }
  setTimeout(() => { const still = media.filter((m) => m.offline).length; tell(still ? `${still} still missing (they are matched by name and size)` : 'Everything is found'); }, 600);
}
bin.onRelink((m) => { if (player.views.source.media === m) player.open(m); cut.tell(); timeline.redraw(); });
// ── MotionForge files are followed: saved again (in MotionForge), every clip of them shows the new version.
const links = new FileLinks(native() ? { modified: async (p) => (await native()!.filesystem.getStats(p).catch(() => null))?.modified ?? null, read: (p) => native()!.filesystem.readBlob(p) } : null);
const following = new Map<string, () => void>();
function followMotion() {
  const want = new Map(media.filter((m) => m.kind === 'motion' && m.path && !m.offline).map((m) => [`${m.id}|${m.path}` as string, m] as const));
  for (const [k, stop] of following) if (!want.has(k)) { stop(); following.delete(k); }
  for (const [k, m] of want) if (!following.has(k)) following.set(k, links.watch(m.path!, m.modified ?? 0, (_data, modified) => {
    m.modified = modified;
    void bin.reload(m).then(() => tell(m.problem && !m.ready ? `${m.name} changed, but can’t be read: ${m.problem}` : `${m.name} changed: its clips show the new version`));
  }, () => { if (!m.offline) { m.offline = true; m.ready = false; m.problem = `Offline: nothing at ${m.path} (File › Find Missing Media…)`; bin.redraw(); cut.tell(); } }));
}
setInterval(() => { followMotion(); for (const m of media) if (m.ready && !m.offline) autoProxy(m); }, 1500);
// ── proxies (step 9): made in the background for heavy footage (and footage Program can't keep up with), used while editing.
setProxyFolder(async () => {
  const n = native(); if (!n) return null;
  const dir = doc.path ? inFolder(doc.path.replace(/[\\/][^\\/]*$/, ''), 'Proxies') : inFolder(await n.os.getPath('videos'), 'ClipForge Proxies');
  await n.filesystem.createDirectory(dir).catch(() => undefined); return dir;
});
onProxy((m) => { bin.redraw(); if (m.proxyProgress === undefined) { player.views.program.forget(); player.views.source.proxyChanged(); } });
player.views.program.onSlow = (ms) => { const fresh = ms.filter((m) => !hasProxy(m) && m.proxyProgress === undefined); if (fresh.length && proxyMode() === 'auto') { slowFiles(fresh); tell(`Making a proxy for ${fresh.map((m) => m.name).join(', ')}: it plays smoothly once it is done`); } };
const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Open an animation in MotionForge. One kept only in the project (a preset) is saved as a .mfproj first, and from then on
 *  the clip follows that file. The desktop apps hand it to MotionForge through the Forge Studio launcher. */
async function editInMotionForge(m: Media) {
  const n = native(), text = m.motion ? JSON.stringify(m.motion) : null;
  if (!m.path) {
    if (!text) return;
    if (!n) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = `${m.name.replace(/\.mfproj$/i, '')}.mfproj`; a.click(); tell('Saved as a .mfproj: open it in MotionForge (the desktop app opens it for you, and follows your changes)'); return; }
    const dir = doc.path ? doc.path.replace(/[\\/][^\\/]*$/, '') : await n.os.getPath('documents').catch(() => '');
    const p = await n.os.showSaveDialog('Save the animation to change it in MotionForge', { defaultPath: dir ? inFolder(dir, `${m.name.replace(/\.mfproj$/i, '')}.mfproj`) : `${m.name.replace(/\.mfproj$/i, '')}.mfproj`, filters: [{ name: 'MotionForge project', extensions: ['mfproj'] }] });
    if (!p) return;
    await n.filesystem.writeBinaryFile(p, new TextEncoder().encode(text));
    const st = await n.filesystem.getStats(p).catch(() => null);
    m.path = p; m.name = p.split(/[\\/]/).pop()!; m.size = st?.size ?? text.length; m.modified = st?.modified ?? Date.now(); delete m.motion; delete m.preset;
    bin.redraw(); followMotion(); cut.tell();
  }
  if (!n) return;
  await n.os.open(`forgestudio://edit/MotionForge/${hex(m.path!)}.edit`).catch(() => undefined);
  tell(`Opening ${m.name} in MotionForge (through Forge Studio). Save it there: the clips here follow`);
}
const motionOfSel = () => { const c = cut.clips.find((x) => cut.sel.has(x.id) && x.kind === 'video'); const m = c && bin.find(c.media); return m?.kind === 'motion' ? m : null; };
// Recent projects (the desktop app, by path) and work that wasn't saved when ClipForge closed.
interface Recent { path: string; time: number }
function remember(path: string) { setPrefs({ recent: [{ path, time: Date.now() }, ...(PREFS.recent ?? []).filter((r) => r.path !== path)].slice(0, 30) }); }
function forget_(path: string) { setPrefs({ recent: (PREFS.recent ?? []).filter((r) => r.path !== path) }); }
const AUTOSAVE = { dir: 'autosave', file: `last.${EXT}` };
async function recentPage() {
  const n = native(), out: HTMLElement[] = [];
  const kept = n ? await n.store.list(AUTOSAVE.dir).catch(() => []) : [];
  if (kept.some((f) => f.name === AUTOSAVE.file)) out.push(...screen.group('Not saved', [{ name: 'Work from last time', sub: 'ClipForge closed before it was saved', icon: 'history', img: null, title: 'Open the project as it was when ClipForge closed (it isn’t saved anywhere else)',
    open: async () => { const t = await (await n!.store.read(AUTOSAVE.dir, AUTOSAVE.file)).text(); const o = JSON.parse(t); await openText(t, o.savedAs ? o.savedAs.split(/[\\/]/).pop() : 'Recovered project', o.savedAs ?? null, null, true); },
    forget: () => { void n!.store.remove(AUTOSAVE.dir, AUTOSAVE.file).then(() => screen.draw()); } }]));
  const list = (PREFS.recent ?? []) as Recent[];
  if (!n || !list.length) return out.length ? out : [screen.empty({ icon: 'history', title: 'No projects yet', text: n ? 'Projects you save or open show up here.' : 'In a browser, open projects with File › Open Project… (Ctrl+O).' })];
  const stats = await Promise.all(list.map((r) => n.filesystem.getStats(r.path).catch(() => null)));
  out.push(...screen.recents(list.map((r, i) => ({ key: r.path, time: stats[i]?.modified || r.time, missing: !stats[i]?.isFile, name: r.path.split(/[\\/]/).pop()!.replace(new RegExp(`\\.${EXT}$`, 'i'), ''), sub: r.path, icon: 'sequence', img: null, title: r.path,
    open: () => void openPath(r.path), forget: () => { forget_(r.path); screen.draw(); } }))));
  return out;
}
// Unsaved work is kept when ClipForge closes (and every minute), and offered on the Recent page next time.
async function keepUnsaved() {
  const n = native(); if (!n) return;
  if (seq.cur && dirty()) await n.store.write(AUTOSAVE.dir, AUTOSAVE.file, JSON.stringify({ ...current(), savedAs: doc.path })).catch(() => {});
  else if (!seq.cur || !dirty()) await n.store.remove(AUTOSAVE.dir, AUTOSAVE.file).catch(() => {});
}
onClose(keepUnsaved); setInterval(() => { if (dirty()) void keepUnsaved(); }, 60_000);
window.addEventListener('beforeunload', (e) => { if (!native() && dirty()) e.preventDefault(); });
let statusTimer = 0;
onCut(() => { clearTimeout(statusTimer); statusTimer = window.setTimeout(drawStatus, 150); });
listen(async (p) => { if (p.toLowerCase().endsWith(`.${EXT}`)) await openPath(p); else { if (!seq.cur) await newProject(STARTERS[0]); await bin.addPaths([p]); } });

// Start: the start screen, or straight into a Long form 1080p project (or the project ClipForge was started with).
const startWith = launchFiles().find((p) => p.toLowerCase().endsWith(`.${EXT}`));
if (startWith) void openPath(startWith);
else if (PREFS.startScreen === false) void newProject(STARTERS[0]); else goHome();
(window as unknown as { clipforge: unknown }).clipforge = { TRACKS, recorder, exporter, project: { current, dirty, save, openText: (t: string, n: string) => openText(t, n, null, null), doc }, cut, endOf, TL, keys, panels, seq, T, source, program, active, setSequence, bin, media, timeline, player, PREFS, screen, newProject, extHost, get ext() { return extApi({ tell, findMedia: (id) => bin.find(id), media: () => media }); } };
