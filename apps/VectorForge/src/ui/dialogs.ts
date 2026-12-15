import { FIXED_INPUTS, MOD_ACTIONS, modCombo, TOOL_KEYS, toolKeysFor } from '../core/bindings';
import { centerNewPivots } from '@forge/drawing/commands';
import { displayKey } from './keyname';
import { cornerChoices } from './cornerdialog';
import { ColorInput } from './components/colorinput';
import { NumberBox } from '@forge/controls/numbox';
import { Slider } from '@forge/controls/slider';
import { colorHost } from './components/painthost';
import type { CornerStyle } from '@forge/drawing/model/types';
import type { Editor } from '../core/editor';
import type { Store } from '@forge/drawing/model/store';
import { localBounds } from '@forge/drawing/geometry/compute';
import { deleteProject, listProjects, type ProjectEntry } from '../io/project';
import { h, svgIcon, toast } from './dom';
import { ICONS, type IconName } from './icons';
import type { PanelHost } from './workspace';
import { type Unit } from '@forge/drawing/units';
/** A number field's value, math included. */
const nv = (f: { val: () => number }) => f.val();
import { keysFor, type Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';

/**
 * Live previews in windows. A window that shows uncommitted changes on the artwork (Recolor, Icon Boxes, extension
 * dialogs…) passes `preview: { pause, resume }`. Windows are panels and the rest of the app stays usable, so when you
 * work elsewhere — a press in the app outside the window, or a shortcut — the preview is **kept**: it becomes an undo
 * step of its own (named after the window), so it stays on the artwork and never mixes into the next edit. Going back
 * to the window turns it into a preview again (the step is taken back quietly) while it is still the last step. If
 * something else was done since, the result stays as it is: the window starts over from there (`rebase`), or closes
 * when it can't. Without a document to commit to, the preview is taken off (`pause`) as before.
 */
interface Preview { el: HTMLElement; label: string; pause: () => void; resume: () => void; rebase?: () => void; flush?: () => void; close?: () => void; paused: boolean; kept: unknown }
const PREVIEWS = new Set<Preview>();
/** The open document's store (set by the app): kept previews are committed there. */
export const previewStore: { get: (() => Store) | null } = { get: null };
function leave(p: Preview) {
  p.paused = true;
  const s = previewStore.get?.();
  if (!s) { p.pause(); return; }
  p.flush?.();
  const before = s.undoCount();
  centerNewPivots(s, s.newSinceCommit());
  s.emit('change');
  s.commit(p.label);
  p.kept = s.undoCount() > before ? s.head : null;
}
function back(p: Preview) {
  p.paused = false;
  const s = previewStore.get?.();
  if (!p.kept || !s) { p.resume(); return; }
  const mine = s.head === p.kept;
  p.kept = null;
  if (mine) { s.uncommit(); p.resume(); return; }
  if (p.rebase) { p.rebase(); toast(`${p.label}: the result was kept — the window starts again from the artwork as it is now`); }
  else { toast(`${p.label}: the result was kept`); p.close?.(); }
}
export function pausePreviews(except?: EventTarget | null) {
  for (const p of PREVIEWS) if (!p.paused && !(except instanceof Node && p.el.contains(except))) leave(p);
}
document.addEventListener('pointerdown', (e) => {
  const t = e.target as Element | null;
  for (const p of [...PREVIEWS]) {
    // The window's own frame (its header, tabs, resize corner) counts as the window.
    const frame = t?.closest?.('.float-panel, .dock-group');
    if (p.el.contains(t) || (frame && frame.contains(p.el))) { if (p.paused) back(p); }
    // Pop-ups (color picker, lists, menus) live outside the app and count as neither.
    else if (!p.paused && t?.closest?.('.app')) leave(p);
  }
}, true);
document.addEventListener('focusin', (e) => { for (const p of [...PREVIEWS]) if (p.paused && p.el.contains(e.target as Node)) back(p); }, true);

/** Where windows open as panels (set by the app once its panels exist). */
export const windowHost: { host: PanelHost | null } = { host: null };
let winN = 0;
/** Open windows by name (the title before “ — ”), so each opens only once. */
const OPEN_WINDOWS = new Map<string, { id: string; close: () => void }>();

/**
 * A window. Every window is a panel: it opens floating, sized to what it holds, with the panel header (title, menu,
 * ×), and docks, groups and folds like any panel. It never closes by clicking elsewhere; × (or Esc while it has the
 * focus) closes it, and `onClose` runs once. Returns `close`.
 */
export function modal(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void; resizable?: boolean; icon?: IconName; preview?: { pause: () => void; resume: () => void; /** The kept result was followed by other edits: start the window over from the artwork as it is. */ rebase?: () => void; /** Run a preview that is waiting for the next frame now. */ flush?: () => void }; /** Allow several of this window at once. */ multi?: boolean; /** false: it only floats (moved and resized, never docked). */ dock?: boolean } = {}) {
  const host = windowHost.host;
  if (!host) return floatingWindow(title, body, opts);
  // A window opens once: asking for it again (same name) makes the open one blink and come forward.
  const name = title.split(' — ')[0].trim();
  const open = opts.multi ? undefined : OPEN_WINDOWS.get(name);
  if (open && host.isWindow(open.id)) { const shown = host.isShown(open.id); host.open(open.id); if (!shown) host.blink(open.id); return open.close; }
  const id = `win:${++winN}`;
  // Measure it as a window would be (its own widths), then open the panel at that size.
  const probe = h('div', { class: `modal-probe${opts.wide ? ' wide' : ''}` }, body);
  document.body.append(probe);
  let w = Math.min(opts.wide ? 900 : 680, Math.max(420, probe.getBoundingClientRect().width + 2));
  probe.style.width = `${w}px`;
  let hh = probe.getBoundingClientRect().height + 34;
  if (opts.wide && hh < 360) { w = Math.max(w, 820); hh = 580; }
  probe.remove();
  const el = h('div', { class: `modal-panel${opts.wide ? ' wide' : ''}` }, body);
  let closed = false;
  const pv: Preview | null = opts.preview ? { el, label: name, ...opts.preview, paused: false, kept: null } : null;
  if (pv) PREVIEWS.add(pv);
  // (Esc while a key is being recorded in the window belongs to the recording, not to the window.)
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && el.contains(document.activeElement) && !el.querySelector('[data-recording]')) { e.stopPropagation(); close(); } };
  const finish = () => { if (closed) return; closed = true; if (OPEN_WINDOWS.get(name)?.id === id) OPEN_WINDOWS.delete(name); if (pv) PREVIEWS.delete(pv); window.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const close = () => { if (closed) return; host.removeWindow(id); finish(); };
  if (pv) pv.close = close;
  if (!opts.multi) OPEN_WINDOWS.set(name, { id, close });
  // Its size is remembered by its name (the title before “ — ”: “Icon Boxes (Roblox) — 3 objects” is one window).
  host.addWindow({ id, title, icon: opts.icon ?? 'menu', el, key: name }, finish, { w, h: hh }, { dock: opts.dock });
  window.addEventListener('keydown', esc, true);
  return close;
}

/** If the window of this name is open, bring it forward and blink it (true); else false. */
export function focusWindow(title: string) {
  const host = windowHost.host, open = OPEN_WINDOWS.get(title.split(' — ')[0].trim());
  if (!host || !open || !host.isWindow(open.id)) return false;
  const shown = host.isShown(open.id); host.open(open.id); if (!shown) host.blink(open.id);
  return true;
}

/** Before the panels exist (start-up): a plain floating window, no backdrop. */
function floatingWindow(title: string, body: HTMLElement, opts: { wide?: boolean; onClose?: () => void }) {
  const close = () => { back.remove(); window.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const box = h('div', { class: `modal${opts.wide ? ' wide' : ''}` },
    h('header', {}, h('span', {}, title), h('button', { class: 'icon-btn small close', title: 'Close', onclick: close }, svgIcon(ICONS.close, 11))),
    body);
  const back = h('div', { class: 'modal-back' }, box);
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
  // Every window can be resized from any edge or corner (like a Windows window); it keeps that size while open.
  for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const rz = h('div', { class: `fp-edge fp-${dir}` });
    rz.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      rz.setPointerCapture(e.pointerId);
      const r = box.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      box.classList.add('sized');
      box.style.maxHeight = 'none';
      const mv = (ev: PointerEvent) => {
        // The box is centered, so it grows both ways: double the pointer travel keeps the edge under the pointer.
        const dx = (ev.clientX - x0) * 2 * (dir.includes('w') ? -1 : 1), dy = (ev.clientY - y0) * 2 * (dir.includes('n') ? -1 : 1);
        if (dir.includes('e') || dir.includes('w')) box.style.width = `${Math.max(260, Math.min(window.innerWidth - 16, r.width + dx))}px`;
        if (dir.includes('n') || dir.includes('s')) box.style.height = `${Math.max(140, Math.min(window.innerHeight - 16, r.height + dy))}px`;
      };
      const up = () => { rz.removeEventListener('pointermove', mv); rz.removeEventListener('pointerup', up); };
      rz.addEventListener('pointermove', mv);
      rz.addEventListener('pointerup', up);
    });
    box.append(rz);
  }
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
  const fields: Record<string, NumberBox> = {};
  let wIn: Slider | null = null, hIn: Slider | null = null;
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
    for (const k of ['left', 'top', 'right', 'bottom'] as const) fields[k]?.sync();
    info.textContent = `${rw} × ${rh} px`;
    wIn?.sync(); hIn?.sync();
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
  wIn = new Slider({ integer: true, label: 'Width', min: 1, max: 1200, hardMax: 1200, suffix: ' px', prop: 'w', get: () => rw, set: (v) => { rw = Math.round(v); draw(); } });
  hIn = new Slider({ integer: true, label: 'Height', min: 1, max: 900, hardMax: 900, suffix: ' px', prop: 'h', get: () => rh, set: (v) => { rh = Math.round(v); draw(); } });
  const inset = (k: 'left' | 'top' | 'right' | 'bottom', label: string) => {
    const f = new NumberBox({ label, title: `${label === 'L' ? 'Left' : label === 'T' ? 'Top' : label === 'R' ? 'Right' : 'Bottom'} inset (px)`, get: () => sl[k], set: (v) => { sl[k] = v; draw(); }, cls: 'ns-num', prop: null, width: 64 });
    fields[k] = f;
    return f.el;
  };
  const bgBtns = h('div', { class: 'seg' });
  const col = new ColorInput({ host: colorHost('Preview background', () => ({ color: bg.color, alpha: 1 }), (c) => { bg = { mode: 'color', color: c }; setPrefs({ sliceBg: bg }); paintBtns(); draw(); }), noOpacity: true, cls: 'ns-col' });
  const paintBtns = () => { bgBtns.replaceChildren(...(['checker', 'none', 'color'] as const).map((m) => h('button', { class: `btn small${bg.mode === m ? ' active' : ''}`, onclick: () => { bg = { ...bg, mode: m }; setPrefs({ sliceBg: bg }); paintBtns(); draw(); if (m === 'color') col.open(); } }, { checker: 'Checkered', none: 'None', color: 'Color' }[m])), col.el); col.sync(); };
  paintBtns();
  draw();
  const close = modal(`9-Slice — ${n.name}`, h('div', { class: 'slice-preview' },
    h('div', { class: 'ns-stage' },
      h('div', { class: 'ns-col1' }, h('div', { class: 'ns-cap' }, 'Source — drag the center limits'), srcC,
        h('div', { class: 'ns-insets' }, inset('left', 'L'), inset('top', 'T'), inset('right', 'R'), inset('bottom', 'B'))),
      h('div', { class: 'ns-col2' }, h('div', { class: 'ns-cap' }, 'Stretched — drag the corner'), h('div', { class: 'ns-resbox' }, resC))),
    h('div', { class: 'row ns-size' }, wIn!.el, hIn!.el, info),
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
    groups.get(a.cat)!.push(h('div', { class: 'shortcut' }, h('span', {}, a.label), h('span', {}, ...ks.map((k) => h('kbd', {}, displayKey(k))))));
  }
  for (const t of TOOL_KEYS) {
    const ks = toolKeysFor(t.id);
    if (!ks.length) continue;
    if (!groups.has(t.cat)) groups.set(t.cat, []);
    groups.get(t.cat)!.push(h('div', { class: 'shortcut' }, h('span', {}, t.label), h('span', {}, ...ks.map((k) => h('kbd', {}, displayKey(k))))));
  }
  const line = (k: string, d: string) => h('div', { class: 'shortcut' }, h('span', {}, d), h('span', {}, h('kbd', {}, k)));
  const mods = MOD_ACTIONS.filter((m) => modCombo(m.id)).map((m) => line(`${modCombo(m.id)} + ${m.gesture}`, m.label));
  modal(`Keyboard shortcuts — ${PREFS.keyScheme === 'illustrator' ? 'Illustrator' : 'Inkscape'} keys`, h('div', { class: 'shortcuts' },
    ...[...groups].map(([cat, rows]) => h('div', { class: 'sc-group' }, h('h4', {}, cat), ...rows)),
    h('div', { class: 'sc-group' }, h('h4', {}, 'Modifier keys'), ...mods),
    h('div', { class: 'sc-group' }, h('h4', {}, 'Always the same'), ...FIXED_INPUTS.map(([k, d]) => line(k, d)))), { wide: true });
}

function field(label: string, value: string | number, opts: Record<string, string> = {}) {
  let v = Number(value);
  const nb = new NumberBox({ title: label, get: () => v, set: (x) => { v = x; }, step: opts.step && opts.step !== 'any' ? +opts.step : 1, min: opts.min !== undefined ? +opts.min : undefined, max: opts.max !== undefined ? +opts.max : undefined, suffix: label.includes('°') || /angle/i.test(label) ? '°' : '', prop: /angle|rotat/i.test(label) ? 'rotation' : null, decimals: 3 });
  // Enter in the box applies its expression first, so the dialog's own Enter (OK) reads the new value.
  nb.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') nb.input.dispatchEvent(new Event('change')); }, true);
  return { inp: nb.input, val: () => v, row: h('div', { class: 'prow' }, h('label', {}, label), nb.el) };
}

/**
 * Corners (Illustrator's): double-click one of the selected corners on the canvas. Every corner picked gets the same
 * style and radius, shown live; OK keeps it, Cancel or Esc puts them back.
 */
/** The radius last chosen in the Corners window (its Radius box resets to it). */
let lastCornerRadius: number | null = null;
export function cornerDialog(r: number, style: string, preview: (r: number, style: CornerStyle) => void, done: (ok: boolean) => void, count = 1, unpreview?: () => void) {
  let radius = Math.round(r * 100) / 100, st = style as CornerStyle, ok = false;
  const show = () => preview(Math.max(0, radius), st);
  const styles = h('div', { class: 'seg cd-styles' });
  const paint = () => styles.replaceChildren(...cornerChoices().map(([v, label, icon]) => h('button', { class: `icon-btn${v === st ? ' active' : ''}`, title: label, onclick: () => { st = v; paint(); show(); } }, svgIcon(ICONS[icon], 16))));
  paint();
  const rad = new NumberBox({ title: 'Radius', get: () => radius, set: (v) => { radius = Math.max(0, v); show(); }, min: 0, suffix: ' px', prop: 'radius', presets: [0, 2, 4, 8, 12, 16, 24, 32, 48, 64], reset: () => lastCornerRadius });
  const finish = (keep: boolean) => { ok = keep; if (keep) lastCornerRadius = Math.max(0, radius); close(); };
  rad.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') setTimeout(() => finish(true)); });
  const close = modal(count > 1 ? `Corners · ${count}` : 'Corners', h('div', { class: 'form cd' },
    h('div', { class: 'prow' }, h('label', {}, 'Corner'), styles),
    h('div', { class: 'prow' }, h('label', {}, 'Radius'), rad.el),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => finish(false) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => finish(true) }, 'OK'))),
  { onClose: () => done(ok), preview: unpreview ? { pause: unpreview, resume: show } : undefined });
  setTimeout(() => rad.focus(), 30);
}

/** Click (without dragging) with a shape tool: exact size. */
export function sizeDialog(title: string, done: (w: number, h: number) => void) {
  const w = field('Width (px)', 100, { min: '0.01' }), hh = field('Height (px)', 100, { min: '0.01' });
  const ok = () => { done(Math.max(0.01, nv(w) || 100), Math.max(0.01, nv(hh) || 100)); close(); };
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

/** A small themed text prompt (instead of the browser's). */
export function askText(title: string, label: string, value: string, done: (v: string) => void) {
  const inp = h('input', { type: 'text', value });
  const ok = () => { const v = inp.value.trim(); if (!v) return; close(); done(v); };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); };
  const close = modal(title, h('div', { class: 'form' }, h('div', { class: 'prow' }, h('label', {}, label), inp),
    h('div', { class: 'row end ask-btns' }, h('button', { class: 'btn pill', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary pill', onclick: ok }, 'OK'))), { dock: false });
  setTimeout(() => inp.select(), 30);
}

/** A small themed yes/no question (instead of the browser's confirm). */
export function askYesNo(title: string, text: string, yes: string, done: () => void) {
  const close = modal(title, h('div', { class: 'form' }, h('p', {}, text),
    h('div', { class: 'row end ask-btns' }, h('button', { class: 'btn pill', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary pill', onclick: () => { close(); done(); } }, yes))), { dock: false });
}
