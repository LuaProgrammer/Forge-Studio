// File › Export… (Shift+Ctrl+E), laid out like Inkscape 1.4's Export dialog.
//  Single File: area (Document / Page / Selection / Custom, coordinates in any unit), image size (px or DPI, linked),
//    Export Selected Only, background, a live preview, then the file name with its folder button, format and its
//    settings (PNG edge bleed, JPG / WebP quality), Export.
//  Batch Export: Selection or Layers as a grid of thumbnails you tick; one or more export rows (suffix, format,
//    settings, DPI), Add Export, a prefix, the directory, overwrite or not. One file per item and row.
// Everything updates as you change it; settings are remembered, and your own presets sit in the header.
import { NumberBox } from './components/numbox';
import { ColorInput } from './components/colorinput';
import { colorHost } from './components/painthost';
import type { Editor } from '../core/editor';
import type { Rect } from '../core/math/matrix';
import { selectionBounds } from '../core/geometry/compute';
import { topLevelSelection } from '../core/commands';
import { fromUnit, toUnit, UNIT_LIST, type Unit } from '../core/units';
import { safeName } from '../io/download';
import { RASTER_MAX_PIXELS, RASTER_MAX_SIDE, rasterLimit } from '../io/rasterlimits';
import { baseName, canPickFolders, defaultFolder, dirName, fileExists, joinPath, pickFolder, pickSavePath, writeFilePath, writeInto, type Folder } from '../io/files';
import { native } from './titlebar';
import { allArtboards, artboardById, artboardOf } from '../core/artboards';
import { askText, askYesNo, modal } from './dialogs';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { busy } from './busy';
import { notifySaved } from './notify';
import { PREFS, setPrefs } from './prefs';
import { contextMenu, type CtxItem } from './ctxmenu';

export type ExportFormat = 'png' | 'jpg' | 'webp' | 'svg' | 'plainsvg' | 'pdf' | 'svgz' | 'bmp' | 'tiff' | 'ico';
export interface ExportRow { suffix: string; format: ExportFormat; dpi: number }
export interface ExportSettings {
  rows: ExportRow[];
  bg: string; bgAlpha: number;
  bleed: boolean; quality: number;
  unit: Unit;
  overwrite: boolean;
  prefix: string;
  selectedOnly: boolean;
  /** Empty room around the picture (document px), X and Y; linked = one value for both (the lock between them). */
  padX: number; padY: number; padLinked: boolean;
  /** Draw the area being exported on the canvas while the window is open (Inkscape's). */
  showArea: boolean;
  /** Older saved settings (single row). */
  format?: ExportFormat; dpi?: number; scales?: number[];
}
const FORMATS: [ExportFormat, string][] = [['png', 'PNG (*.png)'], ['jpg', 'JPG (*.jpg)'], ['webp', 'WebP (*.webp)'], ['bmp', 'BMP (*.bmp)'], ['tiff', 'TIFF (*.tif)'], ['ico', 'Windows icon (*.ico)'], ['pdf', 'PDF (*.pdf)'], ['svg', 'Inkscape SVG (*.svg)'], ['plainsvg', 'Plain SVG (*.svg)'], ['svgz', 'Compressed SVG (*.svgz)']];
const EXT: Record<ExportFormat, string> = { png: 'png', jpg: 'jpg', webp: 'webp', svg: 'svg', plainsvg: 'svg', pdf: 'pdf', svgz: 'svgz', bmp: 'bmp', tiff: 'tif', ico: 'ico' };
const MIME: Record<ExportFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', plainsvg: 'image/svg+xml', pdf: 'application/pdf', svgz: 'image/svg+xml', bmp: 'image/bmp', tiff: 'image/tiff', ico: 'image/x-icon' };
/** Formats made of pixels (they have an image size and DPI). */
const raster = (f: ExportFormat) => f === 'png' || f === 'jpg' || f === 'webp' || f === 'bmp' || f === 'tiff' || f === 'ico';
const DEF: ExportSettings = { rows: [{ suffix: '', format: 'png', dpi: 96 }], bg: '#ffffff', bgAlpha: 0, bleed: true, quality: 92, unit: 'px', overwrite: true, prefix: '', selectedOnly: false, padX: 0, padY: 0, padLinked: true, showArea: false };
const BUILTIN: { name: string; rows: ExportRow[]; bleed?: boolean; bgAlpha?: number }[] = [
  { name: 'Roblox (PNG, edge bleed)', rows: [{ suffix: '', format: 'png', dpi: 96 }], bleed: true },
  { name: 'Roblox UI 1× 2× 3×', rows: [{ suffix: '', format: 'png', dpi: 96 }, { suffix: '@2x', format: 'png', dpi: 192 }, { suffix: '@3x', format: 'png', dpi: 288 }], bleed: true },
  { name: 'Web 1× 2×', rows: [{ suffix: '', format: 'png', dpi: 96 }, { suffix: '@2x', format: 'png', dpi: 192 }], bleed: false },
  { name: 'Photo (JPG, white)', rows: [{ suffix: '', format: 'jpg', dpi: 96 }], bgAlpha: 1, bleed: false },
  { name: 'Print (PNG 300 dpi)', rows: [{ suffix: '', format: 'png', dpi: 300 }], bleed: false },
  { name: 'SVG', rows: [{ suffix: '', format: 'plainsvg', dpi: 96 }] },
];

type Area = 'document' | 'page' | 'artboard' | 'selection' | 'custom';
let lastTab: 'single' | 'batch' = 'single';
let lastDir: Folder | null = null;
const LAST_SINGLE = new Map<string, string>();
/** Names made unique in one batch (`Rectangle`, `Rectangle 2`…), so items with the same name don't overwrite each other. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => { const k = n.toLowerCase(), c = (seen.get(k) ?? 0) + 1; seen.set(k, c); return c === 1 ? n : `${n} ${c}`; });
}

export function exportDialog(ed: Editor) {
  const s = ed.store, doc = s.doc;
  const saved = PREFS.exportLast as Partial<ExportSettings> | undefined;
  const st: ExportSettings = { ...DEF, unit: (doc.unit as Unit) ?? 'px', bg: doc.background.color, bgAlpha: doc.background.alpha, ...(saved ?? {}) };
  if (!st.rows?.length) st.rows = [{ suffix: '', format: saved?.format ?? 'png', dpi: saved?.dpi ?? 96 }];
  // The area outline used to be on by default: settings saved back then start with it off (tick it to see it).
  if (!(saved as { areaV2?: boolean } | undefined)?.areaV2) st.showArea = false;
  (st as { areaV2?: boolean }).areaV2 = true;
  // The document's raster resolution (New Document › Raster Effects) is the starting DPI.
  if (doc.ppi && !saved) st.rows[0].dpi = doc.ppi;
  // The selection follows the canvas while the window is open (Inkscape's).
  let sel = topLevelSelection(s);
  let tab = lastTab;
  let area: Area = sel.length ? 'selection' : 'page';
  let custom: Rect = { ...(selectionBounds(s, sel) ?? { x: 0, y: 0, w: doc.width, h: doc.height }) };
  let batchOf: 'selection' | 'layers' | 'artboards' = sel.length ? 'selection' : (doc.artboards?.length ? 'artboards' : 'layers');
  // The artboard for Area › Artboard: the one most of the view is on.
  let abId = artboardOf(doc, ed.viewport.visibleWorld()).id;
  const ticked = new Set<string>();
  let preview = true;
  let dir: Folder | null = lastDir;
  // Single file: the full path (exe) or the name (browser); remembered per document while the app runs.
  let single = LAST_SINGLE.get(doc.uid ?? doc.name) ?? '';
  let job: { done: number; total: number; name: string; cancel: boolean } | null = null;
  const remember = () => setPrefs({ exportLast: { ...st } as never });

  const drawingBounds = () => selectionBounds(s, s.doc.root.flatMap((id) => (s.get(id)?.type === 'layer' ? (s.get(id) as { children: string[] }).children : [id]))) ?? { x: 0, y: 0, w: doc.width, h: doc.height };
  const abRect = (): Rect => { const a = artboardById(doc, abId) ?? allArtboards(doc)[0]; return { x: a.x, y: a.y, w: a.w, h: a.h }; };
  const areaRect = (): Rect | null => area === 'page' ? { x: 0, y: 0, w: doc.width, h: doc.height } : area === 'artboard' ? abRect() : area === 'document' ? drawingBounds() : area === 'selection' ? selectionBounds(s, sel) : custom;
  const row0 = () => st.rows[0];

  const body = h('div', { class: 'xp2' });
  const thumbCache = new Map<string, string>();
  const keyOf = (ids: string[] | undefined, region?: Rect) => `${ids?.join(',')}|${region ? Object.values(region).map((v) => v.toFixed(1)).join(',') : ''}|${st.bg}${st.bgAlpha}|${st.padX},${st.padY}|${area}`;
  /**
   * How a picture is cut: objects (Selection and Document areas, batch items) to what they paint, so there is no
   * empty room around them; areas (Page, Artboard, Custom) exactly. Padding then adds room on every side.
   */
  const shape = (ids: string[] | undefined, region?: Rect) => {
    const objects = !region || (tab === 'single' && (area === 'selection' || area === 'document'));
    const padFor = tab === 'single' && area === 'selection' ? sel : tab === 'single' && area === 'document' ? topIds() : ids;
    return { trim: objects, padFor: objects ? padFor : undefined, margin: { x: st.padX, y: st.padY } };
  };
  const topIds = () => s.doc.root.flatMap((id) => (s.get(id)?.type === 'layer' ? (s.get(id) as { children: string[] }).children : [id]));
  const img = (ids: string[] | undefined, region?: Rect) => {
    const key = keyOf(ids, region);
    const i = h('img', { alt: '', draggable: 'false' });
    const hit = thumbCache.get(key);
    if (hit) { i.src = hit; return i; }
    void import('../io/png-export').then(({ renderRaster }) => {
      const r = region ?? (ids ? selectionBounds(s, ids) : null);
      if (!r || r.w <= 0 || r.h <= 0) return;
      const out = renderRaster(ed, { ids, region, scale: Math.min(4, 160 / Math.max(r.w, r.h)), bleed: false, bgColor: st.bgAlpha > 0 ? { color: st.bg, alpha: st.bgAlpha } : undefined, ...shape(ids, region) });
      const url = out?.canvas.toDataURL() ?? '';
      thumbCache.set(key, url);
      i.src = url;
    });
    return i;
  };

  const numIn = (value: number | (() => number), set: (v: number) => void, o: { title?: string; step?: number; w?: string; integer?: boolean } = {}) => {
    // Live: the value, the other boxes, the preview and the area on the canvas follow a drag; the window is rebuilt
    // when it's let go (rebuilding mid-drag would drop the box being dragged).
    let cur = typeof value === 'function' ? value() : value;
    const nb = new NumberBox({ title: o.title, get: () => Math.round((typeof value === 'function' ? value() : cur) * 1000) / 1000, set: (v, f) => { cur = v; set(v); if (f) draw(); else liveRefresh(); }, step: o.step ?? 1, cls: 'xp-num', live: false, prop: null, decimals: 3, integer: o.integer });
    if (o.w) nb.el.style.width = o.w;
    return nb.el;
  };
  const seg = <T extends string>(cur: T, opts: [T, string, boolean?][], set: (v: T) => void, cls = '') => h('div', { class: `xp-tabs ${cls}` }, ...opts.map(([v, label, off]) => {
    const b = h('button', { class: `xp-tab${cur === v && !off ? ' on' : ''}`, onclick: () => { set(v); draw(); } }, label);
    b.disabled = !!off;
    return b;
  }));
  const check = (label: string, get: () => boolean, set: (v: boolean) => void) => { const c = h('input', { type: 'checkbox' }); c.checked = get(); c.onchange = () => { set(c.checked); draw(); }; return h('label', { class: 'check' }, c, h('span', {}, label)); };
  const fmtSel = (r: ExportRow) => {
    const f = h('select', {}, ...FORMATS.map(([v, l]) => h('option', { value: v }, l)));
    f.value = r.format;
    f.onchange = () => { r.format = f.value as ExportFormat; if (tab === 'single') single = single.replace(/\.[a-z0-9]+$/i, `.${EXT[r.format]}`); draw(); };
    return f;
  };
  const popAt = (anchor: HTMLElement, pop: HTMLElement, right = false) => {
    const rr = anchor.getBoundingClientRect();
    pop.style.left = `${right ? rr.right - 230 : rr.left}px`; pop.style.top = `${rr.bottom + 2}px`;
    pop.addEventListener('keydown', (e) => e.stopPropagation());
    document.body.append(pop);
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target as Node)) { pop.remove(); document.removeEventListener('pointerdown', off); } }));
  };
  // Format settings (Inkscape's gear): edge bleed for PNG, quality for JPG / WebP.
  const gear = (r: ExportRow) => {
    const b = h('button', { class: 'icon-btn xp-gear', title: 'Format settings' }, svgIcon(ICONS.settings, 14));
    b.onclick = () => {
      const pop = h('div', { class: 'cm xp-pop' });
      if (r.format === 'png') pop.append(check('Alpha edge bleed (Roblox: no dark halos)', () => st.bleed, (v) => { st.bleed = v; }));
      else if (r.format === 'jpg' || r.format === 'webp') pop.append(h('label', { class: 'xp-q' }, h('span', {}, 'Quality'), numIn(st.quality, (v) => { st.quality = Math.max(1, Math.min(100, v)); }, { w: '60px', integer: true }), h('span', {}, '%')));
      else pop.append(h('p', { class: 'hint' }, r.format === 'svg' ? 'Inkscape SVG keeps everything editable when reopened in VectorForge.' : r.format === 'pdf' ? 'PDF: one page per artboard (or the area). Shapes, gradients and text (as outlines) stay vector; what PDF can’t draw the same way (patterns, blurs, masks) goes in as a sharp picture.' : r.format === 'svgz' ? 'Compressed SVG: plain SVG, gzipped.' : r.format === 'ico' ? 'Windows icon: the picture fitted into 16, 24, 32, 48, 64, 128 and 256 px squares.' : r.format === 'bmp' || r.format === 'tiff' ? 'Uncompressed, with transparency.' : 'Plain SVG: no editor data.'));
      popAt(b, pop);
    };
    return b;
  };
  const bgBtn = () => {
    const b = h('button', { class: 'xp-bg', title: 'Background color (checkered: transparent)' }, h('i', { style: { background: st.bgAlpha > 0 ? st.bg : '', opacity: String(st.bgAlpha > 0 ? Math.max(0.15, st.bgAlpha) : 1) } }));
    b.onclick = () => {
      const col = new ColorInput({ host: colorHost('Export background', () => ({ color: st.bg, alpha: st.bgAlpha }), (c, a) => { st.bg = c; st.bgAlpha = a; draw(); }) });
      const pop = h('div', { class: 'cm xp-pop' },
        h('div', { class: 'xp-bgrow' }, h('span', {}, 'Color'), col.el),
        h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { st.bg = doc.background.color; st.bgAlpha = doc.background.alpha; pop.remove(); draw(); } }, 'Page background'), h('button', { class: 'btn small', onclick: () => { st.bgAlpha = 0; pop.remove(); draw(); } }, 'Transparent')));
      popAt(b, pop, true);
    };
    return b;
  };
  /** Padding X · lock · Y (the lock links them: one value for both). */
  const padRow = () => {
    const lock = h('button', { class: `icon-btn small xp-lock${st.padLinked ? ' active' : ''}`, title: st.padLinked ? 'Linked: X and Y move together (click to unlink)' : 'Click to link X and Y' }, svgIcon(st.padLinked ? ICONS.link : ICONS.unlink, 13));
    lock.onclick = () => { st.padLinked = !st.padLinked; if (st.padLinked) st.padY = st.padX; draw(); };
    const U = (v: number) => toUnit(v, st.unit);
    const box = (axis: 'x' | 'y') => numIn(() => U(axis === 'x' ? st.padX : st.padY), (v) => {
      const px = Math.max(0, fromUnit(v, st.unit));
      if (st.padLinked) st.padX = st.padY = px; else if (axis === 'x') st.padX = px; else st.padY = px;
    }, { title: `Padding ${axis.toUpperCase()}: empty room on the ${axis === 'x' ? 'left and right' : 'top and bottom'} (${st.unit})`, step: 1, w: '74px' });
    return h('div', { class: 'xp-pad' }, h('span', { class: 'xp-dim' }, 'Padding'), h('span', { class: 'xp-ax' }, 'X'), box('x'), lock, h('span', { class: 'xp-ax' }, 'Y'), box('y'), h('span', { class: 'xp-dim' }, st.unit));
  };
  const dirText = () => (dir ? dir.path : canPickFolders() ? 'Choose a folder…' : 'Downloads (this browser can’t pick folders)');

  const draw = () => {
    remember();
    const keepScroll = (body.querySelector('.xp-items') as HTMLElement | null)?.scrollTop ?? 0;
    const keepBody = body.parentElement?.scrollTop ?? 0;
    const unitSel = h('select', { class: 'unit-sel' }, ...UNIT_LIST.map((u) => h('option', { value: u }, u)));
    unitSel.value = st.unit;
    unitSel.onchange = () => { st.unit = unitSel.value as Unit; draw(); };
    const U = (v: number) => toUnit(v, st.unit);
    const presetBtn = h('button', { class: 'icon-btn xp-presets', title: 'Presets' }, svgIcon(ICONS.more, 14));
    presetBtn.onclick = () => {
      const r = presetBtn.getBoundingClientRect();
      const mine = PREFS.exportPresets ?? [];
      const items: CtxItem[] = [
        { head: 'Built-in presets' }, ...BUILTIN.map((p) => ({ label: p.name, run: () => { st.rows = p.rows.map((x) => ({ ...x })); if (p.bleed !== undefined) st.bleed = p.bleed; if (p.bgAlpha !== undefined) st.bgAlpha = p.bgAlpha; draw(); } })),
      ];
      if (mine.length) items.push(null, { head: 'Yours' }, ...mine.map((p) => ({ label: p.name, run: () => { const { name: _n, ...rest } = p as unknown as ExportSettings & { name: string }; void _n; Object.assign(st, rest); draw(); } })));
      items.push(null, { label: 'Save as preset…', icon: 'plus', run: () => askText('Save export preset', 'Name', '', (n) => { if (n) { setPrefs({ exportPresets: [...mine.filter((x) => x.name !== n), { name: n, ...st } as never] }); toast(`Saved preset “${n}”`); } }) });
      if (mine.length) items.push({ label: 'Delete a preset', icon: 'trash', sub: mine.map((p) => ({ label: p.name, run: () => askYesNo('Delete preset', `Delete “${p.name}”?`, 'Delete', () => setPrefs({ exportPresets: mine.filter((x) => x !== p) })) })) });
      contextMenu(r.left - 180, r.bottom + 2, items);
    };
    const head = h('div', { class: 'xp-head' }, seg(tab, [['single', 'Single File'], ['batch', 'Batch Export']], (v) => { tab = lastTab = v; }, 'xp-main'), presetBtn);
    const parts: HTMLElement[] = [head];
    if (tab === 'single') {
      const r = areaRect();
      const k = row0().dpi / 96;
      if (!single) single = joinPath(native() ? dir?.path ?? '' : '', `${safeName(sel.length === 1 && area === 'selection' ? s.get(sel[0])!.name : area === 'artboard' ? (artboardById(doc, abId)?.name ?? doc.name) : doc.name)}.${EXT[row0().format]}`);
      parts.push(seg(area, [['document', 'Document'], ['page', 'Page'], ['artboard', 'Artboard'], ['selection', 'Selection', !sel.length], ['custom', 'Custom']], (v) => { if (v === 'custom' && r) custom = { ...r }; area = v; }));
      if (area === 'artboard') {
        const abs = allArtboards(doc);
        const pick = h('select', { class: 'xp-abpick' }, ...abs.map((a, i) => h('option', { value: a.id }, `${String(i + 1).padStart(2, '0')} - ${a.name}  (${Math.round(a.w)} × ${Math.round(a.h)})`)));
        pick.value = abId;
        pick.onchange = () => { abId = pick.value; const a = artboardById(doc, abId); if (a && !single.includes('/') && !single.includes('\\')) single = ''; draw(); };
        parts.push(h('div', { class: 'xp-row' }, h('span', { class: 'xp-dim' }, 'Artboard'), pick));
      }
      if (r) {
        const co = (label: string, v: number, set: (x: number) => void) => h('label', { class: 'xp-co' }, h('span', {}, label), numIn(U(v), (x) => { custom = { ...(areaRect() ?? custom) }; area = 'custom'; set(fromUnit(x, st.unit)); }, { step: 0.1 }));
        parts.push(h('div', { class: 'xp-grid' },
          co('x0', r.x, (x) => { custom.w += custom.x - x; custom.x = x; }), co('y0', r.y, (y) => { custom.h += custom.y - y; custom.y = y; }), unitSel,
          co('x1', r.x + r.w, (x) => { custom.w = x - custom.x; }), co('y1', r.y + r.h, (y) => { custom.h = y - custom.y; }), h('span', {}),
          co('Width', r.w, (w) => { custom.w = Math.max(1e-3, w); }), co('Height', r.h, (hh) => { custom.h = Math.max(1e-3, hh); }), h('span', {})));
      }
      const pw = r ? Math.max(1, Math.round(r.w * k)) : 0, ph = r ? Math.max(1, Math.round(r.h * k)) : 0;
      if (raster(row0().format)) parts.push(h('div', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, 'Image Size'),
        h('div', { class: 'xp-grid' },
          h('label', { class: 'xp-co' }, h('span', {}, 'Width'), numIn(pw, (v) => { if (r) row0().dpi = Math.max(1, (v / r.w) * 96); }, { integer: true })),
          h('label', { class: 'xp-co' }, h('span', {}, 'Height'), numIn(ph, (v) => { if (r) row0().dpi = Math.max(1, (v / r.h) * 96); }, { integer: true })),
          h('span', { class: 'xp-dim' }, 'px'),
          h('label', { class: 'xp-co' }, h('span', {}, 'DPI'), numIn(row0().dpi, (v) => { row0().dpi = Math.max(1, v); }, { step: 0.01 })), h('span', {}), h('span', {})),
        // The export limits (VectorCraft's): said here, before exporting.
        (() => { const pad = (v: number) => Math.round(v * k) * 2, why = rasterLimit(pw + pad(st.padX), ph + pad(st.padY)); return why ? h('p', { class: 'xp-warn' }, `${why}. Lower the DPI or the area.`) : h('p', { class: 'hint xp-lim' }, `Up to ${RASTER_MAX_SIDE.toLocaleString()} px a side, ${Math.round(RASTER_MAX_PIXELS / 1e6)} megapixels`); })()));
      parts.push(h('div', { class: 'xp-opts' },
        h('div', { class: 'xp-col' }, sel.length ? check('Export Selected Only', () => st.selectedOnly, (v) => { st.selectedOnly = v; }) : h('span', {}), check('Preview', () => preview, (v) => { preview = v; }), check('Show area on canvas', () => st.showArea, (v) => { st.showArea = v; })),
        h('div', { class: 'xp-bgwrap' }, h('span', {}, 'Background Color'), bgBtn())), padRow());
      if (preview && r) parts.push(h('div', { class: 'xp-preview' }, img(st.selectedOnly && sel.length ? sel : undefined, r)));
      const name = h('input', { type: 'text', value: single, class: 'xp-file', spellcheck: 'false' });
      name.onkeydown = (e) => e.stopPropagation();
      name.onchange = () => { single = name.value; };
      const browse = h('button', { class: 'icon-btn', title: 'Choose where to save' }, svgIcon(ICONS.folder, 14));
      browse.onclick = async () => {
        const f = row0().format;
        const p = await pickSavePath('Export As', baseName(single) || `${safeName(doc.name)}.${EXT[f]}`, [{ name: f.toUpperCase(), ext: [EXT[f]], mime: MIME[f] }], dirName(single) || dir?.path);
        if (p) { single = p; if (native()) { dir = lastDir = { path: dirName(p) }; } draw(); }
      };
      parts.push(h('div', { class: 'xp-filerow' }, name, browse, fmtSel(row0()), gear(row0())),
        h('button', { class: 'btn primary xp-go', onclick: () => void busy('Exporting', runSingle) }, 'Export'));
    } else {
      parts.push(seg(batchOf, [['selection', 'Selection', !sel.length], ['layers', 'Layers'], ['artboards', 'Artboards']], (v) => { batchOf = v; ticked.clear(); }));
      const items = batchItems();
      if (!ticked.size) items.forEach((x) => ticked.add(x.id));
      parts.push(h('div', { class: 'xp-items' }, ...items.map((x) => {
        const on = ticked.has(x.id);
        const card = h('button', { class: `xp-item${on ? ' on' : ''}`, title: x.name },
          preview ? h('span', { class: 'xp-thumbbox' }, img(x.region ? undefined : x.ids, x.region)) : h('span', { class: 'xp-noprev' }), h('i', { class: 'xp-tick' }, on ? svgIcon(ICONS.check, 10) : null), h('span', { class: 'xp-iname' }, x.name));
        // Ticking a card changes it in place (the list keeps its scroll and the other pictures).
        card.onclick = () => {
          const now = !ticked.has(x.id);
          if (now) ticked.add(x.id); else ticked.delete(x.id);
          card.classList.toggle('on', now);
          card.querySelector('.xp-tick')?.replaceChildren(...(now ? [svgIcon(ICONS.check, 10)] : []));
          const cnt = body.querySelector('.xp-count'); if (cnt) cnt.textContent = `${[...ticked].filter((t) => items.some((y) => y.id === t)).length} of ${items.length} items`;
          showArea();
        };
        return card;
      }), ...(items.length ? [] : [h('p', { class: 'hint' }, batchOf === 'layers' ? 'No layer has anything in it.' : 'Nothing selected.')])));
      parts.push(h('div', { class: 'xp-opts' },
        h('div', { class: 'xp-col' }, check('Preview', () => preview, (v) => { preview = v; }), check('Overwrite existing files', () => st.overwrite, (v) => { st.overwrite = v; }), check('Show items on canvas', () => st.showArea, (v) => { st.showArea = v; })),
        h('div', { class: 'xp-col right' }, h('span', { class: 'xp-dim xp-count' }, `${[...ticked].filter((t) => items.some((x) => x.id === t)).length} of ${items.length} items`), h('div', { class: 'xp-bgwrap' }, h('span', {}, 'Background Color'), bgBtn()))));
      parts.push(padRow());
      parts.push(h('div', { class: 'xp-rows' },
        h('div', { class: 'xp-row xp-rowhead' }, h('span', {}, 'Suffix'), h('span', {}, 'Format'), h('span', {}), h('span', {}, 'DPI'), h('span', {})),
        ...st.rows.map((r, i) => {
          const suf = h('input', { type: 'text', value: r.suffix, placeholder: 'Suffix', spellcheck: 'false' });
          suf.onkeydown = (e) => e.stopPropagation();
          suf.onchange = () => { r.suffix = suf.value; remember(); };
          const x = h('button', { class: 'icon-btn', title: 'Remove this export' }, svgIcon(ICONS.close, 10));
          x.disabled = st.rows.length === 1;
          x.onclick = () => { st.rows.splice(i, 1); draw(); };
          return h('div', { class: 'xp-row' }, suf, fmtSel(r), gear(r), numIn(r.dpi, (v) => { r.dpi = Math.max(1, v); }, { step: 0.01 }), x);
        }),
        h('button', { class: 'btn xp-addrow', onclick: () => { const l = st.rows[st.rows.length - 1]; st.rows.push({ suffix: `@${st.rows.length + 1}x`, format: l.format, dpi: 96 * (st.rows.length + 1) }); draw(); } }, 'Add Export')));
      const pre = h('input', { type: 'text', value: st.prefix, placeholder: '(none)', spellcheck: 'false' });
      pre.onkeydown = (e) => e.stopPropagation();
      pre.onchange = () => { st.prefix = pre.value; remember(); };
      const dirBtn = h('button', { class: 'icon-btn', title: 'Choose the folder' }, svgIcon(ICONS.folder, 14));
      dirBtn.onclick = async () => { const f = await pickFolder('Export to this folder', dir?.path); if (f) { dir = lastDir = f; draw(); } };
      parts.push(h('div', { class: 'xp-kv' }, h('span', {}, 'Prefix:'), pre),
        h('div', { class: 'xp-kv' }, h('span', {}, 'Directory:'), h('div', { class: 'xp-dir' }, h('span', { title: dirText() }, dirText()), dirBtn)),
        h('button', { class: 'btn primary xp-go', disabled: !!job, onclick: () => void runBatch() }, 'Export'));
    }
    if (job) parts.push(progressRow());
    body.replaceChildren(...parts);
    const it = body.querySelector('.xp-items') as HTMLElement | null;
    if (it) it.scrollTop = keepScroll;
    if (body.parentElement) body.parentElement.scrollTop = keepBody;
    showArea();
  };
  let liveT = 0;
  const liveRefresh = () => {
    if (liveT) return;
    liveT = requestAnimationFrame(() => {
      liveT = 0;
      remember();
      for (const el of body.querySelectorAll('.nb')) (el as HTMLElement & { __nb?: { sync(): void } }).__nb?.sync();
      const pv = body.querySelector('.xp-preview');
      const r = tab === 'single' ? areaRect() : null;
      if (pv && r) pv.replaceChildren(img(st.selectedOnly && sel.length ? sel : undefined, r));
      showArea();
    });
  };
  /** Batch progress (Inkscape's): what is being written, how far along, and Cancel. */
  const progressRow = () => {
    const j = job!;
    const bar = h('div', { class: 'xp-prog' }, h('i', { style: { width: `${(100 * j.done) / Math.max(1, j.total)}%` } }));
    return h('div', { class: 'xp-progrow' }, h('span', {}, `Exporting ${j.done + 1 > j.total ? j.total : j.done + 1} of ${j.total}: ${j.name}`), bar,
      h('button', { class: 'btn small', onclick: () => { j.cancel = true; } }, 'Cancel'));
  };
  /** The area (or each ticked item) as a dashed box on the canvas while the window is open. */
  const showArea = () => {
    if (!st.showArea) { ed.exportArea = null; ed.requestRender(); return; }
    if (tab === 'single') { const r = areaRect(); ed.exportArea = r ? [r] : null; }
    else ed.exportArea = batchItems().filter((x) => ticked.has(x.id)).map((x) => x.region ?? selectionBounds(s, x.ids)).filter((r): r is Rect => !!r);
    ed.requestRender();
  };

  const batchItems = (): { id: string; name: string; ids: string[]; region?: Rect }[] => {
    const list = batchList();
    const names = uniqueNames(list.map((x) => x.name || 'item'));
    return list.map((x, i) => ({ ...x, name: names[i] }));
  };
  const batchList = (): { id: string; name: string; ids: string[]; region?: Rect }[] => {
    if (batchOf === 'selection') return sel.filter((id) => s.get(id)).map((id) => ({ id, name: s.get(id)!.name, ids: [id] }));
    if (batchOf === 'artboards') return allArtboards(doc).map((a) => ({ id: a.id, name: a.name, ids: [], region: { x: a.x, y: a.y, w: a.w, h: a.h } }));
    const out: { id: string; name: string; ids: string[]; region?: Rect }[] = [];
    const walk = (list: string[]) => { for (const id of [...list].reverse()) { const L = s.get(id); if (L?.type !== 'layer') continue; if (L.children.length && L.visible) out.push({ id, name: L.name, ids: L.children.filter((c) => s.get(c)?.type !== 'layer') }); walk(L.children); } };
    walk(s.doc.root);
    return out.filter((x) => x.ids.length);
  };

  const render = async (ids: string[] | undefined, region: Rect | undefined, r: ExportRow): Promise<Blob | string | null> => {
    const only = ids ?? (tab === 'single' && area === 'selection' ? sel : undefined);
    if (r.format === 'pdf') {
      const { exportPDF } = await import('../io/pdf-export');
      try { return await busy('Exporting PDF…', () => exportPDF(ed, { ids: only, area: tab === 'batch' || area !== 'document' ? region : undefined, artboards: tab === 'single' && area === 'document' ? undefined : false })); } catch (e) { toast(`Export failed: ${(e as Error).message}`); return null; }
    }
    if (!raster(r.format)) {
      const { exportSVG } = await import('../io/svg-export');
      const svg = exportSVG(s, { ids: only, embedProject: r.format === 'svg' });
      if (r.format !== 'svgz') return svg;
      const { encodeSVGZ } = await import('../io/formats');
      return encodeSVGZ(svg);
    }
    if (r.format === 'bmp' || r.format === 'tiff' || r.format === 'ico') {
      const { renderRaster } = await import('../io/png-export');
      const f = await import('../io/formats');
      try {
        return await busy(`Exporting ${r.format.toUpperCase()}…`, async () => {
          const bg = st.bgAlpha > 0 ? { color: st.bg, alpha: st.bgAlpha } : undefined;
          // An icon is made from a sharp rendering (fitted down to its sizes); the others at the export size.
          const scale = r.format === 'ico' ? Math.max(1, 256 / Math.max(region?.w ?? 256, region?.h ?? 256)) * 2 : r.dpi / 96;
          const out = renderRaster(ed, { ids, region, scale, bleed: false, bgColor: bg, ...shape(ids, region) });
          if (!out) return null;
          return r.format === 'bmp' ? f.encodeBMP(out.pixels, out.width, out.height) : r.format === 'tiff' ? f.encodeTIFF(out.pixels, out.width, out.height, Math.round(r.dpi)) : f.encodeICO(out.canvas);
        });
      } catch (e) { toast(`Export failed: ${(e as Error).message}`); return null; }
    }
    const { renderRasterBlob } = await import('../io/png-export');
    const bgColor = st.bgAlpha > 0 ? { color: st.bg, alpha: st.bgAlpha } : r.format === 'jpg' ? { color: '#ffffff', alpha: 1 } : undefined;
    // Up to 32 768 px a side and 268 megapixels (large pictures are drawn and compressed in strips).
    try {
      return await busy(`Exporting ${r.format.toUpperCase()}…`, () => renderRasterBlob(ed, { ids, region, scale: r.dpi / 96, bleed: r.format === 'png' && st.bleed && !bgColor, bgColor, ...shape(ids, region) }, MIME[r.format], st.quality / 100));
    } catch (e) { toast(`Export failed: ${(e as Error).message}`); return null; }
  };

  const runSingle = async () => {
    remember();
    const r = row0(), rect = areaRect();
    if (!rect) return;
    let path = single.trim();
    if (!path) return;
    if (!/\.[a-z0-9]+$/i.test(path)) path += `.${EXT[r.format]}`;
    if (native() && !/[\\/]/.test(path)) path = joinPath(dir?.path ?? (await defaultFolder())?.path ?? '', path);
    // The save window always comes up, opened in the folder already chosen, so the place can still be changed.
    const f = r.format;
    const picked = await pickSavePath('Export As', baseName(path), [{ name: f.toUpperCase(), ext: [EXT[f]], mime: MIME[f] }], native() ? dirName(path) || dir?.path : undefined);
    if (!picked) return;
    path = picked;
    single = path;
    LAST_SINGLE.set(doc.uid ?? doc.name, path);
    if (native() && /[\\/]/.test(path)) dir = lastDir = { path: dirName(path) };
    const data = await render(st.selectedOnly && sel.length ? sel : undefined, rect, r);
    if (!data) return;
    // Windows' save window has already asked about replacing a file that is there.
    const where = await writeFilePath(path, data, MIME[r.format]);
    notifySaved(`Exported ${baseName(where)}`, native() ? where : null);
    close();
  };

  const runBatch = async () => {
    remember();
    const items = batchItems().filter((x) => ticked.has(x.id));
    if (!items.length) { toast('Tick something to export'); return; }
    // The folder window always comes up, opened in the folder already chosen, so the place can still be changed.
    let target = dir;
    if (canPickFolders()) { target = await pickFolder('Export to this folder', dir?.path); if (!target) return; dir = lastDir = target; }
    let n = 0, skipped = 0;
    job = { done: 0, total: items.length * st.rows.length, name: '', cancel: false };
    try {
      for (const it of items) for (const r of st.rows) {
        if (job.cancel) break;
        const file = `${st.prefix}${safeName(it.name)}${r.suffix}.${EXT[r.format]}`;
        job.name = file; draw();
        // Let the window show the progress (and take a Cancel) between files.
        await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 0)));
        if (!st.overwrite && target && await fileExists(target, file)) { skipped++; job.done++; continue; }
        const data = await render(it.region ? undefined : it.ids, it.region, r);
        if (data) { await writeInto(target, file, data, MIME[r.format]); n++; }
        job.done++;
      }
    } catch (e) { toast(`Export failed: ${(e as Error).message}`, 'error'); }
    const canceled = job.cancel;
    job = null; draw();
    if (canceled) { notifySaved(`Export canceled after ${n} file${n === 1 ? '' : 's'}`, native() && target?.path ? target.path : null, { folder: true, kind: 'info' }); return; }
    notifySaved(`Exported ${n} file${n === 1 ? '' : 's'}${target ? ` to ${target.path}` : ''}${skipped ? ` · ${skipped} skipped (already there)` : ''}`, native() && target?.path ? target.path : null, { folder: true });
  };

  void (async () => { if (!dir && native()) { dir = await defaultFolder(); if (!LAST_SINGLE.has(doc.uid ?? doc.name)) single = ''; draw(); } })();
  draw();
  // Follow the canvas selection (Inkscape's): Selection areas and the batch list update as you select.
  let pending = 0;
  const offSel = s.on('selection', () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      const next = topLevelSelection(s);
      if (next.join() === sel.join()) return;
      sel = next;
      if (tab === 'single') { if (!sel.length && area === 'selection') area = 'page'; else if (sel.length && area === 'page') area = 'selection'; }
      if (batchOf === 'selection') { ticked.clear(); if (!sel.length) batchOf = doc.artboards?.length ? 'artboards' : 'layers'; }
      if (!/[\\/]/.test(single)) single = '';
      draw();
    });
  });
  const offChange = s.onFrame('change', () => { if (st.showArea) showArea(); });
  ed.exportAreaOwner = body;
  const close = modal('Export', body, { resizable: true, onClose: () => { offSel(); offChange(); ed.exportArea = null; ed.exportAreaOwner = null; ed.requestRender(); } });
}
