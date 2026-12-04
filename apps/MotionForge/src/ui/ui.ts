import { animatedProps } from '../anim/keyframes';
import { shapeIcon } from './icons';
import { applyStatusItems } from './statusbar';
import { runCmd } from '../app/commands';
import { toggleTransparent } from '../app/edit-actions';
import { KeyMap } from '../app/keymap';
import { Docs } from '../core/documents';
import { setTool } from '../core/layer-ops';
import { P } from '../core/model/project';
import { SHAPE_KINDS } from '../core/model/schema';
import { $, $$, MODK, fmtNum, h } from '../core/util';
import { checkerColors } from '../render/backdrop';
import { Sheet } from '../sheet/sheet';
import { S, fr, frames, isSel, selLayer } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { NodeBar } from '../tools/node-bar';
import { TextEdit } from '../tools/text-edit';
import { Tip } from './components/tips';
import { openStatusPop } from './dialogs/grid';
import { EaseUI } from './easing/ease-panel';
import { icon, iconEl } from './icons';
import { buildOptions } from './options-bar';
import { Props } from './properties/panel';
import { Pop } from './status-popups';
import { Timeline } from './timeline/timeline';
import { TOOL_TIPS } from './tool-tips';
import { onionO } from '../view/aids-settings';
import { View } from '../view/viewport';


/* ================= UI glue ================= */
export const UI = {
  dirty: false, tlSig: '',
  refreshAll() { if (S.fitPending) View.fit(); buildOptions(); this.toolbar(); Props.build(); Timeline.build(); Timeline.bar(); EaseUI.refresh(); View.request(); this.title(); this.status(); this.statusChips(); Docs.tabs(); if (S.tool === 'node' && !NodeBar.el) NodeBar.show(); if (S.tool !== 'node') NodeBar.hide(); if (S.mode === 'sheet') Sheet.panel(); },
  refreshProps() { Props.build(); EaseUI.refresh(); },
  refreshTimeline() { Timeline.build(); },
  tlSignature() { return P.layers.map(L => L.id + (L.open ? '+' + animatedProps(L).join(',') : '') + L.visible + L.name + L.matte + L.parent + (L.collapsed ? 'c' : '') + isSel(L.id) + (L.id === S.sel)).join('|'); },
  live() { const sg = this.tlSignature(); if (sg !== this.tlSig) { this.tlSig = sg; Timeline.build(); } else Timeline.draw(); View.request(); Props.update(); EaseUI.refresh(); NodeBar.update(); },
  time() { const tc = $('#tc'), tcs = $('#tcs'); if (tc) tc.textContent = String(fr(S.t)).padStart(3, '0'); if (tcs) tcs.textContent = `${fmtNum(S.t, 2)}s / ${fmtNum(P.duration, 2)}s`; View.request(); Props.update(); Timeline.draw(); NodeBar.update(); },
  requestView() { View.request(); },
  themeChanged() { View.request(); Timeline.draw(); EaseUI.refresh(); Sheet.draw(); },
  title() {
    $('#title').textContent = Docs.home ? '' : `${P.name} · ${P.w}×${P.h} · ${P.fps} fps`;
    document.title = (Docs.home ? 'Home' : P.name) + ' — MotionForge';
  },
  status(c?: any) {
    const z = $('#zoomin'); if (z && document.activeElement !== z) z.value = Math.round(S.zoom * 100) + '%';
    $('#st-doc').textContent = `${P.w}×${P.h} · ${P.layers.length} layer${P.layers.length === 1 ? '' : 's'} · ${frames()} frames`;
    if (c) $('#st-pos').textContent = `X: ${Math.round(c[0])}  Y: ${Math.round(c[1])}`;
    const hints = { envelope: 'Drag the grid’s corners, handles or inner points, or drag inside to bend the surface · Alt: move a corner alone · double-click a point to reset it', warp: 'Drag the handles to warp the layer (Perspective or Envelope in the bar) — handles snap to nodes and corners · Shift locks an axis · drag inside to slide · double-click a handle to reset it', gradient: 'Drag across a shape to set a gradient · drag ends, stops or the line · double-click the line to add a stop · drag a stop away to remove it · Shift+drag picks several · Alt: no snapping', anchor: 'Drag to move the anchor point (pivot) — snaps to corners, edges and center · the layer stays in place', zoom: 'Click to zoom in · Alt+click to zoom out · drag a box to zoom to it', pencil: 'Drag to draw freehand · end near the start to close the shape · Smoothness in the bar', line: 'Drag to draw a line · Shift = 45° · Ctrl = 15° · arrows in the Stroke section', scissors: 'Click a path or node to cut it there · join ends with the node editor', builder: 'Drag across pieces to merge them · Shift: remove instead · Del removes the piece under the pointer · Ctrl+Z steps back · Enter applies · Esc cancels', motion: 'Drag the squares to move keyframes · drag the round handles to curve the path · Alt+click / double-click a square to toggle curved', select: 'Click to select · drag to move · ◆ / ○ handles edit the shape · square handles resize (Shift keeps proportions, Alt from the anchor) · click selects a whole group, double-click goes inside · outside corners rotate · double-click to edit nodes / text', node: 'Click / box-select nodes · drag nodes, handles or segments · double-click a segment to add a node · pink handle rounds corners · Enter when done', pen: S.pen ? 'Click = corner, drag = curve · Shift = 45° · click the first node to close (fills) · Backspace undoes a node · Enter / right-click finishes (stroke only)' : 'Click to start a path · click the end of a selected open path to continue it · Shift+click adds another shape to the selected path', shape: ['polygon', 'star', 'burst', 'spiral'].includes(S.shapeKind) ? `Drag from the center to draw a ${SHAPE_KINDS[S.shapeKind].toLowerCase()} · ↑ ↓ sides / points · Ctrl snaps the angle · click = exact size` : `Drag to draw ${/^[aeiou]/i.test(SHAPE_KINDS[S.shapeKind]) ? 'an' : 'a'} ${SHAPE_KINDS[S.shapeKind].toLowerCase()} · Ctrl = square · Shift = from center · Alt = no snapping · click = exact size`, text: 'Click to type · click existing text to edit it', hand: 'Drag to pan' };
    $('#st-msg').textContent = S.mode === 'sheet' ? '' : hints[S.tool] || '';
  },
  statusChips() {
    const host = $('#st-chips'); if (!host) return; host.innerHTML = '';
    const chip = (on, label, title, fn, ic) => { const c = h('div', { class: 'chip' + (on ? ' on' : ''), title, html: (ic || '') + `<span>${label}</span>` }); c.onclick = fn; return c; };
    const splitChip = (on, label, ic, tip, fn, pop?: any) => { const c = h('div', { class: 'chip' + (on ? ' on' : '') + (pop ? ' split' : ''), html: icon(ic, 12) + `<span>${label}</span>` }); c.onclick = fn; Tip.attach(c, tip, 'up'); if (!pop) return c; const a = h('div', { class: 'chiparrow' + (Pop.el && Pop.kind === pop ? ' open' : ''), html: icon('mfChevronUp', 9) }); a.dataset.pop = pop; a.onclick = () => openStatusPop(pop, a); Tip.attach(a, { t: label + ' settings', d: 'Opens the ' + label.toLowerCase() + ' options above this button.' }, 'up'); return h('div', { class: 'chipgrp' }, c, a); };
    const ck = icon('mfChecker', 12);
    const sw = h('div', { class: 'cswatch mini', title: 'Checkerboard color (preview only)' }, h('i', { style: `background:linear-gradient(135deg,${checkerColors()[0]} 50%,${checkerColors()[1]} 50%)` }));
    sw.onclick = () => runCmd('view.checkerColor');
    // data-sb: which toggle of the status bar's right-click menu hides it.
    const item = (k, ...els) => h('span', { class: 'sb-item', 'data-sb': k }, ...els);
    host.append(item('transparent', chip(!P.bg, 'Transparent', 'Checkerboard on = transparent export. Off = solid background color (set in the top bar).', () => toggleTransparent(), ck), sw, h('span', { class: 'ob-sep', style: 'height:14px' })),
      item('grid', splitChip(Prefs.grid, 'Grid', 'gridI', { t: 'Grid', k: KeyMap.label('view.grid'), d: 'Show or hide the grid. The **▴ arrow** opens the grid settings: type, size, color.' }, () => runCmd('view.grid'), 'grid')),
      item('snap', splitChip(Prefs.snap, 'Snap', 'magnet', { t: 'Snapping', k: KeyMap.label('view.snap'), d: 'Things you drag stick to edges, centers, nodes, guides and the grid.', b: ['Hold **Alt** while dragging to ignore it', 'The **▴ arrow** picks what snaps and how strongly'] }, () => runCmd('view.snap'), 'snap')),
      item('rulers', splitChip(Prefs.rulers !== false, 'Rulers', 'ruler', { t: 'Rulers & guides', k: KeyMap.label('view.rulers'), d: 'Rulers on the canvas edges. **Drag out of a ruler** to make a guide; drag a guide back onto the ruler to delete it.' }, () => runCmd('view.rulers'))),
      item('onion', splitChip(onionO().on, 'Onion', 'onion', { t: 'Onion skin', k: KeyMap.label('view.onion'), d: 'Shows faint ghosts of nearby frames — [[red]] before, {{green}} after — so you can judge spacing while animating.' }, () => runCmd('view.onion'), 'onion')));
    applyStatusItems();
  },
  toolbar() {
    const tb = $('#toolbar'); tb.innerHTML = '';
    const tool = (id, ic, title, grp?: any) => { const t = h('div', { class: 'tool' + (S.tool === id ? ' on' : '') + (grp ? ' grp' : ''), html: icon(ic, 18) }); t.onclick = () => setTool(id); const tt = TOOL_TIPS[id]; Tip.attach(t, () => Object.assign({}, tt || { t: title }, { k: KeyMap.label('tool.' + id), ic: id === 'shape' ? shapeIcon(S.shapeKind) : (tt && tt.ic) }, id === 'shape' ? { t: 'Shapes · ' + SHAPE_KINDS[S.shapeKind] } : {})); return t; };
    const shape = tool('shape', shapeIcon(S.shapeKind), `Shape: ${SHAPE_KINDS[S.shapeKind]} (U) — right-click or hold for more`, true);
    // Two columns: the parametric shapes, then the box shapes.
    const fly = () => { $$('.flyout').forEach(f => f.remove()); const r = shape.getBoundingClientRect();
      const item = ([k, n]) => h('div', { class: 'fi', onclick: () => { S.shapeKind = k; f.remove(); setTool('shape'); } }, h('span', { class: 'mk' }, S.shapeKind === k ? '•' : ''), iconEl(shapeIcon(k), 16), n);
      const all = Object.entries(SHAPE_KINDS), col = Math.ceil(all.length / 3);
      const f = h('div', { class: 'flyout shapes' }, [0, 1, 2].map((i) => h('div', null, all.slice(i * col, (i + 1) * col).map(item))));
      document.body.append(f);
      f.style.left = r.right + 4 + 'px'; f.style.top = Math.max(4, Math.min(r.top, innerHeight - f.offsetHeight - 4)) + 'px';
      const away = ev => { if (f.contains(ev.target) && ev.type === 'pointerdown') return; f.remove(); removeEventListener('pointerdown', away, true); }; setTimeout(() => addEventListener('pointerdown', away, true), 0); };
    shape.oncontextmenu = e => { e.preventDefault(); fly(); };
    let holdT = 0; shape.onpointerdown = () => { holdT = window.setTimeout(fly, 380); }; shape.onpointerup = () => clearTimeout(holdT);
    shape.onclick = () => { if (S.tool === 'shape' && !$('.flyout')) fly(); setTool('shape'); };
    const k = id => { const l = KeyMap.label('tool.' + id); return l ? ` (${l})` : ''; };

    tb.append(tool('select', 'select', 'Select' + k('select') + ' — Shift+click / drag a box to select several'), tool('node', 'node', 'Node editor' + k('node') + ' — or double-click a path / shape'), tool('anchor', 'anchort', 'Anchor point' + k('anchor') + ' — drag to move the pivot'), h('div', { class: 'tsep' }),
      tool('pen', 'pen', 'Pen' + k('pen')), tool('pencil', 'pencil', 'Pencil' + k('pencil') + ' — freehand, smoothed'), tool('line', 'line', 'Line / arrow' + k('line') + ' — Shift snaps to 15°'), shape, tool('text', 'text', 'Text' + k('text')), h('div', { class: 'tsep' }),
      tool('gradient', 'gradt', 'Gradient' + k('gradient') + ' — drag the start / end on the canvas'),
      tool('warp', 'warpt', 'Perspective warp' + k('warp')), tool('envelope', 'envt', 'Envelope warp' + k('envelope') + ' — bend with a grid: Arc, Flag, Wave…'),
      tool('scissors', 'scissors', 'Scissors' + k('scissors') + ' — click a path to cut it'), tool('builder', 'builder', 'Shape builder' + k('builder') + ' — select the shapes first'), tool('motion', 'motion', 'Motion path' + k('motion') + ' — bend the path a layer moves along'), h('div', { class: 'tsep' }),
      tool('zoom', 'zoomt', 'Zoom' + k('zoom') + ' — click in, Alt+click out, drag a box'), tool('hand', 'hand', 'Hand' + k('hand') + ' — or hold Space'));
    this.status();
  },
  focusText(sel) { const L = selLayer(); if (L && L.type === 'text') TextEdit.start(L); },
};
