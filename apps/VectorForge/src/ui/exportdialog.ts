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

export type ExportFormat = 'png' | 'jpg' | 'webp' | 'svg' | 'plainsvg';
export interface ExportRow { suffix: string; format: ExportFormat; dpi: number }
export interface ExportSettings {
  rows: ExportRow[];
  bg: string; bgAlpha: number;
  bleed: boolean; quality: number;
  unit: Unit;
  overwrite: boolean;
  prefix: string;
  selectedOnly: boolean;
  /** Older saved settings (single row). */
  format?: ExportFormat; dpi?: number; scales?: number[];
}
const FORMATS: [ExportFormat, string][] = [['png', 'PNG (*.png)'], ['jpg', 'JPG (*.jpg)'], ['webp', 'WebP (*.webp)'], ['svg', 'Inkscape SVG (*.svg)'], ['plainsvg', 'Plain SVG (*.svg)']];
const EXT: Record<ExportFormat, string> = { png: 'png', jpg: 'jpg', webp: 'webp', svg: 'svg', plainsvg: 'svg' };
const MIME: Record<ExportFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', plainsvg: 'image/svg+xml' };
const raster = (f: ExportFormat) => f === 'png' || f === 'jpg' || f === 'webp';
const DEF: ExportSettings = { rows: [{ suffix: '', format: 'png', dpi: 96 }], bg: '#ffffff', bgAlpha: 0, bleed: true, quality: 92, unit: 'px', overwrite: true, prefix: '', selectedOnly: false };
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

export function exportDialog(ed: Editor) {
  const s = ed.store, doc = s.doc;
  const saved = PREFS.exportLast as Partial<ExportSettings> | undefined;
  const st: ExportSettings = { ...DEF, unit: (doc.unit as Unit) ?? 'px', bg: doc.background.color, bgAlpha: doc.background.alpha, ...(saved ?? {}) };
  if (!st.rows?.length) st.rows = [{ suffix: '', format: saved?.format ?? 'png', dpi: saved?.dpi ?? 96 }];
  // The document's raster resolution (New Document › Raster Effects) is the starting DPI.
  if (doc.ppi && !saved) st.rows[0].dpi = doc.ppi;
  const sel = topLevelSelection(s);
  let tab = lastTab;
  let area: Area = sel.length ? 'selection' : 'page';
  let custom: Rect = { ...(selectionBounds(s, sel) ?? { x: 0, y: 0, w: doc.width, h: doc.height }) };
  let batchOf: 'selection' | 'layers' | 'artboards' = sel.length ? 'selection' : (doc.artboards?.length ? 'artboards' : 'layers');
  // The artboard for Area › Artboard: the one most of the view is on.
  let abId = artboardOf(doc, ed.viewport.visibleWorld()).id;
  const ticked = new Set<string>();
  let preview = true;
  let dir: Folder | null = lastDir;
  // Single file: the full path (exe) or the name (browser).
  let single = '';
  const remember = () => setPrefs({ exportLast: { ...st } as never });

  const drawingBounds = () => selectionBounds(s, s.doc.root.flatMap((id) => (s.get(id)?.type === 'layer' ? (s.get(id) as { children: string[] }).children : [id]))) ?? { x: 0, y: 0, w: doc.width, h: doc.height };
  const abRect = (): Rect => { const a = artboardById(doc, abId) ?? allArtboards(doc)[0]; return { x: a.x, y: a.y, w: a.w, h: a.h }; };
  const areaRect = (): Rect | null => area === 'page' ? { x: 0, y: 0, w: doc.width, h: doc.height } : area === 'artboard' ? abRect() : area === 'document' ? drawingBounds() : area === 'selection' ? selectionBounds(s, sel) : custom;
  const row0 = () => st.rows[0];

  const body = h('div', { class: 'xp2' });
  const thumbCache = new Map<string, string>();
  const keyOf = (ids: string[] | undefined, region?: Rect) => `${ids?.join(',')}|${region ? Object.values(region).map((v) => v.toFixed(1)).join(',') : ''}|${st.bg}${st.bgAlpha}`;
  const img = (ids: string[] | undefined, region?: Rect) => {
    const key = keyOf(ids, region);
    const i = h('img', { alt: '', draggable: 'false' });
    const hit = thumbCache.get(key);
    if (hit) { i.src = hit; return i; }
    void import('../io/png-export').then(({ renderRaster }) => {
      const r = region ?? (ids ? selectionBounds(s, ids) : null);
      if (!r || r.w <= 0 || r.h <= 0) return;
      const out = renderRaster(ed, { ids, region, scale: Math.min(4, 160 / Math.max(r.w, r.h)), bleed: false, bgColor: st.bgAlpha > 0 ? { color: st.bg, alpha: st.bgAlpha } : undefined });
      const url = out?.canvas.toDataURL() ?? '';
      thumbCache.set(key, url);
      i.src = url;
    });
    return i;
  };

  const numIn = (value: number, set: (v: number) => void, o: { title?: string; step?: number; w?: string } = {}) => {
    const nb = new NumberBox({ title: o.title, get: () => Math.round(value * 1000) / 1000, set: (v, f) => { if (f) { set(v); draw(); } }, step: o.step ?? 1, cls: 'xp-num', live: false, prop: null, decimals: 3 });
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
      else if (r.format === 'jpg' || r.format === 'webp') pop.append(h('label', { class: 'xp-q' }, h('span', {}, 'Quality'), numIn(st.quality, (v) => { st.quality = Math.max(1, Math.min(100, v)); }, { w: '60px' }), h('span', {}, '%')));
      else pop.append(h('p', { class: 'hint' }, r.format === 'svg' ? 'Inkscape SVG keeps everything editable when reopened in VectorForge.' : 'Plain SVG: no editor data.'));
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
  const dirText = () => (dir ? dir.path : canPickFolders() ? 'Choose a folder…' : 'Downloads (this browser can’t pick folders)');

  const draw = () => {
    remember();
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
          h('label', { class: 'xp-co' }, h('span', {}, 'Width'), numIn(pw, (v) => { if (r) row0().dpi = Math.max(1, (v / r.w) * 96); })),
          h('label', { class: 'xp-co' }, h('span', {}, 'Height'), numIn(ph, (v) => { if (r) row0().dpi = Math.max(1, (v / r.h) * 96); })),
          h('span', { class: 'xp-dim' }, 'px'),
          h('label', { class: 'xp-co' }, h('span', {}, 'DPI'), numIn(row0().dpi, (v) => { row0().dpi = Math.max(1, v); }, { step: 0.01 })), h('span', {}), h('span', {}))));
      parts.push(h('div', { class: 'xp-opts' },
        h('div', { class: 'xp-col' }, sel.length ? check('Export Selected Only', () => st.selectedOnly, (v) => { st.selectedOnly = v; }) : h('span', {}), check('Preview', () => preview, (v) => { preview = v; })),
        h('div', { class: 'xp-bgwrap' }, h('span', {}, 'Background Color'), bgBtn())));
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
        card.onclick = () => { if (on) ticked.delete(x.id); else ticked.add(x.id); draw(); };
        return card;
      }), ...(items.length ? [] : [h('p', { class: 'hint' }, batchOf === 'layers' ? 'No layer has anything in it.' : 'Nothing selected.')])));
      parts.push(h('div', { class: 'xp-opts' },
        h('div', { class: 'xp-col' }, check('Preview', () => preview, (v) => { preview = v; }), check('Overwrite existing files', () => st.overwrite, (v) => { st.overwrite = v; })),
        h('div', { class: 'xp-col right' }, h('span', { class: 'xp-dim' }, `${[...ticked].filter((t) => items.some((x) => x.id === t)).length} of ${items.length} items`), h('div', { class: 'xp-bgwrap' }, h('span', {}, 'Background Color'), bgBtn()))));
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
        h('button', { class: 'btn primary xp-go', onclick: () => void busy('Exporting', runBatch) }, 'Export'));
    }
    body.replaceChildren(...parts);
  };

  const batchItems = (): { id: string; name: string; ids: string[]; region?: Rect }[] => {
    if (batchOf === 'selection') return sel.map((id) => ({ id, name: s.get(id)!.name, ids: [id] }));
    if (batchOf === 'artboards') return allArtboards(doc).map((a) => ({ id: a.id, name: a.name, ids: [], region: { x: a.x, y: a.y, w: a.w, h: a.h } }));
    const out: { id: string; name: string; ids: string[]; region?: Rect }[] = [];
    const walk = (list: string[]) => { for (const id of [...list].reverse()) { const L = s.get(id); if (L?.type !== 'layer') continue; if (L.children.length && L.visible) out.push({ id, name: L.name, ids: L.children.filter((c) => s.get(c)?.type !== 'layer') }); walk(L.children); } };
    walk(s.doc.root);
    return out.filter((x) => x.ids.length);
  };

  const render = async (ids: string[] | undefined, region: Rect | undefined, r: ExportRow): Promise<Blob | string | null> => {
    if (!raster(r.format)) { const { exportSVG } = await import('../io/svg-export'); return exportSVG(s, { ids, embedProject: r.format === 'svg' }); }
    const { renderRaster } = await import('../io/png-export');
    const { encodePNG } = await import('../io/png-encode');
    const bgColor = st.bgAlpha > 0 ? { color: st.bg, alpha: st.bgAlpha } : r.format === 'jpg' ? { color: '#ffffff', alpha: 1 } : undefined;
    const out = renderRaster(ed, { ids, region, scale: r.dpi / 96, bleed: r.format === 'png' && st.bleed && !bgColor, bgColor });
    if (!out) return null;
    if (r.format === 'png' && st.bleed && !bgColor) return encodePNG(out.pixels, out.width, out.height);
    return new Promise<Blob | null>((res) => out.canvas.toBlob(res, MIME[r.format], st.quality / 100));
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
    for (const it of items) for (const r of st.rows) {
      const file = `${st.prefix}${safeName(it.name)}${r.suffix}.${EXT[r.format]}`;
      if (!st.overwrite && target && await fileExists(target, file)) { skipped++; continue; }
      const data = await render(it.region ? undefined : it.ids, it.region, r);
      if (data) { await writeInto(target, file, data, MIME[r.format]); n++; }
    }
    notifySaved(`Exported ${n} file${n === 1 ? '' : 's'}${target ? ` to ${target.path}` : ''}${skipped ? ` · ${skipped} skipped (already there)` : ''}`, native() && target?.path ? target.path : null, { folder: true });
  };

  void (async () => { if (!dir && native()) { dir = await defaultFolder(); single = ''; draw(); } })();
  draw();
  const close = modal('Export', body, { resizable: true });
}
