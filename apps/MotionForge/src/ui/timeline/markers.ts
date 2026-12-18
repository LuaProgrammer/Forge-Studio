// Timeline markers: named, colored points on the ruler (P.markers), to keep a composition organized. Drag one to move it,
// double-click it to rename it, right-click for its color. Keyframes, bars and the playhead can be lined up with them, and
// the parts between them can become the sprite sheet's clips.
import { commit } from '../../core/history';
import { P } from '@forge/motion/core/model/project';
import { uid } from '@forge/motion/core/util';
import { setTime } from '../../anim/playback';
import { Sheet } from '../../sheet/sheet';
import { clipName, defaultLoop } from '../../sheet/frame-plan';
import { S, fr, frames, snapT, tf } from '../../state/app-state';
import { promptBox } from '../components/dialog';
import { Menu } from '../components/menu';
import { toast } from '../components/toast';
import { Timeline } from './timeline';

export interface Marker { id: string; t: number; name: string; color: string }
export const MARKER_COLORS: [string, string][] = [['#f2b134', 'Yellow'], ['#ff6b5e', 'Red'], ['#ff8fd0', 'Pink'], ['#b48cff', 'Purple'], ['#5aa9ff', 'Blue'], ['#45d0c0', 'Teal'], ['#7ed36b', 'Green'], ['#c8c8c8', 'Gray']];
export const markers = (): Marker[] => P.markers || [];
const sort = () => markers().sort((a, b) => a.t - b.t);

/** A marker at the playhead (or `t`); one that is already there is renamed instead. */
export async function addMarker(t = S.t, ask = true) {
  t = snapT(t);
  const there = markers().find((m) => fr(m.t) === fr(t));
  if (there) return renameMarker(there);
  const m: Marker = { id: uid('mk'), t, name: `Marker ${markers().length + 1}`, color: markers().length ? markers()[markers().length - 1].color : MARKER_COLORS[0][0] };
  P.markers = [...markers(), m]; sort(); commit('Add marker'); Timeline.draw();
  if (ask) await renameMarker(m);
}
export async function renameMarker(m: Marker) {
  const id = m.id, name = await promptBox('Marker', `Frame ${fr(m.t)}`, m.name, { spell: true });
  const now = markers().find((x) => x.id === id);
  if (name == null || !now) return;
  now.name = name.trim() || now.name; commit('Rename marker'); Timeline.draw();
}
export function removeMarker(m: Marker) { P.markers = markers().filter((x) => x.id !== m.id); if (!P.markers.length) delete P.markers; commit('Delete marker'); Timeline.draw(); }
export function jumpMarker(d: number) {
  const f = fr(S.t), at = markers().map((m) => fr(m.t)).sort((a, b) => a - b), to = d > 0 ? at.find((x) => x > f) : at.reverse().find((x) => x < f);
  if (to != null) setTime(tf(to)); else if (!markers().length) toast('No markers yet: right-click the ruler to add one');
}
/** Clips for the sprite sheet: from each marker to just before the next one. */
export function markersToClips() {
  const ms = [...markers()].sort((a, b) => a.t - b.t); if (!ms.length) { toast('Add markers first: each one starts a clip'); return; }
  const s = Sheet.cfg(), last = frames() - 1, made: any[] = [];
  ms.forEach((m, i) => { const start = Math.min(last, fr(m.t)), end = i + 1 < ms.length ? fr(ms[i + 1].t) - 1 : last; if (end >= start) made.push({ name: clipName(m.name, made.map((c) => c.name)), start, end, loop: defaultLoop(m.name) }); });
  s.clips = made; commit('Clips from markers');
  toast(`${made.length} sheet clip${made.length === 1 ? '' : 's'} made from the markers`);
}
export function markerMenu(m: Marker | null, t: number, e: MouseEvent) {
  const list = markers();
  Menu.context([
    ...(m ? [{ header: m.name }, { label: 'Rename…', run: () => void renameMarker(m) },
      { label: 'Color', sub: MARKER_COLORS.map(([c, label]) => ({ label, checked: () => m.color === c, run: () => { m.color = c; commit('Marker color'); Timeline.draw(); } })) },
      { label: 'Move to the playhead', run: () => { m.t = snapT(S.t); sort(); commit('Move marker'); Timeline.draw(); } }, { label: 'Delete marker', run: () => removeMarker(m) }, '-']
      : [{ label: 'Add marker here…', run: () => void addMarker(t) }]),
    ...(list.length ? [{ label: 'Go to', sub: list.map((x) => ({ label: `${x.name}  ·  ${fr(x.t)}`, run: () => setTime(x.t) })) }, 'marker.prev', 'marker.next', '-', 'marker.clips', 'marker.clear'] : []),
  ] as any, e);
}

/* ───────── on the ruler ───────── */
const widths = new Map<string, [number, number]>();
/** Draw the flags along the ruler's lower half and a faint line down the rows. */
export function drawMarkers(x: CanvasRenderingContext2D, H: number, RULER: number) {
  widths.clear();
  x.font = '600 10px system-ui'; x.textBaseline = 'middle';
  const list = [...markers()].sort((a, b) => a.t - b.t);
  list.forEach((m, i) => {
    const X = Math.round(Timeline.tx(m.t)), next = i + 1 < list.length ? Timeline.tx(list[i + 1].t) : Infinity, room = Math.max(8, next - X - 3);
    let name = m.name; while (name && x.measureText(name).width + 10 > room) name = name.slice(0, -1);
    if (name.length < 2 && m.name.length > 1) name = '';
    const w = name ? x.measureText(name).width + 10 : 8; widths.set(m.id, [X, X + w]);
    if (X > Timeline.W || X + w < 0) return;
    x.fillStyle = m.color; x.globalAlpha = 0.35; x.fillRect(X, RULER, 1, H - RULER); x.globalAlpha = 1;
    x.beginPath(); x.moveTo(X, RULER - 1); x.lineTo(X, RULER - 13); x.lineTo(X + w - 3, RULER - 13); x.lineTo(X + w, RULER - 7); x.lineTo(X + w - 3, RULER - 1); x.closePath(); x.fill();
    if (name) { x.fillStyle = 'rgba(0,0,0,.82)'; x.fillText(name, X + 4, RULER - 6.5); }
  });
}
export function markerAt(mx: number, my: number, RULER: number): Marker | null {
  if (my < RULER - 14 || my >= RULER) return null;
  return [...markers()].reverse().find((m) => { const w = widths.get(m.id); return w && mx >= w[0] - 3 && mx <= w[1] + 1; }) || null;
}
