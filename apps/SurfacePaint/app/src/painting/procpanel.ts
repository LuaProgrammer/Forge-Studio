// Procedural brush UI: the grids of procedural shapes / noise / scratches / height stamps, and the settings popover
// behind the orange gear (every change redraws the brush right away).
import { h, bus } from '../util';
import { S, S0 } from '../core/state';
import { PROC_DEFS, PROC_GROUPS, procDef, newProc, renderProcCanvas, displayUrl, type ProcBrush, type ProcKind } from './procbrush';
import { slider, seg, toggleRow, note, btn, refreshWidgets } from '../ui/widgets';
import { icon } from '../ui/icons';
import * as C from '../ui/commands';

const thumbs = new Map<string, string>();
/** A small picture of a procedural type with its default settings. */
export function procTypeThumb(type: string) {
  let u = thumbs.get(type);
  if (!u) { const pb = newProc(type); pb.seed = 7; u = renderProcCanvas(pb, 72).toDataURL(); thumbs.set(type, u); }
  return u;
}
/** The grid of procedural brushes of some kinds (clicking one starts it with its default settings). */
export function procGrid(kinds: ProcKind[]) {
  const cur = S.brush.alpha?.proc?.type;
  const wrap = h('div.procgrid');
  for (const g of PROC_GROUPS.filter((x) => kinds.includes(x.kind))) {
    if (kinds.length > 1) wrap.appendChild(h('div.pk-group', { text: g.label }));
    wrap.appendChild(h('div.agrid', {}, ...PROC_DEFS.filter((d) => d.kind === g.kind).map((d) => {
      const b = h('button.acell.proc' + (cur === d.type ? '.on' : ''), { type: 'button', title: `${d.name}\n${d.help}` }, h('img', { src: procTypeThumb(d.type), alt: '' }), procBadge(), h('span.acell-name', { text: d.name }));
      b.addEventListener('click', () => C.setProcBrush(newProc(d.type), { fresh: true }));
      return b;
    })));
  }
  return wrap;
}

/** The little orange gear on procedural brush thumbnails (tells them apart from image alphas). */
export const procBadge = () => h('span.procbadge', { title: 'Procedural brush: its settings are behind the orange gear', html: icon('settings', 10) });
/** The orange gear: opens the current procedural brush's settings. */
export function procGear(cls = '') {
  const b = h('button.procgear' + (cls ? '.' + cls : ''), { type: 'button', title: 'Procedural brush settings', 'aria-haspopup': 'dialog', html: icon('settings', 15) });
  b.addEventListener('click', (e) => { e.stopPropagation(); openProcSettings(b); });
  return b;
}

let pop: HTMLElement | null = null; let anchorEl: HTMLElement | null = null;
export function closeProcSettings() { pop?.remove(); pop = null; anchorEl?.classList.remove('open'); anchorEl = null; document.removeEventListener('pointerdown', outside, true); }
function outside(e: Event) { const t = e.target as Node; if (pop && !pop.contains(t) && !anchorEl?.contains(t)) closeProcSettings(); }

// redraw at most once per frame while a slider is dragged
let pendingPb: ProcBrush | null = null; let raf = 0;
function redraw(pb: ProcBrush) {
  pendingPb = pb; if (raf) return;
  raf = requestAnimationFrame(async () => { raf = 0; const p = pendingPb; pendingPb = null; if (p) { await C.setProcBrush(p, { quiet: true }); preview?.(); } });
}
let preview: (() => void) | null = null;

export function openProcSettings(anchor: HTMLElement) {
  if (pop && anchorEl === anchor) { closeProcSettings(); return; }
  closeProcSettings();
  const cur = S.brush.alpha?.proc; if (!cur) return;
  const def = procDef(cur.type)!; const pb: ProcBrush = JSON.parse(JSON.stringify(cur));
  anchorEl = anchor; anchor.classList.add('open');
  const img = h('img.proc-prev', { alt: '' }) as HTMLImageElement;
  preview = () => { const u = S.brush.alpha?.url; if (u) img.src = displayUrl(u, 160); };
  preview();
  const change = () => redraw(JSON.parse(JSON.stringify(pb)));
  const ctls = def.ctls.map((c) => slider({ label: c.label, min: c.min, max: c.max, step: c.step ?? 0.01, def: def.p[c.k], title: c.title, get: () => pb.p[c.k], set: (v) => { pb.p[c.k] = v; change(); }, fmt: c.fmt }));
  const kids: (HTMLElement | string)[] = [h('div.proc-top', {}, img, h('div', {}, h('b', { text: def.name }), h('p.dim', { text: def.help }), def.seeded ? btn('New random', () => { pb.seed = 1 + Math.floor(Math.random() * 99999); change(); }, 'small', 'Another random version of this pattern') : '')), ...ctls];
  if (def.kind === 'stamp') {
    kids.push(h('div.sub-h', { text: 'Height' }),
      seg([{ v: false, l: 'Raised', title: 'Sticks out of the surface' }, { v: true, l: 'Sunk', title: 'Goes into the surface' }], () => S.brush.stampSunk, (v) => { S.brush.stampSunk = v; C.applyStampHeight(); }, 'Direction'),
      slider({ label: 'Depth', min: 0.02, max: 1, def: S0.brush.stampDepth, get: () => S.brush.stampDepth, set: (v) => { S.brush.stampDepth = v; C.applyStampHeight(); }, fmt: (v) => Math.round(v * 100) + '%', title: 'How far it sticks out or goes in' }),
      note('Stamps paint the Height channel; the app turns height into normal detail. If it looks too faint in the material view, raise <b>Height → normal</b> in Texture set settings (it sets how strongly all height shows). Turn on other channels in Material to colour the stamp too.', 'dim'));
  }
  kids.push(toggleRow('Stamp mode: one per click', () => S.brush.stamp, (v) => { S.brush.stamp = v; bus.emit('brush'); }, 'Each click places one stamp; drag while the button is down to size and turn it. Off: paints a stroke as usual.'));
  pop = h('div.pk-pop.proc-pop', { role: 'dialog', 'aria-label': def.name + ' settings' }, h('div.ap-head', {}, h('b', { text: 'Procedural brush' }), btn('Reset', () => { Object.assign(pb.p, def.p); change(); refreshWidgets(); }, 'small ghost', 'Back to the default settings')), h('div.proc-body', {}, ...kids));
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(); const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = r.left - pw - 8; if (x < 8) x = Math.min(innerWidth - pw - 8, r.right + 8);
  pop.style.left = x + 'px'; pop.style.top = Math.max(8, Math.min(innerHeight - ph - 8, r.top - 20)) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
}
bus.on('tool', closeProcSettings);
