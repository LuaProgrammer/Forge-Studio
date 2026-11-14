// Transient status messages at the bottom of the viewport: a draining bar shows the time left (resting the mouse on
// a message pauses it), ✕ closes it, the pin keeps it, and the same message again counts up instead of piling up.
import { h, bus } from '../util';
import { icon } from './icons';

let box: HTMLElement | null = null;
interface Live { el: HTMLElement; msg: string; kind: string; count: number; restart: (life: number) => void }
const live: Live[] = [];
const KIND_ICON: Record<string, string> = { bad: 'warn', ok: 'check' };
/** How long a message stays: at least 4 s, longer for long ones (about 60 ms a character), 7 s or more with a button. */
export function toastLife(msg: string, kind: '' | 'bad' | 'ok', action: boolean) {
  const read = 4000 + Math.max(0, msg.length - 40) * 60;
  return Math.min(14000, Math.max(read, action ? 7000 : kind === 'bad' ? 6000 : 4000));
}
export function toast(msg: string, kind: '' | 'bad' | 'ok' = '', action?: { label: string; run: () => void }, ms?: number) {
  if (!box) { box = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); document.body.appendChild(box); }
  bus.emit('toast', msg, kind);
  const life = ms ?? toastLife(msg, kind, !!action);
  // the same message again: count it and start its time over
  const same = live.find((x) => x.msg === msg && x.kind === kind && x.el.isConnected && !x.el.classList.contains('out'));
  if (same) { same.count++; const c = same.el.querySelector('.toast-n') as HTMLElement; c.textContent = '×' + same.count; c.hidden = false; c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); same.restart(life); return; }
  const n = h('span.toast-n', { hidden: true });
  const ic = KIND_ICON[kind] ? h('span.toast-ic', { html: icon(KIND_ICON[kind], 14) }) : null;
  const t = h('div.toast' + (kind ? '.' + kind : ''), {}, ic, h('span.toast-msg', { text: msg }), n);
  const close = () => { clearTimeout(timer); t.classList.add('out'); setTimeout(() => { t.remove(); const i = live.indexOf(rec); if (i >= 0) live.splice(i, 1); }, 250); };
  if (action) t.appendChild(h('button.tbtn', { type: 'button', text: action.label, onclick: () => { action.run(); close(); } }));
  let pinned = false;
  const pin = h('button.toast-b.toast-pin', { type: 'button', title: 'Keep this message (until you close it)', 'aria-label': 'Keep', html: icon('pin', 12) });
  pin.addEventListener('click', () => { pinned = !pinned; t.classList.toggle('pinned', pinned); pin.title = pinned ? 'Let it go again' : 'Keep this message (until you close it)'; if (pinned) clearTimeout(timer); else { left = total; go(); } runBar(); });
  const x = h('button.toast-b', { type: 'button', title: 'Close', 'aria-label': 'Close', html: icon('close', 12) });
  x.addEventListener('click', close);
  t.append(pin, x);
  // the draining bar: a faint track the width of the message, and the time left in the message's color
  const bar = h('span.toast-time'); const track = h('span.toast-track', {}, bar); t.appendChild(track);
  box.appendChild(t);
  let total = life, left = life, started = performance.now(), timer = 0;
  const go = () => { started = performance.now(); clearTimeout(timer); if (!pinned) timer = window.setTimeout(close, left); };
  // drawn from the timer itself (not a CSS animation: Windows' "Animation effects" off, i.e. reduced motion, turns
  // those off, and this bar is information: the time left)
  let raf = 0;
  const drawBar = () => {
    raf = 0; if (!t.isConnected) return;
    const holding = t.classList.contains('hold');
    const now = pinned ? total : holding ? left : left - (performance.now() - started);
    bar.style.transform = `scaleX(${Math.max(0, Math.min(1, now / Math.max(1, total)))})`;
    if (!pinned && !holding && now > 0) raf = requestAnimationFrame(drawBar);
  };
  const runBar = () => { if (raf) cancelAnimationFrame(raf); raf = requestAnimationFrame(drawBar); };
  const rec: Live = { el: t, msg, kind, count: 1, restart: (l) => { total = left = l; runBar(); if (!t.classList.contains('hold')) go(); } };
  live.push(rec);
  while (box.children.length > 4) { const first = box.firstElementChild as HTMLElement; const r = live.find((q) => q.el === first); if (r) live.splice(live.indexOf(r), 1); first.remove(); }
  runBar();
  t.addEventListener('pointerenter', () => { clearTimeout(timer); left -= performance.now() - started; t.classList.add('hold'); runBar(); });
  t.addEventListener('pointerleave', () => { t.classList.remove('hold'); go(); runBar(); });
  go();
}
