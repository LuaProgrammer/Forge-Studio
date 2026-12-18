import { animatedProps } from '../anim/keyframes';
import { applyStatusItems } from './statusbar';
import { runCmd } from '../app/commands';
import { toggleTransparent } from '../app/edit-actions';
import { KeyMap } from '../app/keymap';
import { Docs } from '../core/documents';
import { P } from '@forge/motion/core/model/project';
import { SHAPE_KINDS } from '@forge/motion/core/model/schema';
import { $, fmtNum, h } from '@forge/motion/core/util';
import { checkerColors } from '../render/backdrop';
import { SHEET_BGS, Sheet } from '../sheet/sheet';
import { S, fr, frames, isSel, selLayer } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { TextEdit } from '../tools/text-edit';
import { Tip } from './components/tips';
import { contextMenu } from './ctxmenu';
import { renderToolbox } from './toolbox';
import { openStatusPop } from './dialogs/grid';
import { compGrid } from '../view/grid';
import { EaseUI } from './easing/ease-panel';
import { icon } from './icons';
import { ControlBar } from './control-bar';
import { Props } from './properties/panel';
import { Pop } from './status-popups';
import { Timeline } from './timeline/timeline';
import { onionO } from '../view/aids-settings';
import { View } from '../view/viewport';


/* ================= UI glue ================= */
export const UI = {
  dirty: false, tlSig: '',
  refreshAll() { if (S.fitPending) View.fit(); this.toolbar(); Props.build(); Timeline.build(); Timeline.bar(); EaseUI.refresh(); View.request(); this.title(); this.status(); this.statusChips(); Docs.tabs(); ControlBar.refresh(); if (S.mode === 'sheet') Sheet.panel(); },
  refreshProps() { Props.build(); EaseUI.refresh(); },
  refreshTimeline() { Timeline.build(); },
  tlSignature() { return P.layers.map(L => L.id + (L.open ? '+' + animatedProps(L).join(',') : '') + L.visible + L.name + L.matte + L.parent + (L.collapsed ? 'c' : '') + isSel(L.id) + (L.id === S.sel)).join('|'); },
  live() { const sg = this.tlSignature(); if (sg !== this.tlSig) { this.tlSig = sg; Timeline.build(); } else Timeline.draw(); View.request(); Props.update(); EaseUI.refresh(); ControlBar.refresh(); },
  time() { const tc = $('#tc'), tcs = $('#tcs'), nb = tc && tc.__nb; if (nb) { nb.setRange(0, frames()); nb.sync(); } if (tcs) tcs.textContent = `${fmtNum(S.t, 2)}s / ${fmtNum(P.duration, 2)}s`; View.request(); Props.update(); Timeline.draw(); ControlBar.refresh(); },
  requestView() { View.request(); },
  themeChanged() { View.request(); Timeline.draw(); EaseUI.refresh(); Sheet.draw(); },
  title() {
    $('#title').textContent = Docs.home ? '' : `${P.name} · ${P.w}×${P.h} · ${P.fps} fps`;
    document.title = (Docs.home ? 'Home' : P.name) + ' — MotionForge';
  },
  status(c?: any) {
    const z = $('#zoomin'); if (z && document.activeElement !== z) z.value = Math.round((S.mode === 'sheet' ? Sheet.view.z : S.zoom) * 100) + '%';
    $('#st-doc').textContent = `${P.w}×${P.h} · ${P.layers.length} layer${P.layers.length === 1 ? '' : 's'} · ${frames()} frames`;
    if (c) $('#st-pos').textContent = `X: ${Math.round(c[0])}  Y: ${Math.round(c[1])}`;
    const hints = { envelope: 'Drag the grid’s corners, handles or inner points, or drag inside to bend the surface · Alt: move a corner alone · double-click a point to reset it', warp: 'Drag the handles to warp the layer (Perspective or Envelope in the bar) — handles snap to nodes and corners · Ctrl locks an axis · drag inside to slide · double-click a handle to reset it', gradient: 'Drag across a shape to set a gradient · drag ends, stops or the line · double-click the line to add a stop · drag a stop away to remove it · Shift+drag picks several · Alt: no snapping', anchor: 'Drag to move the anchor point (pivot) — snaps to corners, edges and center · the layer stays in place', zoom: 'Click to zoom in · Alt+click to zoom out · drag a box to zoom to it', pencil: 'Drag to draw freehand · end near the start to close the shape · Smoothness in the bar', line: 'Drag to draw a line · Shift = 45° · Ctrl = 15° · arrows in the Stroke section', scissors: 'Click a path or node to cut it there · join ends with the node editor', builder: 'Drag across pieces to merge them · Shift: remove instead · Del removes the piece under the pointer · Ctrl+Z steps back · Enter applies · Esc cancels', motion: 'Drag the squares to move keyframes · drag the round handles to curve the path · Alt+click / double-click a square to toggle curved', select: 'Click to select · drag to move (Ctrl: one axis) · ◆ / ○ handles edit the shape · square handles resize (Ctrl keeps proportions, Shift from the center) · click selects a whole group, double-click goes inside · outside corners rotate · double-click to edit nodes / text', node: 'Click / box-select nodes · drag nodes, handles or segments · double-click a segment to add a node · pink handle rounds corners · Enter when done', pen: S.pen ? 'Click = corner, drag = curve · Shift = 45° · click the first node to close (fills) · Backspace undoes a node · Enter / right-click finishes (stroke only)' : 'Click to start a path · click the end of a selected open path to continue it · Shift+click adds another shape to the selected path', shape: ['polygon', 'star', 'burst', 'spiral'].includes(S.shapeKind) ? `Drag from the center to draw a ${SHAPE_KINDS[S.shapeKind].toLowerCase()} · ↑ ↓ sides / points · Ctrl snaps the angle · click = exact size` : `Drag to draw ${/^[aeiou]/i.test(SHAPE_KINDS[S.shapeKind]) ? 'an' : 'a'} ${SHAPE_KINDS[S.shapeKind].toLowerCase()} · Ctrl = square · Shift = from center · Alt = no snapping · click = exact size`, text: 'Click to type · click existing text to edit it', hand: 'Drag to pan' };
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
    if (S.mode === 'sheet') {
      // Sheet mode swaps Snap, Rulers and Onion for the sheet's own view controls (the zoom box stays, and drives the sheet).
      const sc = Sheet.cfg(), bg = SHEET_BGS.find((b) => b[0] === sc.previewBg) || SHEET_BGS[0];
      const swatch = h('div', { class: 'cswatch mini', title: 'Sheet background' }, h('i', { style: `background:${bg[2] || `linear-gradient(135deg,${checkerColors()[0]} 50%,${checkerColors()[1]} 50%)`}` }));
      const bgChip = chip(true, 'Background', 'What the sheet sits on: the checkerboard shows transparency, plain colors show fringes and bleeding. Click to pick.', () => { const r = bgChip.getBoundingClientRect(); contextMenu(r.left, r.top - SHEET_BGS.length * 26 - 36, [{ head: 'Sheet background' }, ...SHEET_BGS.map(([k, label, col]) => ({ label, check: sc.previewBg === k, swatch: col || undefined, run: () => { sc.previewBg = k; this.statusChips(); Sheet.rebuild(); } }))]); }, '');
      bgChip.prepend(swatch);
      host.append(
        item('transparent', chip(!P.bg, 'Transparent', 'Checkerboard on = transparent export. Off = solid background color (Composition › Background color).', () => toggleTransparent(), ck), sw, h('span', { class: 'ob-sep', style: 'height:14px' })),
        item('grid', chip(sc.grid, 'Grid', 'Outline every cell of the sheet.', () => { sc.grid = !sc.grid; this.statusChips(); Sheet.draw(); }, icon('gridI', 12))),
        item('cells', chip(sc.nums, 'Numbers', 'Number every cell (needs room: they appear once cells are big enough on screen).', () => { sc.nums = !sc.nums; this.statusChips(); Sheet.draw(); }, icon('text', 12))),
        item('sheetbg', bgChip));
      applyStatusItems(); return;
    }
    host.append(item('transparent', chip(!P.bg, 'Transparent', 'Checkerboard on = transparent export. Off = solid background color (Composition › Background color).', () => toggleTransparent(), ck), sw, h('span', { class: 'ob-sep', style: 'height:14px' })),
      item('grid', splitChip(compGrid().show, 'Grid', 'gridI', { t: 'Grid', k: KeyMap.label('view.grid'), d: 'Show or hide the grid. The **▴ arrow** opens the grid settings: type, size, color.' }, () => runCmd('view.grid'), 'grid')),
      item('snap', splitChip(Prefs.snap, 'Snap', 'magnet', { t: 'Snapping', k: KeyMap.label('view.snap'), d: 'Things you drag stick to edges, centers, nodes, guides and the grid.', b: ['Hold **Alt** while dragging to ignore it', 'The **▴ arrow** picks what snaps and how strongly'] }, () => runCmd('view.snap'), 'snap')),
      item('rulers', splitChip(Prefs.rulers !== false, 'Rulers', 'ruler', { t: 'Rulers & guides', k: KeyMap.label('view.rulers'), d: 'Rulers on the canvas edges. **Drag out of a ruler** to make a guide; drag a guide back onto the ruler to delete it.' }, () => runCmd('view.rulers'))),
      item('onion', splitChip(onionO().on, 'Onion', 'onion', { t: 'Onion skin', k: KeyMap.label('view.onion'), d: 'Shows faint ghosts of nearby frames — [[red]] before, {{green}} after — so you can judge spacing while animating.' }, () => runCmd('view.onion'), 'onion')));
    applyStatusItems();
  },
  toolbar() { renderToolbox(); this.status(); },
  focusText(sel) { const L = selLayer(); if (L && L.type === 'text') TextEdit.start(L); },
};
