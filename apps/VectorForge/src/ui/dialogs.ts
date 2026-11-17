import type { Editor } from '../core/editor';
import { localBounds } from '../core/geometry/compute';
import { deleteProject, listProjects, type ProjectEntry } from '../io/project';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { evalMath } from './mathfield';
/** A number field's value, math included. */
const nv = (i: HTMLInputElement) => evalMath(i.value) ?? NaN;
import { keysFor, type Keymap } from './keymap';
import { PREFS } from './prefs';

export function modal(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void } = {}) {
  const close = () => { back.remove(); window.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const box = h('div', { class: `modal${opts.wide ? ' wide' : ''}` },
    h('header', {}, h('span', {}, title), h('button', { class: 'icon-btn small close', title: 'Close', onclick: close }, svgIcon(ICONS.close, 11))),
    body);
  const back = h('div', { class: 'modal-back', onpointerdown: (e: Event) => { if (e.target === back) close(); } }, box);
  document.body.append(back);
  window.addEventListener('keydown', esc, true);
  return close;
}

/** Live 9-slice preview: renders the node once, then stretches it with draggable size. */
export async function nineSlicePreview(ed: Editor, id: string) {
  const { rasterize } = await import('../io/png-export');
  const s = ed.store, n = s.get(id);
  const b = n && localBounds(s, id);
  if (!n?.slice || !b) return;
  const SCALE = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const out = rasterize(ed, { localNode: id, scale: SCALE, bleed: false });
  if (!out) return;
  const src = out.canvas;
  // Slice insets are relative to the geometric bounds; the raster may be padded for strokes.
  const padL = b.x - out.origin.x, padT = b.y - out.origin.y, padR = out.origin.x + out.origin.w - (b.x + b.w), padB = out.origin.y + out.origin.h - (b.y + b.h);
  const sl = n.slice;
  const canvas = h('canvas', { class: 'slice-canvas' });
  const wIn = h('input', { type: 'range', min: '0.25', max: '3', step: '0.01', value: '1.6' });
  const hIn = h('input', { type: 'range', min: '0.25', max: '3', step: '0.01', value: '0.6' });
  const info = h('div', { class: 'hint' });
  const draw = () => {
    const W = Math.round(src.width * +wIn.value), H = Math.round(src.height * +hIn.value);
    canvas.width = W + 40; canvas.height = H + 40;
    canvas.style.width = `${(W + 40) / SCALE}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#26282d'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const L = (sl.left + padL) * SCALE, T = (sl.top + padT) * SCALE, R = (sl.right + padR) * SCALE, B = (sl.bottom + padB) * SCALE;
    const sw = src.width, sh = src.height;
    const cols = [[0, L, 0, L], [L, sw - R, L, W - R], [sw - R, sw, W - R, W]];
    const rows = [[0, T, 0, T], [T, sh - B, T, H - B], [sh - B, sh, H - B, H]];
    for (const [sx0, sx1, dx0, dx1] of cols) for (const [sy0, sy1, dy0, dy1] of rows) {
      if (sx1 - sx0 <= 0 || sy1 - sy0 <= 0 || dx1 - dx0 <= 0 || dy1 - dy0 <= 0) continue;
      ctx.drawImage(src, sx0, sy0, sx1 - sx0, sy1 - sy0, 20 + dx0, 20 + dy0, dx1 - dx0, dy1 - dy0);
    }
    ctx.strokeStyle = 'rgba(61,220,151,.6)'; ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (const x of [L, W - R]) { ctx.moveTo(20 + x, 20); ctx.lineTo(20 + x, 20 + H); }
    for (const y of [T, H - B]) { ctx.moveTo(20, 20 + y); ctx.lineTo(20 + W, 20 + y); }
    ctx.stroke();
    info.textContent = `Preview ${Math.round(W / SCALE)} × ${Math.round(H / SCALE)} px — corners keep their size, edges and center stretch.`;
  };
  wIn.oninput = draw; hIn.oninput = draw;
  draw();
  modal(`9-Slice Preview — ${n.name}`, h('div', { class: 'slice-preview' },
    h('div', { class: 'slice-stage' }, canvas),
    h('div', { class: 'slider-row' }, h('label', {}, 'Width ×'), wIn),
    h('div', { class: 'slider-row' }, h('label', {}, 'Height ×'), hIn),
    info), { wide: true });
}

export async function projectsDialog(onOpen: (name: string) => void, onFile: () => void) {
  const list = h('div', { class: 'project-list' }, h('p', { class: 'hint' }, 'Loading…'));
  const close = modal('Open project', h('div', {}, list, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => { close(); onFile(); } }, 'Open file from disk…'))));
  let items: ProjectEntry[] = [];
  try { items = await listProjects(); } catch { /* OPFS unavailable */ }
  list.replaceChildren(...(items.length ? items.map((p) => h('div', { class: 'project-item' },
    h('button', { class: 'project-open', onclick: () => { close(); onOpen(p.name); } }, h('strong', {}, p.name), h('span', {}, `${new Date(p.modified).toLocaleString()} · ${(p.size / 1024).toFixed(1)} KB`)),
    h('button', { class: 'icon-btn small', title: 'Delete', onclick: async (e: Event) => { e.stopPropagation(); if (confirm(`Delete “${p.name}”?`)) { await deleteProject(p.name); (e.target as HTMLElement).closest('.project-item')?.remove(); } } }, svgIcon(ICONS.trash, 14)),
  )) : [h('p', { class: 'hint' }, 'No saved projects yet. Ctrl+S saves the current document to this browser’s private storage.')]));
}

/** Keyboard shortcuts for the active scheme, grouped by category. */
export function shortcutsDialog(keys: Keymap) {
  const groups = new Map<string, HTMLElement[]>();
  for (const a of keys.actions.values()) {
    const ks = keysFor(a.id);
    if (!ks.length) continue;
    if (!groups.has(a.cat)) groups.set(a.cat, []);
    groups.get(a.cat)!.push(h('div', { class: 'shortcut' }, h('span', {}, a.label), h('span', {}, ...ks.map((k) => h('kbd', {}, k)))));
  }
  const extra: [string, string][] = [
    ['Space-drag / middle-drag', 'Pan'], ['Ctrl+wheel', 'Zoom'], ['Arrows (Shift ×10, Alt 1 screen px)', 'Move'], ['Alt+click', 'Select below'], ['Ctrl+click', 'Select inside a group'],
    ['Shift (rotating)', 'Snap to 15°'], ['Ctrl (drawing)', 'Square / circle / snap angle'], ['Shift (drawing)', 'From the center'], ['Alt (dragging)', 'No snapping'],
  ];
  modal(`Keyboard shortcuts — ${PREFS.keyScheme === 'illustrator' ? 'Illustrator' : 'Inkscape'} keys`, h('div', { class: 'shortcuts' },
    ...[...groups].map(([cat, rows]) => h('div', { class: 'sc-group' }, h('h4', {}, cat), ...rows)),
    h('div', { class: 'sc-group' }, h('h4', {}, 'Mouse'), ...extra.map(([k, d]) => h('div', { class: 'shortcut' }, h('span', {}, d), h('span', {}, h('kbd', {}, k)))))), { wide: true });
}

function field(label: string, value: string | number, opts: Record<string, string> = {}) {
  const inp = h('input', { type: 'number', value: String(value), step: 'any', ...opts });
  inp.onkeydown = (e) => e.stopPropagation();
  return { inp, row: h('div', { class: 'prow' }, h('label', {}, label), inp) };
}

/** Illustrator-style numeric transform (Alt+click with Rotate/Reflect/Scale/Shear): OK or Copy. */
export function numericTransformDialog(kind: 'rotate' | 'reflect' | 'scale' | 'shear', run: (v: Record<string, number | string>, copy: boolean) => void) {
  const rows: HTMLElement[] = [];
  const get: Record<string, () => number | string> = {};
  if (kind === 'rotate') { const f = field('Angle (°)', 90); rows.push(f.row); get.angle = () => nv(f.inp); }
  if (kind === 'scale') {
    const u = field('Uniform (%)', 100), x = field('Horizontal (%)', 100), y = field('Vertical (%)', 100);
    const uni = h('input', { type: 'checkbox' }); uni.checked = true;
    const sync = () => { x.row.style.display = y.row.style.display = uni.checked ? 'none' : ''; u.row.style.display = uni.checked ? '' : 'none'; };
    uni.onchange = sync; sync();
    rows.push(h('label', { class: 'check' }, uni, h('span', {}, 'Uniform')), u.row, x.row, y.row);
    get.sx = () => (uni.checked ? nv(u.inp) : nv(x.inp)); get.sy = () => (uni.checked ? nv(u.inp) : nv(y.inp));
  }
  if (kind === 'reflect') {
    const sel = h('select', {}, h('option', { value: 'h' }, 'Horizontal axis'), h('option', { value: 'v' }, 'Vertical axis'), h('option', { value: 'a' }, 'Angle'));
    const a = field('Angle (°)', 45);
    sel.onchange = () => { a.row.style.display = sel.value === 'a' ? '' : 'none'; }; sel.onchange(new Event('change'));
    rows.push(h('div', { class: 'prow' }, h('label', {}, 'Axis'), sel), a.row);
    get.axis = () => (sel.value === 'a' ? nv(a.inp) : sel.value);
  }
  if (kind === 'shear') {
    const a = field('Shear angle (°)', 15);
    const sel = h('select', {}, h('option', { value: 'h' }, 'Horizontal'), h('option', { value: 'v' }, 'Vertical'));
    rows.push(a.row, h('div', { class: 'prow' }, h('label', {}, 'Axis'), sel));
    get.shear = () => nv(a.inp); get.shearAxis = () => sel.value;
  }
  const values = () => Object.fromEntries(Object.entries(get).map(([k, f]) => [k, f()]));
  const close = modal(kind[0].toUpperCase() + kind.slice(1), h('div', { class: 'form' }, ...rows,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => { run(values(), true); close(); } }, 'Copy'), h('button', { class: 'btn primary', onclick: () => { run(values(), false); close(); } }, 'OK'))));
  setTimeout(() => (rows[0].querySelector('input') as HTMLInputElement | null)?.select(), 30);
}

/** Corner options (double-click a corner widget): radius and style. */
export function cornerDialog(r: number, style: string, apply: (r: number, style: 'round' | 'inverted' | 'chamfer') => void) {
  const f = field('Radius (px)', Math.round(r * 100) / 100, { min: '0' });
  const sel = h('select', {}, h('option', { value: 'round' }, 'Round'), h('option', { value: 'inverted' }, 'Inverted round'), h('option', { value: 'chamfer' }, 'Chamfer'));
  sel.value = style;
  const close = modal('Corners', h('div', { class: 'form' }, h('div', { class: 'prow' }, h('label', {}, 'Corner'), sel), f.row,
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => { apply(Math.max(0, nv(f.inp) || 0), sel.value as 'round'); close(); } }, 'OK'))));
  setTimeout(() => f.inp.select(), 30);
}

/** Click (without dragging) with a shape tool: exact size. */
export function sizeDialog(title: string, done: (w: number, h: number) => void) {
  const w = field('Width (px)', 100, { min: '0.01' }), hh = field('Height (px)', 100, { min: '0.01' });
  const ok = () => { done(Math.max(0.01, nv(w.inp) || 100), Math.max(0.01, nv(hh.inp) || 100)); close(); };
  [w.inp, hh.inp].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); }));
  const close = modal(title, h('div', { class: 'form' }, w.row, hh.row, h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: ok }, 'OK'))));
  setTimeout(() => w.inp.select(), 30);
}

export interface DocSpec { name: string; width: number; height: number; background: { color: string; alpha: number } }

/** Document size presets for the New Document dialog (Roblox UI sizes first). */
export const DOC_PRESETS: { group: string; name: string; w: number; h: number }[] = [
  { group: 'Roblox UI', name: 'Icon', w: 512, h: 512 },
  { group: 'Roblox UI', name: 'Small icon', w: 128, h: 128 },
  { group: 'Roblox UI', name: 'Button', w: 400, h: 120 },
  { group: 'Roblox UI', name: 'Radial menu', w: 800, h: 800 },
  { group: 'Roblox UI', name: 'HUD (1080p)', w: 1920, h: 1080 },
  { group: 'Roblox UI', name: 'Phone (landscape)', w: 1334, h: 750 },
  { group: 'Roblox UI', name: 'Game thumbnail', w: 1920, h: 1080 },
  { group: 'Roblox UI', name: 'Game icon', w: 1024, h: 1024 },
  { group: 'Web', name: 'Web (1366)', w: 1366, h: 768 },
  { group: 'Web', name: 'Favicon', w: 64, h: 64 },
  { group: 'Print', name: 'A4 (96 dpi)', w: 794, h: 1123 },
  { group: 'Print', name: 'Letter (96 dpi)', w: 816, h: 1056 },
];

function sizeRows(spec: DocSpec) {
  const name = h('input', { type: 'text', value: spec.name });
  name.onkeydown = (e) => e.stopPropagation();
  const w = field('Width (px)', spec.width, { min: '1' }), hh = field('Height (px)', spec.height, { min: '1' });
  const orient = h('div', { class: 'seg' });
  const paintOrient = () => {
    const land = nv(w.inp) >= nv(hh.inp);
    orient.replaceChildren(
      h('button', { class: `icon-btn${!land ? ' active' : ''}`, title: 'Portrait', onclick: () => { if (land) swap(); } }, h('i', { class: 'orient p' })),
      h('button', { class: `icon-btn${land ? ' active' : ''}`, title: 'Landscape', onclick: () => { if (!land) swap(); } }, h('i', { class: 'orient l' })));
  };
  const swap = () => { const t = w.inp.value; w.inp.value = hh.inp.value; hh.inp.value = t; paintOrient(); };
  w.inp.oninput = hh.inp.oninput = paintOrient;
  paintOrient();
  const bg = h('select', {}, h('option', { value: 'none' }, 'Transparent'), h('option', { value: 'white' }, 'White'), h('option', { value: 'color' }, 'Color…'));
  const col = h('input', { type: 'color', value: spec.background.color });
  bg.value = spec.background.alpha <= 0 ? 'none' : spec.background.color.toLowerCase() === '#ffffff' ? 'white' : 'color';
  const syncBg = () => { col.style.display = bg.value === 'color' ? '' : 'none'; };
  bg.onchange = syncBg; syncBg();
  const rows = [
    h('div', { class: 'prow' }, h('label', {}, 'Name'), name),
    w.row, hh.row,
    h('div', { class: 'prow' }, h('label', {}, 'Orientation'), orient),
    h('div', { class: 'prow' }, h('label', {}, 'Background'), h('div', { class: 'row' }, bg, col)),
  ];
  const read = (): DocSpec => ({
    name: name.value.trim() || 'Untitled',
    width: Math.max(1, Math.round(nv(w.inp) || spec.width)), height: Math.max(1, Math.round(nv(hh.inp) || spec.height)),
    background: bg.value === 'none' ? { color: '#ffffff', alpha: 0 } : { color: bg.value === 'white' ? '#ffffff' : col.value, alpha: 1 },
  });
  const setSize = (W: number, H: number) => { w.inp.value = String(W); hh.inp.value = String(H); paintOrient(); };
  return { rows, read, setSize, name };
}

/** File › New (and the "+" on the document tabs): Illustrator's New Document dialog, compact. */
export function newDocumentDialog(last: DocSpec, create: (spec: DocSpec) => void) {
  const form = sizeRows(last);
  let picked: HTMLElement | null = null;
  const groups = [...new Set(DOC_PRESETS.map((p) => p.group))];
  const presets = h('div', { class: 'nd-presets' }, ...groups.map((g) => h('div', { class: 'nd-group' }, h('h4', {}, g),
    h('div', { class: 'nd-grid' }, ...DOC_PRESETS.filter((p) => p.group === g).map((p) => {
      const k = Math.min(34 / p.w, 26 / p.h);
      const card = h('button', { class: 'nd-card', title: `${p.w} × ${p.h} px` },
        h('span', { class: 'nd-thumb' }, h('i', { style: { width: `${Math.max(4, p.w * k)}px`, height: `${Math.max(4, p.h * k)}px` } })),
        h('b', {}, p.name), h('small', {}, `${p.w} × ${p.h}`));
      card.onclick = () => { picked?.classList.remove('on'); card.classList.add('on'); picked = card; form.setSize(p.w, p.h); };
      card.ondblclick = () => ok();
      return card;
    })))));
  const ok = () => { create(form.read()); close(); };
  const body = h('div', { class: 'nd' }, presets, h('div', { class: 'nd-side form' }, h('h4', {}, 'Preset details'), ...form.rows,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Close'), h('button', { class: 'btn primary', onclick: ok }, 'Create'))));
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  const close = modal('New Document', body, { wide: true });
  setTimeout(() => form.name.select(), 30);
}

/** File › Document Setup: name, artboard size and background of the open document. */
export function documentSetupDialog(cur: DocSpec, apply: (spec: DocSpec) => void) {
  const form = sizeRows(cur);
  const ok = () => { apply(form.read()); close(); };
  const body = h('div', { class: 'form' }, ...form.rows, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'OK')));
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  const close = modal('Document Setup', body);
}
