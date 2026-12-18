import { V } from '@forge/motion/core/geometry/path';
import { commit } from '../core/history';
import { evalLayer } from '@forge/motion/core/model/interp';
import { copyPaints } from '@forge/motion/core/model/paints';
import { P, newLayer } from '@forge/motion/core/model/project';
import { TRANSFORM } from '@forge/motion/core/model/schema';
import { deep, h, uid } from '@forge/motion/core/util';
import { FontSource } from '../io/fonts';
import { letterWeight, type CharStyle } from '@forge/motion/core/text';
import { charStyles } from '@forge/drawing/geometry/richtext';
import { centerPath } from '../io/svg-import';
import { textLayout } from '@forge/motion/render/geometry';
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
  const ev = evalLayer(L, S.t), size = ev.fontSize, track = ev.tracking || 0;
  const tl = textLayout(L, ev), styles = charStyles(String(L.text ?? ''), L.runs), base0 = L.weight || 700;
  // Letters made bold or italic take their outlines from that face.
  const faces = new Map<string, typeof font>([[`${base0}|${!!L.italic}`, font]]);
  const faceOf = (cs: CharStyle) => `${letterWeight(base0, cs)}|${cs.italic ?? !!L.italic}`;
  for (const cs of styles) {
    const key = faceOf(cs);
    if (!faces.has(key)) faces.set(key, (await FontSource.get({ font: L.font, weight: letterWeight(base0, cs), italic: cs.italic ?? !!L.italic })) ?? font);
  }
  const glyphLines = tl.lines.map((line, li) => {
    // Runs of one face, so the font's own pair kerning applies within each.
    const start = tl.starts[li], glyphs: { g: any; x: number; ch: string; scale: number }[] = [];
    let x = 0, last: { g: any; f: typeof font } | null = null;
    for (let i = 0; i < line.length;) {
      const key = faceOf(styles[start + i]);
      let j = i + 1;
      while (j < line.length && faceOf(styles[start + j]) === key && !L.kerns?.[start + j]) j++;
      if (i) x += ((L.kerns?.[start + i] || 0) / 1000) * size;
      const f = faces.get(key)!, scale = size / f.unitsPerEm, chars = [...line.slice(i, j)], gs = f.stringToGlyphs(line.slice(i, j));
      // The split between two runs of one face keeps the font's own kerning of that pair.
      if (last?.f === f && gs.length) x += f.getKerningValue(last.g, gs[0]) * scale;
      if (gs.length) last = { g: gs[gs.length - 1], f };
      gs.forEach((g, k) => {
        glyphs.push({ g, x, ch: chars[k] || g.name || '?', scale });
        x += g.advanceWidth! * scale + track;
        if (k < gs.length - 1) x += f.getKerningValue(g, gs[k + 1]) * scale;
      });
      i = j;
    }
    return { glyphs, w: Math.max(0, x - (glyphs.length ? track : 0)) };
  });
  const W = L.boxWidth || Math.max(1, ...glyphLines.map(g => g.w)), x0 = L.boxWidth || L.align === 'center' || !L.align ? -W / 2 : L.align === 'right' ? -W : 0, y0 = tl.y;
  const mid = (font.ascender + font.descender) / 2 * (size / font.unitsPerEm);
  const letters: any[] = [];
  glyphLines.forEach((gl, li) => {
    const lx = L.align === 'left' ? x0 : L.align === 'right' ? x0 + W - gl.w : x0 + (W - gl.w) / 2, base = y0 + tl.lh * (li + 0.5) + mid;
    for (const { g, x, ch } of gl.glyphs) { const subs = glyphCmdsToSubs(g.getPath(lx + x, base, size).commands); if (subs.length) letters.push({ ch, subs }); }
  });
  if (!letters.length) return toast('Nothing to convert');
  const lost = L.runs?.some((r) => r.color || r.under);
  const idx = P.layers.indexOf(L);
  const grp = newLayer('null', { name: (L.name || 'Text') + ' shapes', parent: L.parent });
  for (const n of TRANSFORM) grp.props[n] = deep(L.props[n]);
  const made: any[] = [];
  const mk = (name, subs) => {
    const c = centerPath(subs), NL = newLayer('path', { name, parent: grp.id, join: 'round', cap: 'round' });
    NL.props.path = { v: subs }; NL.props.position = { v: [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100] };
    copyPaints(L, NL, () => uid('k'));
    made.push(NL);
  };
  if (mode === 'single') mk(L.name || 'Text', letters.flatMap(l => l.subs)); else letters.forEach(l => mk(l.ch, l.subs));
  for (const n of TRANSFORM) if (grp.props[n].k) grp.props[n].k.forEach(k => k.id = uid('k'));
  L.visible = false;
  P.layers.splice(idx, 0, grp, ...made);
  S.sel = made[0].id; commit('Text to shapes'); UI.refreshAll();
  toast((mode === 'single' ? 'Converted to one shape layer' : `Converted to ${made.length} letter layers (parented to “${grp.name}”) — original text hidden`) + (lost ? '. Letter colors and underlines don’t carry over to shapes' : ''), 3200);
}
export function textToShapesDialog(L?: any) {
  L = L || selLayer(); if (!L || L.type !== 'text') return toast('Select a text layer');
  Dialog.open({ title: 'Text to shapes', width: 420, body: h('div', { style: 'line-height:1.5' }, 'Turns the text into editable vector paths you can animate node by node — or use a letter as a matte.', h('br'), h('br'), h('span', { class: 'unit' }, 'The original text layer is kept (hidden).')), buttons: [{ label: 'Cancel' }, { label: 'One layer', action: () => { textToShapes(L, 'single'); } }, { label: 'One layer per letter', primary: true, action: () => { textToShapes(L, 'letters'); } }] });
}
