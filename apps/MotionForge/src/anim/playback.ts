import { P } from '@forge/motion/core/model/project';
import { clamp } from '@forge/motion/core/util';
import { Sounds } from '../audio/sound';
import { S, fr, frames, snapT, tf } from '../state/app-state';
import { Timeline } from '../ui/timeline/timeline';
import { UI } from '../ui/ui';


/* ================= playback ================= */
// While sound layers play, the sound card's clock moves the playhead (audio/sound.ts), so pictures stay in step with what
// is heard; without sound the screen's clock does. Either way the playhead moves in whole frames, like the exported ones.
export const Play = {
  raf: 0, last: 0, acc: 0,
  start() { if (S.playing) return; if (S.t >= P.duration - 1e-6) S.t = 0; S.playing = true; this.last = performance.now(); this.acc = 0; Sounds.start(S.t, S.speed); this.raf = requestAnimationFrame(ts => this.tick(ts)); Timeline.bar(); },
  stop() { if (!S.playing) return; S.playing = false; Sounds.stop(); cancelAnimationFrame(this.raf); S.t = snapT(S.t); UI.time(); Timeline.bar(); },
  toggle() { S.playing ? this.stop() : this.start(); },
  /** The playhead jumped (or sounds changed) while playing: the sound starts again from there. */
  resync() { if (S.playing) { Sounds.start(S.t, S.speed); this.acc = 0; } },
  tick(ts) {
    if (!S.playing) return;
    const dt = Math.min(0.25, (ts - this.last) / 1000); this.last = ts;
    const F = frames(), heard = Sounds.clock?.();
    let f: number;
    if (heard != null) f = Math.floor(heard * P.fps + 1e-6);
    else {
      this.acc += dt * S.speed; const fd = 1 / P.fps, n = Math.floor(this.acc / fd);
      this.acc -= n * fd; f = fr(S.t) + n;
    }
    if (f >= F) {
      if (!S.loop) { S.t = tf(F); UI.time(); this.stop(); return; }
      f = f % F; S.t = tf(f); UI.time(); Sounds.start(S.t, S.speed);
    } else if (f !== fr(S.t)) { S.t = tf(f); UI.time(); }
    this.raf = requestAnimationFrame(t => this.tick(t));
  }
};
export function setTime(t) { S.t = clamp(snapT(t), 0, P.duration); UI.time(); Play.resync(); }
