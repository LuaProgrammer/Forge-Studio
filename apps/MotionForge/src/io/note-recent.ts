// Note the composition in front in Recents, with a picture of the frame on screen. It is read at once (the tab may be
// swapped out or closed right after).
import { Docs } from '../core/documents';
import { Hist } from '../core/history';
import { P } from '@forge/motion/core/model/project';
import { renderFrameCanvas } from '@forge/motion/render/draw';
import { S } from '../state/app-state';
import { projectJSON } from './persistence';
import { listRecents, noteRecent } from './recents';

let later = 0;
const edited = new Map<string, number>();
/** Called on every undo step: the composition was edited now. */
export function touch() {
  const d = Docs.cur();
  if (!d || Docs.home) return;
  edited.set(d.uid, Date.now());
  noteActive(4000);
}

/** `delay` 0 = right now. Untouched empty compositions aren't noted. */
export function noteActive(delay = 0): Promise<void> | void {
  clearTimeout(later);
  if (delay) { later = window.setTimeout(() => noteActive(), delay); return; }
  const d = Docs.cur();
  if (!d || Docs.home || (!d.filePath && P.layers.length === 0 && Hist.stack.length <= 1)) return;
  let thumb = '';
  try {
    const k = Math.min(1, 240 / Math.max(P.w, P.h));
    thumb = renderFrameCanvas(S.t, Math.max(1, Math.round(P.w * k)), Math.max(1, Math.round(P.h * k))).toDataURL('image/png');
  } catch (e) { console.warn('thumbnail failed', e); }
  const prev = listRecents().find((r) => r.id === d.uid);
  return noteRecent({ id: d.uid, name: P.name, edited: edited.get(d.uid) ?? prev?.edited ?? Date.now(), w: P.w, h: P.h, fps: P.fps, duration: P.duration, thumb, path: d.filePath ?? undefined }, JSON.stringify(projectJSON()), !Docs.dirty(d));
}

/** A note waiting to be written (after an edit) is dropped: the composition is being closed without saving. */
export function cancelNote() { clearTimeout(later); }
