// A ClipForge project file (.cfproj, the user's choice, Dec 18): one JSON file with the sequence, the clips on the
// timeline and links to the media. Nothing is copied: each media item keeps its path (when the desktop app knows it)
// with its name, size and last change, so a file that moved can be found again (File › Find Missing Media…).
// Once released, the names in here stay as they are, so old projects keep opening.
import { cut, setTracks, TRACKS, type Clip, type Vertical } from './edit';
import { newMediaId, type Media, type MediaKind } from './media';
import type { MotionFile } from './motion';
import { seq, setSequence, type Sequence } from './sequence';
import { program } from './transport';

export const FORMAT = 'clipforge', EXT = 'cfproj', VERSION_OF_FORMAT = 1;
export interface SavedMedia {
  id: string; name: string; kind: MediaKind; size: number; path?: string; modified?: number;
  duration?: number; w?: number; h?: number; fps?: number; markIn?: number | null; markOut?: number | null; at?: number;
  /** A MotionForge animation kept inside the project (a preset, or one without a file on the disk). */
  motion?: MotionFile; preset?: string;
  /** Its proxy's path (step 9). */
  proxy?: string;
}
export interface ProjectFile {
  format: typeof FORMAT; version: number; app: string;
  sequence: Omit<Sequence, 'length'>;
  media: SavedMedia[]; clips: Clip[]; markers: number[]; hidden: string[];
  /** The vertical copy's frame (step 9), when the sequence has one. */
  vertical?: Vertical;
  /** Every track there is (more than the first four once tracks were added). */
  tracks?: string[];
  program: { t: number; markIn: number | null; markOut: number | null };
}
const keep = (m: Media): SavedMedia => {
  const o: SavedMedia = { id: m.id, name: m.name, kind: m.kind, size: m.size };
  for (const k of ['path', 'modified', 'duration', 'w', 'h', 'fps', 'markIn', 'markOut', 'at', 'preset', 'proxy'] as const) if (m[k] !== undefined && m[k] !== null) (o as unknown as Record<string, unknown>)[k] = m[k];
  if (m.motion && !m.path) o.motion = m.motion;
  return o;
};
/** The project as it is now. `media`: the Bin's (only what is used or in the Bin is kept). */
export function projectOf(media: Media[], app: string): ProjectFile {
  const s = seq.cur!;
  return {
    format: FORMAT, version: VERSION_OF_FORMAT, app,
    sequence: { name: s.name, w: s.w, h: s.h, fps: s.fps, preset: s.preset },
    media: media.map(keep), clips: cut.clips.map((c) => ({ ...c })), markers: [...cut.markers], hidden: [...cut.off], ...(cut.vertical ? { vertical: structuredClone(cut.vertical) } : {}), tracks: TRACKS.map((t) => t.id),
    program: { t: program.t, markIn: program.markIn, markOut: program.markOut },
  };
}
/** What makes a project differ from its saved copy (not where the playhead is). */
export const signature = (p: ProjectFile) => JSON.stringify({ ...p, program: undefined, app: undefined, media: p.media.map((m) => ({ ...m, at: undefined })) });

/** Read a project file's text: the media to put in the Bin (offline until probed) and a function that puts the rest back. */
export function readProject(text: string): { media: Media[]; apply: () => void; name: string } {
  let o: ProjectFile;
  try { o = JSON.parse(text); } catch { throw new Error('This file isn’t a ClipForge project (it can’t be read)'); }
  if (!o || o.format !== FORMAT || !o.sequence) throw new Error('This file isn’t a ClipForge project');
  if (o.version > VERSION_OF_FORMAT) throw new Error(`This project was made by a newer ClipForge (${o.app}): update ClipForge to open it`);
  const media: Media[] = (o.media ?? []).map((m) => ({ ...m, id: m.id || newMediaId() }));
  return {
    media, name: o.sequence.name,
    apply: () => {
      cut.reset(); setTracks(o.tracks);
      cut.clips = (o.clips ?? []).map((c) => ({ ...c }));
      cut.markers = [...(o.markers ?? [])]; cut.vertical = o.vertical ? structuredClone(o.vertical) : null;
      for (const tr of o.hidden ?? []) cut.off.add(tr);
      setSequence({ ...o.sequence, length: 60 });
      program.stop(); program.markIn = o.program?.markIn ?? null; program.markOut = o.program?.markOut ?? null;
      program.seek(o.program?.t ?? 0);
      cut.tell();
    },
  };
}
