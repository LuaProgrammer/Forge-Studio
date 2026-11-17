// New Document and Document Setup (Illustrator's New Document window, without the AI and stock parts): category tabs
// along the top, big preset cards on a checkered board, and Preset Details on the right — name (save as a preset),
// width and height with their unit beside the number, orientation, bleed, background, and Advanced Options (color
// mode, raster resolution, preview mode, seamless texture). Document Setup is the same window with Apply.
import { fromUnit, toUnit, UNIT_LIST, type Unit } from '../core/units';
import { askText, modal, type DocSpec } from './dialogs';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { evalMath } from './mathfield';
import { PREFS, setPrefs } from './prefs';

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

export interface DocSpecX extends DocSpec {
  bleed?: { top: number; right: number; bottom: number; left: number };
  colorMode?: 'rgb' | 'cmyk';
  ppi?: number;
  seamless?: boolean;
  preview?: 'default' | 'pixel' | 'outline';
}

export function documentDialog(mode: 'new' | 'setup', spec: DocSpecX, done: (s: DocSpecX) => void) {
  const st: DocSpecX = { bleed: { top: 0, right: 0, bottom: 0, left: 0 }, colorMode: 'rgb', ppi: 96, seamless: false, preview: 'default', ...spec, unit: spec.unit ?? 'px' };
  let unit: Unit = st.unit!;
  let useTemplate = mode === 'new' && !!PREFS.template && spec.template !== false;
  let cat: Cat = mode === 'new' && (PREFS.recentDocs?.length || PREFS.template) ? 'recent' : 'roblox';
  let pickedKey = useTemplate ? 'template' : '';
  let linked = true;
  let adv = PREFS.docAdvanced ?? false;

  const recent = (): Preset[] => [
    ...(mode === 'new' && PREFS.template ? [templatePreset()] : []),
    ...(PREFS.recentDocs ?? []).map((r) => ({ name: r.name, w: r.w, h: r.h, unit: r.unit as Unit, seamless: r.seamless })),
  ];
  const saved = (): Preset[] => (PREFS.docPresets ?? []).map((p) => ({ name: p.name, w: p.w, h: p.h, unit: p.unit, seamless: p.seamless, mine: true }));
  const list = (): Preset[] => (cat === 'recent' ? recent() : cat === 'saved' ? saved() : BUILTIN[cat]);

  const tabs = h('div', { class: 'ndx-tabs' });
  const grid = h('div', { class: 'ndx-grid' });
  const side = h('div', { class: 'ndx-side' });
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const fmt = (p: Preset) => { const u = p.unit ?? 'px'; return `${r3(toUnit(p.w, u))} × ${r3(toUnit(p.h, u))} ${u}`; };

  /** A page-shaped icon in proportion, big enough to read (Illustrator's preset art). */
  const art = (p: Preset) => {
    const k = Math.min(110 / p.w, 74 / p.h), w = Math.max(14, p.w * k), hh = Math.max(14, p.h * k);
    if (p.template) return h('span', { class: 'ndx-art' }, h('span', { class: 'ndx-page tpl', style: { width: '74px', height: '74px' } }, svgIcon(ICONS.docSetup, 30)));
    return h('span', { class: 'ndx-art' }, h('span', { class: `ndx-page${p.seamless ? ' seam' : ''}`, style: { width: `${w}px`, height: `${hh}px` } }, h('i', {})));
  };

  const paintTabs = () => tabs.replaceChildren(...CATS.map(([k, l]) => h('button', { class: `ndx-tab${cat === k ? ' on' : ''}`, onclick: () => { cat = k; paintTabs(); paintGrid(); } },
    k === 'recent' ? svgIcon(ICONS.undo, 13) : null, l)));

  const pick = (p: Preset, key: string) => {
    pickedKey = key;
    useTemplate = !!p.template;
    if (p.unit) unit = p.unit;
    st.width = p.w; st.height = p.h; st.seamless = !!p.seamless;
    paintGrid(); paintSide();
  };

  const paintGrid = () => {
    const ps = list();
    const head = h('div', { class: 'ndx-head' }, h('span', {}, `${CATS.find((c) => c[0] === cat)![1].toUpperCase()} (${ps.length})`),
      cat === 'saved' ? h('span', { class: 'hint' }, 'Save one with the icon beside the name') : null);
    grid.replaceChildren(head, ps.length ? h('div', { class: 'ndx-cards' }, ...ps.map((p, i) => {
      const key = p.template ? 'template' : `${cat}:${i}`;
      const card = h('button', { class: `ndx-card${pickedKey === key ? ' on' : ''}`, title: p.template ? 'File › Template › Save as Default Template' : fmt(p) },
        art(p), h('b', {}, p.template ? 'Default template' : p.name), h('small', {}, fmt(p)));
      card.onclick = () => pick(p, key);
      card.ondblclick = () => { pick(p, key); ok(); };
      if (p.mine) {
        const del = h('span', { class: 'ndx-del', title: 'Delete this preset' }, svgIcon(ICONS.close, 9));
        del.onclick = (e) => { e.stopPropagation(); setPrefs({ docPresets: (PREFS.docPresets ?? []).filter((x) => x.name !== p.name) }); paintGrid(); };
        card.append(del);
      }
      return card;
    })) : h('p', { class: 'hint ndx-empty' }, cat === 'saved' ? 'No saved presets yet.' : 'Nothing here yet: documents you make show up here.'));
  };

  /** A number with its unit written beside it, inside the box. */
  const numBox = (get: () => number, set: (v: number) => void, u: () => string, o: { min?: number; title?: string } = {}) => {
    const inp = h('input', { type: 'number', value: String(r3(get())), step: '1', title: o.title ?? '' });
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { inp.blur(); } };
    inp.onchange = () => { const v = evalMath(inp.value); if (v !== null) set(Math.max(o.min ?? -Infinity, v)); paintSide(); };
    return h('label', { class: 'ndx-num' }, inp, h('span', {}, u()));
  };
  const sel = <T extends string>(opts: [T, string][], get: () => T, set: (v: T) => void) => {
    const s = h('select', {}, ...opts.map(([v, l]) => h('option', { value: v }, l)));
    s.value = get();
    s.onchange = () => { set(s.value as T); paintSide(); };
    return s;
  };
  const lab = (t: string) => h('div', { class: 'ndx-lab' }, t);

  const paintSide = () => {
    const name = h('input', { type: 'text', value: st.name, class: 'ndx-name', spellcheck: 'false' });
    name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); };
    name.oninput = () => { st.name = name.value; };
    const savePreset = h('button', { class: 'icon-btn', title: 'Save these settings as a preset (Saved tab)' }, svgIcon(ICONS.download, 16));
    savePreset.onclick = () => askText('Save preset', 'Preset name', `${r3(toUnit(st.width, unit))} × ${r3(toUnit(st.height, unit))} ${unit}`, (n) => {
      setPrefs({ docPresets: [...(PREFS.docPresets ?? []).filter((x) => x.name !== n), { name: n, w: st.width, h: st.height, unit, seamless: st.seamless }] });
      cat = 'saved'; paintTabs(); paintGrid();
    });
    const land = st.width >= st.height;
    const swap = () => { const t = st.width; st.width = st.height; st.height = t; pickedKey = ''; paintGrid(); paintSide(); };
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
    const col = h('input', { type: 'color', value: st.background.color, class: 'ndx-col', title: 'Background color' });
    col.oninput = () => { st.background = { color: col.value, alpha: 1 }; };
    col.onchange = () => paintSide();
    const swatch = h('button', { class: 'ndx-sw', title: 'Background color', onclick: () => col.click() }, h('i', { style: { background: st.background.alpha > 0 ? st.background.color : '' } }));
    const advHead = h('button', { class: `ndx-adv${adv ? ' open' : ''}`, onclick: () => { adv = !adv; setPrefs({ docAdvanced: adv }); paintSide(); } }, svgIcon(ICONS.caret, 9), 'Advanced Options');
    side.replaceChildren(
      h('div', { class: 'ndx-h' }, 'PRESET DETAILS'),
      h('div', { class: 'ndx-namerow' }, name, savePreset),
      lab('Width'), h('div', { class: 'ndx-two' }, numBox(() => toUnit(st.width, unit), (v) => { st.width = Math.max(1, fromUnit(v, unit)); pickedKey = ''; }, () => unit, { min: 0.001 }), unitSel),
      h('div', { class: 'ndx-two' }, lab('Height'), lab('Orientation')),
      h('div', { class: 'ndx-two' }, numBox(() => toUnit(st.height, unit), (v) => { st.height = Math.max(1, fromUnit(v, unit)); pickedKey = ''; }, () => unit, { min: 0.001 }), orient),
      lab('Bleed'),
      h('div', { class: 'ndx-bleed' }, bleedBox('top', 'Top'), bleedBox('bottom', 'Bottom'), link, bleedBox('left', 'Left'), bleedBox('right', 'Right')),
      lab('Background Contents'),
      h('div', { class: 'ndx-two ndx-bgrow' }, sel([['none', 'Transparent'], ['white', 'White'], ['color', 'Color']], () => bgMode, (v) => {
        st.background = v === 'none' ? { color: st.background.color, alpha: 0 } : v === 'white' ? { color: '#ffffff', alpha: 1 } : { color: st.background.color.toLowerCase() === '#ffffff' ? '#808080' : st.background.color, alpha: 1 };
      }), swatch, col),
      advHead,
      ...(adv ? [
        lab('Color Mode'), sel([['rgb', 'RGB Color'], ['cmyk', 'CMYK Color']], () => st.colorMode!, (v) => { st.colorMode = v; }),
        lab('Raster Effects'), sel([['96', 'Screen (96 ppi)'], ['150', 'Medium (150 ppi)'], ['300', 'High (300 ppi)']], () => String(st.ppi) as '96', (v) => { st.ppi = +v; }),
        lab('Preview Mode'), sel([['default', 'Default'], ['pixel', 'Pixel'], ['outline', 'Outline']], () => st.preview!, (v) => { st.preview = v; }),
        h('label', { class: 'check ndx-seam', title: 'Inkscape’s seamless pattern: the page is shown tiled around itself' }, (() => { const c = h('input', { type: 'checkbox' }); c.checked = !!st.seamless; c.onchange = () => { st.seamless = c.checked; }; return c; })(), h('span', {}, 'Seamless texture (show the page tiled)')),
      ] : []),
      h('span', { class: 'ndx-fill' }),
      h('div', { class: 'ndx-btns' }, h('button', { class: 'btn primary', onclick: ok }, mode === 'new' ? 'Create' : 'Apply'), h('button', { class: 'btn', onclick: () => close() }, 'Close')));
  };

  const ok = () => {
    const out: DocSpecX = { ...st, name: st.name.trim() || 'Untitled', unit, template: useTemplate, width: Math.round(st.width * 100) / 100, height: Math.round(st.height * 100) / 100 };
    if (mode === 'new' && !out.template) setPrefs({ recentDocs: [{ name: `${r3(toUnit(out.width, unit))} × ${r3(toUnit(out.height, unit))}`, w: out.width, h: out.height, unit, seamless: out.seamless }, ...(PREFS.recentDocs ?? []).filter((r) => !(r.w === out.width && r.h === out.height && r.unit === unit))].slice(0, 10) });
    close();
    done(out);
  };

  paintTabs(); paintGrid(); paintSide();
  const body = h('div', { class: 'ndx' }, h('div', { class: 'ndx-main' }, tabs, grid), side);
  const close = modal(mode === 'new' ? 'New Document' : 'Document Setup', body, { wide: true });
}

function templatePreset(): Preset {
  let w = 512, hh = 512;
  try { const d = JSON.parse(PREFS.template!) as { width: number; height: number }; w = d.width; hh = d.height; } catch { /* old */ }
  return { name: 'Default template', w, h: hh, template: true };
}
