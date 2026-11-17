import type { Editor } from '../core/editor';
import { localBounds } from '../core/geometry/compute';
import { deleteProject, listProjects, type ProjectEntry } from '../io/project';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { evalMath } from './mathfield';
import { fromUnit, toUnit, UNIT_LIST, type Unit } from '../core/units';
/** A number field's value, math included. */
const nv = (i: HTMLInputElement) => evalMath(i.value) ?? NaN;
import { keysFor, type Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';

export function modal(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void; resizable?: boolean } = {}) {
  const close = () => { back.remove(); window.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const box = h('div', { class: `modal${opts.wide ? ' wide' : ''}` },
    h('header', {}, h('span', {}, title), h('button', { class: 'icon-btn small close', title: 'Close', onclick: close }, svgIcon(ICONS.close, 11))),
    body);
  const back = h('div', { class: 'modal-back', onpointerdown: (e: Event) => { if (e.target === back) close(); } }, box);
  // Drag the window by its title bar (it stays inside the screen).
  const head = box.querySelector('header') as HTMLElement;
  let ox = 0, oy = 0;
  head.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button') || e.button !== 0) return;
    e.preventDefault();
    head.setPointerCapture(e.pointerId);
    const x0 = e.clientX - ox, y0 = e.clientY - oy, r = box.getBoundingClientRect();
    const mv = (ev: PointerEvent) => {
      const nx = ev.clientX - x0, ny = ev.clientY - y0;
      ox = Math.max(-r.left - r.width + 80, Math.min(window.innerWidth - r.right + r.width - 80, nx));
      oy = Math.max(-r.top, Math.min(window.innerHeight - r.top - 30, ny));
      box.style.transform = `translate(${ox}px, ${oy}px)`;
    };
    const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); };
    head.addEventListener('pointermove', mv);
    head.addEventListener('pointerup', up);
  });
  // Every window can be resized from its corner (or edges); it keeps that size while open.
  const rz = h('div', { class: 'modal-rz', title: 'Drag to resize' });
  rz.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    rz.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    box.classList.add('sized');
    box.style.maxHeight = 'none';
    const mv = (ev: PointerEvent) => {
      // The box is centered, so it grows both ways: double the pointer travel keeps the corner under the pointer.
      box.style.width = `${Math.max(260, Math.min(window.innerWidth - 16, r.width + (ev.clientX - x0) * 2))}px`;
      box.style.height = `${Math.max(140, Math.min(window.innerHeight - 16, r.height + (ev.clientY - y0) * 2))}px`;
    };
    const up = () => { rz.removeEventListener('pointermove', mv); rz.removeEventListener('pointerup', up); };
    rz.addEventListener('pointermove', mv);
    rz.addEventListener('pointerup', up);
  });
  box.append(rz);
  document.body.append(back);
  window.addEventListener('keydown', esc, true);
  return close;
}

/**
 * 9-slice (Roblox): one window. Drag the four center limits on the source (left) and see the stretched result (right,
 * drag its corner or use the sliders). Background: checkerboard, none or a color. OK keeps the limits.
 */
export async function nineSlicePreview(ed: Editor, id: string) {
  const { rasterize } = await import('../io/png-export');
  const s = ed.store, n = s.get(id);
  const b = n && localBounds(s, id);
  if (!n || !b) return;
  const SCALE = Math.max(1, Math.round(window.devicePixelRatio || 1));
  const out = rasterize(ed, { localNode: id, scale: SCALE, bleed: false });
  if (!out) return;
  const src = out.canvas;
  // Slice insets are relative to the geometric bounds; the raster may be padded for strokes.
  const padL = b.x - out.origin.x, padT = b.y - out.origin.y, padR = out.origin.x + out.origin.w - (b.x + b.w), padB = out.origin.y + out.origin.h - (b.y + b.h);
  const def = Math.round(Math.min(b.w, b.h) / 4);
  const sl = { ...(n.slice?.left || n.slice?.right || n.slice?.top || n.slice?.bottom ? n.slice : { left: def, top: def, right: def, bottom: def }), enabled: true };
  const clampSl = () => {
    for (const k of ['left', 'top', 'right', 'bottom'] as const) sl[k] = Math.max(0, Math.round(sl[k]));
    if (sl.left + sl.right > b.w) sl.right = Math.max(0, b.w - sl.left);
    if (sl.top + sl.bottom > b.h) sl.bottom = Math.max(0, b.h - sl.top);
  };
  let bg: { mode: 'checker' | 'none' | 'color'; color: string } = { mode: 'checker', color: '#808080', ...(PREFS.sliceBg ?? {}) };
  const paintBg = (ctx: CanvasRenderingContext2D, w: number, hh: number) => {
    if (bg.mode === 'color') { ctx.fillStyle = bg.color; ctx.fillRect(0, 0, w, hh); return; }
    ctx.fillStyle = bg.mode === 'checker' ? '#cfcfcf' : '#26282d'; ctx.fillRect(0, 0, w, hh);
    if (bg.mode !== 'checker') return;
    ctx.fillStyle = '#ffffff';
    const c = 8 * SCALE;
    for (let y = 0; y < hh; y += c) for (let x = (y / c) % 2 ? c : 0; x < w; x += c * 2) ctx.fillRect(x, y, c, c);
  };
  // Source view, fit into 240 px; the limits are dragged here.
  const fit = Math.min(8, 240 / Math.max(src.width / SCALE, src.height / SCALE));
  const srcC = h('canvas', { class: 'ns-src' });
  srcC.width = Math.round(src.width * fit); srcC.height = Math.round(src.height * fit);
  srcC.style.width = `${srcC.width / SCALE}px`;
  const resC = h('canvas', { class: 'ns-res' });
  let rw = Math.round(src.width / SCALE * 1.6), rh = Math.round(src.height / SCALE * 0.7);
  const fields: Record<string, HTMLInputElement> = {};
  const info = h('span', { class: 'hint' });
  const toSrc = (v: number) => v * SCALE * fit;
  const lines = () => ({ x1: toSrc(sl.left + padL), x2: srcC.width - toSrc(sl.right + padR), y1: toSrc(sl.top + padT), y2: srcC.height - toSrc(sl.bottom + padB) });
  const draw = () => {
    clampSl();
    let ctx = srcC.getContext('2d')!;
    paintBg(ctx, srcC.width, srcC.height);
    ctx.imageSmoothingEnabled = fit < 1;
    ctx.drawImage(src, 0, 0, srcC.width, srcC.height);
    const L = lines();
    ctx.fillStyle = 'rgba(77,141,255,.14)'; ctx.fillRect(L.x1, L.y1, L.x2 - L.x1, L.y2 - L.y1);
    ctx.strokeStyle = '#4c8dff'; ctx.lineWidth = SCALE;
    ctx.beginPath();
    for (const x of [L.x1, L.x2]) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, srcC.height); }
    for (const y of [L.y1, L.y2]) { ctx.moveTo(0, y + 0.5); ctx.lineTo(srcC.width, y + 0.5); }
    ctx.stroke();
    // Stretched result.
    const W = rw * SCALE, H = rh * SCALE;
    resC.width = W + 24 * SCALE; resC.height = H + 24 * SCALE;
    resC.style.width = `${resC.width / SCALE}px`;
    ctx = resC.getContext('2d')!;
    paintBg(ctx, resC.width, resC.height);
    const l = (sl.left + padL) * SCALE, t = (sl.top + padT) * SCALE, r = (sl.right + padR) * SCALE, bo = (sl.bottom + padB) * SCALE;
    const sw = src.width, sh = src.height, o = 12 * SCALE;
    const cols = [[0, l, 0, l], [l, sw - r, l, W - r], [sw - r, sw, W - r, W]];
    const rows = [[0, t, 0, t], [t, sh - bo, t, H - bo], [sh - bo, sh, H - bo, H]];
    for (const [sx0, sx1, dx0, dx1] of cols) for (const [sy0, sy1, dy0, dy1] of rows) {
      if (sx1 - sx0 <= 0 || sy1 - sy0 <= 0 || dx1 - dx0 <= 0 || dy1 - dy0 <= 0) continue;
      ctx.drawImage(src, sx0, sy0, sx1 - sx0, sy1 - sy0, o + dx0, o + dy0, dx1 - dx0, dy1 - dy0);
    }
    // Resize grip at the bottom right corner.
    ctx.fillStyle = '#4c8dff'; ctx.fillRect(o + W - 3 * SCALE, o + H - 3 * SCALE, 7 * SCALE, 7 * SCALE);
    for (const k of ['left', 'top', 'right', 'bottom'] as const) if (fields[k] && document.activeElement !== fields[k]) fields[k].value = String(sl[k]);
    info.textContent = `${rw} × ${rh} px`;
    wIn.value = String(rw); hIn.value = String(rh);
  };
  // Drag the limits on the source.
  srcC.onpointerdown = (e) => {
    const r = srcC.getBoundingClientRect(), k = srcC.width / r.width;
    const at = (ev: PointerEvent) => ({ x: (ev.clientX - r.left) * k, y: (ev.clientY - r.top) * k });
    const p = at(e), L = lines(), tol = 6 * k;
    const which = ([['left', Math.abs(p.x - L.x1)], ['right', Math.abs(p.x - L.x2)], ['top', Math.abs(p.y - L.y1)], ['bottom', Math.abs(p.y - L.y2)]] as const).filter(([, d]) => d <= tol).sort((a2, b2) => a2[1] - b2[1]).map(([w]) => w);
    if (!which.length) return;
    srcC.setPointerCapture(e.pointerId);
    const grabX = which.find((w) => w === 'left' || w === 'right'), grabY = which.find((w) => w === 'top' || w === 'bottom');
    srcC.onpointermove = (ev) => {
      const q = at(ev), u = (v: number) => v / (SCALE * fit);
      if (grabX === 'left') sl.left = u(q.x) - padL;
      if (grabX === 'right') sl.right = u(srcC.width - q.x) - padR;
      if (grabY === 'top') sl.top = u(q.y) - padT;
      if (grabY === 'bottom') sl.bottom = u(srcC.height - q.y) - padB;
      draw();
    };
    srcC.onpointerup = () => { srcC.onpointermove = srcC.onpointerup = null; };
  };
  srcC.onpointermove = (e) => {
    const r = srcC.getBoundingClientRect(), k = srcC.width / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k, L = lines(), tol = 6 * k;
    const nx = Math.min(Math.abs(x - L.x1), Math.abs(x - L.x2)) <= tol, ny = Math.min(Math.abs(y - L.y1), Math.abs(y - L.y2)) <= tol;
    srcC.style.cursor = nx && ny ? 'move' : nx ? 'col-resize' : ny ? 'row-resize' : 'default';
  };
  // Drag the result's corner to resize it.
  resC.onpointerdown = (e) => {
    resC.setPointerCapture(e.pointerId);
    const x0 = e.clientX, y0 = e.clientY, w0 = rw, h0 = rh;
    resC.onpointermove = (ev) => { rw = Math.max(1, Math.min(1200, Math.round(w0 + ev.clientX - x0))); rh = Math.max(1, Math.min(900, Math.round(h0 + ev.clientY - y0))); draw(); };
    resC.onpointerup = () => { resC.onpointermove = resC.onpointerup = null; };
  };
  resC.style.cursor = 'nwse-resize';
  const wIn = h('input', { type: 'range', min: '1', max: '1200', step: '1' }), hIn = h('input', { type: 'range', min: '1', max: '900', step: '1' });
  wIn.oninput = () => { rw = +wIn.value; draw(); }; hIn.oninput = () => { rh = +hIn.value; draw(); };
  const inset = (k: 'left' | 'top' | 'right' | 'bottom', label: string) => {
    const f = h('input', { type: 'number', value: String(sl[k]), class: 'ns-num' });
    f.onkeydown = (e) => e.stopPropagation();
    f.onchange = () => { const v = evalMath(f.value); if (v !== null) { sl[k] = v; draw(); } };
    fields[k] = f;
    return h('label', { class: 'ns-in' }, h('span', {}, label), f);
  };
  const bgBtns = h('div', { class: 'seg' });
  const col = h('input', { type: 'color', value: bg.color, class: 'ns-col' });
  const paintBtns = () => bgBtns.replaceChildren(...(['checker', 'none', 'color'] as const).map((m) => h('button', { class: `btn small${bg.mode === m ? ' active' : ''}`, onclick: () => { bg = { ...bg, mode: m }; setPrefs({ sliceBg: bg }); paintBtns(); draw(); if (m === 'color') col.click(); } }, { checker: 'Checkered', none: 'None', color: 'Color' }[m])), col);
  col.oninput = () => { bg = { mode: 'color', color: col.value }; setPrefs({ sliceBg: bg }); paintBtns(); draw(); };
  paintBtns();
  draw();
  const close = modal(`9-Slice — ${n.name}`, h('div', { class: 'slice-preview' },
    h('div', { class: 'ns-stage' },
      h('div', { class: 'ns-col1' }, h('div', { class: 'ns-cap' }, 'Source — drag the center limits'), srcC,
        h('div', { class: 'ns-insets' }, inset('left', 'L'), inset('top', 'T'), inset('right', 'R'), inset('bottom', 'B'))),
      h('div', { class: 'ns-col2' }, h('div', { class: 'ns-cap' }, 'Stretched — drag the corner'), h('div', { class: 'ns-resbox' }, resC))),
    h('div', { class: 'slider-row' }, h('label', {}, 'Width'), wIn, h('label', {}, 'Height'), hIn, info),
    h('div', { class: 'row' }, h('span', { class: 'ns-cap' }, 'Background'), bgBtns, h('span', { style: { flex: '1' } }),
      h('button', { class: 'btn', title: 'Copy the Roblox ScaleType and SliceCenter for an ImageLabel', onclick: async () => {
        clampSl();
        const w = Math.round(b.w + padL + padR), hh = Math.round(b.h + padT + padB);
        const lua = `ScaleType = Enum.ScaleType.Slice\nSliceCenter = Rect.new(${Math.round(sl.left + padL)}, ${Math.round(sl.top + padT)}, ${w - Math.round(sl.right + padR)}, ${hh - Math.round(sl.bottom + padB)})`;
        try { await navigator.clipboard.writeText(lua); toast('SliceCenter copied'); } catch { toast(lua); }
      } }, 'Copy SliceCenter'),
      ...(n.slice?.enabled ? [h('button', { class: 'btn', onclick: () => { s.update(id, { slice: undefined }); s.commit('Remove 9-slice'); close(); } }, 'Remove')] : []),
      h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => { clampSl(); s.update(id, { slice: { ...sl } }); s.commit('9-slice'); close(); } }, 'OK'))), { wide: true });
  draw();
}

export async function projectsDialog(onOpen: (name: string) => void, onFile: () => void) {
  const list = h('div', { class: 'project-list' }, h('p', { class: 'hint' }, 'Loading…'));
  const close = modal('Open project', h('div', {}, list, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => { close(); onFile(); } }, 'Open file from disk…'))));
  let items: ProjectEntry[] = [];
  try { items = await listProjects(); } catch { /* OPFS unavailable */ }
  list.replaceChildren(...(items.length ? items.map((p) => h('div', { class: 'project-item' },
    h('button', { class: 'project-open', onclick: () => { close(); onOpen(p.name); } }, h('strong', {}, p.name), h('span', {}, `${new Date(p.modified).toLocaleString()} · ${(p.size / 1024).toFixed(1)} KB`)),
    h('button', { class: 'icon-btn small', title: 'Delete', onclick: async (e: Event) => { e.stopPropagation(); askYesNo('Delete project', `Delete “${p.name}”?`, 'Delete', async () => { await deleteProject(p.name); (e.target as HTMLElement).closest('.project-item')?.remove(); }); } }, svgIcon(ICONS.trash, 14)),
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

export interface DocSpec { name: string; width: number; height: number; background: { color: string; alpha: number }; unit?: Unit; /** Start from the default template (File › Save as Default Template). */ template?: boolean }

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
  let unit: Unit = spec.unit ?? 'px';
  const r4 = (v: number) => Math.round(v * 1000) / 1000;
  const w = field('Width', r4(toUnit(spec.width, unit)), { min: '0' }), hh = field('Height', r4(toUnit(spec.height, unit)), { min: '0' });
  const unitSel = h('select', { class: 'unit-sel' }, ...UNIT_LIST.map((u) => h('option', { value: u }, u)));
  unitSel.value = unit;
  unitSel.onchange = () => {
    const pw = fromUnit(nv(w.inp) || 0, unit), ph = fromUnit(nv(hh.inp) || 0, unit);
    unit = unitSel.value as Unit;
    w.inp.value = String(r4(toUnit(pw, unit))); hh.inp.value = String(r4(toUnit(ph, unit)));
  };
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
    h('div', { class: 'prow' }, h('label', {}, 'Units'), unitSel),
    h('div', { class: 'prow' }, h('label', {}, 'Orientation'), orient),
    h('div', { class: 'prow' }, h('label', {}, 'Background'), h('div', { class: 'row' }, bg, col)),
  ];
  const read = (): DocSpec => ({
    name: name.value.trim() || 'Untitled',
    width: Math.max(1, Math.round(fromUnit(nv(w.inp) || toUnit(spec.width, unit), unit) * 100) / 100), height: Math.max(1, Math.round(fromUnit(nv(hh.inp) || toUnit(spec.height, unit), unit) * 100) / 100),
    unit,
    background: bg.value === 'none' ? { color: '#ffffff', alpha: 0 } : { color: bg.value === 'white' ? '#ffffff' : col.value, alpha: 1 },
  });
  const setSize = (W: number, H: number, u?: Unit) => { if (u) { unit = u; unitSel.value = u; } w.inp.value = String(r4(toUnit(W, unit))); hh.inp.value = String(r4(toUnit(H, unit))); paintOrient(); };
  return { rows, read, setSize, name };
}

/** File › New (and the "+" on the document tabs): Illustrator's New Document dialog, compact. */
export function newDocumentDialog(last: DocSpec, create: (spec: DocSpec) => void) {
  const form = sizeRows(last);
  let picked: HTMLElement | null = null;
  const presets = h('div', { class: 'nd-presets' });
  let useTemplate = !!PREFS.template;
  const fill = () => {
    const mine = (PREFS.docPresets ?? []).map((p) => ({ ...p, group: 'My presets' }));
    // Inkscape 1.4: the default template comes first and is picked unless you choose a size.
    let tpl: HTMLElement | null = null;
    if (PREFS.template) {
      let info = { w: 0, h: 0, n: 0 };
      try { const d = JSON.parse(PREFS.template) as { width: number; height: number; nodes: object }; info = { w: d.width, h: d.height, n: Object.keys(d.nodes).length - 1 }; } catch { /* old */ }
      const card = h('button', { class: `nd-card${useTemplate ? ' on' : ''}`, title: 'File › Save as Default Template' },
        h('span', { class: 'nd-thumb' }, svgIcon(ICONS.docSetup, 22)), h('b', {}, 'Default template'), h('small', {}, `${info.w} × ${info.h} px${info.n > 0 ? ` · ${info.n} objects` : ''}`));
      card.onclick = () => { picked?.classList.remove('on'); card.classList.add('on'); picked = card; useTemplate = true; form.setSize(info.w, info.h, 'px'); };
      card.ondblclick = () => ok();
      if (useTemplate) picked = card;
      tpl = h('div', { class: 'nd-group' }, h('h4', {}, 'Template'), h('div', { class: 'nd-grid' }, card));
    }
    const all = [...mine, ...DOC_PRESETS.map((p) => ({ ...p, unit: 'px' as Unit }))];
    const groups = [...new Set(all.map((p) => p.group))];
    presets.replaceChildren(...(tpl ? [tpl] : []), ...groups.map((g) => h('div', { class: 'nd-group' }, h('h4', {}, g),
      h('div', { class: 'nd-grid' }, ...all.filter((p) => p.group === g).map((p) => {
        const k = Math.min(34 / p.w, 26 / p.h), u = p.unit ?? 'px', r = (v: number) => Math.round(toUnit(v, u) * 100) / 100;
        const card = h('button', { class: 'nd-card', title: `${r(p.w)} × ${r(p.h)} ${u}` },
          h('span', { class: 'nd-thumb' }, h('i', { style: { width: `${Math.max(4, p.w * k)}px`, height: `${Math.max(4, p.h * k)}px` } })),
          h('b', {}, p.name), h('small', {}, `${r(p.w)} × ${r(p.h)} ${u}`));
        card.onclick = () => { picked?.classList.remove('on'); card.classList.add('on'); picked = card; useTemplate = false; form.setSize(p.w, p.h, u); };
        card.ondblclick = () => ok();
        if (g === 'My presets') {
          const del = h('span', { class: 'nd-del', title: 'Delete this preset' }, svgIcon(ICONS.close, 9));
          del.onclick = (e) => { e.stopPropagation(); setPrefs({ docPresets: (PREFS.docPresets ?? []).filter((x) => x.name !== p.name) }); fill(); };
          card.append(del);
        }
        return card;
      })))));
  };
  fill();
  const savePreset = () => {
    const sp = form.read();
    askText('Save preset', 'Preset name', `${Math.round(toUnit(sp.width, sp.unit ?? 'px') * 100) / 100} × ${Math.round(toUnit(sp.height, sp.unit ?? 'px') * 100) / 100} ${sp.unit}`, (name) => {
      setPrefs({ docPresets: [...(PREFS.docPresets ?? []).filter((x) => x.name !== name), { name, w: sp.width, h: sp.height, unit: sp.unit ?? 'px' }] });
      fill();
    });
  };
  const ok = () => { create({ ...form.read(), template: useTemplate }); close(); };
  const body = h('div', { class: 'nd' }, presets, h('div', { class: 'nd-side form' }, h('h4', {}, 'Preset details'), ...form.rows,
    h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: savePreset, title: 'Keep this size and unit as one of My presets' }, 'Save preset…')),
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

/** A small themed text prompt (instead of the browser's). */
export function askText(title: string, label: string, value: string, done: (v: string) => void) {
  const inp = h('input', { type: 'text', value });
  const ok = () => { const v = inp.value.trim(); if (!v) return; close(); done(v); };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); };
  const close = modal(title, h('div', { class: 'form' }, h('div', { class: 'prow' }, h('label', {}, label), inp),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'OK'))));
  setTimeout(() => inp.select(), 30);
}

/** A small themed yes/no question (instead of the browser's confirm). */
export function askYesNo(title: string, text: string, yes: string, done: () => void) {
  const close = modal(title, h('div', { class: 'form' }, h('p', {}, text),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => { close(); done(); } }, yes))));
}
