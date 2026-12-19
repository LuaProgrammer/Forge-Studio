// The player: one by default, as in the spec. It shows Source (a clip opened from the Bin) or Program (the sequence);
// the tabs over it switch, and the keys drive the one showing. The split button puts Source and Program side by side,
// as Premiere does (clicking one puts it in front), and the choice is remembered. Under it: timecode, the transport and
// In / Out of the player in front. Safe zones show where platforms draw their own buttons (vertical videos) or where
// titles stay inside (wide ones).
import { h } from '@forge/controls/dom';
import { ClipView } from '../clipview';
import { CAPTION } from '../captions';
import { cut, onCut } from '../edit';
import { ProgramView } from '../programview';
import { icon } from '../icons';
import { keys } from '../keys';
import type { Media } from '../media';
import { PREFS } from '../prefs';
import { setAt } from '../clipprops';
import { canBeVertical, frameX, showingVertical, verticalSize } from '../vertical';
import { onSequence, seq, timecode, vertical } from '../sequence';
import { active, focus, onFocus, program, source, sourceClip, type Transport } from '../transport';

export function playerPanel(tell: (msg: string) => void) {
  const el = h('div', { class: 'pl' });
  let find: ((id: string) => Media | undefined) | null = null;
  /** How long the bar under the picture is: a clip's length, or the sequence up to its last clip. */
  const span = (tr: Transport) => (tr === program && cut.end() ? cut.end() : tr.length());
  const screen = <V>(tr: Transport, name: string, make: (c: HTMLCanvasElement) => V) => {
    const canvas = h('canvas', { class: 'pl-canvas' }) as HTMLCanvasElement;
    const none = h('div', { class: 'pl-none' });
    const frame = h('div', { class: 'pl-frame' }, canvas, none, h('div', { class: 'pl-safe' }));
    const label = h('span', { class: 'pl-clip' });
    const box = h('div', { class: 'pl-screen', 'data-screen': tr.name }, h('div', { class: 'pl-name' }, h('b', {}, name), label), h('div', { class: 'pl-stage' }, frame));
    box.addEventListener('pointerdown', () => focus(tr));
    return { box, frame, canvas, none, label, view: make(canvas) };
  };
  const src = screen(source, 'Source', (c) => new ClipView(c, source)), prog = screen(program, 'Program', (c) => new ProgramView(c, program, (id) => find?.(id)));
  src.none.textContent = 'Double-click a clip in the Bin, or drop one here, to see it';
  prog.none.textContent = 'The sequence: drag clips from the Bin onto the Timeline, or press , (insert) or . (overwrite) to put Source’s clip in';
  // Bin cards dropped on the player open in Source.
  el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('text/x-cf-media')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  el.addEventListener('drop', (e) => { const id = e.dataTransfer?.getData('text/x-cf-media'); if (!id) return; e.preventDefault(); e.stopPropagation(); find?.(id) && open(find(id)!); });

  const tabs = h('div', { class: 'pl-tabs' },
    ...([[source, 'Source'], [program, 'Program']] as const).map(([tr, label]) => h('button', { type: 'button', class: 'pl-tab', 'data-tab': tr.name, title: `Show ${label}: ${tr === source ? 'the clip opened from the Bin' : 'the sequence'}`, onclick: () => focus(tr) }, label)));
  const tc = h('span', { class: 'pl-tc', title: 'The playhead’s time' }), dur = h('span', { class: 'pl-dur', title: 'Length (between In and Out when they are set)' });
  const inout = h('span', { class: 'pl-io', title: 'In and Out (I, O)' });
  const btn = (id: string, ic: string, title: string) => h('button', { type: 'button', class: 'pl-btn', 'data-cmd': id, title: `${title} (${keys.label(id)})`, onclick: () => keys.run(id) }, icon(ic, 16));
  const playBtn = btn('play.toggle', 'play', 'Play or stop');
  const twoBtn = h('button', { type: 'button', class: 'pl-btn', title: 'One player, or Source and Program side by side', onclick: () => keys.run('view.twoPlayers') }, icon('split', 16));
  const safeBtn = h('button', { type: 'button', class: 'pl-btn', title: 'Safe zones: where platforms put their buttons and captions (vertical), where titles stay inside (wide)', onclick: () => keys.run('view.safe') }, icon('safe', 16));
  const vertBtn = h('button', { type: 'button', class: 'pl-btn', title: `Show the vertical copy in Program (drag across the picture to move its frame) (${keys.label('view.vertical')})`, onclick: () => keys.run('view.vertical') }, icon('phone', 16));
  const controls = h('div', { class: 'pl-controls' }, tc, inout, h('span', { class: 'pl-gap' }), btn('mark.in', 'markIn', 'Mark In'), btn('play.prevFrame', 'stepBack', 'Back one frame'), playBtn, btn('play.nextFrame', 'stepFwd', 'Forward one frame'), btn('mark.out', 'markOut', 'Mark Out'), h('span', { class: 'pl-gap' }), dur, vertBtn, safeBtn, twoBtn);
  // A thin bar under the picture: where the playhead is in the clip, and In / Out. Click or drag to move the playhead.
  const scrub = h('canvas', { class: 'pl-scrub', title: 'Click or drag to move the playhead' }) as HTMLCanvasElement;
  scrub.addEventListener('pointerdown', (e) => {
    const tr = active(); scrub.setPointerCapture(e.pointerId); tr.stop();
    const at = (x: number) => { const r = scrub.getBoundingClientRect(); tr.seek(((x - r.left) / r.width) * span(tr)); };
    at(e.clientX);
    const move = (m: PointerEvent) => at(m.clientX);
    scrub.addEventListener('pointermove', move);
    scrub.addEventListener('pointerup', () => scrub.removeEventListener('pointermove', move), { once: true });
  });
  el.append(tabs, h('div', { class: 'pl-screens' }, src.box, prog.box), scrub, controls);

  const fit = () => {
    for (const [s, size] of [[src, src.view.media && src.view.media.w ? { w: src.view.media.w, h: src.view.media.h! } : seq.cur], [prog, showingVertical() && seq.cur ? verticalSize(seq.cur) : seq.cur]] as const) {
      const box = size ?? { w: 1920, h: 1080 }, st = s.frame.parentElement!, r = st.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const k = Math.min(r.width / box.w, r.height / box.h), w = Math.max(1, Math.floor(box.w * k)), hh = Math.max(1, Math.floor(box.h * k));
      s.frame.style.width = `${w}px`; s.frame.style.height = `${hh}px`;
      const dpr = devicePixelRatio || 1, cw = Math.round(w * dpr), ch = Math.round(hh * dpr);
      if (s.canvas.width !== cw || s.canvas.height !== ch) { s.canvas.width = cw; s.canvas.height = ch; s.view.resized(); }
    }
    drawScrub();
  };
  const drawScrub = () => {
    const tr = active(), r = scrub.getBoundingClientRect(), dpr = devicePixelRatio || 1; if (!r.width) return;
    scrub.width = Math.round(r.width * dpr); scrub.height = Math.round(r.height * dpr);
    const g = scrub.getContext('2d')!, L = span(tr), x = (t: number) => (L ? (t / L) * scrub.width : 0), cs = getComputedStyle(el);
    g.fillStyle = cs.getPropertyValue('--field') || '#222'; g.fillRect(0, 0, scrub.width, scrub.height);
    if (!L) return;
    if (tr.markIn !== null || tr.markOut !== null) { g.fillStyle = cs.getPropertyValue('--accent'); g.globalAlpha = 0.45; const a = x(tr.markIn ?? 0), b = x(tr.markOut ?? L); g.fillRect(a, 0, Math.max(dpr, b - a), scrub.height); g.globalAlpha = 1; }
    g.fillStyle = cs.getPropertyValue('--accent-hi') || '#fff'; g.fillRect(Math.round(x(tr.t)) - dpr, 0, 2 * dpr, scrub.height);
  };
  const redraw = () => {
    const two = !!PREFS.twoPlayers, s = seq.cur, front = active();
    src.box.hidden = !two && front !== source; prog.box.hidden = !two && front !== program;
    el.classList.toggle('two', two); tabs.hidden = two;
    for (const b of tabs.children) b.classList.toggle('on', (b as HTMLElement).dataset.tab === front.name);
    src.box.classList.toggle('front', two && front === source); prog.box.classList.toggle('front', two && front === program);
    twoBtn.classList.toggle('on', two); safeBtn.classList.toggle('on', !!PREFS.safeZones);
    for (const f of [src.frame, prog.frame]) f.classList.toggle('safe', !!PREFS.safeZones);
    prog.frame.classList.toggle('vert', !!s && (vertical(s) || showingVertical()));
    vertBtn.hidden = !cut.vertical || !canBeVertical(); vertBtn.classList.toggle('on', showingVertical());
    prog.frame.classList.toggle('reframe', showingVertical());
    const m = src.view.media;
    src.frame.classList.toggle('vert', !!m?.w && m.h! > m.w);
    src.none.hidden = !!m && !m.problem && m.kind !== 'audio'; prog.none.hidden = cut.clips.length > 0;
    if (m?.problem) src.none.textContent = m.problem; else if (m?.kind === 'audio') src.none.textContent = `Sound: ${m.name}`; else if (!m) src.none.textContent = 'Double-click a clip in the Bin, or drop one here, to see it';
    src.label.textContent = m ? m.name : '';
    const fps = front.fps();
    tc.textContent = timecode(front.t, fps);
    inout.textContent = front.markIn !== null || front.markOut !== null ? `In ${front.markIn !== null ? timecode(front.markIn, fps) : '—'} · Out ${front.markOut !== null ? timecode(front.markOut, fps) : '—'}` : '';
    const len = (front.markOut ?? span(front)) - (front.markIn ?? 0);
    dur.textContent = front === source && !m ? '' : `${timecode(Math.max(0, len), fps)}`;
    playBtn.replaceChildren(icon(front.speed ? 'pause' : 'play', 16));
    requestAnimationFrame(fit);
  };
  /** Open a clip in Source and put Source in front (the Bin's double-click). Its In, Out and playhead come back. */
  function open(m: Media) {
    if (!m.ready && !m.problem) { tell(`${m.name} is still being read`); return; }
    const old = src.view.media;
    if (old) { old.markIn = source.markIn; old.markOut = source.markOut; old.at = source.t; }
    source.stop();
    sourceClip.length = m.duration ?? 0; sourceClip.fps = m.fps ?? seq.cur?.fps ?? 30;
    source.markIn = m.markIn ?? null; source.markOut = m.markOut ?? null; source.t = Math.min(m.at ?? 0, sourceClip.length);
    focus(source); src.view.show(m.ready ? m : null); src.view.media = m;
    redraw(); source.tell();
  }
  /** Nothing in Source (another project was opened). */
  function clear() { source.stop(); src.view.show(null); src.view.media = null; sourceClip.length = 0; source.markIn = source.markOut = null; source.t = 0; redraw(); }
  // Captions in Program: drag one to where it should be in the frame (it snaps to the middle); a double-click edits its words.
  let editCaption: ((id: string) => void) | null = null;
  const capAt = (e: PointerEvent | MouseEvent) => {
    const r = prog.frame.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    return { x, y, box: prog.view.captionBoxes.find((b) => x >= b.x - 0.01 && x <= b.x + b.w + 0.01 && y >= b.y - 0.01 && y <= b.y + b.h + 0.01) ?? null };
  };
  prog.frame.addEventListener('pointermove', (e) => { if (!e.buttons) prog.frame.style.cursor = capAt(e).box ? 'move' : ''; });
  prog.frame.addEventListener('dblclick', (e) => { const b = capAt(e).box; if (b) editCaption?.(b.id); });
  prog.frame.addEventListener('pointerdown', (e) => {
    const { x, y, box } = capAt(e); if (!box || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); focus(program);
    const c = cut.byId(box.id); if (!c) return;
    cut.sel = new Set([c.id]); cut.gap = null; cut.tell();
    const [px, py] = c.pos ?? CAPTION.pos, r = prog.frame.getBoundingClientRect();
    prog.frame.setPointerCapture(e.pointerId); cut.begin();
    const move = (m: PointerEvent) => {
      let nx = px + (m.clientX - r.left) / r.width - x, ny = py + (m.clientY - r.top) / r.height - y;
      if (Math.abs(nx - 0.5) < 0.015) nx = 0.5;   // the middle pulls
      nx = Math.max(0.02, Math.min(0.98, nx)); ny = Math.max(0.02, Math.min(0.98, ny));
      cut.live(() => { const k = cut.byId(c.id); if (k) k.pos = [Math.round(nx * 1000) / 1000, Math.round(ny * 1000) / 1000]; });
    };
    prog.frame.addEventListener('pointermove', move);
    prog.frame.addEventListener('pointerup', () => { prog.frame.removeEventListener('pointermove', move); cut.finish('Move caption'); }, { once: true });
  });
  // The vertical copy in Program: drag across the picture to move the 9:16 frame (a keyframe at the playhead once it is keyframed).
  prog.frame.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !showingVertical() || capAt(e).box || !cut.vertical || !seq.cur) return;
    e.preventDefault(); focus(program);
    const s = seq.cur, r = prog.frame.getBoundingClientRect(), x0 = e.clientX, t = program.t, from = frameX(cut.vertical, t);
    // How far the picture moves for the whole way across: the wide frame (scaled to this height) less the 9:16 one.
    const room = (s.w * (r.height / s.h)) - r.width;
    prog.frame.setPointerCapture(e.pointerId); cut.begin();
    const move = (m: PointerEvent) => cut.live(() => { if (!cut.vertical) return; const x = Math.max(0, Math.min(1, from - (m.clientX - x0) / Math.max(1, room))); setAt(cut.vertical as never, 'x', 0.5, t, Math.round(x * 1000) / 1000); });
    prog.frame.addEventListener('pointermove', move);
    prog.frame.addEventListener('pointerup', () => { prog.frame.removeEventListener('pointermove', move); cut.finish('Move vertical frame'); }, { once: true });
  });
  source.on(() => { if (active() === source || PREFS.twoPlayers) redraw(); }); program.on(redraw); onSequence(redraw); onFocus(redraw); onCut(redraw);
  new ResizeObserver(fit).observe(el);
  return { el, redraw, open, clear, onEditCaption: (f: (id: string) => void) => { editCaption = f; }, views: { source: src.view, program: prog.view }, setFinder: (f: (id: string) => Media | undefined) => { find = f; } };
}
