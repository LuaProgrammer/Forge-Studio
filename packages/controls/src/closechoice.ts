// The question asked before something with unsaved changes is closed, one window for every app (MotionForge's look):
// Save (the file, in the theme color), Save changes and exit (the app keeps your latest changes, the file isn't
// touched), Close without saving (muted: nothing is kept), and Cancel (also the × and Esc).
// Several at once (Close All) wait for each other.
import { h } from './dom';

export type CloseChoice = 'save' | 'keep' | 'discard';
export interface CloseChoiceOptions {
  /** What is being closed: "Star Fill" → Close “Star Fill”? */
  name: string;
  /** What it is called in words ("composition", "document", "project"). */
  what?: string;
  /** Where "Save changes and exit" keeps the changes, said in the button's tooltip. */
  keepNote?: string;
  /** Extra sentence under the first one. */
  detail?: string;
}

let queue: Promise<unknown> = Promise.resolve();

/** Asks; resolves with the choice, or null for Cancel. */
export function closeChoice(o: CloseChoiceOptions): Promise<CloseChoice | null> {
  const run = () => ask(o);
  const p = queue.then(run, run);
  queue = p.catch(() => null);
  return p;
}

function ask(o: CloseChoiceOptions): Promise<CloseChoice | null> {
  return new Promise((resolve) => {
    const what = o.what ?? 'file';
    let done = false;
    const finish = (v: CloseChoice | null) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', keys, true);
      try { back.hidePopover(); } catch { /* not shown */ }
      back.remove();
      resolve(v);
    };
    const btn = (cls: string, label: string, title: string, v: CloseChoice | null) =>
      h('button', { class: 'fcd-btn ' + cls, type: 'button', title, onclick: () => finish(v) }, label) as HTMLButtonElement;
    const save = btn('primary', 'Save', `Save the ${what}, then close it`, 'save');
    const keep = btn('', 'Save changes and exit', o.keepNote ?? 'Close it; the app keeps your latest changes so you can pick it up again from Recent. The file itself is not changed', 'keep');
    const drop = btn('muted', 'Close without saving', 'Close it and throw the changes away. Recent goes back to the version you opened or last saved', 'discard');
    const cancel = btn('', 'Cancel', 'Stay here', null);
    const x = h('button', { class: 'fcd-x', type: 'button', title: 'Cancel', onclick: () => finish(null) }, '×');
    const head = h('div', { class: 'fcd-title' }, h('span', {}, `Close “${o.name}”?`), x) as HTMLElement;
    const dlg = h('div', { class: 'fcd', role: 'dialog', 'aria-label': 'Close with unsaved changes' }, head,
      h('div', { class: 'fcd-body' },
        h('p', {}, `“${o.name}” has changes that are not saved.`),
        o.detail ? h('p', { class: 'fcd-sub' }, o.detail) : null),
      h('div', { class: 'fcd-foot' }, cancel, drop, keep, save)) as HTMLElement;
    const back = h('div', { class: 'forge-top fcd-back', popover: 'manual' }, dlg) as HTMLElement;
    back.onpointerdown = (e) => { if (e.target === back) finish(null); };
    // drag the window by its title
    head.onpointerdown = (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev: PointerEvent) => Object.assign(dlg.style, { position: 'fixed', margin: '0', left: `${Math.min(innerWidth - 60, Math.max(60 - r.width, ev.clientX - dx))}px`, top: `${Math.min(innerHeight - 30, Math.max(0, ev.clientY - dy))}px` });
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
      addEventListener('pointermove', move); addEventListener('pointerup', up);
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); finish(null); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.stopPropagation(); e.preventDefault(); finish('save'); }
      else if (e.key === 'Tab') {
        const all = [x, cancel, drop, keep, save] as HTMLElement[]; const i = all.indexOf(document.activeElement as HTMLElement);
        e.preventDefault(); e.stopPropagation(); all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
      } else if (!(e.ctrlKey || e.metaKey) && e.key.length === 1) e.stopPropagation();
    };
    document.addEventListener('keydown', keys, true);
    document.body.append(back);
    try { back.showPopover(); } catch { /* old engine: it still shows, by its z-index */ }
    setTimeout(() => save.focus(), 20);
  });
}
