// Undo/redo. Pixel edits keep the previous render target (no copies); structure and parameter edits keep closures.
import type { RT } from '../gl/gpu';
import type { Layer } from './state';
import { S , liveHooks } from './state';
import { bus } from '../util';
import { markDirty, markAll } from './core';
import { PAINT_CH } from './state';
import { toast } from '../ui/toast';
import { PREFS } from './prefs';

export interface PixelEntry { type: 'pixels'; layer: Layer; holder: Record<string, RT | undefined>; effect?: any; rts: Record<string, RT>; label: string }
export interface StructEntry { type: 'struct'; label: string; undo(): void; redo(): void; dispose?(): void; bytes?: number }
export type Entry = PixelEntry | StructEntry;

/** Pixel revision per layer, so masks that reference a layer know when to update. */
export function bumpRev(L: Layer) { (L as any).rev = ((L as any).rev || 0) + 1; }
/** Set by the texture set module: entries remember their set, undo switches back to it first. */
export const historyHooks = { cur: () => 0, switchTo: (_i: number, _quiet?: boolean) => {}, stale: (_i: number) => {}, emit: () => {} };
/** Run `fn` with texture set `i` active, without changing the set the user is on (undo of another set's edit). */
function inSet(i: number | undefined, fn: () => void) {
  const cur = historyHooks.cur();
  if (i === undefined || i === cur) { fn(); return; }
  historyHooks.switchTo(i, true); try { fn(); } finally { historyHooks.switchTo(cur, true); historyHooks.stale(i); historyHooks.emit(); }
}
export const history: Entry[] = [];
export const H = { index: 0 };
/** Undo limits from Preferences › History: steps (up to 512) and memory for the textures painting steps keep. */
const maxSteps = () => Math.max(1, Math.min(512, Math.round(+PREFS.undoSteps || 120)));
const budget = () => Math.max(64, Math.min(8192, +PREFS.undoMB || 384)) * 1024 * 1024;

const bytes = (e: Entry) => (e.type === 'pixels' ? Object.values(e.rts).reduce((s, r) => s + r._bytes, 0) : e.bytes || 0);
function disposeEntry(e: Entry) { if (e.type === 'pixels') { for (const k in e.rts) e.rts[k].dispose(); } else e.dispose?.(); }

/** Several entries (often on several texture sets) recorded as one undo step. */
let group: { entries: Entry[]; depth: number } | null = null;
export function beginGroup() { if (group) group.depth++; else group = { entries: [], depth: 1 }; }
export function endGroup(label: string) {
  if (!group) return; if (--group.depth > 0) return;
  const es = group.entries; group = null;
  if (!es.length) return;
  if (es.length === 1) { pushHistory(es[0], true); return; }
  const ent: StructEntry = {
    type: 'struct', label,
    undo: () => { for (const e of [...es].reverse()) applyEntry(e, false); },
    redo: () => { for (const e of es) applyEntry(e, true); },
    dispose: () => { for (const e of es) disposeEntry(e); },
    bytes: es.reduce((s, e) => s + bytes(e), 0),
  };
  pushHistory(ent);
}
function applyEntry(e: Entry, forward: boolean) {
  inSet((e as any).set, () => { if (e.type === 'pixels') swapPixels(e); else if (forward) e.redo(); else e.undo(); });
}

export function pushHistory(e: Entry, keepSet = false) {
  if (!keepSet) (e as any).set = historyHooks.cur();
  if (group) { if (e.type === 'pixels') bumpRev(e.layer); group.entries.push(e); S.dirty = true; return; }
  if (e.type === 'pixels' && !keepSet) bumpRev(e.layer);
  for (const x of history.splice(H.index)) disposeEntry(x);
  history.push(e); H.index = history.length;
  trimHistory();
  S.dirty = true;
  bus.emit('history');
}
/** Drop the oldest steps beyond the limits (also when the limits are lowered in Preferences). */
export function trimHistory() {
  let total = history.reduce((s, x) => s + bytes(x), 0); let n = 0;
  while ((total > budget() || history.length > maxSteps()) && history.length > 1 && H.index > 0) {
    const x = history.shift()!; H.index--; total -= bytes(x); disposeEntry(x); n++;
  }
  return n;
}
let lastLimits = '';
bus.on('prefs', () => { const k = PREFS.undoSteps + '/' + PREFS.undoMB; if (k !== lastLimits) { lastLimits = k; if (trimHistory()) bus.emit('history'); } });
export function clearHistory() { for (const x of history) disposeEntry(x); history.length = 0; H.index = 0; bus.emit('history'); }

export function structEntry(label: string, doFn: () => void, undoFn: () => void, dispose?: () => void): StructEntry {
  return { type: 'struct', label, undo: undoFn, redo: doFn, dispose };
}

function swapPixels(e: PixelEntry) {
  bumpRev(e.layer);
  for (const k in e.rts) { const cur = e.holder[k]!; e.holder[k] = e.rts[k]; e.rts[k] = cur; }
  e.layer.thumbDirty = true;
  if (e.effect) { e.effect.thumbDirty = true; if (e.layer.mask) e.layer.mask.dirty = true; markAll(); }
  // painted normals too (the brush's normal detail): redrawn right away, not on the next change
  else markDirty(Object.keys(e.rts).filter((k) => (PAINT_CH as string[]).includes(k) || k === 'normal') as any);
}
export function undo() {
  if (liveHooks.undo()) return;   // a live gradient steps back through its own edits first
  liveHooks.settle();
  if (H.index === 0) { toast('Nothing to undo'); return; }
  const e = history[H.index - 1];
  H.index--; applyEntry(e, false);
  S.dirty = true; bus.emit('history'); bus.emit('layers'); toast('Undo ' + e.label);
}
export function redo() {
  if (liveHooks.redo()) return;
  liveHooks.settle();
  if (H.index >= history.length) { toast('Nothing to redo'); return; }
  const e = history[H.index];
  H.index++; applyEntry(e, true);
  S.dirty = true; bus.emit('history'); bus.emit('layers'); toast('Redo ' + e.label);
}
