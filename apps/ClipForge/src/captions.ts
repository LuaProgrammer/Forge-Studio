// Captions (transcripts): text clips on the Captions track at the top of the timeline. Written by hand (Add Caption, or a
// double-click on the Captions track), read from an SRT file, or made by speech to text; moved, trimmed and cut like any
// clip, and dragged in Program to where they should be in the frame. Program draws them over the picture: white letters
// with a dark edge, as YouTube's burned-in captions look.
import { cut, endOf, newId, type Clip } from './edit';

/** Where a caption sits unless moved (the middle of its block: centered, near the bottom), and its letters' height. */
export const CAPTION = { pos: [0.5, 0.86] as [number, number], size: 0.055, length: 3 };
export const isCaption = (c: Clip) => c.kind === 'caption';
/** The captions showing at `t` (on tracks that aren't hidden). */
export const captionsAt = (t: number) => cut.clips.filter((c) => isCaption(c) && !cut.off.has(c.track) && c.start <= t + 1e-6 && endOf(c) > t + 1e-6);
/** A caption clip (its own length: `in` 0 to `out`). */
export const newCaption = (start: number, length: number, text: string, track = 'T1'): Clip => ({ id: newId(), media: '', kind: 'caption', track, start, in: 0, out: length, text });

export interface CaptionBox { id: string; x: number; y: number; w: number; h: number }
/** Draw the captions at `t` on a frame of `w` × `h` pixels; their boxes (0…1 of the frame) come back for clicking. */
export function drawCaptions(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number, t: number, list?: Clip[], off?: Set<string>): CaptionBox[] {
  const out: CaptionBox[] = [];
  const showing = list ? list.filter((c) => isCaption(c) && !off?.has(c.track) && c.start <= t + 1e-6 && endOf(c) > t + 1e-6) : captionsAt(t);
  // Captions left in the usual place at the same time stack upward, the higher Captions track above (T1 lowest).
  let stack = 0;
  for (const c of [...showing].sort((a, b) => +a.track.slice(1) - +b.track.slice(1))) {
    const text = (c.text ?? '').trim(); if (!text) continue;
    const px = Math.max(6, (c.size ?? CAPTION.size) * h), max = w * 0.9;
    g.save();
    g.font = `700 ${px}px "Segoe UI", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const lines = text.split('\n').flatMap((l) => wrap(g, l, max)), lh = px * 1.22;
    const [cx, cy0] = c.pos ?? CAPTION.pos, usual = !c.pos, cy = usual ? cy0 - (stack + ((lines.length - 1) * lh) / 2) / h : cy0;
    if (usual) stack += lines.length * lh + px * 0.25;
    const top = cy * h - ((lines.length - 1) * lh) / 2;
    let bw = 0; for (const l of lines) bw = Math.max(bw, g.measureText(l).width);
    g.lineWidth = px * 0.18; g.strokeStyle = 'rgba(0,0,0,.85)'; g.fillStyle = '#fff';
    lines.forEach((l, i) => { g.strokeText(l, cx * w, top + i * lh); g.fillText(l, cx * w, top + i * lh); });
    g.restore();
    const bh = lines.length * lh;
    out.push({ id: c.id, x: (cx * w - bw / 2) / w, y: (cy * h - bh / 2) / h, w: bw / w, h: bh / h });
  }
  return out;
}
function wrap(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, line: string, max: number): string[] {
  const words = line.split(/\s+/), out: string[] = []; let cur = '';
  for (const wd of words) { const next = cur ? `${cur} ${wd}` : wd; if (cur && g.measureText(next).width > max) { out.push(cur); cur = wd; } else cur = next; }
  if (cur) out.push(cur);
  return out;
}

/* ───── SRT files (what YouTube and most players read) ───── */
const stamp = (t: number) => { const ms = Math.round(t * 1000), p = (n: number, k = 2) => String(n).padStart(k, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
/** The captions as an SRT file, in time order. */
export function toSrt(clips: Clip[]): string {
  return clips.filter(isCaption).filter((c) => (c.text ?? '').trim()).sort((a, b) => a.start - b.start)
    .map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(endOf(c))}\n${c.text!.trim()}\n`).join('\n');
}
const secs = (s: string) => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0').slice(0, 3) / 1000 : NaN; };
/** Captions read from an SRT (or WebVTT) file, `at` seconds later on the sequence. */
export function fromSrt(text: string, at = 0): Clip[] {
  const out: Clip[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim() && l.trim() !== 'WEBVTT'), i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map(secs), words = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (Number.isFinite(a) && Number.isFinite(b) && b > a && words) out.push(newCaption(at + a, b - a, words));
  }
  return out;
}
