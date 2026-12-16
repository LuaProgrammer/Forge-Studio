import { sectionize } from './sortsections';
import { displayKey } from './keyname';
import { NumberBox } from '@forge/controls/numbox';
import { Dropdown } from '@forge/controls/dropdown';
import { DropButton } from './components/dropbutton';
import { KEEP_DEFAULT, KEEP_PROPS } from '../core/keepstyle';
import { LOOK_NAMES, type HandleLook, type LookKind, type LookMode } from '../core/tools/draw';
import { Slider } from '@forge/controls/slider';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { askYesNo, modal } from './dialogs';
import { comboOf, FIXED_KEYS, keysFor, type Keymap } from './keymap';
import { FIXED_INPUTS, MOD_ACTIONS, modCombo, MODS, TOOL_KEYS, toolKeysFor, type ModAction } from '../core/bindings';
import { setModCombo } from './modkeys';
import { LAYERS_PANEL_DEFAULT, NOTIFY_DEFAULTS, SWATCH_DEFAULTS, PICK_DEFAULTS, grabSensitivity, doubleClickMs, notifyRange, PREFS, layersPanelPrefs, setPrefs, type LayersPanelPrefs } from './prefs';
import { notify } from './notify';
import { allThemes, themeSwatch, type Theme } from './theme';
import { uid } from '@forge/drawing/model/factory';
import { applyStatusHeight, applyUIScale, STATUS_HEIGHT } from './uiscale';
import { pickFolder } from '../io/files';
import { CHECKS_DARK, CHECKS_LIGHT } from './page-backdrop';
import { duplicateSettings } from '@forge/drawing/commands';
import { clearCaches, visibleCaches } from '../io/cache';
import { DROP_SNAP_DEFAULT } from '@forge/controls/dragflow';

/** Edit › Preferences. */
type Tab = 'interface' | 'keyboard' | 'editing' | 'files' | 'cache';
/** Rows a search can match, one level each. */
const ROWS = '.prow, label.check, .key-row, .theme-sw, .slider-row';

export function preferencesDialog(keys: Keymap, onChange: () => void, tab: Tab = (PREFS.prefsTab as Tab) ?? 'interface') {
  const find = h('input', { type: 'search', class: 'prefs-find', placeholder: 'Search settings…' });
  find.onkeydown = (e) => e.stopPropagation();
  const nav = h('nav', { class: 'prefs-nav' }, find);
  const pane = h('div', { class: 'prefs-pane' });
  const cats: [Tab, string, () => HTMLElement[]][] = [
    ['interface', 'Interface', () => interfacePane()],
    ['editing', 'Editing', () => editingPane(onChange)],
    ['keyboard', 'Keyboard', () => keyboardPane(keys, onChange)],
    ['files', 'Files', () => filesPane()],
    ['cache', 'Cache', () => cachePane()],
  ];
  let cur = tab;
  const show = (id: Tab) => {
    cur = id; setPrefs({ prefsTab: id });
    find.value = '';
    nav.querySelectorAll<HTMLElement>('button').forEach((b) => { b.classList.toggle('active', b.dataset.id === id); b.querySelector('.prefs-n')?.remove(); });
    pane.replaceChildren(...cats.find((c) => c[0] === id)![2]());
    // Each heading and its settings become a foldable, movable section (remembered per page).
    sectionize(pane, `prefs:${id}`);
  };
  // Search: every pane at once, only the matching rows, under each pane's name (counts on the tabs).
  find.oninput = () => {
    const q = find.value.trim().toLowerCase();
    if (!q) { show(cur); return; }
    nav.querySelectorAll<HTMLElement>('button').forEach((b) => b.classList.remove('active'));
    const out: HTMLElement[] = [];
    for (const [id, name, build] of cats) {
      const box = h('div', { class: 'prefs-sec' }, ...build());
      let n = 0;
      box.querySelectorAll<HTMLElement>(ROWS).forEach((r) => { const hit = (r.textContent ?? '').toLowerCase().includes(q) || (r.title ?? '').toLowerCase().includes(q); r.hidden = !hit; if (hit) n++; });
      // Whole blocks that aren't rows (headings, notes, lists) show only when they match themselves.
      for (const c of [...box.children] as HTMLElement[]) if (!c.matches(ROWS) && !c.querySelector(ROWS)) c.hidden = !(c.textContent ?? '').toLowerCase().includes(q) || c.tagName === 'H3';
      const b = nav.querySelector<HTMLElement>(`button[data-id="${id}"]`)!;
      b.querySelector('.prefs-n')?.remove();
      if (n) { sectionize(box, `prefs:${id}`, true); b.append(h('span', { class: 'prefs-n' }, String(n))); out.push(h('h2', { class: 'prefs-cat' }, name), box); }
    }
    pane.replaceChildren(...(out.length ? out : [h('p', { class: 'hint' }, 'No setting matches.')]));
  };
  for (const [id, name] of cats) { const b = h('button', { onclick: () => show(id) }, name); b.dataset.id = id; nav.append(b); }
  modal('Preferences', h('div', { class: 'prefs' }, nav, pane), { wide: true });
  show(cats.some((c) => c[0] === tab) ? tab : 'interface');
  find.focus();
}

function filesPane(): HTMLElement[] {
  const st = h('input', { type: 'checkbox' }); st.checked = PREFS.startScreen !== false;
  st.onchange = () => setPrefs({ startScreen: st.checked });
  const where = h('span', { class: 'pf-path' }, PREFS.defaultFolder ?? 'Documents');
  const browse = h('button', { class: 'btn small', onclick: async () => { const f = await pickFolder('Default folder for saving and exporting', PREFS.defaultFolder); if (f) { setPrefs({ defaultFolder: f.path }); where.textContent = f.path; } } }, 'Browse…');
  const reset = h('button', { class: 'btn small', onclick: () => { setPrefs({ defaultFolder: undefined }); where.textContent = 'Documents'; } }, 'Reset');
  return [
    h('h3', {}, 'Files'),
    h('div', { class: 'prow' }, h('label', {}, 'Default folder'), where, browse, reset),
    h('p', { class: 'hint' }, 'Save As, Open and Export start here (a document that has been saved exports next to itself). In a browser the folder is remembered until you close the page.'),
    h('div', { class: 'prow' }, h('label', {}, 'Default template'), h('span', { class: 'pf-path' }, PREFS.template ? 'Yours (File › Template)' : 'Empty document')),
    h('label', { class: 'check' }, st, h('span', {}, 'Show the Start screen when the app opens')),
    (() => { const c = h('input', { type: 'checkbox' }); c.checked = PREFS.unloadTabs !== false; c.onchange = () => setPrefs({ unloadTabs: c.checked }); return h('label', { class: 'check', title: 'Tabs behind the one you work on are packed into memory-light text and load again (instantly) when you click them. Right-click a tab to unload or reload it by hand.' }, c, h('span', {}, 'Keep only the document in front loaded (unload the other tabs)')); })(),
    rowSlider('Snapshots kept', 1, 12, 1, () => PREFS.snapshots ?? 6, (v) => setPrefs({ snapshots: v }), { suffix: ' per doc' }),
  ];
}

/** Preferences › Cache: pick what to clear, or clear everything that can be rebuilt. */
function cachePane(): HTMLElement[] {
  const items = visibleCaches(), boxes = new Map<string, HTMLInputElement>(), sizes = new Map<string, HTMLElement>();
  const list = h('div', { class: 'cache-list' });
  for (const c of items) {
    const box = h('input', { type: 'checkbox' }); box.checked = c.safe;
    const size = h('span', { class: 'hint cache-size' }, '…');
    boxes.set(c.id, box); sizes.set(c.id, size);
    list.append(h('label', { class: 'check cache-row', title: c.note }, box, h('span', { class: 'cache-txt' }, h('b', {}, c.name), h('span', { class: 'hint' }, c.note)), size));
  }
  const measure = () => { for (const c of items) void c.size().then((s) => { sizes.get(c.id)!.textContent = s || 'empty'; }, () => { sizes.get(c.id)!.textContent = ''; }); };
  const run = async (ids: string[]) => {
    if (!ids.length) { notify('Tick what to clear first'); return; }
    const bad = await clearCaches(ids);
    notify(bad.length ? `Could not clear: ${bad.join(', ')}` : ids.length === 1 ? 'Cache cleared' : `${ids.length} caches cleared`, bad.length ? 'error' : 'ok');
    measure();
  };
  measure();
  return [
    h('h3', {}, 'Cache'),
    h('p', { class: 'hint' }, 'A cache is a copy the app keeps to be quicker. Clearing it never touches your documents, settings or shortcuts; the app just builds it again. Do it when something looks stale or an icon is wrong.'),
    list,
    h('div', { class: 'prow cache-btns' },
      h('button', { class: 'btn small', onclick: () => void run(items.filter((c) => boxes.get(c.id)!.checked).map((c) => c.id)) }, 'Clear selected'),
      h('button', { class: 'btn small', title: 'Everything above that is only a copy, not Recent files', onclick: () => void run(items.filter((c) => c.safe).map((c) => c.id)) }, 'Clear all caches')),
  ];
}

/** A preference slider (the Slider component). With `def`, right-click puts the default back. */
function rowSlider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, d: { scale?: number; suffix?: string; decimals?: number } = {}, def?: number) {
  const sl = new Slider({ label, min, max, step, get, set: (v) => set(v), def: def ?? get(), hardMax: max, scale: d.scale, suffix: d.suffix, decimals: d.decimals, integer: d.scale === undefined && d.decimals === undefined && Number.isInteger(step) ? true : undefined, prop: null, title: def !== undefined ? `${label} — right-click for the default` : label });
  return h('div', { class: `prow pslider${def !== undefined ? ' resettable' : ''}` }, sl.el);
}

function interfacePane(): HTMLElement[] {
  const grid = h('div', { class: 'theme-grid' });
  const draw = () => grid.replaceChildren(...allThemes().map((t) => {
    const c = themeSwatch(t), on = PREFS.theme === t.id;
    const b = h('button', { class: `theme-sw${on ? ' on' : ''}`, title: t.name, onclick: () => { setPrefs({ theme: t.id }); draw(); } },
      h('span', { class: 'theme-pv', style: { background: c.win } }, h('span', { style: { background: c.panel } }, h('i', { style: { background: c.text } }), h('i', { style: { background: c.text, width: '50%' } }), h('b', { style: { background: c.accent } }))),
      h('span', { class: 'theme-nm' }, t.name));
    if (t.custom) {
      b.append(h('span', { class: 'theme-edit', title: 'Edit', onclick: (e: Event) => { e.stopPropagation(); editor(t); } }, svgIcon(ICONS.edit, 12)));
    }
    return b;
  }), h('button', { class: 'theme-sw add', title: 'New custom theme', onclick: () => editor(null) }, h('span', { class: 'theme-pv plus' }, svgIcon(ICONS.plus, 18)), h('span', { class: 'theme-nm' }, 'Custom…')));
  const edWrap = h('div', { class: 'theme-editor' });
  const editor = (t: Theme | null) => {
    const base = t ?? { id: uid('t'), name: 'My theme', hue: 210, sat: 0.15, lift: 0, accent: '#2d8ceb', light: false, custom: true };
    const cur: Theme = { ...base };
    const save = () => {
      const list = (PREFS.customThemes ?? []).filter((x) => x.id !== cur.id);
      setPrefs({ customThemes: [...list, { ...cur, custom: true }], theme: cur.id });
      draw();
    };
    const name = h('input', { type: 'text', value: cur.name });
    name.oninput = () => { cur.name = name.value || 'Custom'; save(); };
    name.onkeydown = (e) => e.stopPropagation();
    const accent = new ColorInput({ host: colorHost('Accent', () => ({ color: cur.accent ?? '#2d8ceb', alpha: 1 }), (c) => { cur.accent = c; save(); }), noOpacity: true }).el;
    const light = h('input', { type: 'checkbox' }); light.checked = !!cur.light;
    light.onchange = () => { cur.light = light.checked; save(); };
    edWrap.replaceChildren(h('h4', {}, t ? 'Edit theme' : 'New theme'),
      h('div', { class: 'prow' }, h('label', {}, 'Name'), name),
      rowSlider('Tint hue', 0, 360, 1, () => cur.hue ?? 0, (v) => { cur.hue = v; save(); }, { suffix: '°' }),
      rowSlider('Tint strength', 0, 0.5, 0.01, () => cur.sat ?? 0, (v) => { cur.sat = v; save(); }, { scale: 200, suffix: '%' }),
      rowSlider('Lightness', -0.2, 0.2, 0.005, () => cur.lift ?? 0, (v) => { cur.lift = v; save(); }, { scale: 500 }),
      h('div', { class: 'prow' }, h('label', {}, 'Accent'), accent),
      h('label', { class: 'check' }, light, h('span', {}, 'Light theme (dark text on light panels)')),
      h('div', { class: 'row end' },
        t ? h('button', { class: 'btn', onclick: () => { setPrefs({ customThemes: (PREFS.customThemes ?? []).filter((x) => x.id !== cur.id), theme: 'medium-dark' }); edWrap.replaceChildren(); draw(); } }, 'Delete theme') : null,
        h('button', { class: 'btn primary', onclick: () => { save(); edWrap.replaceChildren(); } }, 'Done')));
    save();
  };
  draw();
  const pb = h('input', { type: 'checkbox' }); pb.checked = PREFS.pasteboardMatchesUI;
  pb.onchange = () => setPrefs({ pasteboardMatchesUI: pb.checked });
  return [
    h('h3', {}, 'Theme'), grid, edWrap,
    rowSlider('Brightness', -1, 1, 0.01, () => PREFS.uiBrightness, (v) => setPrefs({ uiBrightness: Math.abs(v) < 0.02 ? 0 : v }), { scale: 100 }, 0),
    rowSlider('Corner radius', 0, 8, 0.5, () => PREFS.uiRadius, (v) => setPrefs({ uiRadius: v }), { suffix: ' px', decimals: 1 }),
    rowSlider('Commands bar size', 0.8, 1.6, 0.05, () => PREFS.barSizes?.commands ?? 1, (v) => { setPrefs({ barSizes: { ...PREFS.barSizes, commands: v } }); window.dispatchEvent(new Event('vf-bar-sizes')); }, { scale: 100, suffix: '%' }),
    rowSlider('Tool controls bar size', 0.8, 1.6, 0.05, () => PREFS.barSizes?.control ?? 1, (v) => { setPrefs({ barSizes: { ...PREFS.barSizes, control: v } }); window.dispatchEvent(new Event('vf-bar-sizes')); }, { scale: 100, suffix: '%' }),
    rowSlider('Status bar height', 18, 40, 1, () => PREFS.statusHeight ?? STATUS_HEIGHT, (v) => { setPrefs({ statusHeight: v }); applyStatusHeight(); }, { suffix: ' px', decimals: 0 }, STATUS_HEIGHT),
    rowSlider('Interface scale', 0.8, 1.5, 0.05, () => PREFS.uiScale ?? 1, (v) => { setPrefs({ uiScale: v }); applyUIScale(); }, { scale: 100, suffix: '%' }),
    rowSlider('Drop snapping', 0, 100, 5, () => PREFS.dropSnap ?? DROP_SNAP_DEFAULT, (v) => setPrefs({ dropSnap: v }), { suffix: '%', decimals: 0 }, DROP_SNAP_DEFAULT),
    h('p', { class: 'hint' }, 'How strongly dragged panels, tools and layers snap into place: higher, and places catch them from farther away and hold on longer.'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: PREFS.updateCheck !== false, onchange: (e: Event) => setPrefs({ updateCheck: (e.target as HTMLInputElement).checked }) }), h('span', {}, 'Look for new versions (reads a list on GitHub; nothing is sent or downloaded)')),
    h('label', { class: 'check' }, pb, h('span', {}, 'Canvas around the artboard matches the interface brightness')),
    ...highlightPane(),
    ...checkerPane(),
    ...layersPanelPane(),
    ...swatchBarPane(),
    ...notificationsPane(),
    ...colorSelectorPane(),
  ];
}

/** The color selector pop-up isn't resizable by hand, so its sizes live here (they apply the next time it opens). */
function colorSelectorPane(): HTMLElement[] {
  const PX = { suffix: ' px' };
  return [
    h('h4', {}, 'Color selector'),
    rowSlider('Pop-up width', 220, 420, 1, () => PREFS.colorPopWidth ?? 252, (v) => setPrefs({ colorPopWidth: v === 252 ? undefined : v }), PX, 252),
    rowSlider('Gradient stop list height', 60, 400, 1, () => PREFS.colorStopsHeight ?? 136, (v) => setPrefs({ colorStopsHeight: v === 136 ? undefined : v }), PX, 136),
    rowSlider('Image crop area height', 100, 400, 1, () => PREFS.colorCropHeight ?? 150, (v) => setPrefs({ colorCropHeight: v === 150 ? undefined : v }), PX, 150),
  ];
}

/**
 * Notifications: their shortest and longest time. Each new notification's own time (from its length, or what it
 * asks for) is kept between the two, so short ones aren't gone before they're read and long ones don't linger.
 */
function notificationsPane(): HTMLElement[] {
  const S = { suffix: ' s', decimals: 0 };
  const sliders = (): HTMLElement[] => [
    rowSlider('Shortest time', 1, 60, 1, () => notifyRange()[0], (v) => { const max = PREFS.notifyMax ?? NOTIFY_DEFAULTS.max; setPrefs({ notifyMin: v === NOTIFY_DEFAULTS.min ? undefined : v, ...(v > max ? { notifyMax: v } : {}) }); }, S, NOTIFY_DEFAULTS.min),
    rowSlider('Longest time', 1, 120, 1, () => notifyRange()[1], (v) => { const min = PREFS.notifyMin ?? NOTIFY_DEFAULTS.min; setPrefs({ notifyMax: v === NOTIFY_DEFAULTS.max ? undefined : v, ...(v < min ? { notifyMin: v } : {}) }); }, S, NOTIFY_DEFAULTS.max),
  ];
  const rows = h('div', { class: 'prefs-sec' }, ...sliders());
  const test = h('button', { class: 'btn small', title: 'Show a notification with the times set here' }, 'Try it');
  test.onclick = () => { const [lo, hi] = notifyRange(); notify(`A notification stays between ${lo} and ${hi} seconds. Rest the pointer on it to pause, pin it to keep it.`, 'info', { actions: [{ label: 'Got it', icon: 'check', run: () => {} }] }); };
  const all = h('button', { class: 'btn small', onclick: () => { setPrefs({ notifyMin: undefined, notifyMax: undefined }); rows.replaceChildren(...sliders()); } }, 'Reset all');
  return [h('h3', {}, 'Notifications'), h('p', { class: 'hint' }, 'How long a notification (exports, saves, messages) stays before it fades. Each one gets a time from its length, kept between these two.'), rows, h('div', { class: 'row end' }, test, all)];
}

/** Highlight colors: History's current step and the object Alt+wheel picks (each with a reset). */
export const HIGHLIGHT_DEFAULTS = { history: '#284a73', pick: '#4c8dff' };
function highlightPane(): HTMLElement[] {
  const row = (label: string, title: string, get: () => string | undefined, def: string, set: (v: string | undefined) => void) => {
    const ci = new ColorInput({ host: colorHost(label, () => ({ color: get() ?? def, alpha: 1 }), (c) => set(c.toLowerCase() === def ? undefined : c)), noOpacity: true });
    const reset = h('button', { class: 'btn small', title: 'Back to the default color', onclick: () => { set(undefined); ci.sync(); } }, 'Reset');
    return h('div', { class: 'prow', title }, h('label', {}, label), ci.el, reset);
  };
  return [h('h3', {}, 'Highlights'),
    row('History step', 'The current step in the History panel', () => PREFS.historyHighlight, HIGHLIGHT_DEFAULTS.history, (v) => setPrefs({ historyHighlight: v })),
    row('Alt+wheel pick', 'The outline an object flashes in when Alt+wheel selects it', () => PREFS.pickHighlight, HIGHLIGHT_DEFAULTS.pick, (v) => setPrefs({ pickHighlight: v }))];
}

/** Two colors side by side (a checkerboard's), each its own color box; `set(undefined)` goes back to the default. */
export function colorPairRow(label: string, title: string, get: () => [string, string] | undefined, def: () => [string, string], set: (v: [string, string] | undefined) => void): HTMLElement {
  const cur = () => get() ?? def();
  const put = (i: number, c: string) => { const v = [...cur()] as [string, string]; v[i] = c.toLowerCase(); const d = def(); set(v[0] === d[0].toLowerCase() && v[1] === d[1].toLowerCase() ? undefined : v); };
  const box = (i: number) => new ColorInput({ host: colorHost(`${label} ${i ? 'B' : 'A'}`, () => ({ color: cur()[i], alpha: 1 }), (c) => put(i, c)), noOpacity: true, cls: 'ci-pair' });
  const a = box(0), b = box(1);
  const reset = h('button', { class: 'btn small', title: 'Back to the default colors', onclick: () => { set(undefined); a.sync(true); b.sync(true); } }, 'Reset');
  return h('div', { class: 'prow pair-row', title }, h('label', {}, label), h('div', { class: 'ci-two' }, a.el, b.el), reset);
}

function checkerPane(): HTMLElement[] {
  const ck = () => PREFS.checker ?? {};
  const put = (k: 'page' | 'desk') => (v: [string, string] | undefined) => { const c = { ...ck() }; if (v) c[k] = v; else delete c[k]; setPrefs({ checker: c.page || c.desk ? c : undefined }); };
  return [h('h3', {}, 'Checkerboard'),
    colorPairRow('Page checks', 'The checks behind a transparent page (and in Layers thumbnails). A document can have its own in Document properties.', () => ck().page, () => CHECKS_LIGHT, put('page')),
    colorPairRow('Desk checks', 'The checks of the canvas desk when it is set to Checkerboard (status bar › desk), also used on the page then.', () => ck().desk, () => CHECKS_DARK, put('desk'))];
}

function layersPanelPane(): HTMLElement[] {
  // Only values that differ from the default are stored, so a later change of a default still reaches everyone.
  const set = (k: keyof LayersPanelPrefs) => (v: number) => { const p: Partial<LayersPanelPrefs> = { ...(PREFS.layersPanel ?? {}) }; if (v === LAYERS_PANEL_DEFAULT[k]) delete p[k]; else p[k] = v; setPrefs({ layersPanel: Object.keys(p).length ? p : undefined }); };
  const PX = { suffix: ' px' };
  const all = h('button', { class: 'btn small', onclick: () => { setPrefs({ layersPanel: undefined }); rows.replaceChildren(...sliders()); } }, 'Reset all');
  const sliders = () => [
    rowSlider('Thumbnail size', 14, 48, 1, () => layersPanelPrefs().thumb, set('thumb'), PX, LAYERS_PANEL_DEFAULT.thumb),
    rowSlider('Object row height', 18, 56, 1, () => layersPanelPrefs().objectRow, set('objectRow'), PX, LAYERS_PANEL_DEFAULT.objectRow),
    rowSlider('Layer row height', 18, 56, 1, () => layersPanelPrefs().layerRow, set('layerRow'), PX, LAYERS_PANEL_DEFAULT.layerRow),
    rowSlider('Tag bar width', 1, 16, 1, () => layersPanelPrefs().tagWidth, set('tagWidth'), PX, LAYERS_PANEL_DEFAULT.tagWidth),
  ];
  const rows = h('div', { class: 'prefs-sec' }, ...sliders());
  const th = h('input', { type: 'checkbox' }); th.checked = PREFS.layerThumbs !== false;
  th.onchange = () => setPrefs({ layerThumbs: th.checked ? undefined : false });
  const thumbs = h('label', { class: 'check', title: 'Each object row shows a small picture of the object, updated when an edit is finished. Off: a small icon of the object’s kind, and nothing to redraw while you work.' }, th, h('span', {}, 'Show object thumbnails'));
  return [h('h3', {}, 'Layers panel'), thumbs, rows, h('div', { class: 'row end' }, all)];
}

function swatchBarPane(): HTMLElement[] {
  const sliders = () => [
    rowSlider('Padding between swatches', 0, 8, 1, () => PREFS.swatchGap ?? SWATCH_DEFAULTS.gap, (v) => setPrefs({ swatchGap: v === SWATCH_DEFAULTS.gap ? undefined : v }), { suffix: ' px' }, SWATCH_DEFAULTS.gap),
    rowSlider('Pinned swatch size', 100, 200, 5, () => PREFS.swatchPinScale ?? SWATCH_DEFAULTS.pinScale, (v) => setPrefs({ swatchPinScale: v === SWATCH_DEFAULTS.pinScale ? undefined : v }), { suffix: '%' }, SWATCH_DEFAULTS.pinScale),
  ];
  const rows = h('div', { class: 'prefs-sec' }, ...sliders());
  const all = h('button', { class: 'btn small', onclick: () => { setPrefs({ swatchGap: undefined, swatchPinScale: undefined }); rows.replaceChildren(...sliders()); } }, 'Reset all');
  return [h('h3', {}, 'Swatch bar'), rows, h('div', { class: 'row end' }, all)];
}

function keyboardPane(keys: Keymap, onChange: () => void): HTMLElement[] {
  const scheme = h('select', {}, h('option', { value: 'inkscape' }, 'Inkscape (default)'), h('option', { value: 'illustrator' }, 'Adobe Illustrator'));
  scheme.value = PREFS.keyScheme;
  const search = h('input', { type: 'search', class: 'key-find', placeholder: 'Search commands or keys…' });
  search.onkeydown = (e) => e.stopPropagation();
  const list = h('div', { class: 'key-list' });
  const modList = h('div', { class: 'key-list mod-list' });
  const behavior = h('div', { class: 'prefs-sec' });

  // One row being recorded at a time; Esc (or clicking elsewhere) gives it up.
  let stop: (() => void) | null = null;
  const record = (btn: HTMLButtonElement, label: string, handlers: [string, (e: KeyboardEvent) => void][]) => {
    stop?.();
    const was = btn.textContent;
    btn.textContent = label; btn.classList.add('primary'); btn.dataset.recording = '1';
    const wrapped = handlers.map(([type, fn]) => {
      const on = (e: Event) => { e.preventDefault(); e.stopPropagation(); fn(e as KeyboardEvent); };
      window.addEventListener(type, on, true);
      return [type, on] as const;
    });
    // A click anywhere else gives it up (without redrawing, so that click still lands).
    const away = (e: Event) => { if (e.target !== btn) stop?.(); };
    window.addEventListener('pointerdown', away, true);
    stop = () => {
      stop = null; btn.textContent = was; btn.classList.remove('primary'); delete btn.dataset.recording;
      for (const [type, on] of wrapped) window.removeEventListener(type, on, true);
      window.removeEventListener('pointerdown', away, true);
    };
  };

  const shortcutRow = (id: string, label: string, ks: string[], set: ((combos: string[]) => void) | null) => {
    const cell = h('div', { class: 'key-cell' }, ...ks.map((k) => h('kbd', {}, displayKey(k))));
    if (!set) return h('div', { class: 'key-row', 'data-id': id }, h('span', {}, label), cell, h('span', { class: 'key-fixed', title: 'The system’s own key: it can’t be changed' }, 'Fixed'));
    const rec = h('button', { class: 'btn small', title: 'Press a new shortcut' }, ks.length ? 'Change' : 'Set') as HTMLButtonElement;
    rec.onclick = () => record(rec, 'Press keys…', [['keydown', (e) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      if (e.key !== 'Escape') { set(e.key === 'Backspace' && !e.ctrlKey ? [] : [comboOf(e)]); onChange(); }
      render();
    }]]);
    return h('div', { class: 'key-row', 'data-id': id }, h('span', {}, label), cell, rec);
  };

  // A modifier row records the keys held: it takes them when one is let go (so Ctrl+Alt can be pressed one by one).
  const modRow = (m: ModAction) => {
    const combo = modCombo(m.id);
    const cell = h('div', { class: 'key-cell' }, ...(combo ? [h('kbd', {}, combo)] : []), h('span', { class: 'key-gesture' }, `+ ${m.gesture}`));
    const rec = h('button', { class: 'btn small', title: 'Hold a new modifier key (or several), then let go' }, combo ? 'Change' : 'Set') as HTMLButtonElement;
    rec.onclick = () => {
      let got = '';
      const read = (e: KeyboardEvent) => MODS.filter((k) => ({ Ctrl: e.ctrlKey || e.metaKey, Alt: e.altKey, Shift: e.shiftKey })[k]).join('+');
      record(rec, 'Hold keys…', [
        ['keydown', (e) => {
          if (e.key === 'Escape') { render(); return; }
          if (e.key === 'Backspace' || e.key === 'Delete') { setModCombo(m.id, ''); onChange(); render(); return; }
          const now = read(e);
          if (now) { got = now; rec.textContent = `${got}…`; }
        }],
        ['keyup', () => { if (got) { setModCombo(m.id, got); onChange(); render(); } }],
      ]);
    };
    return h('div', { class: 'key-row', 'data-id': m.id }, h('span', {}, m.label), cell, rec);
  };

  const grouped = (rows: [string, HTMLElement][]) => {
    const groups = new Map<string, HTMLElement[]>();
    for (const [cat, row] of rows) { if (!groups.has(cat)) groups.set(cat, []); groups.get(cat)!.push(row); }
    return [...groups].flatMap(([cat, r]) => [h('h4', {}, cat), ...r]);
  };

  const pick = <T extends string>(label: string, title: string, opts: [T, string][], get: () => T, set: (v: T) => void) => {
    const el = h('select', { title }, ...opts.map(([v, l]) => h('option', { value: v }, l)));
    el.value = get();
    el.onchange = () => { set(el.value as T); onChange(); };
    return h('div', { class: 'prow', title }, h('label', {}, label), el);
  };

  const render = () => {
    stop?.();
    const q = search.value.trim().toLowerCase();
    const hit = (...text: string[]) => !q || text.some((t) => t.toLowerCase().includes(q));
    const rows: [string, HTMLElement][] = [];
    for (const a of keys.actions.values()) {
      const ks = keysFor(a.id);
      if (hit(a.label, a.cat, ...ks)) rows.push([a.cat, shortcutRow(a.id, a.label, ks, FIXED_KEYS[a.id] ? null : (c) => keys.setKeys(a.id, c))]);
    }
    for (const t of TOOL_KEYS) {
      const ks = toolKeysFor(t.id);
      if (hit(t.label, t.cat, ...ks)) rows.push([t.cat, shortcutRow(t.id, t.label, ks, (c) => keys.setToolKeys(t.id, c))]);
    }
    for (const [k, label] of FIXED_INPUTS) if (hit(label, k, 'Always the same')) rows.push(['Always the same', h('div', { class: 'key-row' }, h('span', {}, label), h('div', { class: 'key-cell' }, h('kbd', {}, k)), h('span', { class: 'key-fixed' }, 'Fixed'))]);
    list.replaceChildren(...grouped(rows));
    modList.replaceChildren(...grouped(MOD_ACTIONS.filter((m) => hit(m.label, m.cat, m.gesture, modCombo(m.id))).map((m) => [m.cat, modRow(m)])));
    behavior.replaceChildren(
      pick('Skew', 'What dragging a skew handle does (the skew key does the other)', [['side', 'Skew the dragged side (default)'], ['both', 'Skew both sides (around the middle)']], () => PREFS.skewMode ?? 'side', (v) => setPrefs({ skewMode: v })),
      pick('Wheel selecting', 'The modifier + wheel over the canvas: the next object up or down', [['layers', 'The row above / below in the Layers panel (default)'], ['pointer', 'Only objects under the pointer']], () => PREFS.altWheel ?? 'layers', (v) => setPrefs({ altWheel: v })),
    );
  };
  scheme.onchange = () => { setPrefs({ keyScheme: scheme.value as 'inkscape' | 'illustrator', keys: {} }); keys.reindex(); render(); onChange(); };
  const reset = h('button', {
    class: 'btn key-reset',
    onclick: () => {
      stop?.();
      askYesNo('Reset keyboard changes', 'Put every shortcut, modifier key and keyboard behavior back to its default? Your changes are lost.', 'Reset', () => {
        setPrefs({ keys: {}, modKeys: undefined, skewMode: undefined, altWheel: undefined, keyScheme: 'inkscape' });
        keys.reindex(); scheme.value = PREFS.keyScheme; search.value = ''; render(); onChange();
        notify('Keyboard settings reset to their defaults');
      });
    },
  }, 'Reset changes');
  search.oninput = render;
  render();
  return [
    h('h3', {}, 'Keyboard'),
    h('div', { class: 'prow' }, h('label', {}, 'Key scheme'), scheme, reset),
    behavior,
    h('p', { class: 'hint' }, 'Click Change and press the new keys. Backspace clears; Esc cancels.'),
    search,
    h('h4', { class: 'key-head' }, 'Shortcuts'),
    list,
    h('h4', { class: 'key-head' }, 'Modifier keys'),
    modList,
  ];
}

/** One kind of handle: size, paint, outline (and its thickness) and drop shadow. */
function lookRow(kind: LookKind, cv: () => NonNullable<typeof PREFS.canvas>, setCv: (p: Partial<NonNullable<typeof PREFS.canvas>>) => void): HTMLElement {
  const cur = () => ({ size: 1, mode: 'default' as LookMode, outline: false, outlineWidth: 1, shadow: false, ...(cv().looks?.[kind] ?? {}) });
  const put = (p: Partial<HandleLook>) => { setCv({ looks: { ...(cv().looks ?? {}), [kind]: { ...cur(), ...p } } }); };
  const mode = new Dropdown({ options: [['default', 'Default'], ['inverted', 'Inverted (colorful)'], ['bwInverted', 'Inverted (black & white)'], ['black', 'Black'], ['white', 'White']].map(([value, label]) => ({ value, label })), value: cur().mode, editable: false, cls: 'look-mode', title: 'Paint', onChange: (v) => put({ mode: v as LookMode }) });
  const outline = h('input', { type: 'checkbox', title: 'Outline' });
  outline.checked = cur().outline;
  const shadow = h('input', { type: 'checkbox', title: 'Drop shadow' });
  shadow.checked = cur().shadow;
  const width = new Slider({ label: 'Outline', min: 0.5, max: 3, step: 0.25, get: () => cur().outlineWidth, set: (v) => put({ outlineWidth: v }), suffix: ' px', decimals: 2, prop: null, compact: true, disabled: () => !cur().outline });
  outline.onchange = () => { put({ outline: outline.checked }); width.sync(); };
  shadow.onchange = () => put({ shadow: shadow.checked });
  const size = new Slider({ label: 'Size', min: 0.5, max: 2.5, step: 0.05, get: () => cur().size, set: (v) => put({ size: v }), scale: 100, suffix: '%', decimals: 0, prop: null, compact: true });
  return h('div', { class: 'look-row' },
    h('div', { class: 'look-name' }, LOOK_NAMES[kind]),
    h('div', { class: 'look-ctl' }, size.el, mode.el),
    h('div', { class: 'look-ctl' }, h('label', { class: 'check' }, outline, h('span', {}, 'Outline')), width.el, h('label', { class: 'check' }, shadow, h('span', {}, 'Drop shadow'))));
}

function editingPane(onChange: () => void): HTMLElement[] {
  const nudge = new NumberBox({ title: 'Nudge distance (arrow keys)', get: () => PREFS.nudge, set: (v) => { setPrefs({ nudge: Math.max(0.1, v || 2) }); onChange(); }, min: 0.1, step: 0.5, suffix: ' px', prop: null, live: false, width: 110, reset: 2 }).el;
  const limit = new NumberBox({ title: 'Scrolling limit: how far the view can scroll and zoom out from the page center (0 = no limit)', get: () => PREFS.canvasLimit ?? 30000, set: (v) => { setPrefs({ canvasLimit: Math.max(0, Math.round(v)) }); onChange(); }, min: 0, max: 1000000, step: 1000, suffix: ' px', prop: null, live: false, width: 130, reset: 30000 }).el;
  const pgOn = h('input', { type: 'checkbox' });
  pgOn.checked = PREFS.pixelGrid !== false;
  pgOn.onchange = () => { setPrefs({ pixelGrid: pgOn.checked }); onChange(); };
  const pgZoom = new NumberBox({ title: 'The pixel grid shows from this zoom', get: () => PREFS.pixelGridZoom ?? 4000, set: (v) => { setPrefs({ pixelGridZoom: Math.max(100, Math.round(v)) }); onChange(); }, min: 100, max: 100000, step: 100, suffix: ' %', prop: null, live: false, width: 100 }).el;
  const cv = () => ({ handleSize: 1, centerSize: 1, cue: 'box' as const, ...(PREFS.canvas ?? {}) });
  const setCv = (p: Partial<NonNullable<typeof PREFS.canvas>>) => { setPrefs({ canvas: { ...cv(), ...p } }); onChange(); };
  const cue = h('select', {}, h('option', { value: 'box' }, 'Dashed box'), h('option', { value: 'outline' }, 'Object outline'), h('option', { value: 'both' }, 'Both'));
  cue.value = cv().cue;
  cue.onchange = () => setCv({ cue: cue.value as 'box' | 'outline' | 'both' });
  return [
    h('h3', {}, 'Editing'),
    h('div', { class: 'prow' }, h('label', {}, 'Arrow keys move by'), nudge, h('span', { class: 'pv' }, 'px (Shift ×10, Alt: 1 screen pixel)')),
    (() => { const c = h('input', { type: 'checkbox' }); c.checked = !!PREFS.keepStrokeWidth; c.onchange = () => { setPrefs({ keepStrokeWidth: c.checked }); onChange(); }; return h('label', { class: 'check', title: 'On: new objects take the stroke width you last set, on a selected object or with nothing selected. Off (default): new objects get a 1 px stroke.' }, c, h('span', {}, 'Keep the stroke width when creating new objects')); })(),
    (() => {
      // Keep last used (the Fill & Stroke widget's lock): which properties it carries to new objects.
      const cur = () => PREFS.keepProps ?? [...KEEP_DEFAULT];
      const db = new DropButton({
        items: () => KEEP_PROPS.map((p) => ({ value: p.id, label: p.label })),
        value: () => null,
        checked: (v) => cur().includes(v),
        pick: (v) => { const c = cur(); setPrefs({ keepProps: c.includes(v) ? c.filter((x) => x !== v) : KEEP_PROPS.map((p) => p.id).filter((id) => id === v || c.includes(id)) }); onChange(); db.sync(); },
        label: () => { const n = cur().length; return n === 0 ? 'Nothing' : n <= 3 ? KEEP_PROPS.filter((p) => cur().includes(p.id)).map((p) => p.label).join(', ') : `${n} properties`; },
        title: 'What the Fill & Stroke widget’s Keep last used toggle carries to new objects',
        cls: 'pf-keep', minWidth: 260,
      });
      return h('div', { class: 'prow' }, h('label', {}, 'Keep last used'), db.el, h('span', { class: 'pv' }, 'kept for new objects while the toggle is on'));
    })(),
    h('div', { class: 'prow' }, h('label', {}, 'Scrolling limit'), limit, h('span', { class: 'pv' }, 'from the page center; also the farthest zoom out (0: none)')),
    h('div', { class: 'prow' }, h('label', {}, 'Pixel grid'), h('div', { class: 'row' }, h('label', { class: 'check' }, pgOn, h('span', {}, 'Show from')), pgZoom, h('span', { class: 'pv' }, 'zoom'))),
    h('div', { class: 'prow' }, h('label', {}, 'Canvas edges'), new Dropdown({ options: [{ value: 'smooth', label: 'Smooth (CPU anti-aliasing, default)' }, { value: 'fast', label: 'Fast (GPU, can look jagged)' }], value: PREFS.canvasEdges ?? 'smooth', editable: false, cls: 'pf-edges', title: 'How the art on the canvas is drawn', onChange: (v) => { setPrefs({ canvasEdges: v === 'smooth' ? undefined : 'fast' }); onChange(); } }).el),
    h('div', { class: 'hint pf-hint' }, 'Smooth: every edge is fully anti-aliased at any zoom. Fast: the graphics card draws the art, which can show stair-stepped edges (most of all zoomed out) on some systems. Fully applies the next time the app starts.'),
    h('div', { class: 'prow' }, h('label', {}, 'Duplicates go'), new Dropdown({ options: [{ value: 'top', label: 'To the top (above everything)' }, { value: 'above', label: 'Right above the selection' }], value: PREFS.duplicatePlace ?? 'top', editable: false, cls: 'pf-dup', title: 'Where Duplicate (Ctrl+D), Duplicate and Transform and dragging onto New Layer put the copies', onChange: (v) => { setPrefs({ duplicatePlace: v === 'top' ? undefined : v as 'above' }); duplicateSettings.place = v as 'top' | 'above'; onChange(); } }).el),
    h('div', { class: 'hint pf-hint' }, 'To the top: above everything in the same layer or group. Right above: each copy just above its original.'),
    h('h3', {}, 'Selection'),
    rowSlider('Grab sensitivity', 1, 30, 1, () => grabSensitivity(), (v) => { setPrefs({ grabSensitivity: v === PICK_DEFAULTS.grab ? undefined : v }); onChange(); }, { suffix: ' px' }, PICK_DEFAULTS.grab),
    h('div', { class: 'hint pf-hint' }, 'How close the pointer has to be to an object or a path to pick it.'),
    rowSlider('Double-click speed', 100, 500, 10, () => doubleClickMs(), (v) => { setPrefs({ doubleClickMs: v === PICK_DEFAULTS.doubleClick ? undefined : v }); onChange(); }, { suffix: ' ms' }, PICK_DEFAULTS.doubleClick),
    h('div', { class: 'hint pf-hint' }, 'The longest gap between two clicks that still counts as a double-click on the canvas (corner widgets open the Corners window).'),
    h('div', { class: 'prow' }, h('label', {}, 'Bounding box'), new Dropdown({ options: [{ value: 'visual', label: 'Visual (stroke included)' }, { value: 'geometric', label: 'Geometric (the path only)' }], value: PREFS.bbox ?? 'visual', editable: false, cls: 'pf-bbox', title: 'What the selection box goes round', onChange: (v) => { setPrefs({ bbox: v === 'visual' ? undefined : 'geometric' }); onChange(); } }).el),
    h('div', { class: 'hint pf-hint' }, 'Visual: the selection box and its handles go round what is painted, the stroke included. Geometric: round the path itself.'),
    h('div', { class: 'prow' }, h('label', {}, 'Selected objects show'), cue),
    rowSlider('Handle size', 0.6, 2.5, 0.1, () => cv().handleSize, (v) => setCv({ handleSize: v }), { scale: 100, suffix: '%' }),
    rowSlider('Rotation center size', 0.6, 2.5, 0.1, () => cv().centerSize, (v) => setCv({ centerSize: v }), { scale: 100, suffix: '%' }),
    h('h3', {}, 'Shape Builder'),
    (() => { const c = h('input', { type: 'checkbox' }); c.checked = !!PREFS.builder?.keepUntouched; c.onchange = () => { setPrefs({ builder: { ...(PREFS.builder ?? {}), keepUntouched: c.checked } }); onChange(); }; return h('label', { class: 'check', title: 'Off (default): when you apply, only the pieces you included (shown blue) become shapes and the pieces you never touched are left out. On: the untouched pieces are built too, each with its own look.' }, c, h('span', {}, 'Keep pieces I never touched when applying')); })(),
    h('div', { class: 'hint pf-hint' }, 'Off by default: only the blue pieces are built. A build that only removed pieces keeps the rest. Also a checkbox on the Shape Builder’s control bar.'),
    h('h3', {}, 'Handles & nodes'),
    (() => { const c = h('input', { type: 'checkbox' }); c.checked = PREFS.marqueeCorners !== false; c.onchange = () => { setPrefs({ marqueeCorners: c.checked }); onChange(); }; return h('label', { class: 'check', title: 'With the Node tool, dragging a box around nodes also picks their corner handles: drag any of those handles to round just those corners, without clicking each one.' }, c, h('span', {}, 'Box-selecting nodes picks their corner handles too')); })(),
    h('p', { class: 'hint' }, 'How each kind of handle is drawn on the canvas: its size, its paint, an outline and a shadow.'),
    ...(Object.keys(LOOK_NAMES) as LookKind[]).map((kind) => lookRow(kind, cv, setCv)),
  ];
}
