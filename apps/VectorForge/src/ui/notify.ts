// Timed notifications (SurfacePaint's toasts, in VectorForge's own look): cards stacked in the bottom-right corner of
// the window, above the status bar.
//  • A strip down the card's left edge drains with the time left; resting the pointer on a card pauses it (the strip
//    turns dashed and a pause mark shows) and the time goes on when the pointer leaves.
//  • The pin keeps a card until it is closed (pin again to let it go, with its whole time again); × closes it.
//  • The same message again doesn't pile up: the card counts (×2, ×3…) with a bump and starts its time over.
//  • A card can carry buttons (Open folder for exports, Undo…); pressing one closes the card.
//  • At most four show; the oldest goes when a fifth comes.
// How long a card stays comes from its length (longer text stays longer, a button or an error a little longer), then
// is kept between Preferences › Interface › Notifications' shortest and longest times, also when a caller asks for a
// time of its own.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { notifyRange } from './prefs';
import { canReveal, revealPath } from '../io/files';

export type NotifyKind = 'info' | 'ok' | 'error';
export interface NotifyAction { label: string; run: () => void; icon?: IconName; title?: string }
export interface NotifyOpts { actions?: NotifyAction[]; /** Asked-for time (ms), still kept between the preferences' shortest and longest. */ ms?: number; title?: string }

interface Live { el: HTMLElement; key: string; count: number; restart: (life: number) => void; close: () => void }
const live: Live[] = [];
let box: HTMLElement | null = null;
const KIND_ICON: Record<NotifyKind, IconName> = { info: 'bell', ok: 'check', error: 'close' };
const MAX_SHOWN = 4;

/** How long a message stays (ms): about 60 ms a character past 40, longer with a button or for an error, then capped. */
export function notifyLife(msg: string, kind: NotifyKind, buttons: boolean, asked?: number): number {
  const read = 4000 + Math.max(0, msg.length - 40) * 60;
  const want = asked ?? Math.max(read, buttons ? 7000 : kind === 'error' ? 6000 : 4000);
  const [lo, hi] = notifyRange();
  return Math.max(lo * 1000, Math.min(hi * 1000, want));
}

export function notify(msg: string, kind: NotifyKind = 'info', o: NotifyOpts = {}) {
  if (typeof document === 'undefined') return;
  if (!box || !box.isConnected) { box = h('div', { class: 'vf-notes', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  place(box);
  const actions = o.actions ?? [];
  const life = notifyLife(msg, kind, actions.length > 0, o.ms);
  // The same message again: count it and start its time over.
  const key = `${kind}|${o.title ?? ''}|${msg}`;
  const same = live.find((x) => x.key === key && x.el.isConnected && !x.el.classList.contains('out'));
  if (same) {
    same.count++;
    const c = same.el.querySelector('.vf-note-n') as HTMLElement;
    c.textContent = `×${same.count}`; c.hidden = false; c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump');
    same.restart(life);
    return;
  }
  const n = h('span', { class: 'vf-note-n', hidden: true });
  const strip = h('span', { class: 'vf-note-time' });
  const card = h('div', { class: `vf-note ${kind}` },
    h('span', { class: 'vf-note-rail' }, strip),
    h('span', { class: 'vf-note-ic' }, svgIcon(ICONS[KIND_ICON[kind]], 14)),
    h('div', { class: 'vf-note-body' },
      o.title ? h('b', { class: 'vf-note-title' }, o.title) : null,
      h('span', { class: 'vf-note-msg' }, msg),
      actions.length ? h('div', { class: 'vf-note-acts' }, ...actions.map((a) => {
        const b = h('button', { class: 'vf-note-act', type: 'button', title: a.title ?? a.label }, a.icon ? svgIcon(ICONS[a.icon], 13) : null, h('span', {}, a.label));
        b.onclick = () => { a.run(); close(); };
        return b;
      })) : null),
    n);
  let pinned = false;
  const pin = h('button', { class: 'vf-note-b vf-note-pin', type: 'button', title: 'Keep this message (until you close it)', 'aria-label': 'Keep' }, svgIcon(ICONS.pin, 12));
  const x = h('button', { class: 'vf-note-b', type: 'button', title: 'Close', 'aria-label': 'Close' }, svgIcon(ICONS.close, 11));
  card.append(h('div', { class: 'vf-note-btns' }, pin, x));

  let total = life, left = life, started = performance.now(), timer = 0, raf = 0;
  const close = () => {
    clearTimeout(timer); if (raf) cancelAnimationFrame(raf);
    card.classList.add('out');
    setTimeout(() => { card.remove(); const i = live.indexOf(rec); if (i >= 0) live.splice(i, 1); }, 220);
  };
  const go = () => { started = performance.now(); clearTimeout(timer); if (!pinned) timer = window.setTimeout(close, left); };
  // Drawn from the timer itself, not a CSS animation: with Windows' animation effects off (reduced motion) those stop,
  // and this strip is information (the time left).
  const draw = () => {
    raf = 0; if (!card.isConnected) return;
    const holding = card.classList.contains('hold');
    const now = pinned ? total : holding ? left : left - (performance.now() - started);
    strip.style.transform = `scaleY(${Math.max(0, Math.min(1, now / Math.max(1, total)))})`;
    if (!pinned && !holding && now > 0) raf = requestAnimationFrame(draw);
  };
  const runStrip = () => { if (raf) cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  pin.onclick = () => {
    pinned = !pinned;
    card.classList.toggle('pinned', pinned);
    pin.title = pinned ? 'Let it go again' : 'Keep this message (until you close it)';
    if (pinned) clearTimeout(timer); else { left = total; if (!card.classList.contains('hold')) go(); }
    runStrip();
  };
  x.onclick = close;
  const rec: Live = { el: card, key, count: 1, close, restart: (l) => { total = left = l; runStrip(); if (!card.classList.contains('hold')) go(); } };
  live.push(rec);
  box.append(card);
  while (box.children.length > MAX_SHOWN) {
    const first = box.firstElementChild as HTMLElement;
    const r = live.find((q) => q.el === first);
    if (r) live.splice(live.indexOf(r), 1);
    first.remove();
  }
  card.addEventListener('pointerenter', () => { if (!card.classList.contains('hold')) { clearTimeout(timer); left -= performance.now() - started; card.classList.add('hold'); runStrip(); } });
  card.addEventListener('pointerleave', () => { card.classList.remove('hold'); go(); runStrip(); });
  runStrip();
  go();
}

/** Over the canvas's bottom-right corner (clear of the swatch bar, the status bar and the docks), else the window's. */
function place(el: HTMLElement) {
  const c = document.querySelector('canvas.vf-canvas') as HTMLElement | null;
  const r = c?.getBoundingClientRect();
  if (!r || r.width < 260 || r.height < 120) { el.style.right = ''; el.style.bottom = ''; return; }
  el.style.right = `${Math.max(8, window.innerWidth - r.right + 18)}px`;
  el.style.bottom = `${Math.max(8, window.innerHeight - r.bottom + 18)}px`;
}

/** Close every notification (tests, or a reset). */
export function clearNotes() { for (const r of [...live]) r.close(); }

/**
 * An export or save finished: a notification with Open folder (the file shown selected in Explorer, or the folder
 * a batch went to) and Copy path, in the exe. In a browser the files went to its downloads, so it's the message alone.
 */
export function notifySaved(msg: string, path: string | null, o: { folder?: boolean; kind?: NotifyKind } = {}) {
  const acts: NotifyAction[] = [];
  if (path && canReveal() && /[\\/]/.test(path)) {
    acts.push({ label: 'Open folder', icon: 'folderOpen', title: o.folder ? path : `Show ${path} in its folder`, run: () => { void revealPath(path, !!o.folder); } });
    acts.push({ label: 'Copy path', icon: 'copy', title: 'Copy the path to the clipboard', run: () => { void navigator.clipboard?.writeText(path); } });
  }
  notify(msg, o.kind ?? 'ok', { actions: acts });
}
