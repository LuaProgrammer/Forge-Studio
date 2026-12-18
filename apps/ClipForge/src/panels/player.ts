// The player: one by default, showing the sequence (Program). The split button shows Source beside it, as Premiere does,
// and the choice is remembered. Under each: timecode, the transport and In / Out. Safe zones show where platforms draw
// their own buttons (vertical videos) or where titles stay inside (wide ones).
import { h } from '@forge/controls/dom';
import { icon } from '../icons';
import { keys } from '../keys';
import { PREFS } from '../prefs';
import { onSequence, seq, timecode, vertical } from '../sequence';
import { T, onTime } from '../transport';

export function playerPanel(): { el: HTMLElement; redraw: () => void } {
  const el = h('div', { class: 'pl' });
  const screen = (name: string) => {
    const frame = h('div', { class: 'pl-frame' }, h('div', { class: 'pl-safe' }));
    const box = h('div', { class: 'pl-screen' }, h('div', { class: 'pl-name' }, name), h('div', { class: 'pl-stage' }, frame));
    return { box, frame };
  };
  const src = screen('Source'), prog = screen('Program');
  src.frame.append(h('div', { class: 'pl-none' }, 'Double-click a clip in the Bin to see it here'));
  const tc = h('span', { class: 'pl-tc', title: 'The playhead’s time' }), inout = h('span', { class: 'pl-io', title: 'In and Out (I, O)' });
  const btn = (id: string, ic: string, title: string) => h('button', { type: 'button', class: 'pl-btn', 'data-cmd': id, title: `${title} (${keys.label(id)})`, onclick: () => keys.run(id) }, icon(ic, 16));
  const playBtn = btn('play.toggle', 'play', 'Play or stop');
  const twoBtn = h('button', { type: 'button', class: 'pl-btn', title: 'One player, or Source and Program side by side', onclick: () => keys.run('view.twoPlayers') }, icon('split', 16));
  const safeBtn = h('button', { type: 'button', class: 'pl-btn', title: 'Safe zones: where platforms put their buttons and captions (vertical), where titles stay inside (wide)', onclick: () => keys.run('view.safe') }, icon('safe', 16));
  const controls = h('div', { class: 'pl-controls' }, tc, h('span', { class: 'pl-gap' }), btn('mark.in', 'markIn', 'Mark In'), btn('play.prevFrame', 'stepBack', 'Back one frame'), playBtn, btn('play.nextFrame', 'stepFwd', 'Forward one frame'), btn('mark.out', 'markOut', 'Mark Out'), h('span', { class: 'pl-gap' }), inout, safeBtn, twoBtn);
  el.append(h('div', { class: 'pl-screens' }, src.box, prog.box), controls);
  const fit = () => {
    const s = seq.cur ?? { w: 1920, h: 1080 };
    for (const f of [src.frame, prog.frame]) {
      const st = f.parentElement!, r = st.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const k = Math.min(r.width / s.w, r.height / s.h);
      f.style.width = `${Math.floor(s.w * k)}px`; f.style.height = `${Math.floor(s.h * k)}px`;
    }
  };
  const redraw = () => {
    const two = !!PREFS.twoPlayers, s = seq.cur;
    src.box.hidden = !two; el.classList.toggle('two', two);
    twoBtn.classList.toggle('on', two); safeBtn.classList.toggle('on', !!PREFS.safeZones);
    for (const f of [src.frame, prog.frame]) { f.classList.toggle('safe', !!PREFS.safeZones); f.classList.toggle('vert', !!s && vertical(s)); }
    tc.textContent = timecode(T.t, s?.fps ?? 30);
    inout.textContent = T.markIn !== null || T.markOut !== null ? `${T.markIn !== null ? timecode(T.markIn, s?.fps ?? 30) : '—'} › ${T.markOut !== null ? timecode(T.markOut, s?.fps ?? 30) : '—'}` : '';
    playBtn.replaceChildren(icon(T.speed ? 'pause' : 'play', 16));
    requestAnimationFrame(fit);
  };
  onTime(redraw); onSequence(redraw);
  new ResizeObserver(fit).observe(el);
  return { el, redraw };
}
