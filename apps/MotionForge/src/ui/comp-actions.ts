// Composition actions shared by the menus, the timeline's gear and the composition dialog.
import { Docs } from '../core/documents';
import { commit } from '../core/history';
import { P } from '@forge/motion/core/model/project';
import { RES_PRESETS } from '../core/presets';
import { $ } from '@forge/motion/core/util';
import { C } from '../demos/demos';
import { S } from '../state/app-state';
import { View } from '../view/viewport';
import { pickColor } from './components/color-popup';
import { Menu } from './components/menu';
import { toast } from './components/toast';
import { UI } from './ui';

export function presetMenu(btn, apply) {
  const r = btn.getBoundingClientRect(); Menu.close();
  Menu.build(RES_PRESETS.map(p => p === '-' ? '-' : { label: `${p[0]} × ${p[1]}${p[2] ? '  · ' + p[2] : ''}`, checked: () => P.w === p[0] && P.h === p[1], run: () => apply(p[0], p[1]) }), r.left, r.bottom + 2);
}
export function setCompSize(w, hh) { if (Docs.home) return; P.w = w; P.h = hh; commit('Canvas size'); S.fitPending = true; UI.refreshAll(); }
/** The solid background color (shown and exported when the checkerboard is off). */
export function pickBackground() {
  if (Docs.home) return;
  const col = P.bg || P._lastBg || C('#1e1e1e');
  pickColor(col, (c: number[]) => { P._lastBg = c; if (P.bg) P.bg = c; View.request(); }, () => commit('Background'));
}
export function toggleRec() { S.rec = !S.rec; const r = $('#tl-autokey'); r && r.classList.toggle('on', S.rec); toast(S.rec ? 'Auto-key on: changes create keyframes' : 'Auto-key off'); }
