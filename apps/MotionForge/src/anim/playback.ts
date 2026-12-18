import { P } from '@forge/motion/core/model/project';
import { clamp } from '@forge/motion/core/util';
import { S, fr, frames, snapT, tf } from '../state/app-state';
import { Timeline } from '../ui/timeline/timeline';
import { UI } from '../ui/ui';


/* ================= playback ================= */
export const Play = {
  raf: 0, last: 0,
  start() { if (S.playing) return; if (S.t >= P.duration - 1e-6) S.t = 0; S.playing = true; this.last = performance.now(); this.raf = requestAnimationFrame(ts => this.tick(ts)); Timeline.bar(); },
  stop() { if (!S.playing) return; S.playing = false; cancelAnimationFrame(this.raf); S.t = snapT(S.t); UI.time(); Timeline.bar(); },
  toggle() { S.playing ? this.stop() : this.start(); },
  tick(ts) {
    if (!S.playing) return;
    const dt = Math.min(0.25, (ts - this.last) / 1000); this.last = ts;
    // advance in whole frames so playback looks like the exported frames
    this.acc = (this.acc || 0) + dt * S.speed; const fd = 1 / P.fps;
    if (this.acc >= fd) {
      const n = Math.floor(this.acc / fd); this.acc -= n * fd;
      let f = fr(S.t) + n; const F = frames();
      if (f >= F) { if (S.loop) f = f % F; else { f = F; S.t = tf(f); UI.time(); this.stop(); return; } }
      S.t = tf(f); UI.time();
    }
    this.raf = requestAnimationFrame(t => this.tick(t));
  }
};
export function setTime(t) { S.t = clamp(snapT(t), 0, P.duration); UI.time(); }
