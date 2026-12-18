// Every dialog: a movable window in VectorForge's style over a dimmed app. Enter = the primary button, Esc = cancel.
import { $, h } from '@forge/motion/core/util';
import { icon } from '../icons';

export interface DialogButton { label: string; primary?: boolean; value?: unknown; action?: () => unknown }
export interface DialogOpts { title: string; body: Node; buttons?: DialogButton[]; width?: number; onClose?: (v: unknown) => void }

let closeOpen: ((v: unknown) => void) | null = null;

export const Dialog = {
  open({ title, body, buttons = [{ label: 'OK', primary: true }], width, onClose }: DialogOpts) {
    // One at a time: opening another ends the one before as if it was cancelled.
    closeOpen?.(null);
    const m = $('#modal') as HTMLElement;
    m.classList.add('on');
    let done = false;
    const close = (v: unknown) => {
      if (done) return;
      done = true;
      if (closeOpen === close) closeOpen = null;
      m.classList.remove('on');
      m.replaceChildren();
      document.removeEventListener('keydown', keys, true);
      onClose?.(v);
    };
    const press = (b: DialogButton) => { if (b.action && b.action() === false) return; close(b.value ?? b.label); };
    const foot = h('div', { class: 'df' });
    for (const b of buttons) foot.append(h('button', { class: 'btn' + (b.primary ? ' primary' : ''), onclick: () => press(b) }, b.label));
    const head = h('div', { class: 'dt' }, h('span', null, title), h('button', { class: 'dt-x', title: 'Close', html: icon('x', 11), onclick: () => close(null) }));
    const dlg = h('div', { class: 'dlg', style: width ? `width:${width}px` : '' }, head, h('div', { class: 'db' }, body), buttons.length ? foot : null) as HTMLElement;
    m.replaceChildren(dlg);
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        const p = buttons.find((b) => b.primary);
        if (p) { e.stopPropagation(); e.preventDefault(); press(p); }
      }
    };
    closeOpen = close;
    document.addEventListener('keydown', keys, true);
    m.onpointerdown = (e) => { if (e.target === m) close(null); };
    // Drag the title bar to move the window.
    (head as HTMLElement).onpointerdown = (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev: PointerEvent) => {
        Object.assign(dlg.style, { position: 'fixed', margin: '0', left: `${Math.min(window.innerWidth - 60, Math.max(60 - r.width, ev.clientX - dx))}px`, top: `${Math.min(window.innerHeight - 30, Math.max(0, ev.clientY - dy))}px` });
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };
    setTimeout(() => { const f = dlg.querySelector<HTMLElement>('input,textarea,.btn.primary'); f?.focus(); }, 30);
    return { close, el: dlg };
  },
};
export function frow(label: string, ...kids: unknown[]) { return h('div', { class: 'frow' }, h('label', null, label), h('div', { class: 'pair' }, ...kids)); }

/** Our own OK / Cancel box (instead of the browser's). */
export function confirmBox(title: string, message: string, ok = 'OK'): Promise<boolean> {
  return new Promise((resolve) => {
    Dialog.open({ title, width: 380, body: h('div', { style: 'line-height:1.5' }, message), buttons: [{ label: 'Cancel', value: false }, { label: ok, primary: true, value: true }], onClose: (v) => resolve(v === true) });
  });
}
/** Our own one-line question (instead of the browser's). Null when cancelled. */
export function promptBox(title: string, label: string, value: string, o: { spell?: boolean } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h('input', { class: 'inp', type: 'text', value, spellcheck: o.spell ? 'true' : 'false' }) as HTMLInputElement;
    Dialog.open({ title, width: 320, body: frow(label, input), buttons: [{ label: 'Cancel', value: false }, { label: 'OK', primary: true, value: true }], onClose: (v) => resolve(v === true ? input.value : null) });
    setTimeout(() => input.select(), 40);
  });
}
