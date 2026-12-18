// A gradient's stops in a panel: the suite's editor (@forge/controls/gradient: bar, tools, smoothness, presets, list, the
// large window), for MotionForge's stops ([position, [r, g, b, a]]).
import { draggingStop, setGradientApp, StopsEditor } from '@forge/controls/gradient';
import type { GradientStop } from '@forge/drawing/model/types';
import { hex2rgba, rgba2hex } from '@forge/motion/core/color';
import { canPickScreenColor, pickScreenColor, pickScreenGradient } from '../../io/screen-pick';
import { GRADIENT_PRESETS, presetStops } from '@forge/motion/render/paint';
import { Prefs, setPrefs } from '../../state/prefs';
import { pickColor } from './color-popup';
import { toast } from './toast';

export type Stop = [number, number[]];
export const toStops = (s: Stop[]): GradientStop[] => s.map(([offset, c]) => ({ offset, color: rgba2hex(c).slice(0, 7), alpha: c[3] ?? 1 }));
export const fromStops = (s: GradientStop[]): Stop[] => s.map((x) => [x.offset, hex2rgba(x.color, x.alpha ?? 1)]);

const can = canPickScreenColor();
setGradientApp({
  memory: () => ({ presets: Prefs.gradientPresets, pickStops: Prefs.gradPickStops }),
  remember: (m) => setPrefs({ ...(m.presets ? { gradientPresets: m.presets } : {}), ...(m.pickStops ? { gradPickStops: m.pickStops } : {}) }),
  pickColor: (_, o) => { const c = o.get(); pickColor(hex2rgba(c.color, c.alpha), (v: number[]) => o.set({ color: rgba2hex(v).slice(0, 7), alpha: v[3] ?? 1 }, false), (v: number[]) => o.set({ color: rgba2hex(v).slice(0, 7), alpha: v[3] ?? 1 }, true)); },
  pickGradient: can ? pickScreenGradient : undefined, eyedropper: can ? () => pickScreenColor() : undefined,
  presets: Object.keys(GRADIENT_PRESETS).map((name) => ({ name, stops: toStops(presetStops(name) as Stop[]) })),
  say: (t) => toast(t),
});

/** The stop picked last, kept when the panel is rebuilt. */
let picked = 0;
export interface GradientStopsOptions {
  title: string;
  /** Null once there is no such gradient (the large window closes). */
  stops(): Stop[] | null;
  set(stops: Stop[], final: boolean): void;
  /** Null: this kind has no smoothness. */
  smooth(): number | null;
  setSmooth(v: number, final: boolean): void;
  css?(stops: GradientStop[]): string;
}
export function gradientStops(o: GradientStopsOptions) {
  return new StopsEditor({
    title: o.title, get: () => { const s = o.stops(); return s && toStops(s); }, set: (s, f) => o.set(fromStops(s), f),
    sel: { get: () => picked, set: (i) => { picked = i; } },
    smooth: { get: o.smooth, set: o.setSmooth }, css: o.css,
  }).el;
}
export { draggingStop };
