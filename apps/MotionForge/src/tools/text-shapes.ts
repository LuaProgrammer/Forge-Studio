import { V } from '../core/geometry/path';
import { commit } from '../core/history';
import { evalLayer } from '../core/model/interp';
import { P, newLayer } from '../core/model/project';
import { TRANSFORM } from '../core/model/schema';
import { deep, h, uid } from '../core/util';
import { FontSource } from '../io/fonts';
import { centerPath } from '../io/svg-import';
import { S, selLayer } from '../state/app-state';
import { TextEdit } from './text-edit';
import { Dialog } from '../ui/components/dialog';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';


export function glyphCmdsToSubs(cmds) {
  const subs: any[] = []; let cur: any = null, lx = 0, ly = 0;
  for (const c of cmds) {
    if (c.type === 'M') { cur = { c: false, p: [V(c.x, c.y)] }; subs.push(cur); lx = c.x; ly = c.y; }
    else if (c.type === 'L') { cur.p.push(V(c.x, c.y)); lx = c.x; ly = c.y; }
    else if (c.type === 'C') { const l = cur.p[cur.p.length - 1]; l[4] = c.x1 - l[0]; l[5] = c.y1 - l[1]; cur.p.push(V(c.x, c.y, c.x2 - c.x, c.y2 - c.y)); lx = c.x; ly = c.y; }
    else if (c.type === 'Q') { const l = cur.p[cur.p.length - 1]; l[4] = 2 / 3 * (c.x1 - lx); l[5] = 2 / 3 * (c.y1 - ly); cur.p.push(V(c.x, c.y, 2 / 3 * (c.x1 - c.x), 2 / 3 * (c.y1 - c.y))); lx = c.x; ly = c.y; }
    else if (c.type === 'Z' && cur) { cur.c = true; const f = cur.p[0], l = cur.p[cur.p.length - 1]; if (cur.p.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-3) { f[2] = l[2]; f[3] = l[3]; cur.p.pop(); } }
  }
  return subs.filter(s => s.p.length > 1);
}
export async function textToShapes(L, mode = 'letters') {
  if (!L || L.type !== 'text') return toast('Select a text layer');
  if (TextEdit.ta) TextEdit.finish(true);
  const font = await FontSource.get(L); if (!font) return;
  const ev = evalLayer(L, S.t), size = ev.fontSize, scale = size / font.unitsPerEm, lh = size * 1.2, track = ev.tracking || 0;
  const lines = String(L.text || '').split('\n');
  const glyphLines = lines.map(s => { const gs = font.stringToGlyphs(s), xs: any[] = []; let x = 0; gs.forEach((g, i) => { xs.push(x); x += g.advanceWidth * scale + track; if (i < gs.length - 1) x += font.getKerningValue(g, gs[i + 1]) * scale; }); return { s, gs, xs, w: Math.max(0, x - (gs.length ? track : 0)) }; });
  const W = Math.max(1, ...glyphLines.map(g => g.w)), H = lines.length * lh, x0 = L.align === 'left' ? 0 : L.align === 'right' ? -W : -W / 2, y0 = -H / 2;
  const mid = (font.ascender + font.descender) / 2 * scale;
  const letters: any[] = [];
  glyphLines.forEach((gl, li) => {
    const lx = L.align === 'left' ? x0 : L.align === 'right' ? x0 + W - gl.w : x0 + (W - gl.w) / 2, base = y0 + lh * (li + 0.5) + mid;
    const chars = [...gl.s];
    gl.gs.forEach((g, i) => { const subs = glyphCmdsToSubs(g.getPath(lx + gl.xs[i], base, size).commands); if (subs.length) letters.push({ ch: chars[i] || g.name || '?', subs }); });
  });
  if (!letters.length) return toast('Nothing to convert');
  const idx = P.layers.indexOf(L);
  const grp = newLayer('null', { name: (L.name || 'Text') + ' shapes', parent: L.parent });
  for (const n of TRANSFORM) grp.props[n] = deep(L.props[n]);
  const made: any[] = [];
  const mk = (name, subs) => {
    const c = centerPath(subs), NL = newLayer('path', { name, parent: grp.id, join: 'round', cap: 'round', strokeOver: L.strokeOver });
    NL.props.path = { v: subs }; NL.props.position = { v: [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100] };
    for (const n of ['fill', 'stroke', 'strokeWidth']) NL.props[n] = deep(L.props[n]);
    for (const n of ['fill', 'stroke', 'strokeWidth']) if (NL.props[n].k) NL.props[n].k.forEach(k => k.id = uid('k'));
    made.push(NL);
  };
  if (mode === 'single') mk(L.name || 'Text', letters.flatMap(l => l.subs)); else letters.forEach(l => mk(l.ch, l.subs));
  for (const n of TRANSFORM) if (grp.props[n].k) grp.props[n].k.forEach(k => k.id = uid('k'));
  L.visible = false;
  P.layers.splice(idx, 0, grp, ...made);
  S.sel = made[0].id; commit('Text to shapes'); UI.refreshAll();
  toast(mode === 'single' ? 'Converted to one shape layer' : `Converted to ${made.length} letter layers (parented to “${grp.name}”) — original text hidden`, 3200);
}
export function textToShapesDialog(L?: any) {
  L = L || selLayer(); if (!L || L.type !== 'text') return toast('Select a text layer');
  Dialog.open({ title: 'Text to shapes', width: 420, body: h('div', { style: 'line-height:1.5' }, 'Turns the text into editable vector paths you can animate node by node — or use a letter as a matte.', h('br'), h('br'), h('span', { class: 'unit' }, 'The original text layer is kept (hidden).')), buttons: [{ label: 'Cancel' }, { label: 'One layer', action: () => { textToShapes(L, 'single'); } }, { label: 'One layer per letter', primary: true, action: () => { textToShapes(L, 'letters'); } }] });
}
