// History panel (SurfacePaint's, adapted): every undo step of the open document, oldest first. Click a step to go
// back (or forward) to it; steps after the current one are greyed out and can still be redone. Right-click for Undo,
// Redo and Clear history; the footer counts the steps and clears them (asks first).
import type { Editor } from '../core/editor';
import { askYesNo } from './dialogs';
import { contextMenu } from './ctxmenu';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { onPrefs, PREFS } from './prefs';

export function historyPanel(ed: Editor, run: (cmd: 'edit.undo' | 'edit.redo') => void): HTMLElement {
  const s = ed.store;
  const root = h('div', { class: 'panel-body hist-panel' });
  const askClear = () => {
    const n = s.historyList().labels.length;
    if (!n) return;
    askYesNo('Clear history?', `Forget all ${n} undo step${n === 1 ? '' : 's'}? Your work stays as it is now, but you won't be able to undo past this point. It also frees the memory the steps hold.`, 'Clear history', () => { s.clearHistory(); toast('History cleared'); });
  };
  // The current step's color (Preferences › Interface › Highlights; SurfacePaint's blue by default).
  const tint = () => root.style.setProperty('--hist-cur', PREFS.historyHighlight ?? '#284a73');
  onPrefs((c) => { if ('historyHighlight' in c) tint(); });
  tint();
  const draw = () => {
    const { labels, index } = s.historyList();
    const list = h('div', { class: 'hist', role: 'list' });
    const mk = (label: string, i: number) => {
      const b = h('button', { class: `hist-it${i === index ? ' cur' : i > index ? ' future' : ''}`, type: 'button', role: 'listitem', title: i === index ? 'You are here' : i > index ? 'Redo to here' : 'Undo to here' },
        h('span', { class: 'hist-n' }, String(i)), h('span', { class: 'hist-l' }, label));
      b.onclick = () => s.historyTo(i);
      return b;
    };
    list.append(mk('Opened document', 0), ...labels.map((l, i) => mk(l.charAt(0).toUpperCase() + l.slice(1), i + 1)));
    // Pinned to the bottom of the panel, under all the steps.
    const clear = h('button', { class: 'btn small hist-clear', type: 'button', title: 'Forget every undo step (asks first). Right-click the panel for Undo and Redo too.' }, svgIcon(ICONS.trash, 12), h('span', {}, 'Clear history'));
    clear.disabled = !labels.length;
    clear.onclick = askClear;
    const foot = h('div', { class: 'hist-foot' }, h('span', { class: 'hint' }, `${labels.length} step${labels.length === 1 ? '' : 's'} · click one to go back to it`), h('span', { class: 'spacer' }), clear);
    root.replaceChildren(h('div', { class: 'hist-wrap' }, list, foot));
    list.querySelector<HTMLElement>('.cur')?.scrollIntoView({ block: 'nearest' });
  };
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const { labels, index } = s.historyList();
    contextMenu(e.clientX, e.clientY, [
      { label: 'Undo', icon: 'undo', disabled: index === 0, run: () => run('edit.undo') },
      { label: 'Redo', icon: 'redo', disabled: index >= labels.length, run: () => run('edit.redo') },
      null, { label: 'Clear history…', icon: 'trash', disabled: !labels.length, run: askClear }]);
  });
  // A new step, undo / redo, another document (its own history): draw again.
  s.on('history', draw); s.on('load', draw);
  draw();
  return root;
}
