// File › Export… (Inkscape's Export dialog with SurfacePaint-style presets): one window, two modes.
//  Single: an area (Document, Selection, Custom x/y/w/h in the document's units), a size (width/height in px or DPI,
//          linked), extra scales (@2x, @3x…), a format, a background and the file name.
//  Batch:  each selected object, or each layer, with the same settings; one file per item and scale.
// Presets: Roblox / Web / Print built in, plus your own (saved in Preferences, with their units).
import type { Editor } from '../core/editor';
import type { Rect } from '../core/math/matrix';
import { selectionBounds } from '../core/geometry/compute';
import { topLevelSelection } from '../core/commands';
import { fromUnit, toUnit, UNIT_LIST, type Unit } from '../core/units';
import { download, safeName } from '../io/download';
import { askText, askYesNo, modal } from './dialogs';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { evalMath } from './mathfield';
import { busy } from './busy';
import { PREFS, setPrefs } from './prefs';

export type ExportFormat = 'png' | 'jpg' | 'webp' | 'svg' | 'plainsvg';
export interface ExportSettings {
  format: ExportFormat;
  dpi: number;
  /** Extra copies at these multiples, saved as name@2x… (1 is the base file). */
  scales: number[];
  bg: 'none' | 'document' | 'color';
  bgColor: string;
  bgAlpha: number;
  /** Roblox: pad transparent edges with the nearby color (no dark halos when scaled). */
  bleed: boolean;
  quality: number;
  unit: Unit;
}

const DEFAULTS: ExportSettings = { format: 'png', dpi: 96, scales: [1], bg: 'none', bgColor: '#ffffff', bgAlpha: 1, bleed: true, quality: 92, unit: 'px' };
const BUILTIN: (ExportSettings & { name: string })[] = [
  { name: 'Roblox (PNG, edge bleed)', ...DEFAULTS },
  { name: 'Roblox UI (1×, 2×, 3×)', ...DEFAULTS, scales: [1, 2, 3] },
  { name: 'Web (PNG 1×, 2×)', ...DEFAULTS, bleed: false, scales: [1, 2] },
  { name: 'Photo (JPG, white)', ...DEFAULTS, format: 'jpg', bg: 'color', bleed: false },
  { name: 'Print (PNG 300 dpi)', ...DEFAULTS, dpi: 300, bleed: false, unit: 'mm' },
  { name: 'SVG', ...DEFAULTS, format: 'plainsvg' },
];
const FORMATS: [ExportFormat, string][] = [['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WebP'], ['svg', 'Inkscape SVG'], ['plainsvg', 'Plain SVG']];
const EXT: Record<ExportFormat, string> = { png: 'png', jpg: 'jpg', webp: 'webp', svg: 'svg', plainsvg: 'svg' };
const raster = (f: ExportFormat) => f === 'png' || f === 'jpg' || f === 'webp';

type Area = 'document' | 'selection' | 'custom';

export function exportDialog(ed: Editor) {
  const s = ed.store, doc = s.doc;
  const st: ExportSettings = { ...DEFAULTS, unit: (doc.unit as Unit) ?? 'px', ...(PREFS.exportLast ?? {}) };
  const sel = topLevelSelection(s);
  let mode: 'single' | 'batch' = 'single';
  let area: Area = sel.length ? 'selection' : 'document';
  let batchOf: 'objects' | 'layers' = sel.length > 1 ? 'objects' : 'layers';
  let custom: Rect = { ...(selectionBounds(s, sel) ?? { x: 0, y: 0, w: doc.width, h: doc.height }) };
  let name = sel.length === 1 ? s.get(sel[0])!.name : doc.name;

  const areaRect = (): Rect | null => area === 'document' ? { x: 0, y: 0, w: doc.width, h: doc.height } : area === 'selection' ? selectionBounds(s, sel) : custom;
  const remember = () => setPrefs({ exportLast: { ...st } });

  const body = h('div', { class: 'xp' });
  const draw = () => {
    remember();
    const r = areaRect();
    const k = st.dpi / 96;
    const U = (v: number) => String(Math.round(toUnit(v, st.unit) * 1000) / 1000);
    const numIn = (value: string, set: (v: number) => void, title = '') => {
      const i = h('input', { type: 'number', value, title, class: 'xp-num' });
      i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); };
      i.onchange = () => { const v = evalMath(i.value); if (v !== null) set(v); draw(); };
      return i;
    };
    const seg = <T extends string>(cur: T, opts: [T, string, string?][], set: (v: T) => void) => h('div', { class: 'seg xp-seg' }, ...opts.map(([v, label, tip]) =>
      h('button', { class: `btn small${cur === v ? ' active' : ''}`, title: tip ?? '', disabled: v === 'selection' && !sel.length, onclick: () => { set(v); draw(); } }, label)));
    const unitSel = h('select', { class: 'unit-sel' }, ...UNIT_LIST.map((u) => h('option', { value: u }, u)));
    unitSel.value = st.unit;
    unitSel.onchange = () => { st.unit = unitSel.value as Unit; draw(); };

    // Presets: built in, yours (× deletes), and saving the current settings.
    const presetSel = h('select', { class: 'xp-preset' }, h('option', { value: '' }, 'Presets…'),
      h('optgroup', { label: 'Built in' }, ...BUILTIN.map((p, i) => h('option', { value: `b${i}` }, p.name))),
      ...(PREFS.exportPresets?.length ? [h('optgroup', { label: 'Yours' }, ...PREFS.exportPresets.map((p, i) => h('option', { value: `u${i}` }, p.name)))] : []));
    presetSel.onchange = () => {
      const v = presetSel.value;
      const p = v[0] === 'b' ? BUILTIN[+v.slice(1)] : PREFS.exportPresets?.[+v.slice(1)];
      if (p) { const { name: _n, ...rest } = p; void _n; Object.assign(st, rest); }
      draw();
    };
    const savePreset = h('button', { class: 'icon-btn small', title: 'Save these settings as a preset (with the units)' }, svgIcon(ICONS.plus, 12));
    savePreset.onclick = () => askText('Save export preset', 'Name', '', (n) => { if (!n) return; setPrefs({ exportPresets: [...(PREFS.exportPresets ?? []).filter((p) => p.name !== n), { name: n, ...st }] }); draw(); });
    const delPreset = PREFS.exportPresets?.length ? h('button', { class: 'icon-btn small', title: 'Delete one of your presets' }, svgIcon(ICONS.trash, 12)) : null;
    if (delPreset) delPreset.onclick = () => {
      const r2 = delPreset.getBoundingClientRect();
      const m = h('div', { class: 'cm', style: { left: `${r2.left}px`, top: `${r2.bottom + 2}px` } }, ...PREFS.exportPresets!.map((p) =>
        h('button', { class: 'cm-item', onclick: () => { m.remove(); askYesNo('Delete preset', `Delete “${p.name}”?`, 'Delete', () => { setPrefs({ exportPresets: PREFS.exportPresets!.filter((q) => q !== p) }); draw(); }); } }, h('span', {}, p.name))));
      document.body.append(m);
      setTimeout(() => document.addEventListener('pointerdown', () => m.remove(), { once: true }));
    };

    const rows: (HTMLElement | null)[] = [
      h('div', { class: 'row xp-top' }, seg(mode, [['single', 'Single image'], ['batch', 'Batch']], (v) => { mode = v; }), h('span', { style: { flex: '1' } }), presetSel, savePreset, delPreset),
    ];
    if (mode === 'single') {
      rows.push(h('div', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, 'Area'),
        h('div', { class: 'row' }, seg(area, [['document', 'Document', 'The whole page'], ['selection', 'Selection', 'The selected objects only'], ['custom', 'Custom', 'Any rectangle']], (v) => { if (v === 'custom' && r) custom = { ...r }; area = v; }), unitSel)));
      if (r) rows.push(h('div', { class: 'xp-grid' },
        h('label', {}, 'X'), area === 'custom' ? numIn(U(r.x), (v) => { custom.x = fromUnit(v, st.unit); }) : h('span', { class: 'xp-val' }, U(r.x)),
        h('label', {}, 'Y'), area === 'custom' ? numIn(U(r.y), (v) => { custom.y = fromUnit(v, st.unit); }) : h('span', { class: 'xp-val' }, U(r.y)),
        h('label', {}, 'W'), area === 'custom' ? numIn(U(r.w), (v) => { custom.w = Math.max(1e-3, fromUnit(v, st.unit)); }) : h('span', { class: 'xp-val' }, U(r.w)),
        h('label', {}, 'H'), area === 'custom' ? numIn(U(r.h), (v) => { custom.h = Math.max(1e-3, fromUnit(v, st.unit)); }) : h('span', { class: 'xp-val' }, U(r.h))));
    } else {
      rows.push(h('div', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, 'Export each'),
        seg(batchOf, [['objects', `Selected object (${sel.length})`], ['layers', 'Layer']], (v) => { batchOf = v; })));
    }
    if (raster(st.format)) {
      const pw = r ? Math.max(1, Math.round(r.w * k)) : 0, ph = r ? Math.max(1, Math.round(r.h * k)) : 0;
      rows.push(h('div', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, 'Image size'),
        h('div', { class: 'xp-grid' },
          ...(mode === 'single' && r ? [
            h('label', {}, 'Width'), numIn(String(pw), (v) => { st.dpi = Math.max(1, (v / r.w) * 96); }, 'Pixels; the DPI follows'),
            h('label', {}, 'Height'), numIn(String(ph), (v) => { st.dpi = Math.max(1, (v / r.h) * 96); }, 'Pixels; the DPI follows')] : []),
          h('label', {}, 'DPI'), numIn(String(Math.round(st.dpi * 100) / 100), (v) => { st.dpi = Math.max(1, v); }, '96 = 1 px per px'),
          mode === 'single' ? h('span', { class: 'xp-val dim' }, 'px') : null),
        h('div', { class: 'row xp-scales' }, h('span', { class: 'xp-l' }, 'Also at'), ...[1, 2, 3, 4].map((sc) => {
          const on = st.scales.includes(sc);
          return h('button', { class: `chip${on ? ' active' : ''}`, title: sc === 1 ? 'The base size' : `An extra file, name@${sc}x`, onclick: () => { st.scales = on ? (st.scales.length > 1 ? st.scales.filter((x) => x !== sc) : st.scales) : [...st.scales, sc].sort(); draw(); } }, `${sc}×`);
        }))));
    }
    const fmt = h('select', {}, ...FORMATS.map(([v, l]) => h('option', { value: v }, l)));
    fmt.value = st.format;
    fmt.onchange = () => { st.format = fmt.value as ExportFormat; draw(); };
    const bgCol = h('input', { type: 'color', value: st.bgColor, class: 'xp-col' });
    bgCol.oninput = () => { st.bgColor = bgCol.value; st.bg = 'color'; };
    bgCol.onchange = () => draw();
    rows.push(h('div', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, 'Format'),
      h('div', { class: 'row' }, fmt,
        st.format === 'jpg' || st.format === 'webp' ? h('label', { class: 'xp-q' }, h('span', {}, 'Quality'), numIn(String(st.quality), (v) => { st.quality = Math.max(1, Math.min(100, v)); })) : null),
      raster(st.format) ? h('div', { class: 'row' }, h('span', { class: 'xp-l' }, 'Background'),
        seg(st.bg, [['none', st.format === 'jpg' ? 'White' : 'None'], ['document', 'Document'], ['color', 'Color']], (v) => { st.bg = v; }), bgCol) : null,
      st.format === 'png' ? h('label', { class: 'check', title: 'Pixelfix-style: transparent pixels take the nearby color, so Roblox shows no dark halos when it scales the image' },
        (() => { const c = h('input', { type: 'checkbox' }); c.checked = st.bleed; c.onchange = () => { st.bleed = c.checked; }; return c; })(), h('span', {}, 'Alpha edge bleed (Roblox)')) : null));
    const nameIn = h('input', { type: 'text', value: name, class: 'xp-name' });
    nameIn.onkeydown = (e) => e.stopPropagation();
    nameIn.oninput = () => { name = nameIn.value; };
    if (mode === 'single') rows.push(h('div', { class: 'xp-sec' }, h('div', { class: 'xp-h' }, 'File name'), h('div', { class: 'row' }, nameIn, h('span', { class: 'xp-val dim' }, `.${EXT[st.format]}`))));
    else rows.push(h('p', { class: 'hint' }, `Files are named after the ${batchOf === 'objects' ? 'objects' : 'layers'}.`));
    rows.push(h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => { void busy('Exporting', run); } }, mode === 'batch' ? 'Export all' : 'Export')));
    body.replaceChildren(...rows.filter((x): x is HTMLElement => !!x));
  };

  const one = async (base: string, ids: string[] | undefined, region: Rect | undefined) => {
    if (!raster(st.format)) {
      const { exportSVG } = await import('../io/svg-export');
      download(exportSVG(s, { ids, embedProject: st.format === 'svg' }), `${safeName(base)}.svg`, 'image/svg+xml');
      return 1;
    }
    const { renderRaster } = await import('../io/png-export');
    const { encodePNG } = await import('../io/png-encode');
    let n = 0;
    for (const sc of st.scales) {
      const scale = (st.dpi / 96) * sc;
      const bgColor = st.bg === 'color' ? { color: st.bgColor, alpha: st.bgAlpha } : st.format === 'jpg' && st.bg === 'none' ? { color: '#ffffff', alpha: 1 } : undefined;
      const r = renderRaster(ed, { ids, region, scale, bleed: st.format === 'png' && st.bleed, background: st.bg === 'document', bgColor });
      if (!r) continue;
      const type = `image/${st.format === 'jpg' ? 'jpeg' : st.format}`;
      const blob = st.format === 'png' && st.bleed ? await encodePNG(r.pixels, r.width, r.height)
        : await new Promise<Blob | null>((res) => r.canvas.toBlob(res, type, st.quality / 100));
      if (blob) { download(blob, `${safeName(base)}${sc === 1 ? '' : `@${sc}x`}.${EXT[st.format]}`, type); n++; }
    }
    return n;
  };

  const run = async () => {
    remember();
    try {
      let n = 0;
      if (mode === 'single') {
        const ids = area === 'selection' ? sel : undefined;
        n = await one(name, ids, area === 'custom' ? custom : undefined);
      } else if (batchOf === 'objects') {
        for (const id of sel) n += await one(s.get(id)!.name, [id], undefined);
      } else {
        const layers = s.doc.root.filter((id) => s.get(id)?.type === 'layer');
        for (const id of layers) { const L = s.get(id) as { children: string[]; name: string; hidden?: boolean }; if (L.children.length && !L.hidden) n += await one(L.name, L.children, undefined); }
      }
      toast(n ? `Exported ${n} file${n === 1 ? '' : 's'}` : 'Nothing to export');
      if (n) close();
    } catch (e) { toast(`Export failed: ${(e as Error).message}`, 'error'); }
  };

  draw();
  const close = modal('Export', body);
}
