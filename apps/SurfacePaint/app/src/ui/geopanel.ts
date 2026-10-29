// Geometry mask panel: the parts of the current texture set as a checklist for the selected layer or folder,
// with Select all / Clear all / Invert. The viewport tool (7 or K) toggles the same flags by clicking parts.
import { Layer, S } from '../engine/state';
import { setParts, partOn, togglePart, soloPart, setAllParts, invertParts, hiddenParts, sharedUV } from '../engine/geomask';
import { h } from '../util';
import { section, btn, note } from './widgets';
import * as C from './commands';

export function geoSection(L: Layer | null, open = true): HTMLElement {
  if (!L) return section('Geometry mask', [note('Select a layer or folder first.', 'dim')], { id: 'geo' });
  const parts = setParts(); const off = hiddenParts(L).length;
  const rows = parts.map((p) => {
    const on = partOn(L, p.name);
    const box = h('span.chk' + (on ? '.on' : ''), { role: 'checkbox', tabindex: 0, 'aria-checked': String(on), 'aria-label': p.name }, h('span.tg-box'));
    const row = h('div.geo-row' + (on ? '' : '.off'), { title: `${p.name}: ${p.tris.toLocaleString()} triangles. Click to ${on ? 'hide' : 'show'} this layer here · Alt+click: only this part` },
      box, h('span.geo-name', { text: p.name }), h('span.geo-n', { text: p.tris.toLocaleString() }));
    row.addEventListener('click', (e) => { if (e.altKey) soloPart(L, p.name); else togglePart(L, p.name); });
    box.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); togglePart(L, p.name); } });
    return row;
  });
  const single = parts.length < 2;
  const shared = single ? [] : sharedUV();
  return section('Geometry mask', [
    note(single
      ? `This texture set holds one mesh part (<b>${esc(parts[0]?.name || 'mesh')}</b>), so its layers already reach only that part. The geometry mask matters when one texture set holds several parts, for example with <b>Split by: Whole model</b>.`
      : `Choose the mesh parts <b>${esc(L.name)}</b> reaches. Unticked parts show the layers below, and brush strokes never land on them. Click parts in the viewport with the geometry mask tool (7).`, 'dim'),
    shared.length ? note(`⚠ ${shared.slice(0, 3).map(([a, b]) => `<b>${esc(a)}</b> and <b>${esc(b)}</b>`).join(', ')}${shared.length > 3 ? ' and more' : ''} use the same UV space, so they share one texture there: where they overlap, a part you hide still shows the paint of the part you keep. Give each part its own texture set (Split by: One per material) or UVs that don't overlap.`, 'warn-t') : null,
    h('div.geo-list', {}, ...rows),
    h('div.row.wrap', {},
      btn('Select all', () => setAllParts(L, true), 'small ghost', 'Every part on'),
      btn('Clear all', () => setAllParts(L, false), 'small ghost', 'Every part off'),
      btn('Invert', () => invertParts(L), 'small ghost', 'Swap the parts that are on and off'),
      S.tool === 'geo' ? null : btn('Pick in viewport', () => C.setTool('geo'), 'small', 'Geometry mask tool (7): click parts on the model')),
    off ? note(`${off} part${off === 1 ? '' : 's'} hidden on this layer.`, 'dim') : null,
  ], { id: 'geo', startCollapsed: !open });
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
