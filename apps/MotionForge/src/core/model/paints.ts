// Several fills and strokes on one layer, as in VectorForge. The main ones are the properties 'fill', 'stroke' and
// 'strokeWidth'; each extra one is listed on the layer (L.fills / L.strokes) with a number, and has its own animatable
// properties: fill2, stroke2, strokeWidth2, trimStart2…
import { deep, uid } from '../util';
import { ensurePaintDef, PD } from './schema';
import type { PaintFx } from '@forge/drawing/paint/paintfx';

export type PaintKind = 'fill' | 'stroke';
export type StrokeAlign = 'center' | 'inside' | 'outside';
/** An extra fill or stroke. Unset stroke settings follow the layer's own. */
export interface ExtraPaint { id: number; fx?: PaintFx[]; hidden?: boolean; align?: StrokeAlign; cap?: string; join?: string; miter?: number; dash?: number[]; under?: boolean;
  /** It has its own start and end (trimStart2…); false for one from before 0.20 that still goes by the main stroke's. */ trim?: boolean }

export const listKey = (kind: PaintKind) => (kind === 'fill' ? 'fills' : 'strokes');
export const extras = (L: any, kind: PaintKind): ExtraPaint[] => L[listKey(kind)] || [];
export const paintProp = (kind: PaintKind, id?: number) => (id ? `${kind}${id}` : kind);
export const widthProp = (id?: number) => (id ? `strokeWidth${id}` : 'strokeWidth');
/** Where a stroke starts, ends and is turned to along the outline: `trimStart`, `trimEnd`, `trimOffset`, with its number. */
export const TRIMS = ['trimStart', 'trimEnd', 'trimOffset'] as const;
export const trimProps = (id?: number) => TRIMS.map((n) => (id ? `${n}${id}` : n));
/** Give every extra stroke its own start and end; one that went by the main stroke's keeps what it had, keyframes too. */
export function ownTrims(L: any) {
  if (!L.strokes?.length || L.type === 'text') return;
  L.strokes = L.strokes.map((x: ExtraPaint) => {
    if (x.trim) return x;
    for (const n of TRIMS) {
      const name = `${n}${x.id}`;
      ensurePaintDef(name);
      if (L.props[name]) continue;
      const p = deep(L.props[n] ?? { v: PD[n].def });
      for (const k of p.k ?? []) k.id = uid('k');
      L.props[name] = p;
      for (const m of ['mods', 'links'] as const) if (L[m]?.[n]) L[m][name] = deep(L[m][n]);
    }
    return { ...x, trim: true };
  });
}
export const hasPaints = (L: any) => L.type === 'shape' || L.type === 'path' || L.type === 'text';

/** Add a fill or stroke over the others; it starts from the main one's settings. Returns it. */
export function addPaint(L: any, kind: PaintKind, value?: any, width?: number): ExtraPaint {
  const list = [...extras(L, kind)];
  const id = Math.max(1, ...list.map((x) => x.id)) + 1;
  const x: ExtraPaint = kind === 'stroke' && L.type !== 'text' ? { id, trim: true } : { id };
  L[listKey(kind)] = [...list, x];
  const name = paintProp(kind, id);
  ensurePaintDef(name);
  L.props[name] = { v: value ? deep(value) : { ...deep(PD[kind].def), type: 'solid', color: kind === 'fill' ? [255, 255, 255, 0.35] : [0, 0, 0, 1] } };
  if (kind === 'stroke') {
    ensurePaintDef(widthProp(id));
    L.props[widthProp(id)] = { v: width ?? Math.max(1, Math.round((L.props.strokeWidth?.v ?? 4) / 2)) };
    if (x.trim) for (const [i, n] of trimProps(id).entries()) { ensurePaintDef(n); L.props[n] = { v: deep(PD[TRIMS[i]].def) }; }
  }
  return x;
}

export function removePaint(L: any, kind: PaintKind, id: number) {
  L[listKey(kind)] = extras(L, kind).filter((x) => x.id !== id);
  if (!L[listKey(kind)].length) delete L[listKey(kind)];
  for (const n of kind === 'fill' ? [paintProp(kind, id)] : [paintProp(kind, id), widthProp(id), ...trimProps(id)]) { delete L.props[n]; if (L.mods) delete L.mods[n]; }
}

/** Move an extra paint up (+1, drawn later) or down (-1) among the extras. */
export function movePaint(L: any, kind: PaintKind, id: number, d: number) {
  const list = [...extras(L, kind)], i = list.findIndex((x) => x.id === id), j = i + d;
  if (i < 0 || j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j], list[i]];
  L[listKey(kind)] = list;
  return true;
}

/** A fill or stroke as drawn: its paint and its own effects (VectorForge's Appearance effects). */
export interface Fill { paint: any; id?: number; fx?: PaintFx[] }
export interface Stroke extends Fill { width: number; align: StrokeAlign; cap: CanvasLineCap; join: CanvasLineJoin; miter: number; dash: number[]; under: boolean; trim: Trim }
/** The part of the outline a stroke covers, in %, and how far it is turned along it, in degrees. */
export interface Trim { start: number; end: number; offset: number }
export const isTrimmed = (t: Trim) => Math.abs(t.end - t.start) < 99.999;

/** The visible fills at an evaluated moment, bottom first. */
export function fillsOf(L: any, ev: any): Fill[] {
  return [{ paint: ev.fill, fx: L.fillFx } as Fill, ...extras(L, 'fill').filter((x) => !x.hidden).map((x) => ({ paint: ev[paintProp('fill', x.id)], id: x.id, fx: x.fx }))]
    .filter((f) => f.paint && f.paint.type !== 'none');
}

/** The visible strokes at an evaluated moment, bottom first, each with all its settings. */
export function strokesOf(L: any, ev: any): Stroke[] {
  const main = {
    align: (L.strokeAlign || 'center') as StrokeAlign, cap: (L.cap || 'round') as CanvasLineCap, join: (L.join || 'round') as CanvasLineJoin,
    miter: L.miter || 4, dash: (L.dash || []) as number[], under: L.strokeOver === false,
    trim: { start: ev.trimStart ?? 0, end: ev.trimEnd ?? 100, offset: ev.trimOffset ?? 0 } as Trim,
  };
  const list: Stroke[] = [{ ...main, paint: ev.stroke, width: ev.strokeWidth, fx: L.strokeFx }];
  for (const x of extras(L, 'stroke')) {
    if (x.hidden) continue;
    list.push({
      id: x.id, fx: x.fx, paint: ev[paintProp('stroke', x.id)], width: ev[widthProp(x.id)],
      align: x.align ?? main.align, cap: (x.cap ?? main.cap) as CanvasLineCap, join: (x.join ?? main.join) as CanvasLineJoin,
      miter: x.miter ?? main.miter, dash: x.dash ?? main.dash, under: x.under ?? main.under,
      trim: x.trim ? { start: ev[`trimStart${x.id}`] ?? 0, end: ev[`trimEnd${x.id}`] ?? 100, offset: ev[`trimOffset${x.id}`] ?? 0 } : main.trim,
    });
  }
  return list.filter((s) => s.paint && s.paint.type !== 'none' && s.width > 0);
}

/** "12 6" or "12, 6" as a dash pattern; an empty or all-zero one is solid. */
export function parseDash(text: string): number[] {
  const d = String(text).split(/[\s,]+/).filter(Boolean).map(Number).filter((n) => isFinite(n) && n >= 0).slice(0, 12);
  return d.some((n) => n > 0) ? d : [];
}

/** Copy every fill and stroke (extra ones and their settings too) from one layer to another. */
export function copyPaints(from: any, to: any, newKeyId: () => string) {
  const names = ['fill', 'stroke', 'strokeWidth', 'dashOffset'];
  for (const k of ['fills', 'strokes'] as const) {
    if (!from[k]) continue;
    to[k] = deep(from[k]);
    for (const x of from[k]) names.push(...(k === 'fills' ? [paintProp('fill', x.id)] : [paintProp('stroke', x.id), widthProp(x.id), ...trimProps(x.id)]));
  }
  for (const k of ['cap', 'join', 'miter', 'strokeAlign', 'dash', 'strokeOver', 'fillFx', 'strokeFx']) if (from[k] !== undefined) to[k] = deep(from[k]);
  for (const n of names) {
    if (!from.props[n]) continue;
    to.props[n] = deep(from.props[n]);
    if (to.props[n].k) for (const k of to.props[n].k) k.id = newKeyId();
  }
}
