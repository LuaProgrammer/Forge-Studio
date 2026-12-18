// Effects made from the same layer at several moments: motion blur (the average of the frames a camera's open shutter
// sees, as in After Effects) and echo trails. Both draw the layer as it is at each moment, keyframes, links, helpers,
// particles and parents included.
import { css } from '../core/color';
import { BLENDS } from '../core/model/schema';
import { descendantsOf, effAlive } from '../core/groups';
import { evalLayer } from '../core/model/interp';
import { P } from '../core/model/project';
import { cx, mkCanvas, scratch } from '../core/util';
import { motionHost } from '../host';
import { compositeFx, fxActive } from './effects';
import { layerBounds, layerWorld } from './geometry';

/** A layer's own motion blur settings beside its keyframed ones (`L.mb`, Properties › Motion blur). */
export interface BlurLook {
  /** How the moments are weighted: all the same, soft at both ends, fading behind or ahead of the layer, or a camera flash at the end. */
  look?: 'even' | 'soft' | 'behind' | 'ahead' | 'flash';
  /** The most moments averaged into a frame (slow movement uses fewer by itself). */
  samples?: number;
  /** Exactly this many separate copies instead of a smooth smear. */
  copies?: number;
}
export const BLUR_SAMPLES = 32;
const WEIGHT: Record<string, (u: number) => number> = { even: () => 1, soft: (u) => Math.sin(Math.PI * u) + 0.04, behind: (u) => 0.06 + u * u, ahead: (u) => 0.06 + (1 - u) * (1 - u), flash: () => 1 };
const echoOn = (L) => !!(L.fx?.echo && !L.fxOff?.echo);
const blurOn = (L) => !!L.mblur && !P.noBlur;
/** Layers being drawn moment by moment right now (what is inside them isn't blurred a second time). */
const inside = new Set<string>();
let blurring = 0;
export const needsTime = (L) => !inside.has(L.id) && (echoOn(L) || (blurOn(L) && !blurring));
export const hasTimeFx = (L) => echoOn(L) || blurOn(L);

/** A canvas that adds up many faint pictures without rounding (16-bit float where the browser has it). */
const sums: Record<string, HTMLCanvasElement> = {};
function sumCanvas(name: string, W: number, H: number) {
  let c = sums[name];
  if (!c) { c = sums[name] = mkCanvas(W, H); (c as any).getContext('2d', { colorType: 'float16' }); }
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const x = cx(c); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, W, H);
  return c;
}

/** How far (in pixels) the layer moves between two moments, or -1 when it changes in some other way, 0 when it is still. */
function travel(L, a: number, b: number, scale: number): number {
  let far = 0, other = false;
  const look = (l) => {
    if (l.type === 'particles') { const ev = evalLayer(l, a); far = Math.max(far, Math.abs(ev.ptSpeed) * (b - a) * scale, 4); }
    if (l.type === 'model' && l.clip) other = true;
    if (l !== L && l.fx && (l.fx.noise || l.fx.displace)) other = true;
    const e0 = evalLayer(l, a), e1 = evalLayer(l, b), m0 = layerWorld(l, a, e0), m1 = layerWorld(l, b, e1);
    if (l.type !== 'null') {
      const q = layerBounds(l, e0);
      for (const [x, y] of [[q.x, q.y], [q.x + q.w, q.y], [q.x, q.y + q.h], [q.x + q.w, q.y + q.h]]) {
        const u = m0.transformPoint(new DOMPoint(x, y)), v = m1.transformPoint(new DOMPoint(x, y));
        far = Math.max(far, Math.hypot(u.x - v.x, u.y - v.y) * scale);
      }
    }
    if (!other && JSON.stringify(e0) !== JSON.stringify(e1)) other = true;
  };
  look(L);
  if (L.type === 'null') for (const d of descendantsOf(L)) if (d.visible) look(d);
  if (L.matte) { const m = P.layers.find((l) => l.id === L.matte); if (m) look(m); }
  return far > 0.25 ? far : other ? -1 : 0;
}

type Draw = (ctx: CanvasRenderingContext2D, t: number, comp: string) => void;

/** Draw `L` into `ctx` with its motion blur and echo. `draw` draws it plainly at a moment. */
export function drawOverTime(ctx: CanvasRenderingContext2D, L, t: number, id: number, draw: Draw) {
  const W = ctx.canvas.width, H = ctx.canvas.height, base = ctx.getTransform(), comp = BLENDS[L.blend] || 'source-over';
  const scale = Math.hypot(base.a, base.b);
  inside.add(L.id);
  const blurs = blurOn(L) && !blurring;
  if (blurs) blurring++;
  /** The layer at one moment (blurred), drawn with `op`. */
  const moment = (to: CanvasRenderingContext2D, at: number, op: string, cap = 256) => {
    const ev = blurs ? evalLayer(L, at) : null, o: BlurLook = L.mb || {}, unit = 1 / 360 / P.fps;
    const span = ev ? ev.mbAngle * unit : 0, mid = at + (ev ? ev.mbPhase * unit : 0), a = mid - span / 2, b = mid + span / 2, mix = ev ? ev.mbMix / 100 : 0;
    const dist = span > 0 && mix > 0 ? Math.max(travel(L, a, mid, scale), travel(L, mid, b, scale)) * 2 || travel(L, a, b, scale) : 0;
    if (!dist) { draw(to, at, op); return; }
    // One sample every pixel and a half of travel is smooth; more would only cost time.
    const most = Math.min(o.samples ?? BLUR_SAMPLES, motionHost.playing() ? 12 : 256, cap), n = o.copies ? Math.min(o.copies, 64) : dist < 0 ? Math.min(8, most) : Math.max(3, Math.min(most, Math.ceil(dist / 1.5)));
    // Each moment and how much it counts, then the sharp layer for whatever the amount leaves over.
    const weigh = WEIGHT[o.look ?? 'even'] ?? WEIGHT.even, when = Array.from({ length: n }, (_, i) => [a + (span * (i + 0.5)) / n, weigh((i + 0.5) / n)]), all = when.reduce((t0, w) => t0 + w[1], 0);
    for (const w of when) w[1] *= mix / all;
    if (o.look === 'flash') { for (const w of when) w[1] *= 0.55; when.push([b, mix * 0.45]); }
    if (mix < 1) when.push([at, 1 - mix]);
    const sum = sumCanvas('mb' + id, W, H), sx = cx(sum); sx.globalCompositeOperation = 'lighter';
    for (const [moment0, part] of when) {
      const one = scratch('mbS' + id, W, H), ox = cx(one); ox.setTransform(base);
      draw(ox, moment0, 'source-over');
      sx.globalAlpha = part; sx.drawImage(one, 0, 0);
    }
    to.save(); to.setTransform(1, 0, 0, 1, 0, 0); to.globalCompositeOperation = op as GlobalCompositeOperation; to.drawImage(sum, 0, 0); to.restore();
  };
  try {
    // Every moment is drawn without the layer's effects; a glow or a blur then works once on the whole smear. (They come out
    // the same either way, and doing it per moment would cost a hundred times as much.)
    const fx = fxActive(L), all = scratch('ec' + id, W, H), ax = cx(all);
    if (!echoOn(L)) { if (!fx) { moment(ctx, t, comp); return; } ax.setTransform(base); moment(ax, t, 'source-over'); } else {
      const ev = evalLayer(L, t), gap = Math.max(0.05, ev.ecGap) / P.fps, n = Math.max(1, Math.round(ev.ecCount)), fade = Math.min(1, Math.max(0, ev.ecFade / 100)), c = ev.ecColor, o = L.echo || {};
      // Copies closer together than the shutter is open overlap anyway: a few samples each are enough.
      const cap = ev.ecGap < 1 ? 4 : 12;
      for (let k = n; k >= 1; k--) {
        let at = t - k * gap; const op = Math.pow(fade, k);
        if (op < 0.004) continue;
        if (at < -1e-6) { if (!o.loop) continue; at = ((at % P.duration) + P.duration) % P.duration; }
        if (!effAlive(L, at)) continue;
        const one = scratch('ecS' + id, W, H), ox = cx(one); ox.setTransform(base);
        moment(ox, at, 'source-over', cap);
        if (c[3] > 0) { ox.setTransform(1, 0, 0, 1, 0, 0); ox.globalCompositeOperation = 'source-atop'; ox.globalAlpha = Math.min(1, c[3]); ox.fillStyle = css([c[0], c[1], c[2], 1]); ox.fillRect(0, 0, W, H); }
        ax.globalAlpha = op; ax.globalCompositeOperation = o.add ? 'lighter' : 'source-over'; ax.drawImage(one, 0, 0);
      }
      ax.globalAlpha = 1; ax.globalCompositeOperation = 'source-over'; ax.setTransform(base);
      moment(ax, t, o.add ? 'lighter' : 'source-over');
    }
    if (fx) { compositeFx(ctx, all, L, evalLayer(L, t), base, comp, id, 1, t); return; }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = comp as GlobalCompositeOperation; ctx.drawImage(all, 0, 0); ctx.restore();
  } finally { inside.delete(L.id); if (blurs) blurring--; }
}
