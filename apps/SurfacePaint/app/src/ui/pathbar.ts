// The Path tool's list in the 3D view's top left corner, like Substance Painter's: a "Paths" heading that folds open to
// the layer's paths (newest on top). Click one to edit it (again to let it go); the eye shows or hides it (Alt+click:
// only this one); right-click to bake or delete it.
import { pathCurve, uvAtSurface } from '../painting/stroke';
import { toast } from './toast';
import type { PathStroke } from '../core/state';
import { h, bus, esc } from '../util';
import { icon } from './icons';
import { showMenu } from './widgets';
import { layerPaths, selectPath, bakeAnyPaths, deletePath, canLivePath, pathEdit, togglePathVisible } from '../paths/paths';

let bar: HTMLElement | null = null;
let open = (() => { try { return localStorage.getItem('sp.pathlist.open') !== '0'; } catch { return true; } })();

function fill() {
  if (!bar) return;
  const list = layerPaths(); const live = canLivePath() || !!pathEdit.ps;
  bar.hidden = !live;
  const head = h('button.pl-head', { type: 'button', title: open ? 'Fold the list' : 'Show the paths of this layer',
    onclick: () => { open = !open; try { localStorage.setItem('sp.pathlist.open', open ? '1' : '0'); } catch { /* */ } fill(); } },
    h('span.pl-arrow' + (open ? '.open' : ''), { html: icon('chevron', 11) }), h('b', { text: 'Paths' }), list.length ? h('span.dim', { text: String(list.length) }) : '');
  const rows = !open ? [] : list.map((ps, i) => ({ ps, i })).reverse().map(({ ps, i }) => {
    const on = ps === pathEdit.ps; const name = (ps as any).text ? '“' + esc((ps as any).text.text.slice(0, 18)) + '”' : `Path ${i + 1}`;
    return h('div.pl-row' + (on ? '.on' : '') + (ps.visible ? '' : '.off'), {
      title: on ? 'Editing: click to let it go' : 'Click to edit this path · right-click for more',
      onclick: () => selectPath(on ? null : ps),
      oncontextmenu: (e: MouseEvent) => { e.preventDefault(); e.stopPropagation();
        showMenu([{ label: on ? 'Stop editing' : 'Edit', run: () => selectPath(on ? null : ps) },
          { label: ps.visible ? 'Hide' : 'Show', run: () => togglePathVisible(ps) },
          { sep: true }, { label: 'Copy as UV splines (Material Graph)', icon: 'path', run: () => copyUVSplines([ps]) }, { label: 'Copy all paths as UV splines', run: () => copyUVSplines([...layerPaths()]) },
          { sep: true }, { label: 'Bake (it stops being editable)', icon: 'bake', run: () => bakeAnyPaths([ps]) },
          { label: 'Bake all paths', run: () => bakeAnyPaths([...layerPaths()]) },
          { sep: true }, { label: 'Delete', icon: 'trash', run: () => deletePath(ps) }], e.clientX, e.clientY); } },
      h('button.ib.mini.pl-eye', { type: 'button', title: (ps.visible ? 'Hide' : 'Show') + ' (Alt+click: only this one)', html: icon(ps.visible ? 'eye' : 'eyeOff', 13),
        onclick: (e: MouseEvent) => { e.stopPropagation();
          if (e.altKey) { const all = layerPaths(); const only = all.every((x) => x.visible === (x === ps)); for (const x of all) if (x.visible !== (only ? true : x === ps)) togglePathVisible(x); }
          else togglePathVisible(ps); } }),
      h('span.pl-ic', { html: icon('path', 13) }),
      h('span.pl-n', { html: name + (ps.opts.erase ? ' <span class="dim">(erase)</span>' : '') + (ps.opts.closed ? ' <span class="dim">· closed</span>' : '') }),
      h('button.ib.mini.pl-act', { type: 'button', title: 'Bake this path (it stops being editable)', html: icon('bake', 12), onclick: (e: MouseEvent) => { e.stopPropagation(); bakeAnyPaths([ps]); } }),
      h('button.ib.mini.pl-act', { type: 'button', title: 'Delete this path', html: icon('trash', 12), onclick: (e: MouseEvent) => { e.stopPropagation(); deletePath(ps); } }));
  });
  const foot = open && list.length > 1 ? h('button.pl-foot', { type: 'button', html: icon('bake', 12) + '<span>Bake all paths</span>', title: 'Turn every live path on this layer into ordinary paint', onclick: () => bakeAnyPaths([...layerPaths()]) }) : null;
  bar.replaceChildren(head, ...(open && !rows.length ? [h('div.dim.pl-empty', { text: 'No paths yet: click the model' })] : rows), ...(foot ? [foot] : []));
}
/** The list (one element, refilled as paths change). */
export function pathBar(): HTMLElement {
  if (!bar) {
    bar = h('div.vp-pathlist');
    let t = 0; const later = () => { if (!t) t = requestAnimationFrame(() => { t = 0; if (bar?.isConnected) fill(); }); };
    for (const ev of ['paths', 'layers', 'history', 'project', 'texset']) bus.on(ev, later);
  }
  fill(); return bar;
}

/** Paths → UV strokes for Material Graph's "Paths from Texture Painting" node (kept in localStorage). A path is split
 *  where it jumps across a UV seam. */
function copyUVSplines(list: PathStroke[]) {
  const strokes: { x: number; y: number }[][] = [];
  for (const ps of list) {
    const pts = pathCurve(ps.anchors as any, !!ps.opts.closed); let cur: { x: number; y: number }[] = [];
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 400))) {
      const uv = uvAtSurface(pts[i]); if (!uv) continue; const q = { x: +uv.x.toFixed(5), y: +uv.y.toFixed(5) }; const l = cur[cur.length - 1];
      if (l && Math.hypot(q.x - l.x, q.y - l.y) > 0.06) { if (cur.length > 1) strokes.push(cur); cur = []; }
      if (!l || Math.hypot(q.x - l.x, q.y - l.y) > 0.002) cur.push(q);
    }
    if (cur.length > 1) strokes.push(cur);
  }
  if (!strokes.length) { toast('Nothing to copy: the model has no UVs there', 'bad'); return; }
  try { localStorage.setItem('sp.splineClip', JSON.stringify({ strokes, date: Date.now() })); } catch { /* full */ }
  toast(`${strokes.length} UV spline${strokes.length > 1 ? 's' : ''} copied: paste them in Material Graph's Paths from Texture Painting node`);
}
