// ClipForge's animated presets (Effects › Animations): small MotionForge projects made here, in MotionForge's own format,
// so they are drawn as vectors like any .mfproj and can be saved as one to change in MotionForge (Properties › Animation).
// Their words change on each clip without touching the preset (a clip's `words`). Original designs, nothing downloaded.
import { hex2rgba } from '@forge/motion/core/color';
import { EASES, cloneEase } from '@forge/motion/core/easing';
import { newLayer, newProject } from '@forge/motion/core/model/project';
import { deep, uid } from '@forge/motion/core/util';
import type { MotionFile } from './motion';

const C = (hx: string, a = 1) => hex2rgba(hx, a);
const solid = (hx: string, a = 1) => ({ type: 'solid', color: C(hx, a), stops: [[0, C('#ffffff')], [1, C('#000000')]], angle: 90 });
const NONE = { type: 'none', color: C('#000000'), stops: [[0, C('#ffffff')], [1, C('#000000')]], angle: 90 };
const K = (t: number, v: unknown, e = 'smooth') => ({ id: uid('k'), t, v, e: cloneEase(EASES[e]) });
const anim = (...k: ReturnType<typeof K>[]) => ({ anim: k });
type Props = Record<string, unknown>;
function layer(type: string, o: Props, props: Props) {
  const L = newLayer(type, o);
  for (const n in props) { const v = props[n] as { anim?: ReturnType<typeof K>[] }; L.props[n] = v && v.anim ? { v: deep(v.anim[0].v), k: v.anim } : { v }; }
  return L;
}
const text = (name: string, words: string, props: Props, o: Props = {}) => layer('text', { name, text: words, font: '"Segoe UI", system-ui, sans-serif', weight: 800, align: 'center', ...o }, props);
const rect = (name: string, props: Props, o: Props = {}) => layer('shape', { kind: 'rect', name, ...o }, { stroke: NONE, ...props });
const file = (p: unknown): MotionFile => ({ format: 'motionforge', version: 1, project: p, assets: {} });

export interface MotionPreset { id: string; name: string; tip: string; make: () => MotionFile }
export const MOTION_PRESETS: MotionPreset[] = [
  {
    id: 'subscribe', name: 'Subscribe button', tip: 'A red button pops up, gets clicked (it turns gray) and pops away: 4 seconds',
    make: () => {
      const p = newProject({ name: 'Subscribe button', w: 640, h: 220, fps: 60, duration: 4 });
      const pop = anim(K(0, [0, 0], 'backOut'), K(0.45, [100, 100]), K(1.9, [100, 100], 'easeIn'), K(2.0, [90, 90], 'backOut'), K(2.25, [100, 100]), K(3.55, [100, 100], 'backIn'), K(3.95, [0, 0]));
      const red = solid('#e2231a'), gray = solid('#5c5c5c');
      p.layers = [
        text('Words', 'SUBSCRIBE', { position: [320, 112], fontSize: 54, tracking: 3, fill: solid('#ffffff'), scale: pop }),
        rect('Button', { position: [320, 110], size: [430, 112], radius: 56, fill: { anim: [K(0, red, 'hold'), K(2.0, gray)] }, scale: pop }),
        rect('Shadow', { position: [320, 122], size: [430, 112], radius: 56, fill: solid('#000000', 0.35), scale: pop }),
      ];
      return file(p);
    },
  },
  {
    id: 'lowerThird', name: 'Lower third (animated)', tip: 'A bar slides in with a name and a line under it, and slides away: 5 seconds (full HD)',
    make: () => {
      const p = newProject({ name: 'Lower third', w: 1920, h: 1080, fps: 60, duration: 5 });
      const slide = (x: number, y: number, d = 0) => anim(K(0.1 + d, [x - 1080, y], 'easeOut'), K(0.7 + d, [x, y]), K(4.2 - d, [x, y], 'easeIn'), K(4.75 - d, [x - 1080, y]));
      const fade = (d = 0) => anim(K(0.35 + d, 0, 'easeOut'), K(0.8 + d, 100), K(4.1 - d, 100, 'easeIn'), K(4.5 - d, 0));
      p.layers = [
        text('Name', 'Your Name', { position: [420, 862], fontSize: 64, fill: solid('#ffffff'), opacity: fade() }, { align: 'left' }),
        text('Line', 'What you do', { position: [422, 930], fontSize: 36, fill: solid('#ffd75e'), opacity: fade(0.15) }, { align: 'left', weight: 600 }),
        rect('Accent', { position: slide(127, 896, 0.05), size: [14, 150], fill: solid('#c9a227') }),
        rect('Bar', { position: slide(560, 896), size: [880, 170], radius: 8, fill: solid('#111318', 0.86) }),
      ];
      return file(p);
    },
  },
  {
    id: 'countdown', name: 'Countdown 3 · 2 · 1', tip: 'Big numbers count down with a ring that empties: 3 seconds',
    make: () => {
      const p = newProject({ name: 'Countdown', w: 600, h: 600, fps: 60, duration: 3 });
      const n = (k: number) => text(String(3 - k), String(3 - k), { position: [300, 300], fontSize: 260, fill: solid('#ffffff'), scale: anim(K(k, [150, 150], 'easeOut'), K(k + 0.35, [100, 100])), opacity: anim(K(k, 0, 'easeOut'), K(k + 0.2, 100)) }, { in: k, out: k + 1 });
      p.layers = [
        n(0), n(1), n(2),
        layer('shape', { kind: 'ellipse', name: 'Ring' }, { position: [300, 300], size: [440, 440], fill: NONE, stroke: solid('#c9a227'), strokeWidth: 22, trimEnd: anim(K(0, 100, 'linear'), K(3, 0, 'linear')) }),
        layer('shape', { kind: 'ellipse', name: 'Disc' }, { position: [300, 300], size: [470, 470], fill: solid('#000000', 0.55), stroke: NONE }),
      ];
      return file(p);
    },
  },
];
export const presetById = (id: string) => MOTION_PRESETS.find((x) => x.id === id);
