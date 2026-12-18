// Properties › Motion blur: the shutter of each layer, keyframeable, and how the smear looks (render/timefx.ts).
import { commit } from '../../core/history';
import { P } from '@forge/motion/core/model/project';
import { getProp } from '@forge/motion/core/model/interp';
import { h } from '@forge/motion/core/util';
import { setValue } from '../../anim/keyframes';
import { BLUR_SAMPLES, type BlurLook } from '@forge/motion/render/timefx';
import { runCmd } from '../../app/commands';
import { View } from '../../view/viewport';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { UI } from '../ui';
import { Props } from './panel';
import { MIXED } from './state';

const NAMES = ['mbAngle', 'mbPhase', 'mbMix'];
/** Ready-made shutters: angle, phase, amount and look. */
const PRESETS: [string, string, [number, number, number], BlurLook][] = [
  ['film', 'Film (180°)', [180, 0, 100], {}], ['crisp', 'Crisp action (90°)', [90, 0, 100], {}], ['full', 'Full frame (360°)', [360, 0, 100], {}],
  ['dream', 'Dreamy (720°, soft ends)', [720, 0, 100], { look: 'soft' }], ['trail', 'Trail behind', [540, -270, 100], { look: 'behind' }], ['reach', 'Reaching ahead', [360, 180, 100], { look: 'ahead' }],
  ['flash', 'Rear flash (sharp at the end)', [540, -270, 100], { look: 'flash' }], ['ghost', 'Ghost (sharp layer over its blur)', [540, 0, 60], { look: 'soft' }], ['strobe', 'Strobe (separate copies)', [720, -360, 100], { look: 'behind', copies: 6 }],
];
export function setBlur(Ls: any[], on: boolean) {
  for (const l of Ls) { if (!on) { delete l.mblur; continue; } l.mblur = true; for (const n of NAMES) getProp(l, n); }
  commit('Motion blur'); UI.refreshAll(); View.request();
}
const patch = (Ls: any[], p: Partial<BlurLook>) => { for (const l of Ls) { const m = { ...(l.mb || {}), ...p }; for (const k in m) if (m[k] === undefined) delete m[k]; if (Object.keys(m).length) l.mb = m; else delete l.mb; } View.request(); };

export function secMotionBlur(Ls: any[]) {
  const L = Ls[0], all = Ls.every((l) => l.mblur), some = Ls.some((l) => l.mblur);
  const on = h('input', { type: 'checkbox', checked: all, title: 'Fast movement smears, as a camera sees it' }) as HTMLInputElement; on.indeterminate = !all && some;
  on.onchange = () => setBlur(Ls, on.checked);
  const kids: any[] = [Props.prow('Motion blur', [h('label', { class: 'chkl', title: on.title }, on, all ? 'On' : some ? 'On for some' : 'Off')])];
  if (P.noBlur && some) kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.45' }, 'Switched off for the whole composition. ', h('button', { class: 'btn sm', onclick: () => runCmd('comp.mblur') }, 'Switch on')));
  if (all) {
    const mb: BlurLook = L.mb || {}, same = (k: keyof BlurLook) => new Set(Ls.map((l) => String(l.mb?.[k] ?? ''))).size < 2;
    const redo = (label: string) => { commit(label); Props.build(); View.request(); };
    kids.push(
      Props.prow('Preset', [dd([['', 'Choose…'], ...PRESETS.map(([id, label]) => [id, label])], '', (id) => {
        const p = PRESETS.find((x) => x[0] === id); if (!p) return;
        for (const l of Ls) { NAMES.forEach((n, i) => setValue(l, n, p[2][i])); if (Object.keys(p[3]).length) l.mb = { ...p[3], ...(l.mb?.samples ? { samples: l.mb.samples } : {}) }; else if (l.mb?.samples) l.mb = { samples: l.mb.samples }; else delete l.mb; }
        commit('Motion blur preset'); UI.refreshAll(); View.request();
      }, { title: 'Ready-made shutters; every setting below can be changed afterward' })]),
      ...NAMES.map((n) => Props.row(Ls, n)),
      Props.prow('Fade', [dd([...(same('look') ? [] : [[MIXED, '— mixed —']]), ['', 'Even'], ['soft', 'Soft at both ends'], ['behind', 'Fades out behind'], ['ahead', 'Fades out ahead'], ['flash', 'Sharp at the end (flash)']], same('look') ? mb.look ?? '' : MIXED, (v) => { if (v === MIXED) return; patch(Ls, { look: (v || undefined) as BlurLook['look'] }); redo('Motion blur fade'); }, { title: 'How strong the smear is from its start to its end' })], same('look') ? '' : ' mixed'),
      Props.prow('Style', [dd([['', 'Smooth smear'], ['copies', 'Separate copies']], mb.copies ? 'copies' : '', (v) => { patch(Ls, { copies: v ? 6 : undefined }); redo('Motion blur style'); }, { title: 'A continuous smear, or a number of separate copies (strobe light)' }),
        mb.copies ? numInput({ value: mb.copies, min: 2, max: 64, int: true, reset: 6, title: 'Copies', live: (v) => patch(Ls, { copies: v }), onChange: (v) => { patch(Ls, { copies: v }); commit('Motion blur copies'); } }) : null]),
    );
    if (!mb.copies) kids.push(Props.prow('Quality', [
      dd([['16', 'Draft'], ['32', 'Normal'], ['64', 'High'], ['128', 'Best'], ['256', 'Maximum']], String([16, 32, 64, 128, 256].includes(mb.samples ?? BLUR_SAMPLES) ? mb.samples ?? BLUR_SAMPLES : ''), (v) => { patch(Ls, { samples: +v === BLUR_SAMPLES ? undefined : +v }); redo('Motion blur quality'); }, { title: 'The most moments averaged into one frame. Slow movement uses fewer by itself; raise it when very fast movement shows steps' }),
      numInput({ value: mb.samples ?? BLUR_SAMPLES, min: 4, max: 256, int: true, reset: BLUR_SAMPLES, title: 'Samples per frame, at most', live: (v) => patch(Ls, { samples: v }), onChange: (v) => { patch(Ls, { samples: v === BLUR_SAMPLES ? undefined : v }); commit('Motion blur quality'); } })]));
    const others = P.layers.filter((l) => l.mblur && !Ls.includes(l));
    if (others.length && Ls.length === 1) kids.push(h('div', { style: 'padding:6px 0 0 40px' }, h('button', { class: 'btn sm', title: 'Give every other layer with motion blur these settings', onclick: () => { for (const l of others) { for (const n of NAMES) l.props[n] = JSON.parse(JSON.stringify(getProp(L, n))); if (L.mb) l.mb = { ...L.mb }; else delete l.mb; } commit('Motion blur for all layers'); UI.refreshAll(); View.request(); } }, `Use for all ${others.length + 1} blurred layers`)));
  }
  return Props.section('Motion blur', 'mblur', kids);
}
