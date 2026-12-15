// The Perspective Grid's plane picker (Illustrator's plane switching widget), in the canvas's top left while the grid
// is shown: a room corner whose faces are the left wall, the floor and the right wall. Click a face to draw on that
// plane, the ⊘ for none. A short how-to card opens the first time the grid is shown (and from the ?).
import type { Editor } from '../core/editor';
import type { PersPlane } from '@forge/drawing/model/types';
import { PLANE_COLORS, planeName } from '../core/perspgrid';
import { setActivePlane, toggleGrid } from '../core/tools/perspgrid-tool';
import { h } from './dom';
import { PREFS, setPrefs } from './prefs';

const NS = 'http://www.w3.org/2000/svg';
const FACES: [PersPlane, string][] = [
  ['L', '6,10 28,4 28,30 6,38'],
  ['R', '28,4 50,10 50,38 28,30'],
  ['F', '28,30 50,38 28,48 6,38'],
];
const KEYS: Record<PersPlane, string> = { L: '1', F: '2', R: '3' };

export function perspectiveWidget(ed: Editor, host: HTMLElement) {
  const s = ed.store;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 56 52'); svg.setAttribute('class', 'pw-cube');
  const faces = FACES.map(([p, pts]) => {
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', pts);
    poly.setAttribute('data-plane', p);
    poly.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); setActivePlane(ed, s.doc.perspective?.active === p ? null : p); });
    const t = document.createElementNS(NS, 'title'); poly.append(t);
    svg.append(poly);
    return { p, poly, t };
  });
  const none = h('button', { class: 'pw-none', title: 'No plane: draw flat (4 with the Perspective Grid tool)' }, '⊘');
  none.onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); setActivePlane(ed, null); };
  const caption = h('div', { class: 'pw-cap' });
  const help = h('button', { class: 'pw-q', title: 'How the perspective grid works' }, '?');
  help.onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); showHelp(true); };
  const close = h('button', { class: 'pw-x', title: 'Hide the perspective grid (Ctrl+Shift+I); objects on it stay in perspective' }, '×');
  close.onpointerdown = (e) => { e.stopPropagation(); e.preventDefault(); toggleGrid(ed, false); };
  const el = h('div', { class: 'pw' }, h('div', { class: 'pw-row' }, svg, h('div', { class: 'pw-side' }, close, help, none)), caption);
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  host.append(el);

  const card = h('div', { class: 'pw-help', hidden: true },
    h('b', {}, 'Drawing in perspective'),
    h('ol', {},
      h('li', {}, 'Pick a plane: click a face of the cube (left wall, floor, right wall).'),
      h('li', {}, 'Draw with the rectangle, ellipse, polygon, star, line or text tool: it lands on that plane.'),
      h('li', {}, 'Move or resize it with the Selection tool: it slides and shrinks along its plane.'),
      h('li', {}, 'Shape the grid with the Perspective Grid tool (Shift+P): point at a handle and it tells you what it does.'),
      h('li', {}, 'Already drawn something? Select it and use Object › Put on Perspective Plane (or click it with the Perspective Grid tool).')),
    h('p', { class: 'hint' }, 'View › Perspective Grid has 1-, 2- and 3-point grids, Lock, and Release / Expand for objects on a plane.'),
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn small primary', onclick: () => { setPrefs({ perspHelp: true }); showHelp(false); } }, 'Got it')));
  host.append(card);
  const showHelp = (on: boolean) => { card.hidden = !on; };

  let wasShown = false;
  const sync = () => {
    const g = s.doc.perspective, shown = !!g?.show;
    el.hidden = !shown;
    if (shown && !wasShown && !PREFS.perspHelp) showHelp(true);
    if (!shown) showHelp(false);
    wasShown = shown;
    if (!g) return;
    for (const f of faces) {
      const act = g.active === f.p;
      f.poly.setAttribute('fill', PLANE_COLORS[f.p]);
      f.poly.setAttribute('fill-opacity', act ? '0.95' : '0.28');
      f.poly.setAttribute('stroke', act ? '#ffffff' : 'rgba(255,255,255,.5)');
      f.poly.setAttribute('stroke-width', act ? '1.6' : '0.8');
      f.t.textContent = `${planeName(g, f.p)} (${KEYS[f.p]} with the Perspective Grid tool)`;
    }
    none.classList.toggle('on', !g.active);
    caption.textContent = g.active ? `Drawing on: ${planeName(g, g.active)}` : 'Drawing flat';
    caption.style.color = g.active ? PLANE_COLORS[g.active] : '';
  };
  s.on('change', sync); s.on('load', sync); s.on('structure', sync);
  sync();
}
