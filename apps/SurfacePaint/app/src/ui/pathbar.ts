// The Path tool's quick bar at the top of the 3D view, beside the 3D / 2D bars: the layer's paths (show, select, bake,
// delete) and the Remove last / Delete / Done buttons, the same as the Paths part of Tool properties.
import { h, bus, esc } from '../util';
import { S } from '../core/state';
import { icon } from './icons';
import { layerPaths, selectPath, bakeAnyPaths, deletePath, clearOrDeletePath, finishPath, canLivePath, pathEdit, modeOf, togglePathVisible } from '../paths/paths';
import { removeLastPathPoint, path } from '../painting/stroke';

let bar: HTMLElement | null = null;
const pts = () => { const n = path.anchors.length; return `${n} point${n === 1 ? '' : 's'}`; };
const btn = (text: string, run: () => void, cls = '', title = '') => h('button.btn.small' + cls, { type: 'button', text, title, onclick: run });

function fill() {
  if (!bar) return;
  const live = canLivePath() || !!pathEdit.ps; const list = layerPaths();
  if (!live) { bar.replaceChildren(h('span.vp-tag', { text: 'Paths' }), h('span.dim.pb-note', { text: 'Select a paint layer, a fill layer or a mask to draw paths on it' })); return; }
  const chips = list.map((ps, i) => {
    const on = ps === pathEdit.ps; const name = (ps as any).text ? '“' + esc((ps as any).text.text.slice(0, 12)) + '”' : `Path ${i + 1}`;
    return h('div.pb-chip' + (on ? '.on' : '') + (ps.visible ? '' : '.off'), { title: `${name.replace(/<[^>]+>/g, '')} · ${modeOf(ps as any)} · ${ps.anchors.length} points${ps.opts.erase ? ' · erase' : ''}${ps.opts.closed ? ' · closed' : ''} (click to ${on ? 'let go' : 'edit'})`, onclick: () => selectPath(on ? null : ps) },
      h('button.ib.mini', { type: 'button', title: ps.visible ? 'Hide' : 'Show', html: icon(ps.visible ? 'eye' : 'eyeOff', 12),
        onclick: (e: MouseEvent) => { e.stopPropagation();
          // Alt+click: show only this one (again: all)
          if (e.altKey) { const all = layerPaths(); const only = all.every((x) => x.visible === (x === ps)); for (const x of all) if (x.visible !== (only ? true : x === ps)) togglePathVisible(x); }
          else togglePathVisible(ps); } }),
      h('span.pb-n', { html: name + (ps.opts.erase ? ' <span class="dim">(erase)</span>' : '') }), h('span.dim', { text: String(ps.anchors.length) }),
      h('button.ib.mini', { type: 'button', title: 'Bake this path (it stops being editable)', html: icon('bake', 12), onclick: (e: MouseEvent) => { e.stopPropagation(); bakeAnyPaths([ps]); } }),
      h('button.ib.mini', { type: 'button', title: 'Delete path', html: icon('trash', 12), onclick: (e: MouseEvent) => { e.stopPropagation(); deletePath(ps); } }));
  });
  bar.replaceChildren(h('span.vp-tag', { text: 'Paths' }),
    chips.length ? h('div.pb-list', {}, ...chips) : h('span.dim.pb-note', { text: 'No paths yet: click the model' }),
    h('span.vp-sep'),
    list.length ? btn('Bake all', () => bakeAnyPaths([...layerPaths()]), '', 'Turns the live paths into ordinary paint, keeping what you erased') : '',
    h('span.dim.pb-count', { text: pts() }),
    btn('Remove last', removeLastPathPoint, '.ghost', 'Removes the last point'),
    btn(pathEdit.ps ? 'Delete path' : 'Clear', clearOrDeletePath, '.ghost'),
    btn(pathEdit.ps ? 'Done' : 'New path', () => finishPath(), '.primary', pathEdit.ps ? 'Finish the path (Enter)' : 'Start a new path'));
}
/** The bar (one element, refilled as paths change). */
export function pathBar(): HTMLElement {
  if (!bar) {
    bar = h('div.vp-bar.vp-pathbar');
    let t = 0; const later = () => { if (!t) t = requestAnimationFrame(() => { t = 0; if (bar?.isConnected) fill(); }); };
    for (const ev of ['paths', 'layers', 'history', 'project', 'texset']) bus.on(ev, later);
    bus.on('path', () => { if (!bar?.isConnected) return; const c = bar.querySelector('.pb-count'); if (c) c.textContent = pts(); later(); });
  }
  fill(); return bar;
}
