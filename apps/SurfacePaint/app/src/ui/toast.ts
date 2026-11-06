// Transient status messages at the bottom of the viewport.
import { h, bus } from '../util';

let box: HTMLElement | null = null;
export function toast(msg: string, kind: '' | 'bad' | 'ok' = '', action?: { label: string; run: () => void }, ms?: number) {
  if (!box) { box = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); document.body.appendChild(box); }
  const t = h('div.toast' + (kind ? '.' + kind : ''), {}, h('span', { text: msg }));
  if (action) t.appendChild(h('button.tbtn', { type: 'button', text: action.label, onclick: () => { action.run(); t.remove(); } }));
  box.appendChild(t); bus.emit('toast', msg, kind);
  while (box.children.length > 3) box.firstElementChild!.remove();
  // a thin line along the bottom runs out with the time left; resting the mouse on the message pauses it
  const life = ms ?? (action ? 7000 : kind === 'bad' ? 6000 : 2400);
  const bar = h('span.toast-time'); bar.style.animationDuration = life + 'ms'; t.appendChild(bar);
  let left = life, started = performance.now(), timer = 0;
  const go = () => { started = performance.now(); timer = window.setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 250); }, left); };
  t.addEventListener('pointerenter', () => { clearTimeout(timer); left -= performance.now() - started; t.classList.add('hold'); });
  t.addEventListener('pointerleave', () => { t.classList.remove('hold'); go(); });
  go();
}
