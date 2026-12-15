// The color selector pop-up: a small floating window right beside whatever opened it (a color box, the fill / stroke
// swatches). Drag its header to move it out of the way (not remembered), × or Esc closes it. A click anywhere else
// closes it — on the canvas too, unless it lands on an object or on a handle of the tool (gradient handles keep
// working while it shows). The pin beside × keeps it open through canvas clicks (the old way). A stop's color opens a
// second pop-up next to the first.
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { PREFS, setPrefs } from '../prefs';
import { ColorSelector } from './colorselector';
import type { PaintHost, PaintMode } from './painthost';

interface Open { level: number; win: HTMLElement; sel: ColorSelector; anchor: HTMLElement; host: PaintHost; close: () => void }
const opened: Open[] = [];

/** The open pop-ups, outermost first. */
export const colorPopups = () => opened.slice();
export function closeColorPopups(fromLevel = 0) { for (const o of opened.filter((x) => x.level >= fromLevel).reverse()) o.close(); }

export function openColorPopup(anchor: HTMLElement, host: PaintHost, o: { mode?: PaintMode; from?: unknown } = {}) {
  // A box inside a pop-up opens the next level; anything else replaces the pop-ups.
  const parent = anchor.closest('.cpop') as HTMLElement | null;
  const level = parent ? opened.find((x) => x.win === parent)!.level + 1 : 0;
  const same = opened.find((x) => x.level === level && x.anchor === anchor);
  closeColorPopups(level);
  if (same) return null; // a second click on the same box closes it
  const sel = new ColorSelector(host, { mode: o.mode });
  const title = h('span', { class: 'cpop-title' }, host.label);
  const close = h('button', { class: 'icon-btn small', title: 'Close (Esc)' }, svgIcon(ICONS.close, 13));
  const pin = h('button', { class: `icon-btn small cpop-pin${PREFS.colorPopPin ? ' active' : ''}`, title: 'Keep open: clicks on the canvas (empty space too) leave this window open' }, svgIcon(ICONS.pin, 13));
  pin.onclick = () => { setPrefs({ colorPopPin: !PREFS.colorPopPin }); document.querySelectorAll('.cpop-pin').forEach((b) => b.classList.toggle('active', !!PREFS.colorPopPin)); };
  const head = h('header', { class: 'cpop-head' }, title, h('span', { class: 'spacer' }), pin, close);
  const win = h('div', { class: 'cpop', role: 'dialog', 'aria-label': `${host.label} color` }, head, sel.el);
  document.body.append(win);
  win.style.width = `${PREFS.colorPopWidth ?? 252}px`;
  place(win, anchor);

  // Gradient handles on the canvas while the pop-up edits an object's gradient (the tool goes back afterwards).
  let lent: string | null = null;
  const ed = host.ed;
  const toolFor = (m: PaintMode) => {
    if (!ed || level > 0 || !host.bounds) return;
    if (m === 'gradient' && ed.tool?.id !== 'gradient') { lent = ed.tool?.id ?? 'select'; ed.setTool('gradient'); }
    else if (m !== 'gradient' && lent) { ed.setTool(lent as never); lent = null; }
  };
  sel.onMode = toolFor;
  toolFor(sel.mode);

  const outside = (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('.cpop, .dd-list, .ctx-menu, .menu-pop, .tooltip') || anchor.contains(t)) return;
    const cv = t.closest('canvas.vf-canvas') as HTMLCanvasElement | null;
    if (cv && (PREFS.colorPopPin || onSomething(cv, e))) return;
    closeColorPopups(level);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || opened[opened.length - 1]?.win !== win) return;
    const typing = (e.target as HTMLElement)?.closest?.('input, textarea');
    if (typing && win.contains(typing)) return;
    e.preventDefault(); e.stopPropagation(); closeColorPopups(level);
  };
  /** On the canvas: over an object, or over a handle of the current tool (a gradient's ends, stops, points). */
  const onSomething = (cv: HTMLCanvasElement, e: PointerEvent) => {
    if (!ed || e.button !== 0) return true;
    const r = cv.getBoundingClientRect(), screen = { x: e.clientX - r.left, y: e.clientY - r.top };
    const tool = ed.tool as { hitsHandle?: (p: { x: number; y: number }) => boolean };
    return !!tool.hitsHandle?.(screen) || !!ed.hit(ed.viewport.toWorld(screen));
  };
  document.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', keys, true);
  const unsub = host.subscribe?.(() => sel.sync());
  const rec: Open = {
    level, win, sel, anchor, host,
    close: () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', keys, true);
      unsub?.();
      sel.destroy();
      if (lent && ed) { if (ed.tool?.id === 'gradient') ed.setTool(lent as never); lent = null; }
      win.remove();
      const k = opened.indexOf(rec); if (k >= 0) opened.splice(k, 1);
      anchor.classList.remove('cpop-open');
    },
  };
  close.onclick = () => closeColorPopups(level);
  anchor.classList.add('cpop-open');
  opened.push(rec);
  dragByHead(win, head);
  // Keep the whole pop-up on screen when its content grows (another mode, more stops).
  const ro = new ResizeObserver(() => { const r = win.getBoundingClientRect(); if (r.bottom > window.innerHeight - 4) win.style.top = `${Math.max(4, window.innerHeight - 4 - r.height)}px`; });
  ro.observe(win);
  const close0 = rec.close;
  rec.close = () => { ro.disconnect(); close0(); };
  return rec;
}

/**
 * Always beside the button that opened it: a button on the right half of the window opens it to its left, one on the
 * left half to its right; it lines up with the button's top and goes up instead when there is no room below.
 */
function place(win: HTMLElement, anchor: HTMLElement) {
  const W = win.offsetWidth, H = win.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, gap = 8;
  const a = anchor.getBoundingClientRect();
  const x = a.left + a.width / 2 > vw / 2 ? a.left - W - gap : a.right + gap;
  const y = a.top + H <= vh - 4 ? a.top : a.bottom - H;
  win.style.left = `${Math.round(Math.max(4, Math.min(vw - W - 4, x)))}px`;
  win.style.top = `${Math.round(Math.max(4, Math.min(vh - H - 4, y)))}px`;
}

function dragByHead(win: HTMLElement, head: HTMLElement) {
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    head.setPointerCapture(e.pointerId);
    const r = win.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = (ev: PointerEvent) => {
      win.style.left = `${Math.max(0, Math.min(window.innerWidth - 40, ev.clientX - dx))}px`;
      win.style.top = `${Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - dy))}px`;
    };
    const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); };
    head.addEventListener('pointermove', mv); head.addEventListener('pointerup', up);
  });
  head.title = 'Drag to move it out of the way (it opens beside its button again next time)';
}
