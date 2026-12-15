// Tool properties of Hide parts (Y): every part of the model with an eye, Show all / Invert, and the help.
import { h, bus } from '../util';
import { section, btn, tips, keyRows, helpTip } from './widgets';
import { icon } from './icons';
import { HIDDEN, allPartNames, togglePartHidden, isolatePart, showAllParts, invertHidden } from '../viewport/hideparts';

export function hideSection(): HTMLElement {
  const names = allPartNames();
  const rows = names.map((n) => {
    const on = !HIDDEN.has(n);
    const row = h('div.geo-row' + (on ? '' : '.off'), { title: `${n}: click to ${on ? 'hide' : 'show'} it · Shift+click: only this part` },
      h('span.hp-eye', { html: icon(on ? 'eye' : 'eyeOff', 14) }), h('span.geo-name', { text: n }));
    row.addEventListener('click', (e) => { if (e.altKey || e.shiftKey) isolatePart(n); else togglePartHidden(n); });
    row.addEventListener('pointerenter', () => bus.emit('hide-hover', n));
    row.addEventListener('pointerleave', () => bus.emit('hide-hover', null));
    return row;
  });
  return section('Hide parts', [
    h('div.row.between', {}, h('span.dim', { text: HIDDEN.size ? `${HIDDEN.size} of ${names.length} hidden` : `${names.length} part${names.length === 1 ? '' : 's'}, all showing` }),
      helpTip(() => h('div', {},
        tips(['Hidden parts only leave the view: brush strokes, fills and gradients skip them, and clicks go through to what is behind.',
          'Your layers still reach them, and exports are unchanged.',
          'They come back with Alt+H, the chip over the view, or the eyes here. Opening another model shows everything again.']),
        keyRows([['click', 'Hide the part'], ['Shift+click', 'Only this part (again: all)'], ['Alt+H', 'Show every part']])), 'Hide parts', 'How to use')),
    names.length < 2 ? h('div.dim', { text: 'This model is one part: hiding it hides everything.' }) : null,
    h('div.geo-list', {}, ...rows),
    h('div.row.wrap', {},
      btn('Show all', () => showAllParts(), 'small', 'Show every part (Alt+H)'),
      btn('Invert', () => invertHidden(), 'small ghost', 'Hide what shows and show what is hidden')),
  ].filter(Boolean) as HTMLElement[], { id: 'hideparts' });
}
