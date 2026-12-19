import { selectLayer, setTool } from '../core/layer-ops';
import { Tools } from '../tools/canvas-tools';
import { pointsFor, setPointsFor } from '../tools/shape-size';
import { Play } from '../anim/playback';
import { KeyMap, Keys, typing } from './keymap';
import { Docs } from '../core/documents';
import { $ } from '@forge/motion/core/util';
import { Sheet } from '../sheet/sheet';
import { SheetSplit } from '../sheet/sheet-split';
import { S, selLayer } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { NodeBar } from '../tools/node-bar';
import { Nodes, exitNodeEdit, nodeKey } from '../tools/node-editor';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { ColorPop } from '../ui/components/color-popup';
import { EaseUI } from '../ui/easing/ease-panel';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';
import { cornerSel } from '../view/corner-widgets';


addEventListener('keydown', e => {
  if (Keys.alt !== e.altKey) { Keys.alt = e.altKey; View.request(); }
  if (e.key === 'Alt' && !typing(e)) e.preventDefault();
  if ($('#modal').classList.contains('on') || ColorPop.el && ColorPop.el.contains(e.target) || (e.target as HTMLElement)?.closest?.('.xw-back')) return;
  if (typing(e)) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return; }
  // On Home there is no composition to edit: only the commands that work there.
  if (Docs.home) { KeyMap.run(e); return; }
  const k = e.key, mod = e.ctrlKey || e.metaKey, nodeL = S.tool === 'node' ? Nodes.layer() : null;
  if (k === ' ' && !mod) { e.preventDefault(); if (!Keys.space) { Keys.space = true; Keys.spaceUsed = false; } return; }
  if (S.mode === 'sheet' && !mod && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); Sheet.stepBy((k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)); return; }
  // Substance Painter's view keys: F1 sheet + preview, F2 preview only, F3 sheet only.
  if (S.mode === 'sheet' && !mod && !e.altKey && !e.shiftKey && (k === 'F1' || k === 'F2' || k === 'F3')) { e.preventDefault(); SheetSplit.setMode(k === 'F1' ? 'split' : k === 'F2' ? 'preview' : 'sheet'); return; }
  if (k === 'Escape' && View.drag && View.cancelDrag()) { e.preventDefault(); return; }
  if (S.mode === 'sheet' && k === 'Escape' && Sheet.sel.size) { e.preventDefault(); Sheet.selAction('clear'); return; }
  if (S.mode === 'animate') {
    // context keys that always behave the same
    if (Builder.st && Builder.key(e)) { e.preventDefault(); return; }
    // While dragging out a polygon or star, ↑ / ↓ change its sides or points.
    if (View.drag?.type === 'shape' && (k === 'ArrowUp' || k === 'ArrowDown') && pointsFor(S.shapeKind)) {
      e.preventDefault(); setPointsFor(S.shapeKind, pointsFor(S.shapeKind) + (k === 'ArrowUp' ? 1 : -1)); View.shapeDrag(View.drag); return;
    }
    if (S.tool === 'gradient' && Tools.gradient.key(e)) { e.preventDefault(); return; }
    if (S.pen) {
      if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); View.penBackspace(); return; }
      if (k === 'Escape' || k === 'Enter') { e.preventDefault(); View.finishPen(); if (k === 'Escape') setTool('select'); View.request(); UI.status(); return; }
    }
    if (S.tool === 'node') {
      if (k === 'Escape') { if (S.selVerts.size || cornerSel.size) { S.selVerts.clear(); cornerSel.clear(); View.request(); NodeBar.update(); } else exitNodeEdit(); return; }
      if (k === 'Enter') { exitNodeEdit(); return; }
      if (mod && k.toLowerCase() === 'a' && !e.altKey) { e.preventDefault(); if (nodeL) Nodes.selectAll(nodeL); return; } // nodes only: never every object
      if (nodeL && nodeKey(nodeL, e)) { e.preventDefault(); return; }
      if (nodeL && S.selVerts.size && k.startsWith('Arrow') && !mod) { e.preventDefault(); const st = e.altKey ? 1 / S.zoom : (Prefs.nudge || 2) * (e.shiftKey ? 10 : 1); Nodes.nudge(nodeL, k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0); return; }
    }
    if (k === 'Escape' && cornerSel.size && S.tool === 'select') { cornerSel.clear(); View.request(); return; }
    if (k === 'Escape') {
      // One thing at a time: the easing pop-over or the picked keyframes first, then the layer selection.
      const busy = !!EaseUI.pop || S.selKeys.size > 0;
      EaseUI.closePopover(); S.selKeys.clear();
      if (!busy && S.sel) selectLayer(null);
      UI.live(); return;
    }
    if (k === 'Enter' && !mod) { const L = selLayer(); if (L && L.type === 'text') TextEdit.start(L); return; }
  }
  if (KeyMap.run(e)) return;
});
addEventListener('keyup', e => {
  if (Keys.alt !== e.altKey) { Keys.alt = e.altKey; View.request(); }
  if (e.key === 'Alt' && !typing(e)) e.preventDefault();
  if (e.key === ' ') { const used = Keys.spaceUsed; Keys.space = false; Keys.spaceUsed = false; if (!used && !Docs.home && !typing(e) && !$('#modal').classList.contains('on') && KeyMap.get('play.toggle').includes('Space')) { if (S.mode === 'sheet') Sheet.togglePlay(); else Play.toggle(); } }
});
addEventListener('blur', () => { Keys.space = false; Keys.alt = false; });
