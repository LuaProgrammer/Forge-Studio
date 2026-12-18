import { allKeyTimes } from './keyframes';
import { Play, setTime } from './playback';
import { P } from '@forge/motion/core/model/project';
import { clamp } from '@forge/motion/core/util';
import { S, fr, frames, selLayer, tf } from '../state/app-state';


export function stepFrame(d) { if (S.playing) Play.stop(); setTime(tf(clamp(fr(S.t) + d, 0, frames()))); }
export function jumpKey(d) {
  const L = selLayer(); const ts = new Set<number>();
  for (const l of (L ? [L] : P.layers)) for (const t of allKeyTimes(l)) ts.add(fr(t));
  const arr = [...ts].sort((a, b) => a - b), f = fr(S.t);
  const tgt = d > 0 ? arr.find(x => x > f) : [...arr].reverse().find(x => x < f);
  if (tgt != null) setTime(tf(tgt));
}
