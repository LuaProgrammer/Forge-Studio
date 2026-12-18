import { setValue } from '../../anim/keyframes';
import { EASES, cloneEase } from '@forge/motion/core/easing';
import { commit } from '../../core/history';
import { evalLayer, getProp } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { PD, TEXT_ANIM } from '@forge/motion/core/model/schema';
import { clamp, deep, h, uid } from '@forge/motion/core/util';
import { centerPath, parseSvgPath, svgToLayers } from '../../io/svg-import';
import { S, snapT, tf } from '../../state/app-state';
import { Dialog } from '../components/dialog';
import { toast } from '../components/toast';
import { UI } from '../ui';


/* text animator presets: keys start at the playhead */
export function applyTextPreset(L, kind) {
  const ev = evalLayer(L, S.t), n = Math.max(1, [...String(L.text || '')].filter(c => c !== '\n').length), t0 = snapT(S.t), fs = ev.fontSize;
  const room = Math.max(tf(2), P.duration - t0), K2 = (t, v, e = 'linear') => ({ id: uid('k'), t: clamp(snapT(t), 0, P.duration), v, e: cloneEase(EASES[e]) });
  L.textAnim = { on: true, shape: 'square', order: 'forward' };
  const set = (o) => { for (const k of TEXT_ANIM) L.props[k] = { v: deep(PD[k].def) }; for (const k in o) { const v = o[k]; if (v && v.k) L.props[k] = { v: deep(v.k[0].v), k: v.k }; else L.props[k] = { v }; } };
  const dur = Math.min(room, Math.max(0.4, n * 0.06)), dur2 = Math.min(room, 1.2);
  switch (kind) {
    case 'typewriter': L.textAnim.shape = 'square'; set({ taOpacity: 0, taStart: { k: [K2(t0, 0), K2(t0 + dur, 100)] } }); break;
    case 'fade': L.textAnim.shape = 'soft'; set({ taOpacity: 0, taStart: { k: [K2(t0, -20), K2(t0 + dur2, 100)] } }); break;
    case 'slide': L.textAnim.shape = 'soft'; L.textAnim.ease = 'easeOut'; set({ taOpacity: 0, taPos: [0, Math.round(fs * 0.6)], taStart: { k: [K2(t0, -20, 'easeOut'), K2(t0 + dur2, 100)] } }); break;
    case 'pop': L.textAnim.shape = 'soft'; L.textAnim.ease = 'overshoot'; set({ taOpacity: 0, taScale: 0, taStart: { k: [K2(t0, -20), K2(t0 + dur2, 100)] } }); break;
    case 'drop': L.textAnim.shape = 'soft'; L.textAnim.ease = 'overshoot'; set({ taOpacity: 0, taPos: [0, -Math.round(fs * 0.8)], taRot: -12, taStart: { k: [K2(t0, -20, 'easeOut'), K2(t0 + dur2, 100)] } }); break;
    case 'spin': L.textAnim.shape = 'soft'; set({ taOpacity: 0, taRot: 180, taScale: 40, taStart: { k: [K2(t0, -20), K2(t0 + dur2, 100)] } }); break;
    case 'wave': L.textAnim.shape = 'bump'; set({ taStart: 0, taEnd: 35, taPos: [0, -Math.round(fs * 0.35)], taOffset: { k: [K2(0, -40), K2(P.duration, 105)] } }); break;
    default: set({});
  }
  L.open = true; commit('Text animator: ' + kind); UI.refreshAll(); toast(kind === 'blank' ? 'Animator added — set what happens to the selected letters, then keyframe the range' : 'Preset applied from the playhead — press Space to preview');
}
export function importPathDialog(L) {
  const ta = h('textarea', { class: 'inp', rows: 6, style: 'width:100%;font-family:ui-monospace,Consolas,monospace;font-size:11px', placeholder: 'M10 10 C 20 0, 40 0, 50 10 Z   — or paste a whole <svg>…</svg>' });
  Dialog.open({
    title: 'Paste SVG path', width: 460, body: h('div', null, h('div', { class: 'unit', style: 'margin-bottom:6px' }, 'Paste a path "d" string or SVG markup (e.g. "Copy as SVG" from Figma). Replaces this layer\'s path and removes its path keyframes.'), ta),
    buttons: [{ label: 'Cancel' }, {
      label: 'Replace path', primary: true, action: () => {
        const t = ta.value.trim(); let subs: any[] = [];
        if (t.startsWith('<')) subs = svgToLayers(t).flatMap(o => o.subs); else subs = parseSvgPath(t);
        if (!subs.length) { toast('No path found'); return false; }
        const p = getProp(L, 'path'); delete p.k;
        const c = centerPath(subs); p.v = subs; setValue(L, 'position', c); commit('Paste path'); UI.refreshAll();
      }
    }]
  });
}
