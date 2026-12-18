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
import { native } from '@forge/desktop';
import { BRAND, VERSION } from './brand';
import { icon } from './icons';
import { comboOf, keys, later, type Command } from './keys';
import { cut, dur, endOf } from './edit';
import { binDrag, binPanel, filesOf, media } from './panels/bin';
import { effectsPanel } from './panels/effects';
import { playerPanel } from './panels/player';
import { propertiesPanel } from './panels/properties';
import { clipsOf, timelinePanel, TL, TOOLS } from './panels/timeline';
import { STILL_LENGTH, type Media } from './media';
import { PREFS, setPrefs } from './prefs';
import { removeStarter, saveStarter, seq, setSequence, starters, STARTERS, RATES, onSequence, type Starter } from './sequence';
import { T, active, focus, program, source } from './transport';

setSectionMemory(() => PREFS, setPrefs);
document.documentElement.style.setProperty('--accent', BRAND.accentColor);
document.documentElement.style.setProperty('--accent-hi', BRAND.accentColor2);

// ───────────── small things every part uses
const tell = (msg: string) => {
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

// ───────────── the panels
const player = playerPanel(tell);
const lengthOf = (m: Media) => (m.kind === 'image' ? STILL_LENGTH : m.duration ?? 0);
/** The part of a clip that goes on the timeline: In to Out as marked in Source (the whole clip without them). */
const rangeOf = (m: Media): [number, number] => {
  const open = player.views.source.media === m, a = (open ? source.markIn : m.markIn) ?? 0, b = (open ? source.markOut : m.markOut) ?? lengthOf(m);
  return [a, Math.max(a + 1 / (seq.cur?.fps ?? 30), b)];
};
const timeline = timelinePanel({ find: (id) => bin.find(id), range: rangeOf, dragged: () => binDrag.m, open: (m) => player.open(m), tell });
const bin = binPanel((m) => { player.open(m); }, (m) => (cut.clips.some((c) => c.media === m.id) ? `${m.name} is on the timeline: delete its clips first` : null), tell);
player.setFinder(bin.find);
// How long each clip's source is (pictures can be any length), so trims stop at the end of the footage.
cut.lim.source = (c) => { const m = bin.find(c.media); return !m || m.kind === 'image' ? Infinity : m.duration ?? Infinity; };
const effects = effectsPanel(tell), props = propertiesPanel(tell);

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
  editing: { left: column(280, ['bin']), right: column(300, ['effects', 'properties']), bottom: column(300, ['timeline']), strip: [], open: [], floats: [] },
  effects: { left: column(280, ['bin'], ['effects']), right: column(320, ['properties']), bottom: column(260, ['timeline']), strip: [], open: [], floats: [] },
};
const LAYOUT_VERSION = 1;
const panels = new PanelHost<Layout>([
  { id: 'bin', title: 'Bin', icon: 'bin', el: bin.el, fill: true },
  { id: 'effects', title: 'Effects', icon: 'effects', el: effects.el, fill: true },
  { id: 'properties', title: 'Properties', icon: 'sliders', el: props.el },
  { id: 'timeline', title: 'Timeline', icon: 'timeline', el: timeline.el, wide: true, fill: true },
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
  C('file.open', 'Open Project…', 'File', () => {}, later('saving projects')),
  C('file.save', 'Save Project', 'File', () => {}, later('saving projects')),
  C('file.import', 'Import…', 'File', () => (bin.el.querySelector('input[type=file]') as HTMLInputElement).click(), { ...hasSeq, icon: 'import' }),
  C('file.export', 'Export…', 'File', () => {}, later('step 5: export')),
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
  ...(['bin', 'effects', 'properties', 'timeline'] as const).map((id) => C(`window.${id}`, { bin: 'Bin', effects: 'Effects', properties: 'Properties', timeline: 'Timeline' }[id], 'Window', () => panels.toggle(id), { check: () => panels.isOpen(id) })),
  C('window.reset', 'Reset Panel Layout', 'Window', () => panels.resetWorkspace()),
  C('app.quick', 'Quick Search…', 'Help', () => quick('all'), { icon: 'effects' }),
  C('app.actions', 'Quick Actions…', 'Help', () => quick('action')),
  C('help.about', `About ${BRAND.name}`, 'Help', about),
]);
const MENUS: [string, BarItem[]][] = [
  ['File', ['file.new', 'file.open', 'file.save', null, 'file.import', 'file.export', null, 'file.home']],
  ['Edit', ['edit.undo', 'edit.redo', null, 'edit.selectAll', 'edit.deselect', null, 'edit.keys', 'edit.prefs']],
  ['Clip', ['clip.rippleDelete', 'clip.lift', 'clip.addEdit', null, 'clip.insert', 'clip.overwrite', null, 'clip.link', 'clip.closeGaps']],
  ['Sequence', ['play.toggle', 'play.start', 'play.end', 'play.prevEdit', 'play.nextEdit', null, 'view.zoomIn', 'view.zoomOut', 'view.zoomFit', null, 'view.snap', { label: 'Tools', sub: TOOLS.map(([id]) => `tool.${id}`) }]],
  ['Marker', ['mark.in', 'mark.out', 'mark.clear', null, 'play.goIn', 'play.goOut', null, 'mark.add']],
  ['View', ['play.source', 'play.program', null, 'view.twoPlayers', 'view.safe']],
  ['Window', ['window.bin', 'window.effects', 'window.properties', 'window.timeline', null, 'window.reset']],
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
        groups: ['File', 'Edit', 'Tools', 'Clip', 'Playback', 'Marker', 'View', 'Window', 'Help'],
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
function newProject(s: Pick<Starter, 'name' | 'w' | 'h' | 'fps' | 'preset'>) {
  cut.reset();
  setSequence({ name: 'Sequence 1', w: s.w, h: s.h, fps: s.fps, preset: s.preset, length: 60 });
  program.stop(); source.stop(); T.markIn = T.markOut = null; T.seek(0);
  leaveHome(); tell(`New project: ${s.w} × ${s.h} at ${s.fps} fps`);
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
  drop: (files) => { if (!seq.cur) newProject(STARTERS[0]); bin.add(files); return true; },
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
    { id: 'recent', name: 'Recent', desc: 'Projects you saved', icon: 'history',
      body: () => [screen.empty({ icon: 'history', title: 'No projects yet', text: 'Projects you save show up here (saving comes with the next steps).' })] },
  ],
});
home.append(screen.el);
function goHome(page?: string) { program.stop(); source.stop(); document.body.classList.add('cf-on-home'); if (page) screen.go(page); else screen.open(); }
function leaveHome() { document.body.classList.remove('cf-on-home'); panels.render(); requestAnimationFrame(() => { timeline.redraw(); player.redraw(); }); }

// ───────────── status bar, keys, drops
const drawStatus = () => {
  const s = seq.cur;
  status.replaceChildren(h('span', {}, s ? `${s.name} · ${s.w} × ${s.h} · ${s.fps} fps` : 'No project'), h('span', { class: 'cf-gap' }),
    h('span', { title: 'Shortcuts preset (Preferences › Keyboard)' }, `${keys.sets.presets().find((p) => p.id === keys.sets.current())?.name ?? 'Premiere Pro'} keys · Shift+/ quick search`),
    h('span', { class: 'cf-ver', title: native() ? 'The desktop app' : 'In a browser' }, `${BRAND.name} ${VERSION}`));
};
onSequence(drawStatus); drawStatus();
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('.cf-modal-back, .qs'))) return;
  if (document.body.classList.contains('cf-on-home') && !['app.quick', 'edit.prefs', 'edit.keys'].some((id) => keys.keysFor(id).includes(comboOf(e) ?? ''))) return;
  if (keys.handle(e)) e.stopPropagation();
});
window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.types.includes('Files') || document.body.classList.contains('cf-on-home')) return;
  e.preventDefault();
  void filesOf(e.dataTransfer).then((f) => { const added = bin.add(f); panels.open('bin', true); if (f.length && !added.length) tell('Those are in the Bin already'); });
});
// Ctrl+W closes nothing (the suite's decision); Space never scrolls the page.
window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') e.preventDefault(); }, true);

// Start: the start screen, or straight into a Long form 1080p project.
if (PREFS.startScreen === false) newProject(STARTERS[0]); else goHome();
(window as unknown as { clipforge: unknown }).clipforge = { cut, endOf, TL, keys, panels, seq, T, source, program, active, setSequence, bin, media, timeline, player, PREFS, screen, newProject };
