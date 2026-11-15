import type { Editor } from '../core/editor';
import { localBounds } from '../core/geometry/compute';
import { deleteProject, listProjects, type ProjectEntry } from '../io/project';
import { h } from './dom';

export function modal(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void } = {}) {
  const close = () => { back.remove(); window.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const box = h('div', { class: `modal${opts.wide ? ' wide' : ''}` },
    h('header', {}, h('span', {}, title), h('button', { class: 'icon-btn small close', title: 'Close', onclick: close }, '✕')),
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
    info.textContent = `Preview ${Math.round(W / SCALE)} × ${Math.round(H / SCALE)} px — corners keep their size, edges and centre stretch.`;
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
    h('button', { class: 'icon-btn small', title: 'Delete', onclick: async (e: Event) => { e.stopPropagation(); if (confirm(`Delete “${p.name}”?`)) { await deleteProject(p.name); (e.target as HTMLElement).closest('.project-item')?.remove(); } } }, '🗑'),
  )) : [h('p', { class: 'hint' }, 'No saved projects yet. Ctrl+S saves the current document to this browser’s private storage.')]));
}

export const SHORTCUTS: [string, string][] = [
  ['V', 'Select / transform'], ['A', 'Direct node edit'], ['P', 'Pen (cubic Bézier)'], ['R', 'Rectangle'], ['O', 'Ellipse'], ['T', 'Text'], ['G', 'Radial array generator'], ['X', 'Shape Builder'],
  ['Shift (rotate)', 'Snap rotation to 15°'], ['Alt (drag)', 'Bypass snapping'], ['Alt-drag selection', 'Move pivot'], ['Ctrl (resize)', 'Resize from centre'], ['Shift (resize)', 'Keep proportions'],
  ['Space / Middle drag', 'Pan'], ['Ctrl + Wheel', 'Zoom'], ['Shift+1 / Shift+2', 'Fit artboard / selection'], ['1', 'Zoom 100%'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / Redo'], ['Ctrl+C / X / V', 'Copy / Cut / Paste (SVG on the clipboard)'], ['Ctrl+D', 'Duplicate'], ['Delete', 'Delete'],
  ['Ctrl+G / Ctrl+Shift+G', 'Group / Ungroup'], ['Ctrl+K / Ctrl+Shift+K', 'Combine / Break apart'], ['PgUp / PgDn, Home / End', 'Raise / lower, top / bottom'],
  ['Ctrl++ / Ctrl+- / Ctrl+* / Ctrl+^', 'Union / Subtract / Intersect / Exclude'], ['Ctrl+Shift+B', 'Bake to path'],
  ['Ctrl+S / Ctrl+O', 'Save / open project (OPFS)'], ['Ctrl+E / Ctrl+Shift+E', 'Export PNG / SVG'], ['Ctrl+Shift+C', 'Copy Motion JSON'], ['Ctrl+I', 'Import SVG / image'],
  ["Ctrl+'", 'Toggle pixel snapping'], ['Shift+O', 'Toggle outline view'], ['?', 'This help'], ['Arrows (+Shift)', 'Nudge 1px (10px)'], ['Esc', 'Deselect / exit group'],
];

export function shortcutsDialog() {
  modal('Keyboard shortcuts', h('div', { class: 'shortcuts' }, ...SHORTCUTS.map(([k, d]) => h('div', { class: 'shortcut' }, h('kbd', {}, k), h('span', {}, d)))), { wide: true });
}
