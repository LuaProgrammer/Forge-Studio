// Sound layers: a sound file on the timeline, for sound effects that go with an animation (a subscribe button's pop and
// click). Its bar shows the waveform; drag it to move the sound in time, trim its ends like any layer's. Volume and Pan
// take keyframes. It plays with the preview (and its clock moves the playhead while it plays, so pictures stay in step
// with what is heard) and goes into video exports that can carry sound (MP4, MOV, MKV, WebM).
//
// Where the sound is: its first sample is at `L.shift` seconds on the timeline (0 when unset). Moving the bar moves
// `L.shift` with it (anim/timing.ts); trimming the start leaves it, so the sound then starts further in. It is heard from
// `lifeIn` to `lifeOut`, never past its own end.
import { setSoundDecoder, soundSpan, heard, wire, addSoundAsset as addShared } from '@forge/motion/core/sound';
export { PEAKS_PER_SEC, soundAsset, soundSpan, hasSound, mixSounds } from '@forge/motion/core/sound';

export const SOUND_EXT = ['wav', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'];
export const isSoundFile = (f: { name: string; type?: string }) => (f.type || '').startsWith('audio/') || new RegExp(`\\.(${SOUND_EXT.join('|')})$`, 'i').test(f.name);

let ctx: AudioContext | null = null;
/** The one sound output (it decodes the sound files too). */
export const ears = () => { if (!ctx) { ctx = new AudioContext({ latencyHint: 'interactive' }); setSoundDecoder(ctx); } return ctx; };
/** A sound file kept in the project, decoded by the sound output (as before the sound code was shared). */
export const addSoundAsset = (name: string, data: string, id?: string) => { ears(); return addShared(name, data, id); };

/** The preview's sound. While it plays, `clock()` is the time being heard: the playhead follows it. */
export const Sounds = {
  nodes: [] as AudioBufferSourceNode[],
  clock: null as null | (() => number),
  /** Play every heard sound from `t` at `speed` (× faster or slower, the pitch with it). Nothing to hear: no clock. */
  start(t: number, speed = 1) {
    this.stop();
    const list = heard().filter((L) => soundSpan(L).to > t + 1e-4);
    if (!list.length || speed <= 0) return;
    const c = ears(); void c.resume();
    // A little room to start every sound together; the sound card's own delay is taken off the clock, so what shows is what is heard.
    const c0 = c.currentTime + 0.05, late = (c.outputLatency || c.baseLatency || 0);
    for (const L of list) { const { from } = soundSpan(L), at = Math.max(t, from), n = wire(c, L, c0 + (at - t) / speed, at, speed); if (n) this.nodes.push(n); }
    this.clock = () => t + Math.max(0, c.currentTime - c0 - late) * speed;
  },
  stop() {
    for (const n of this.nodes) { try { n.stop(); n.disconnect(); } catch { /* already over */ } }
    this.nodes = []; this.clock = null;
  },
};

