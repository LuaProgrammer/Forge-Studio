// The sequence's clips and every edit made to them (spec step 4), apart from the screen: placing (overwrite and insert),
// the razor, lift and ripple delete, gaps, trims (regular, ripple, rolling), slip and slide, moving, linked video and
// sound, markers, and undo. Times are seconds on the sequence; a clip shows its source from `in` to `out` starting at
// `start`. Everything that moves later material moves every track by the same amount (Premiere's sync lock), and only as
// far as the other tracks have room, so linked video and sound never drift apart.
import { seq } from './sequence';
import type { Effect, Prop, Transition } from './clipprops';

export type Kind = 'video' | 'audio' | 'caption' | 'title';
export interface Track { id: string; kind: Kind; name: string }
/** The tracks, top to bottom as the Timeline shows them: the higher video track covers the lower one. */
export const TRACKS: Track[] = [{ id: 'T1', kind: 'caption', name: 'Captions' }, { id: 'V2', kind: 'video', name: 'V2' }, { id: 'V1', kind: 'video', name: 'V1' }, { id: 'A1', kind: 'audio', name: 'A1' }, { id: 'A2', kind: 'audio', name: 'A2' }];
const FIRST = TRACKS.map((t) => t.id);
/** Another track: video ones go on top, audio ones at the bottom (as in Premiere). Its id is returned. */
export function addTrack(kind: Kind): string {
  const n = TRACKS.filter((t) => t.kind === kind).length + 1, id = `${kind === 'video' ? 'V' : kind === 'caption' ? 'T' : 'A'}${n}`, t = { id, kind, name: kind === 'caption' ? `Captions ${n}` : id };
  if (kind === 'caption') TRACKS.unshift(t);
  else if (kind === 'video') TRACKS.splice(TRACKS.findIndex((x) => x.kind === 'video'), 0, t); else TRACKS.push(t);   // video: under the captions, over the other video tracks
  return id;
}
/** The tracks a saved project had (never fewer than the first four). */
export function setTracks(ids: string[] | undefined) {
  TRACKS.length = 0;
  for (const id of FIRST) TRACKS.push({ id, kind: id[0] === 'V' ? 'video' : id[0] === 'T' ? 'caption' : 'audio', name: id[0] === 'T' ? 'Captions' : id });
  for (const id of ids ?? []) if (!TRACKS.some((t) => t.id === id) && /^[VAT]\d+$/.test(id)) { const kind: Kind = id[0] === 'V' ? 'video' : id[0] === 'T' ? 'caption' : 'audio'; while (!TRACKS.some((t) => t.id === id)) addTrack(kind); }
}
/** Audio tracks with nothing on them from `a` to `b`, top to bottom. */
export const freeAudio = (c: { clips: Clip[] }, a: number, b: number) => TRACKS.filter((t) => t.kind === 'audio' && !c.clips.some((x) => x.track === t.id && x.start < b - 1e-6 && x.start + (x.out - x.in) > a + 1e-6)).map((t) => t.id);
export interface Clip {
  id: string; media: string; kind: Kind; track: string;
  /** Where it starts on the sequence, and the part of its source it shows (seconds). */
  start: number; in: number; out: number;
  /** Clips with the same link move, trim and cut together (a video and its sound). */
  link?: string;
  /** A caption (kind 'caption', no media): its words, where its middle is in the frame (0…1 of the width and height), and
   *  how tall its letters are (a share of the frame's height). Unset: the usual place and size (captions.ts). */
  text?: string; pos?: [number, number]; size?: number;
  /** A title (kind 'title', no media, on a video track): 'title' in the middle, 'lower' a lower third on a band. */
  style?: 'title' | 'lower';
  /** Its own values with keyframes (clipprops.ts: position, zoom, rotation, crop, opacity, volume, pan) and its effects. */
  p?: Record<string, Prop>; fx?: Effect[];
  /** Speed: 2 plays twice as fast (half as long on the sequence), 0.5 half as fast. Unset: 1. */
  speed?: number;
  /** A transition into this clip, centered on its start (from the clip before it), and one at its end when nothing follows. */
  tin?: Transition; tout?: Transition;
  /** Sound fading in at the start and out at the end, in seconds. */
  fadeIn?: number; fadeOut?: number;
  /** A MotionForge clip's text layers with other words (layer id → words), the file itself unchanged. */
  words?: Record<string, string>;
}
/** The vertical copy (step 9): a 9:16 frame cut out of the sequence, `x` = where it sits across (0 left … 0.5 middle … 1 right),
 *  keyframed over the sequence's time. Null: the sequence has no vertical copy. */
export interface Vertical { x: { v: number; k?: { t: number; v: number; e?: 'linear' | 'ease' | 'hold' }[] } }
export interface State { clips: Clip[]; markers: number[]; vertical: Vertical | null }
export type Edge = 'head' | 'tail';
export type TrimMode = 'trim' | 'ripple' | 'roll';

const EPS = 1e-6;
/** How fast a clip plays (1: as recorded). */
export const sp = (c: Clip) => c.speed ?? 1;
/** How long a clip lasts on the sequence. */
export const dur = (c: Clip) => (c.out - c.in) / sp(c);
/** The moment of its source a clip shows at sequence time `t`. */
export const srcAt = (c: Clip, t: number) => c.in + (t - c.start) * sp(c);
/** Keys are timed from a clip's start: when its start moves by `d` over the same content, they move back by `d`. */
export function rebase(c: Clip, d: number) {
  if (!d) return;
  for (const p of [...Object.values(c.p ?? {}), ...(c.fx ?? []).flatMap((e) => Object.values(e.p))]) for (const k of p.k ?? []) k.t -= d;
}
export const endOf = (c: Clip) => c.start + dur(c);
let counter = 0;
export const newId = (p = 'c') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;
const clone = (s: State): State => ({ clips: s.clips.map((c) => structuredClone(c)), markers: [...s.markers], vertical: s.vertical ? structuredClone(s.vertical) : null });
const same = (a: State, b: State) => JSON.stringify(a) === JSON.stringify(b);
/** The link two halves of a linked clip get when both are cut at `t` (so they stay linked to each other). */
const halfLink = (link: string | undefined, t: number) => (link ? `${link}@${t.toFixed(5)}` : undefined);

export interface Limits {
  /** How long a clip's source is (Infinity for a picture, which can be any length). */
  source: (c: Clip) => number;
  /** One frame of the sequence (the shortest a clip can be). */
  frame: () => number;
}

export class Cut implements State {
  clips: Clip[] = []; markers: number[] = []; vertical: Vertical | null = null;
  /** Selected clips, or a gap (between clips on one track) for ripple delete. */
  sel = new Set<string>(); gap: { track: string; a: number; b: number } | null = null;
  /** Hidden video tracks and muted audio tracks (not part of undo). */
  off = new Set<string>();
  private undos: { label: string; s: State }[] = []; private redos: { label: string; s: State }[] = [];
  private base: State | null = null;
  private listeners: (() => void)[] = [];
  constructor(public lim: Limits) { }

  // ── looking
  on(f: () => void) { this.listeners.push(f); }
  tell() { for (const id of [...this.sel]) if (!this.byId(id)) this.sel.delete(id); for (const f of this.listeners) f(); }
  byId(id: string) { return this.clips.find((c) => c.id === id); }
  onTrack(track: string) { return this.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start); }
  at(track: string, t: number) { return this.clips.find((c) => c.track === track && c.start <= t + EPS && endOf(c) > t + EPS); }
  /** The end of the last clip (0: empty). */
  end() { return this.clips.reduce((m, c) => Math.max(m, endOf(c)), 0); }
  /** These clips and the ones linked to them. */
  linked(ids: Iterable<string>): Set<string> {
    const out = new Set(ids), links = new Set([...out].map((id) => this.byId(id)?.link).filter(Boolean));
    for (const c of this.clips) if (c.link && links.has(c.link)) out.add(c.id);
    return out;
  }
  /** The clips an edit acts on: these and the ones linked to them, or only these (`alone`: Alt in Premiere). */
  group(ids: Iterable<string>, alone = false) { return alone ? new Set(ids) : this.linked(ids); }
  /** Every place a cut is (clip edges, 0), for snapping and for Up / Down. */
  edits(skip: Set<string> = new Set()) {
    const s = new Set<number>([0]);
    for (const c of this.clips) if (!skip.has(c.id)) { s.add(+c.start.toFixed(6)); s.add(+endOf(c).toFixed(6)); }
    return [...s].sort((a, b) => a - b);
  }

  // ── undo
  snapshot(): State { return clone(this); }
  private restore(s: State) { const c = clone(s); this.clips = c.clips; this.markers = c.markers; this.vertical = c.vertical; }
  /** One edit, one undo step. */
  run(label: string, f: () => void) {
    const before = this.snapshot(); f();
    if (!same(before, this)) { this.undos.push({ label, s: before }); if (this.undos.length > 300) this.undos.shift(); this.redos = []; }
    this.tell();
  }
  /** A drag: `live` redoes the edit from where the drag began on every move; `finish` makes it one undo step. */
  begin() { this.base = this.snapshot(); }
  live(f: () => void) { if (!this.base) this.begin(); this.restore(this.base!); f(); this.tell(); }
  finish(label: string) {
    const b = this.base; this.base = null; if (!b) return;
    if (!same(b, this)) { this.undos.push({ label, s: b }); this.redos = []; }
    this.tell();
  }
  cancel() { if (this.base) { this.restore(this.base); this.base = null; this.tell(); } }
  get dragging() { return !!this.base; }
  canUndo() { return this.undos.length > 0; }
  canRedo() { return this.redos.length > 0; }
  undoLabel() { return this.undos.at(-1)?.label ?? ''; }
  redoLabel() { return this.redos.at(-1)?.label ?? ''; }
  undo() { const u = this.undos.pop(); if (!u) return ''; this.redos.push({ label: u.label, s: this.snapshot() }); this.restore(u.s); this.gap = null; this.tell(); return u.label; }
  redo() { const r = this.redos.pop(); if (!r) return ''; this.undos.push({ label: r.label, s: this.snapshot() }); this.restore(r.s); this.gap = null; this.tell(); return r.label; }
  /** A new project: nothing on the timeline, no history. */
  reset() { setTracks(undefined); this.clips = []; this.markers = []; this.vertical = null; this.undos = []; this.redos = []; this.sel.clear(); this.gap = null; this.base = null; this.tell(); }

  // ── the building blocks (no undo of their own: call them inside `run` or `live`)
  /** Empty `[a, b)` on a track: clips inside go, clips across its edges are cut back, one across all of it is split. */
  clear(track: string, a: number, b: number, keep: Set<string> = new Set()) {
    for (const c of [...this.clips]) {
      if (c.track !== track || keep.has(c.id)) continue;
      const e = endOf(c);
      if (e <= a + EPS || c.start >= b - EPS) continue;
      if (c.start >= a - EPS && e <= b + EPS) this.clips.splice(this.clips.indexOf(c), 1);
      else if (c.start < a && e > b) { const r = this.split(c, b)!; r.link = halfLink(c.link, b); c.out = srcAt(c, a); delete c.tout; }
      else if (c.start < a) { c.out = srcAt(c, a); delete c.tout; }
      else { const d = b - c.start; c.in = srcAt(c, b); c.start = b; rebase(c, d); delete c.tin; }
    }
  }
  /** Overwrite: the clips go where they are, over whatever was there. */
  place(clips: Clip[]) { for (const c of clips) { this.clear(c.track, c.start, endOf(c), new Set(clips.map((x) => x.id))); if (!this.byId(c.id)) this.clips.push(c); } }
  /** Cut a clip in two at `t` (on the sequence); the new right half is returned. */
  split(c: Clip, t: number): Clip | null {
    if (t <= c.start + EPS || t >= endOf(c) - EPS) return null;
    const r: Clip = { ...structuredClone(c), id: newId(), start: t, in: srcAt(c, t), link: halfLink(c.link, t) };
    delete r.tin; delete c.tout; rebase(r, t - c.start);
    c.out = srcAt(c, t);
    this.clips.push(r); return r;
  }
  /** Cut at `t` on these tracks (null: all), or only these clips (and what is linked to them). */
  razor(t: number, tracks: string[] | null = null, ids: Set<string> | null = null): number {
    const pick = ids ? this.linked(ids) : null; let n = 0;
    for (const c of [...this.clips]) if ((pick ? pick.has(c.id) : !tracks || tracks.includes(c.track)) && this.split(c, t)) n++;
    return n;
  }
  remove(ids: Iterable<string>) { const s = new Set(ids); this.clips = this.clips.filter((c) => !s.has(c.id)); for (const id of s) this.sel.delete(id); }
  /** How far everything starting at `t` or later can move left without running into what stays, on every track. */
  room(t: number, skip: Set<string> = new Set()): number {
    let room = Infinity; const tracks = new Set(this.clips.map((c) => c.track));
    for (const tr of tracks) {
      let first = Infinity, stay = 0;
      for (const c of this.clips) {
        if (c.track !== tr || skip.has(c.id)) continue;
        if (c.start >= t - EPS) first = Math.min(first, c.start); else stay = Math.max(stay, endOf(c));
      }
      if (first < Infinity) room = Math.min(room, Math.max(0, first - stay));
    }
    for (const m of this.markers) if (m >= t - EPS) room = Math.min(room, m);   // markers can't go before 0 either
    return room;
  }
  /** Move everything starting at `t` or later by `d` on every track (markers too). */
  shift(t: number, d: number, skip: Set<string> = new Set()) {
    if (Math.abs(d) < EPS) return;
    for (const c of this.clips) if (!skip.has(c.id) && c.start >= t - EPS) c.start = Math.max(0, c.start + d);
    this.markers = this.markers.map((m) => (m >= t - EPS ? Math.max(0, m + d) : m));
  }

  // ── edits
  /** Insert: everything from the first clip's start on moves later by their length, on every track; then they go in. */
  insert(clips: Clip[]) {
    if (!clips.length) return;
    const a = Math.min(...clips.map((c) => c.start)), b = Math.max(...clips.map(endOf));
    this.razor(a); this.shift(a, b - a); this.place(clips);
  }
  /** Lift: the clips go, the gap stays. */
  lift(ids: Iterable<string>) { this.remove(this.linked(ids)); }
  /** Ripple delete: the clips go and what comes after closes up, as far as the other tracks let it. True: closed completely. */
  rippleDelete(ids: Iterable<string>): boolean {
    const gone = this.clips.filter((c) => this.linked(ids).has(c.id));
    if (!gone.length) return true;
    this.remove(gone.map((c) => c.id));
    // The time they covered, as separate stretches, closed from the last one back.
    const spans = gone.map((c) => [c.start, endOf(c)] as [number, number]).sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    for (const s of spans) { const l = merged.at(-1); if (l && s[0] <= l[1] + EPS) l[1] = Math.max(l[1], s[1]); else merged.push([...s]); }
    let whole = true;
    for (const [a, b] of merged.reverse()) { const d = Math.min(b - a, this.room(b)); if (d < b - a - EPS) whole = false; this.shift(b, -d); }
    return whole;
  }
  /** Ripple delete a gap on a track. True: closed completely. */
  closeGap(g: { a: number; b: number }): boolean {
    const d = Math.min(g.b - g.a, this.room(g.b)); this.shift(g.b, -d); return d >= g.b - g.a - EPS;
  }
  /** The empty stretch around `t` on a track, between clips (null: there's a clip there, or nothing after it). */
  gapAt(track: string, t: number) {
    if (this.at(track, t)) return null;
    const list = this.onTrack(track), next = list.find((c) => c.start > t - EPS);
    if (!next) return null;
    const prev = list.filter((c) => endOf(c) <= t + EPS).at(-1);
    return { track, a: prev ? endOf(prev) : 0, b: next.start };
  }
  /** Close every stretch where no track has anything (from the start of the sequence to its end). */
  closeAllGaps(): number {
    const spans = this.clips.map((c) => [c.start, endOf(c)] as [number, number]).sort((x, y) => x[0] - y[0]);
    const gaps: [number, number][] = []; let reach = 0;
    for (const [a, b] of spans) { if (a > reach + EPS) gaps.push([reach, a]); reach = Math.max(reach, b); }
    for (const [a, b] of gaps.reverse()) this.shift(b, -(b - a));
    return gaps.length;
  }
  /** Move clips by `dt` (and to the track `trackOf` says), over whatever is there. */
  move(ids: Set<string>, dt: number, trackOf: (c: Clip) => string = (c) => c.track) {
    const moving = this.clips.filter((c) => ids.has(c.id)); if (!moving.length) return 0;
    dt = Math.max(dt, -Math.min(...moving.map((c) => c.start)));
    this.clips = this.clips.filter((c) => !ids.has(c.id));
    for (const c of moving) { c.start += dt; c.track = trackOf(c); }
    this.place(moving);
    return dt;
  }
  /** Insert-move (Ctrl while dropping): the clips leave their place and go in at the new one, pushing the rest later. */
  moveInsert(ids: Set<string>, dt: number, trackOf: (c: Clip) => string = (c) => c.track) {
    const moving = this.clips.filter((c) => ids.has(c.id)); if (!moving.length) return 0;
    dt = Math.max(dt, -Math.min(...moving.map((c) => c.start)));
    this.clips = this.clips.filter((c) => !ids.has(c.id));
    for (const c of moving) { c.start += dt; c.track = trackOf(c); }
    this.insert(moving);
    return dt;
  }

  // ── trims: each works out how far it may go for every clip it touches, then all of them go the same amount
  private neighbors(c: Clip, group: Set<string>) {
    const list = this.onTrack(c.track).filter((x) => !group.has(x.id));
    const prev = list.filter((x) => endOf(x) <= c.start + EPS).at(-1) ?? null, next = list.find((x) => x.start >= endOf(c) - EPS) ?? null;
    return { prev, next, touchPrev: !!prev && Math.abs(endOf(prev) - c.start) < 1e-4, touchNext: !!next && Math.abs(next.start - endOf(c)) < 1e-4 };
  }
  private clamp(dt: number, bounds: [number, number][]) {
    let lo = -Infinity, hi = Infinity;
    for (const [l, h] of bounds) { lo = Math.max(lo, l); hi = Math.min(hi, h); }
    if (lo > hi) return 0;
    return Math.max(lo, Math.min(hi, dt));
  }
  /** Trim an edge of these clips (and the ones linked to them) by `dt`. Returns how far it went. */
  trim(ids: Iterable<string>, edge: Edge, dt: number, mode: TrimMode, alone = false): number {
    const group = this.group(ids, alone), clips = this.clips.filter((c) => group.has(c.id)); if (!clips.length) return 0;
    const f = this.lim.frame(), src = (c: Clip) => this.lim.source(c), bounds: [number, number][] = [];
    const nb = new Map(clips.map((c) => [c.id, this.neighbors(c, group)]));
    if (mode === 'roll') {
      for (const c of clips) {
        const n = nb.get(c.id)!, o = edge === 'tail' ? (n.touchNext ? n.next : null) : (n.touchPrev ? n.prev : null);
        if (edge === 'tail') bounds.push([f - dur(c), (src(c) - c.out) / sp(c)]); else bounds.push([-c.in / sp(c), dur(c) - f]);
        if (o) { if (edge === 'tail') bounds.push([-o.in / sp(o), dur(o) - f]); else bounds.push([f - dur(o), (src(o) - o.out) / sp(o)]); }
        else if (edge === 'tail') bounds.push([-Infinity, (n.next?.start ?? Infinity) - endOf(c)]);
        else bounds.push([(n.prev ? endOf(n.prev) : 0) - c.start, Infinity]);
      }
      const d = this.clamp(dt, bounds);
      for (const c of clips) {
        const n = nb.get(c.id)!, o = edge === 'tail' ? (n.touchNext ? n.next : null) : (n.touchPrev ? n.prev : null);
        if (edge === 'tail') { c.out += d * sp(c); if (o) { o.in += d * sp(o); o.start += d; rebase(o, d); } }
        else { c.in += d * sp(c); c.start += d; rebase(c, d); if (o) o.out += d * sp(o); }
      }
      return d;
    }
    if (mode === 'trim') {
      for (const c of clips) {
        const n = nb.get(c.id)!;
        if (edge === 'head') bounds.push([Math.max(-c.in / sp(c), (n.prev ? endOf(n.prev) : 0) - c.start), dur(c) - f]);
        else bounds.push([f - dur(c), Math.min((src(c) - c.out) / sp(c), (n.next?.start ?? Infinity) - endOf(c))]);
      }
      const d = this.clamp(dt, bounds);
      for (const c of clips) if (edge === 'head') { c.in += d * sp(c); c.start += d; rebase(c, d); } else c.out += d * sp(c);
      return d;
    }
    // Ripple: the clip's start stays, everything after it on every track follows its new end.
    const oldEnd = Math.max(...clips.map(endOf)), room = this.room(oldEnd, group);
    for (const c of clips) {
      if (edge === 'head') bounds.push([-c.in / sp(c), Math.min(dur(c) - f, room)]);
      else bounds.push([Math.max(f - dur(c), -room), (src(c) - c.out) / sp(c)]);
    }
    const d = this.clamp(dt, bounds);
    for (const c of clips) if (edge === 'head') { c.in += d * sp(c); rebase(c, d); } else c.out += d * sp(c);
    this.shift(oldEnd, edge === 'head' ? -d : d, group);
    return d;
  }
  /** Slip: the same place and length on the sequence, a different part of the source (`d` > 0: later in the source). */
  slip(ids: Iterable<string>, d: number, alone = false): number {
    const group = this.group(ids, alone), clips = this.clips.filter((c) => group.has(c.id)); if (!clips.length) return 0;
    d = this.clamp(d, clips.map((c) => [-c.in / sp(c), (this.lim.source(c) - c.out) / sp(c)]));
    for (const c of clips) { c.in += d * sp(c); c.out += d * sp(c); }
    return d;
  }
  /** Slide: the clip moves along the sequence, the clips touching it on each side give or take the difference. */
  slide(ids: Iterable<string>, d: number, alone = false): number {
    const group = this.group(ids, alone), clips = this.clips.filter((c) => group.has(c.id)); if (!clips.length) return 0;
    const f = this.lim.frame(), bounds: [number, number][] = [], nb = new Map(clips.map((c) => [c.id, this.neighbors(c, group)]));
    for (const c of clips) {
      const n = nb.get(c.id)!;
      if (n.touchPrev) bounds.push([f - dur(n.prev!), (this.lim.source(n.prev!) - n.prev!.out) / sp(n.prev!)]); else bounds.push([(n.prev ? endOf(n.prev) : 0) - c.start, Infinity]);
      if (n.touchNext) bounds.push([-n.next!.in / sp(n.next!), dur(n.next!) - f]); else bounds.push([-Infinity, (n.next?.start ?? Infinity) - endOf(c)]);
    }
    d = this.clamp(d, bounds);
    for (const c of clips) {
      const n = nb.get(c.id)!; c.start += d;
      if (n.touchPrev) n.prev!.out += d * sp(n.prev!);
      if (n.touchNext) { n.next!.start += d; n.next!.in += d * sp(n.next!); rebase(n.next!, d); }
    }
    return d;
  }
  /** Change a clip's speed (and what is linked to it): its source stays, its length on the sequence follows; what comes after
   *  on its track is pushed later or pulled closer when `ripple` (Premiere's Speed / Duration with Ripple Edit), else it may
   *  only grow into empty room. Returns the speed set. */
  setSpeed(ids: Iterable<string>, speed: number, ripple = true): number {
    const group = this.linked(ids), clips = this.clips.filter((c) => group.has(c.id)); if (!clips.length) return 1;
    speed = Math.max(0.05, Math.min(20, speed));
    const oldEnd = Math.max(...clips.map(endOf));
    for (const c of clips) { const k = sp(c) / speed; for (const p of [...Object.values(c.p ?? {}), ...(c.fx ?? []).flatMap((e) => Object.values(e.p))]) for (const key of p.k ?? []) key.t *= k; c.speed = speed === 1 ? undefined : speed; if (c.speed === undefined) delete c.speed; }
    const newEnd = Math.max(...clips.map(endOf)), d = newEnd - oldEnd;
    if (ripple) this.shift(oldEnd, d < 0 ? -Math.min(-d, this.room(oldEnd, group)) : d, group);
    else for (const c of clips) { const next = this.onTrack(c.track).find((x) => !group.has(x.id) && x.start >= oldEnd - EPS); if (next && endOf(c) > next.start) c.out = srcAt(c, next.start); }
    return speed;
  }
  /** A marker at `t` (a second one at the same frame takes it off). */
  toggleMarker(t: number) {
    const i = this.markers.findIndex((m) => Math.abs(m - t) < this.lim.frame() / 2);
    if (i >= 0) this.markers.splice(i, 1); else { this.markers.push(t); this.markers.sort((a, b) => a - b); }
  }
}

/** The sequence's clips (the Timeline and Program read this one). How long sources are is plugged in by main.ts. */
export const cut = new Cut({ source: () => Infinity, frame: () => 1 / (seq.cur?.fps ?? 30) });
export const onCut = (f: () => void) => cut.on(f);
