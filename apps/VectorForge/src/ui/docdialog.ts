// New Document and Document Setup (Illustrator's New Document window, without the AI and stock parts): category tabs
// along the top, big preset cards on a checkered board, and Preset Details on the right — name (save as a preset),
// width and height with their unit beside the number, orientation, bleed, background, and Advanced Options (color
// mode, raster resolution, preview mode, seamless texture). Document Setup is the same window with Apply.
import { NumberBox } from '@forge/controls/numbox';
import { openColorPopup } from './components/colorpopup';
import { colorHost } from './components/painthost';
import { fromUnit, toUnit, UNIT_LIST, type Unit } from '@forge/drawing/units';
import { askText, askYesNo, modal, type DocSpec } from './dialogs';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs } from './prefs';
import { Dropdown } from '@forge/controls/dropdown';
import { contextMenu } from './ctxmenu';
import { searchField } from './fields';
import { editedAgo, trashRecent, type RecentDoc } from '../io/recents';
import { native } from '@forge/desktop';

interface Preset { name: string; w: number; h: number; unit?: Unit; seamless?: boolean; template?: boolean; mine?: boolean }
type Cat = 'recent' | 'saved' | 'roblox' | 'mobile' | 'web' | 'print' | 'textures';
const CATS: [Cat, string][] = [['recent', 'Recent'], ['saved', 'Saved'], ['roblox', 'Roblox'], ['mobile', 'Mobile'], ['web', 'Web'], ['print', 'Print'], ['textures', 'Textures']];
const mm = (v: number) => fromUnit(v, 'mm'), inch = (v: number) => fromUnit(v, 'in');
const BUILTIN: Record<Exclude<Cat, 'recent' | 'saved'>, Preset[]> = {
  roblox: [
    { name: 'Icon', w: 512, h: 512 }, { name: 'Small icon', w: 128, h: 128 }, { name: 'Button', w: 400, h: 120 }, { name: 'Radial menu', w: 800, h: 800 },
    { name: 'HUD 1080p', w: 1920, h: 1080 }, { name: 'Game thumbnail', w: 1920, h: 1080 }, { name: 'Game icon', w: 1024, h: 1024 }, { name: 'Badge', w: 512, h: 512 },
  ],
  mobile: [
    { name: 'Phone', w: 390, h: 844 }, { name: 'Phone large', w: 430, h: 932 }, { name: 'Android', w: 360, h: 800 }, { name: 'Tablet', w: 820, h: 1180 },
    { name: 'iPad Pro', w: 1024, h: 1366 }, { name: 'Phone (landscape)', w: 1334, h: 750 },
  ],
  web: [
    { name: 'Common', w: 1366, h: 768 }, { name: 'Web large', w: 1920, h: 1080 }, { name: 'Web', w: 1280, h: 1024 }, { name: 'Minimum', w: 1024, h: 768 },
    { name: 'Banner', w: 1200, h: 300 }, { name: 'Social post', w: 1080, h: 1080 }, { name: 'Favicon', w: 64, h: 64 },
  ],
  print: [
    { name: 'A4', w: mm(210), h: mm(297), unit: 'mm' }, { name: 'A5', w: mm(148), h: mm(210), unit: 'mm' }, { name: 'A3', w: mm(297), h: mm(420), unit: 'mm' },
    { name: 'Letter', w: inch(8.5), h: inch(11), unit: 'in' }, { name: 'Legal', w: inch(8.5), h: inch(14), unit: 'in' }, { name: 'Business card', w: mm(85), h: mm(55), unit: 'mm' },
  ],
  // Inkscape's seamless pattern: square tiles shown repeated around the page.
  textures: [64, 128, 256, 512, 1024, 2048].map((n) => ({ name: `Seamless ${n}`, w: n, h: n, seamless: true })).concat([{ name: 'Seamless strip', w: 512, h: 128, seamless: true }]),
};

export interface ExtraPart { title: string; make: () => HTMLElement }
export interface DocSpecX extends DocSpec {
  bleed?: { top: number; right: number; bottom: number; left: number };
  colorMode?: 'rgb' | 'cmyk';
  ppi?: number;
  seamless?: boolean;
  preview?: 'default' | 'pixel' | 'outline';
}

/** What the full-page variant (the Home tab) adds: recent files with thumbnails, saved projects, opening files. */
export interface FilesHooks {
  recent: () => RecentDoc[];
  openRecent: (r: RecentDoc) => void;
  /** The view lives in the Home page (it stays put when a document opens, no window to close). */
  inPage?: boolean;
  /** Is this recent document open in a tab right now (maybe behind others)? */
  isOpen?: (r: RecentDoc) => boolean;
  removeRecent: (r: RecentDoc) => void;
  projects: () => Promise<{ name: string; modified: number; size: number }[]>;
  openProject: (name: string) => void;
  openFile: () => void;
}

/**
 * The New Document view (Illustrator's): category tabs, preset cards, and Preset Details on the right. One component
 * in two sizes: `page` fills the Home tab (its Recent tab shows recent files with thumbnails, plus saved projects and
 * a search), `dialog` is the compact window for Ctrl+N / + / Document Setup.
 */
/** The app's recent files / projects, for the Recent tab of every New Document view (set once by the app). */
let appFiles: FilesHooks | undefined;
export function provideFiles(f: FilesHooks) { appFiles = f; }

export function newDocView(mode: 'new' | 'setup', spec: DocSpecX, o: { variant: 'page' | 'dialog'; inPage?: boolean; done: (s: DocSpecX) => void; close?: () => void; files?: FilesHooks; extra?: ExtraPart }) {
  if (!o.files && mode === 'new') o = { ...o, files: appFiles };
  const page = o.variant === 'page' && !!o.files;
  const recentFiles = () => (mode === 'new' && !page ? o.files?.recent() ?? [] : []);
  const st: DocSpecX = { bleed: { top: 0, right: 0, bottom: 0, left: 0 }, colorMode: 'rgb', ppi: 96, seamless: false, preview: 'default', ...spec, unit: spec.unit ?? 'px' };
  let unit: Unit = st.unit!;
  let useTemplate = mode === 'new' && !!PREFS.template && spec.template !== false;
  type Tab = Cat | 'files' | 'projects';
  const tabsOf: [Tab, string][] = page ? [['files', 'Recent'], ['projects', 'Projects'], ...CATS.filter(([k]) => k !== 'recent').map(([k, l]) => [k, l] as [Tab, string])] : CATS;
  let cat: Tab = page ? 'files' : mode === 'new' && (PREFS.recentDocs?.length || PREFS.template || recentFiles().length) ? 'recent' : 'roblox';
  let pickedKey = useTemplate ? 'template' : '';
  let linked = true;
  let adv = PREFS.docAdvanced ?? false;
  let query = '';

  const recentSizes = (): Preset[] => [
    ...(mode === 'new' && PREFS.template ? [templatePreset()] : []),
    ...(PREFS.recentDocs ?? []).map((r) => ({ name: r.name, w: r.w, h: r.h, unit: r.unit as Unit, seamless: r.seamless })),
  ];
  const saved = (): Preset[] => (PREFS.docPresets ?? []).map((p) => ({ name: p.name, w: p.w, h: p.h, unit: p.unit, seamless: p.seamless, mine: true }));
  const presets = (): Preset[] => (cat === 'recent' ? recentSizes() : cat === 'saved' ? saved() : BUILTIN[cat as Exclude<Cat, 'recent' | 'saved'>] ?? []);

  const tabs = h('div', { class: 'ndx-tabs' });
  const grid = h('div', { class: 'ndx-grid' });
  const side = h('div', { class: 'ndx-side' });
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const fmt = (p: Preset) => { const u = p.unit ?? 'px'; return `${r3(toUnit(p.w, u))} × ${r3(toUnit(p.h, u))} ${u}`; };
  const big = page ? 1.25 : 0.82;

  /** A page-shaped icon in proportion, big enough to read (Illustrator's preset art). */
  const art = (p: Preset) => {
    const k = Math.min(110 * big / p.w, 74 * big / p.h), w = Math.max(14, p.w * k), hh = Math.max(14, p.h * k);
    if (p.template) return h('span', { class: 'ndx-art' }, h('span', { class: 'ndx-page tpl', style: { width: `${74 * big}px`, height: `${74 * big}px` } }, svgIcon(ICONS.docSetup, 30)));
    return h('span', { class: 'ndx-art' }, h('span', { class: `ndx-page${p.seamless ? ' seam' : ''}`, style: { width: `${w}px`, height: `${hh}px` } }, h('i', {})));
  };

  const paintTabs = () => tabs.replaceChildren(...tabsOf.map(([k, l]) => h('button', { class: `ndx-tab${cat === k ? ' on' : ''}`, onclick: () => { cat = k; paintTabs(); paintGrid(); } },
    k === 'recent' || k === 'files' ? svgIcon(ICONS.undo, 13) : null, l)));

  const pick = (p: Preset, key: string) => {
    pickedKey = key;
    useTemplate = !!p.template;
    if (p.unit) unit = p.unit;
    st.width = p.w; st.height = p.h; st.seamless = !!p.seamless;
    paintGrid(); paintSide();
  };

  /** Recent documents as thumbnail cards; one that's open in a tab (maybe behind the others) says so, and clicking
   * it brings that tab to the front (blinking) instead of opening a second copy. */
  const fileCards = (list: RecentDoc[]) => h('div', { class: 'ndx-cards files' }, ...list.map((r) => {
    const open = !!o.files!.isOpen?.(r);
    const go = () => { if (o.variant === 'dialog' && o.close && mode === 'new' && !o.files!.inPage) o.close(); o.files!.openRecent(r); };
    const card = h('button', { class: `ndx-card file${open ? ' is-open' : ''}`, title: `${r.path ? `${r.name}\n${r.path}` : r.name}${open ? '\nAlready open: click to go to its tab' : ''}` },
      h('span', { class: 'ndx-art thumb' }, r.thumb ? h('img', { src: r.thumb, alt: '', draggable: 'false' }) : h('span', { class: 'ndx-page' }), open ? h('i', { class: 'ndx-open' }, 'Open') : null),
      h('b', {}, r.name), h('small', {}, editedAgo(r.edited)));
    card.onclick = go;
    card.oncontextmenu = (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ head: r.name }, { label: open ? 'Go to its tab' : 'Open', icon: 'folder', run: go }, ...(r.path ? [{ label: r.path, disabled: true }] : []), null, { label: 'Remove from recent files', icon: 'close', run: () => { o.files!.removeRecent(r); setTimeout(() => void paintGrid(), 50); } }, ...(r.path && native() ? [{ label: 'Move the file to the Recycle Bin…', icon: 'trash', run: () => askYesNo('Recycle Bin', `Move “${r.path}” to the Recycle Bin? It also leaves this list.`, 'Move to Recycle Bin', () => void trashRecent(r).then(() => void paintGrid())) }] : [])]); };
    return card;
  }));

  const header = (label: string, n: number, extra?: HTMLElement | null) => h('div', { class: 'ndx-head' }, h('span', {}, `${label} (${n})`), extra ?? null);
  const match = (name: string) => !query || name.toLowerCase().includes(query);

  const paintGrid = async () => {
    if (cat === 'files' && o.files) {
      const list = o.files.recent().filter((r) => match(r.name));
      grid.replaceChildren(header('YOUR RECENT FILES', list.length), list.length ? fileCards(list) : h('p', { class: 'hint ndx-empty' }, query ? 'No file matches.' : 'Files you open or make show up here. Pick a size from the tabs to start one.'));
      return;
    }
    if (cat === 'projects' && o.files) {
      grid.replaceChildren(header('PROJECTS', 0), h('p', { class: 'hint ndx-empty' }, 'Loading…'));
      const list = (await o.files.projects().catch(() => [])).filter((p) => match(p.name));
      if (cat !== 'projects') return;
      grid.replaceChildren(header('PROJECTS', list.length), list.length ? h('div', { class: 'ndx-cards' }, ...list.map((p) => {
        const card = h('button', { class: 'ndx-card', title: p.name }, h('span', { class: 'ndx-art' }, h('span', { class: 'ndx-proj' }, svgIcon(ICONS.docSetup, 30))), h('b', {}, p.name), h('small', {}, `${editedAgo(p.modified)} · ${(p.size / 1024).toFixed(0)} KB`));
        card.onclick = () => o.files!.openProject(p.name);
        return card;
      })) : h('p', { class: 'hint ndx-empty' }, 'Projects saved in the app (Ctrl+S) show up here.'));
      return;
    }
    const ps = presets().filter((p) => match(p.name));
    const files = cat === 'recent' ? recentFiles().filter((r) => match(r.name)).slice(0, 12) : [];
    grid.replaceChildren(...(files.length ? [header('RECENT FILES', files.length), fileCards(files)] : []), header(cat === 'recent' && files.length ? 'RECENT SIZES' : `${tabsOf.find((c) => c[0] === cat)?.[1].toUpperCase() ?? ''}`, ps.length, cat === 'saved' ? h('span', { class: 'hint' }, 'Save one with the icon beside the name') : null),
      ps.length ? h('div', { class: 'ndx-cards' }, ...ps.map((p, i) => {
        const key = p.template ? 'template' : `${cat}:${i}`;
        const card = h('button', { class: `ndx-card${pickedKey === key ? ' on' : ''}`, title: p.template ? 'File › Template › Save as Default Template' : fmt(p) },
          art(p), h('b', {}, p.template ? 'Default template' : p.name), h('small', {}, fmt(p)));
        card.onclick = () => pick(p, key);
        card.ondblclick = () => { pick(p, key); ok(); };
        if (p.mine) {
          // Saved presets: a ⋯ More menu (also on right-click) with Open, Edit and Delete (which asks first).
          const menu = (x: number, y: number) => contextMenu(x, y, [{ head: p.name },
            { label: 'Open', icon: 'newDoc', run: () => { pick(p, key); ok(); } },
            { label: 'Edit…', icon: 'edit', run: () => editPreset(p, () => { void paintGrid(); }) },
            null,
            { label: 'Delete…', icon: 'trash', run: () => askYesNo('Delete preset', `Delete the saved preset “${p.name}”?`, 'Delete', () => { setPrefs({ docPresets: (PREFS.docPresets ?? []).filter((x) => x.name !== p.name) }); void paintGrid(); }) }]);
          const more = h('span', { class: 'ndx-more', title: 'More', role: 'button' }, svgIcon(ICONS.more, 12));
          more.onclick = (e) => { e.stopPropagation(); const r = more.getBoundingClientRect(); menu(r.left, r.bottom + 2); };
          card.oncontextmenu = (e) => { e.preventDefault(); menu(e.clientX, e.clientY); };
          card.append(more);
        }
        return card;
      })) : h('p', { class: 'hint ndx-empty' }, cat === 'saved' ? 'No saved presets yet.' : 'Nothing here yet: documents you make show up here.'));
  };

  /** A number with its unit written beside it, inside the box. */
  const numBox = (get: () => number, set: (v: number) => void, u: () => string, o2: { min?: number; title?: string } = {}) =>
    new NumberBox({ get: () => r3(get()), set: (v, f) => { set(Math.max(o2.min ?? -Infinity, v)); if (f) paintSide(); }, min: o2.min, suffix: ` ${u()}`, title: o2.title, cls: 'ndx-num', live: false, decimals: 3, prop: null }).el;
  const sel = <T extends string>(opts: [T, string][], get: () => T, set: (v: T) => void) =>
    new Dropdown({ options: opts.map(([value, label]) => ({ value, label })), value: get(), editable: false, cls: 'ndx-dd', onChange: (v) => { set(v as T); paintSide(); } }).el;
  const lab = (t: string) => h('div', { class: 'ndx-lab' }, t);

  let extraOpen = false;
  const paintSide = () => {
    const name = h('input', { type: 'text', value: st.name, class: 'ndx-name', spellcheck: 'false' });
    name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); };
    name.oninput = () => { st.name = name.value; };
    const savePreset = h('button', { class: 'icon-btn', title: 'Save these settings as a preset (Saved tab)' }, svgIcon(ICONS.download, 16));
    savePreset.onclick = () => askText('Save preset', 'Preset name', `${r3(toUnit(st.width, unit))} × ${r3(toUnit(st.height, unit))} ${unit}`, (n) => {
      setPrefs({ docPresets: [...(PREFS.docPresets ?? []).filter((x) => x.name !== n), { name: n, w: st.width, h: st.height, unit, seamless: st.seamless }] });
      cat = 'saved'; paintTabs(); void paintGrid();
    });
    const land = st.width >= st.height;
    const swap = () => { const t = st.width; st.width = st.height; st.height = t; pickedKey = ''; void paintGrid(); paintSide(); };
    const orient = h('div', { class: 'ndx-orient' },
      h('button', { class: `ndx-or${!land ? ' on' : ''}`, title: 'Portrait', onclick: () => { if (land && st.width !== st.height) swap(); } }, h('i', { class: 'p' })),
      h('button', { class: `ndx-or${land && st.width !== st.height ? ' on' : ''}`, title: 'Landscape', onclick: () => { if (!land) swap(); } }, h('i', { class: 'l' })));
    const unitSel = sel(UNIT_LIST.map((u) => [u, ({ px: 'Pixels', mm: 'Millimeters', cm: 'Centimeters', in: 'Inches', pt: 'Points', pc: 'Picas' } as Record<string, string>)[u] ?? u] as [Unit, string]), () => unit, (v) => { unit = v; });
    const b = st.bleed!;
    const bleedBox = (k: keyof typeof b, l: string) => h('div', { class: 'ndx-f' }, h('span', { class: 'ndx-sub' }, l), numBox(() => toUnit(b[k], unit), (v) => {
      const px = fromUnit(Math.max(0, v), unit);
      if (linked) { b.top = b.right = b.bottom = b.left = px; } else b[k] = px;
    }, () => unit));
    const link = h('button', { class: `icon-btn ndx-link${linked ? ' active' : ''}`, title: 'Same bleed on all sides', onclick: () => { linked = !linked; paintSide(); } }, svgIcon(ICONS[linked ? 'link' : 'unlink'], 14));
    const bgMode: 'none' | 'white' | 'color' = st.background.alpha <= 0 ? 'none' : st.background.color.toLowerCase() === '#ffffff' ? 'white' : 'color';
    const swatch: HTMLButtonElement = h('button', { class: 'ndx-sw', title: 'Background color', onclick: () => openColorPopup(swatch, colorHost('Background', () => st.background, (color, alpha, f) => { st.background = { color, alpha: alpha || 1 }; if (f) paintSide(); else (swatch.firstElementChild as HTMLElement).style.background = color; })) }, h('i', { style: { background: st.background.alpha > 0 ? st.background.color : '' } }));
    const advHead = h('button', { class: `ndx-adv${adv ? ' open' : ''}`, onclick: () => { adv = !adv; setPrefs({ docAdvanced: adv }); paintSide(); } }, svgIcon(ICONS.caret, 9), 'Advanced Options');
    const details = h('div', { class: 'ndx-details' },
      h('div', { class: 'ndx-h' }, 'PRESET DETAILS'),
      h('div', { class: 'ndx-namerow' }, name, savePreset),
      lab('Width'), h('div', { class: 'ndx-two' }, numBox(() => toUnit(st.width, unit), (v) => { st.width = Math.max(1, fromUnit(v, unit)); pickedKey = ''; }, () => unit, { min: 0.001 }), unitSel),
      h('div', { class: 'ndx-two' }, lab('Height'), lab('Orientation')),
      h('div', { class: 'ndx-two' }, numBox(() => toUnit(st.height, unit), (v) => { st.height = Math.max(1, fromUnit(v, unit)); pickedKey = ''; }, () => unit, { min: 0.001 }), orient),
      lab('Bleed'),
      h('div', { class: 'ndx-bleed' }, bleedBox('top', 'Top'), bleedBox('bottom', 'Bottom'), link, bleedBox('left', 'Left'), bleedBox('right', 'Right')),
      lab('Background Contents'),
      h('div', { class: 'ndx-bgrow' }, sel([['none', 'Transparent'], ['white', 'White'], ['color', 'Color']], () => bgMode, (v) => {
        st.background = v === 'none' ? { color: st.background.color, alpha: 0 } : v === 'white' ? { color: '#ffffff', alpha: 1 } : { color: st.background.color.toLowerCase() === '#ffffff' ? '#808080' : st.background.color, alpha: 1 };
      }), swatch),
      advHead,
      ...(adv ? [
        lab('Color Mode'), sel([['rgb', 'RGB Color'], ['cmyk', 'CMYK Color']], () => st.colorMode!, (v) => { st.colorMode = v; }),
        lab('Raster Effects'), sel([['96', 'Screen (96 ppi)'], ['150', 'Medium (150 ppi)'], ['300', 'High (300 ppi)']], () => String(st.ppi) as '96', (v) => { st.ppi = +v; }),
        lab('Preview Mode'), sel([['default', 'Default'], ['pixel', 'Pixel'], ['outline', 'Outline']], () => st.preview!, (v) => { st.preview = v; }),
        h('label', { class: 'check ndx-seam', title: 'Seamless pattern: the page is shown tiled around itself' }, (() => { const c = h('input', { type: 'checkbox' }); c.checked = !!st.seamless; c.onchange = () => { st.seamless = c.checked; }; return c; })(), h('span', {}, 'Seamless texture (show the page tiled)')),
      ] : []));
    if (o.extra) {
      const head = h('button', { class: `ndx-adv${extraOpen ? ' open' : ''}`, onclick: () => { extraOpen = !extraOpen; paintSide(); } }, svgIcon(ICONS.caret, 9), o.extra.title);
      details.append(head, ...(extraOpen ? [o.extra.make()] : []));
    }
    // The buttons stay put at the bottom; only the details scroll when they don't fit.
    const btns = h('div', { class: 'ndx-btns' }, h('button', { class: 'btn primary', onclick: ok }, mode === 'new' ? 'Create' : 'Apply'),
      page ? h('button', { class: 'btn', onclick: () => o.files!.openFile() }, 'Open…') : o.inPage ? null : h('button', { class: 'btn', onclick: () => o.close?.() }, 'Close'));
    side.replaceChildren(details, btns);
  };

  const ok = () => {
    const out: DocSpecX = { ...st, name: st.name.trim() || 'Untitled', unit, template: useTemplate, width: Math.round(st.width * 100) / 100, height: Math.round(st.height * 100) / 100 };
    if (mode === 'new' && !out.template) setPrefs({ recentDocs: [{ name: `${r3(toUnit(out.width, unit))} × ${r3(toUnit(out.height, unit))}`, w: out.width, h: out.height, unit, seamless: out.seamless }, ...(PREFS.recentDocs ?? []).filter((r) => !(r.w === out.width && r.h === out.height && r.unit === unit))].slice(0, 10) });
    o.close?.();
    o.done(out);
  };

  paintTabs(); void paintGrid(); paintSide();
  const main = h('div', { class: 'ndx-main' }, tabs, grid);
  if (page) {
    const find = searchField('Search recent files and presets', (q) => { query = q.trim().toLowerCase(); void paintGrid(); }, 'ndx-find');
    main.append(h('div', { class: 'ndx-foot' }, svgIcon(ICONS.search, 15), find, h('button', { class: 'btn ndx-open', onclick: () => o.files!.openFile() }, svgIcon(ICONS.folder, 14), 'Open file…')));
  }
  const el = h('div', { class: `ndx ${o.variant}` }, main, side);
  return { el, refresh: () => { void paintGrid(); }, setName: (n: string) => { st.name = n; paintSide(); } };
}

/** `extra`: a part that folds open under the details and changes the document right away (its grid and checkerboard). */
export function documentDialog(mode: 'new' | 'setup', spec: DocSpecX, done: (s: DocSpecX) => void, extra?: ExtraPart) {
  let close: () => void = () => {};
  const v = newDocView(mode, spec, { variant: 'dialog', done, close: () => close(), extra });
  close = modal(mode === 'new' ? 'New Document' : 'Document Setup', v.el, { wide: true, dock: false });
}

/** Edit a saved preset: its name, size (in its own unit) and seamless flag. */
function editPreset(p: Preset, done: () => void) {
  const u: Unit = p.unit ?? 'px';
  const st = { name: p.name, w: toUnit(p.w, u), h: toUnit(p.h, u), unit: u, seamless: !!p.seamless };
  const name = h('input', { type: 'text', value: st.name });
  name.onkeydown = (e) => e.stopPropagation();
  const num = (get: () => number, set: (v: number) => void, label: string) => new NumberBox({ label, get, set: (v) => set(Math.max(0.001, v)), min: 0.001, decimals: 3, prop: null, cls: 'ndx-num' }).el;
  const unitSel = new Dropdown({ options: UNIT_LIST.map((x) => ({ value: x, label: x })), value: st.unit, editable: false, onChange: (v) => { st.unit = v as Unit; } }).el;
  const seam = h('input', { type: 'checkbox' }); seam.checked = st.seamless;
  const save = () => {
    const n = name.value.trim() || p.name;
    const list = PREFS.docPresets ?? [];
    if (n !== p.name && list.some((x) => x.name === n)) { name.focus(); name.select(); return; }
    setPrefs({ docPresets: list.map((x) => (x.name === p.name ? { name: n, w: fromUnit(st.w, st.unit), h: fromUnit(st.h, st.unit), unit: st.unit, seamless: seam.checked || undefined } : x)) });
    close(); done();
  };
  const close = modal('Edit preset', h('div', { class: 'form' },
    h('div', { class: 'prow' }, h('label', {}, 'Name'), name),
    h('div', { class: 'row' }, num(() => st.w, (v) => { st.w = v; }, 'W'), num(() => st.h, (v) => { st.h = v; }, 'H'), unitSel),
    h('label', { class: 'check' }, seam, h('span', {}, 'Seamless texture')),
    h('div', { class: 'row end ask-btns' }, h('button', { class: 'btn pill', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary pill', onclick: save }, 'Save'))), { dock: false });
}

function templatePreset(): Preset {
  let w = 512, hh = 512;
  try { const d = JSON.parse(PREFS.template!) as { width: number; height: number }; w = d.width; hh = d.height; } catch { /* old */ }
  return { name: 'Default template', w, h: hh, template: true };
}
