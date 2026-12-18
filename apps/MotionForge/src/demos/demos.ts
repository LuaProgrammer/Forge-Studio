import { hex2rgba } from '@forge/motion/core/color';
import { Docs } from '../core/documents';
import { EASES, cloneEase } from '@forge/motion/core/easing';
import { V } from '@forge/motion/core/geometry/path';
import { newLayer, newProject } from '@forge/motion/core/model/project';
import { PD, TEXT_ANIM } from '@forge/motion/core/model/schema';
import { deep, uid } from '@forge/motion/core/util';


/* ================= demo projects ================= */
export const C = (hx, a = 1) => hex2rgba(hx, a);
export const solid = (hx, a = 1) => ({ type: 'solid', color: C(hx, a), stops: [[0, C('#ffffff')], [1, C('#000000')]], angle: 90 });
export const grad = (type, angle, stops) => ({ type, color: stops[0][1], stops, angle });
export const NONE = { type: 'none', color: C('#000000'), stops: [[0, C('#ffffff')], [1, C('#000000')]], angle: 90 };
export function K(t, v, e = 'smooth') { return { id: uid('k'), t, v, e: cloneEase(EASES[e]) }; }
export function shapeLayer(kind, name, props, o: any = {}) {
  const L = newLayer('shape', Object.assign({ kind, name }, o));
  for (const n in props) { const v = props[n]; if (v && v.anim) L.props[n] = { v: deep(v.anim[0].v), k: v.anim }; else L.props[n] = { v }; }
  return L;
}
export const anim = (...k) => ({ anim: k });
export const DEMOS = {
  star: () => {
    const p = newProject({ name: 'Star Fill', w: 256, h: 256, fps: 30, duration: 3 });
    const star = { position: [128, 134], points: 5, outer: 104, inner: 52, roundness: 16, iroundness: 8 };
    p.layers = [
      shapeLayer('star', 'Outline', Object.assign({}, star, { fill: NONE, stroke: solid('#ffffff'), strokeWidth: 12 })),
      shapeLayer('wave', 'Liquid', {
        position: anim(K(0, [128, 246], 'easeInOut'), K(2.6, [128, 40], 'smooth')),
        phase: anim(K(0, 0, 'linear'), K(3, 720, 'linear')),
        width: 420, amplitude: 7, wavelength: 105, depth: 260,
        fill: grad('linear', 180, [[0, C('#ffe066')], [1, C('#ff7a1a')]]), stroke: NONE,
      }, { matte: 'demoMatte' }),
      shapeLayer('star', 'Star Mask', Object.assign({}, star, { fill: solid('#ffffff'), stroke: NONE }), { id: 'demoMatte', visible: false }),
      shapeLayer('star', 'Star Back', Object.assign({}, star, { fill: solid('#2a2346'), stroke: NONE })),
    ];
    return p;
  },
  spinner: () => {
    const p = newProject({ name: 'Spinner', w: 128, h: 128, fps: 30, duration: 1.2 });
    p.layers = [
      shapeLayer('ellipse', 'Arc', {
        position: [64, 64], size: [84, 84], fill: NONE, stroke: grad('linear', 135, [[0, C('#4cc9f0')], [1, C('#7b61ff')]]), strokeWidth: 11,
        trimEnd: anim(K(0, 0, 'easeInOut'), K(0.7, 100)), trimStart: anim(K(0.3, 0, 'easeInOut'), K(1.2, 100)),
        trimOffset: anim(K(0, 0, 'linear'), K(1.2, 360, 'linear')),
      }),
      shapeLayer('ellipse', 'Track', { position: [64, 64], size: [84, 84], fill: NONE, stroke: solid('#ffffff', 0.14), strokeWidth: 11 }),
    ];
    return p;
  },
  bar: () => {
    const p = newProject({ name: 'Loading Bar', w: 320, h: 80, fps: 30, duration: 2.4 });
    const W = 284, H = 22, cxp = 160, cyp = 40, neon = grad('linear', 90, [[0, C('#00f5ff')], [0.55, C('#7b61ff')], [1, C('#ff2bd6')]]);
    // diagonal stripes as one path layer (several parallelograms)
    const stripes: any[] = []; for (let x = -W / 2 - 60; x < W / 2 + 60; x += 18) stripes.push({ c: true, p: [V(x, -16), V(x + 8, -16), V(x - 4, 16), V(x - 12, 16)] });
    const stripeL = newLayer('path', { name: 'Stripes', matte: 'barFill', blend: 'screen' });
    stripeL.props.path = { v: stripes }; stripeL.props.fill = { v: solid('#ffffff', 0.22) }; stripeL.props.stroke = { v: NONE };
    stripeL.props.position = { v: [cxp, cyp], k: [K(0, [cxp, cyp], 'linear'), K(2.4, [cxp + 18 * 4, cyp], 'linear')] };
    p.layers = [
      shapeLayer('ellipse', 'Head glow', { position: [W / 2, 0], size: [18, 18], opacity: anim(K(0.1, 0, 'easeOut'), K(0.45, 100)), fill: grad('radial', 90, [[0, C('#ffffff')], [0.45, C('#bff8ff', 0.9)], [1, C('#00f5ff', 0)]]), stroke: NONE }, { parent: 'barFill', blend: 'screen' }),
      shapeLayer('rect', 'Shine', { position: anim(K(0.2, [-40, cyp], 'easeIn'), K(1.4, [360, cyp], 'linear')), rotation: 22, size: [22, 80], fill: grad('linear', 90, [[0, C('#ffffff', 0)], [0.5, C('#ffffff', 0.55)], [1, C('#ffffff', 0)]]), stroke: NONE }, { matte: 'barFill', blend: 'screen' }),
      stripeL,
      shapeLayer('rect', 'Fill', { position: anim(K(0, [cxp - W, cyp], 'easeInOut'), K(2.1, [cxp, cyp], 'smooth')), size: [W, H], radius: H / 2, fill: neon, stroke: NONE }, { id: 'barFill', matte: 'barMask' }),
      shapeLayer('rect', 'Bar Mask', { position: [cxp, cyp], size: [W, H], radius: H / 2, fill: solid('#ffffff'), stroke: NONE }, { id: 'barMask', visible: false }),
      shapeLayer('rect', 'Track', { position: [cxp, cyp], size: [W + 10, H + 10], radius: (H + 10) / 2, fill: solid('#121822'), stroke: solid('#ffffff', 0.14), strokeWidth: 2 }),
      shapeLayer('rect', 'Glow', { position: [cxp, cyp], size: [W + 26, H + 26], radius: (H + 26) / 2, fill: grad('linear', 90, [[0, C('#00f5ff', 0.0)], [0.5, C('#7b61ff', 0.35)], [1, C('#ff2bd6', 0.0)]]), stroke: NONE, opacity: anim(K(0, 30, 'easeInOut'), K(1.2, 100, 'easeInOut'), K(2.4, 30)) }, { blend: 'screen' }),
    ];
    return p;
  },
  type: () => {
    const p = newProject({ name: 'Typewriter', w: 320, h: 120, fps: 30, duration: 3 });
    const L = newLayer('text', { name: 'Title', text: 'LEVEL UP!', font: 'Impact, system-ui, sans-serif', weight: 700, align: 'center' });
    L.props.position = { v: [160, 52] }; L.props.fontSize = { v: 56 }; L.props.tracking = { v: 2 };
    L.props.fill = { v: grad('linear', 180, [[0, C('#fff3a0')], [1, C('#ff9a1f')]]) }; L.props.stroke = { v: solid('#3b1d00') }; L.props.strokeWidth = { v: 4 }; L.strokeOver = false;
    L.textAnim = { on: true, shape: 'soft', order: 'forward', ease: 'overshoot' };
    for (const k of TEXT_ANIM) L.props[k] = { v: deep(PD[k].def) };
    L.props.taOpacity = { v: 0 }; L.props.taScale = { v: 0 }; L.props.taPos = { v: [0, 30] };
    L.props.taStart = { v: -20, k: [K(0.1, -20, 'easeOut'), K(1.3, 100)] };
    const sub = newLayer('text', { name: 'Subtitle', text: 'new abilities unlocked', font: 'system-ui, sans-serif', weight: 600, align: 'center' });
    sub.props.position = { v: [160, 96] }; sub.props.fontSize = { v: 16 }; sub.props.fill = { v: solid('#cfe8ff') };
    sub.textAnim = { on: true, shape: 'square', order: 'forward' }; for (const k of TEXT_ANIM) sub.props[k] = { v: deep(PD[k].def) };
    sub.props.taOpacity = { v: 0 }; sub.props.taStart = { v: 0, k: [K(1.3, 0, 'linear'), K(2.4, 100, 'linear')] };
    p.layers = [L, sub];
    return p;
  },
  dial: () => {
    const p = newProject({ name: 'Sci-fi Dial', w: 256, h: 256, fps: 30, duration: 3 });
    const c = [128, 128], teal = '#59f3ff', deep2 = '#0d3b47';
    const pop = (t0, to = 100) => anim(K(t0, [0, 0], 'backOut'), K(t0 + 0.35, [to, to], 'smooth'));
    const orbiters = [['polygon', 'Tri', { points: 3, outer: 9, roundness: 2 }, 0], ['ellipse', 'Dot', { size: [12, 12] }, 120], ['rect', 'Square', { size: [13, 13], radius: 3 }, 240]].map(([kind, nm, extra, ang], i) => {
      const a = ((ang as number) - 90) * Math.PI / 180;
      return shapeLayer(kind, nm, Object.assign({ position: [Math.cos(a) * 78, Math.sin(a) * 78], scale: pop(1.15 + i * 0.15), rotation: anim(K(1.15, 0, 'smooth'), K(3, 180, 'linear')), fill: solid(i === 1 ? '#ffd35a' : teal), stroke: NONE }, extra), { parent: 'orbit' });
    });
    const bolts = [0, 90, 180, 270].map((ang, i) => { const a = (ang - 45) * Math.PI / 180; return shapeLayer('ellipse', 'Bolt ' + (i + 1), { position: [Math.cos(a) * 82, Math.sin(a) * 82], size: [9, 9], fill: grad('radial', 90, [[0, C('#d8e2ea')], [1, C('#5b6875')]]), stroke: NONE }, { parent: 'bezel' }); });
    p.layers = [
      shapeLayer('star', 'Spark', { points: 4, outer: 15, inner: 4, roundness: 2, iroundness: 1, fill: solid('#ffffff'), stroke: NONE, rotation: anim(K(0.6, -45, 'backOut'), K(1.2, 0)) }, { parent: 'dialFace' }),
      shapeLayer('ellipse', 'Face ring', { size: [62, 62], fill: NONE, stroke: solid('#ffffff', 0.55), strokeWidth: 2, trimEnd: anim(K(0.7, 0, 'easeOut'), K(1.3, 100)), trimOffset: anim(K(0.7, 0, 'linear'), K(3, 200, 'linear')) }, { parent: 'dialFace' }),
      shapeLayer('polygon', 'Dial face', { position: c, points: 6, outer: 44, roundness: 9, fill: grad('radial', 90, [[0, C('#c9fbff')], [0.55, C(teal)], [1, C('#1690a6')]]), stroke: solid(deep2), strokeWidth: 3,
        scale: anim(K(0.45, [0, 0], 'backOut'), K(0.85, [112, 112], 'smooth'), K(1.05, [100, 100])), rotation: anim(K(0.45, -60, 'backOut'), K(1.25, 30, 'smooth'), K(3, 90, 'linear')) }, { id: 'dialFace' }),
      ...orbiters,
      newLayer('null', { id: 'orbit', name: 'Orbit', props: { position: { v: c }, rotation: { v: 0, k: [K(1.1, 0, 'linear'), K(3, 160, 'linear')] }, anchor: { v: [0, 0] }, scale: { v: [100, 100] }, opacity: { v: 100 } } }),
      shapeLayer('burst', 'Rays', { position: c, rays: 18, inner: 40, outer: 80, rayWidth: 34, fill: grad('radial', 90, [[0, C(teal, 0.55)], [1, C(teal, 0)]]), stroke: NONE,
        rotation: anim(K(0, 0, 'linear'), K(3, 50, 'linear')), opacity: anim(K(0.5, 0, 'easeOut'), K(1.0, 100, 'smooth'), K(3, 70)), scale: anim(K(0.5, [60, 60], 'backOut'), K(1.1, [100, 100])) }, { blend: 'screen', matte: 'well' }),
      shapeLayer('ellipse', 'Core glow', { position: c, size: [96, 96], fill: grad('radial', 90, [[0, C('#e6feff')], [0.35, C(teal, 0.85)], [1, C(teal, 0)]]), stroke: NONE,
        scale: anim(K(0, [40, 40], 'easeOut'), K(0.5, [110, 110], 'easeInOut'), K(1.75, [92, 92], 'easeInOut'), K(3, [110, 110])), opacity: anim(K(0, 30, 'easeOut'), K(0.5, 100, 'easeInOut'), K(1.75, 70, 'easeInOut'), K(3, 100)) }, { blend: 'add' }),
      ...bolts,
      shapeLayer('ellipse', 'Bezel', { size: [178, 178], fill: NONE, stroke: grad('linear', 160, [[0, C('#8a9bab')], [0.5, C('#39434f')], [1, C('#a9b7c4')]]), strokeWidth: 14 }, { parent: 'bezel' }),
      newLayer('null', { id: 'bezel', name: 'Bezel twist', props: { position: { v: c }, rotation: { v: 0, k: [K(0.05, 0, 'easeInOut'), K(0.45, 45, 'backOut'), K(0.6, 45)] }, anchor: { v: [0, 0] }, scale: { v: [100, 100] }, opacity: { v: 100 } } }),
      shapeLayer('ellipse', 'Well', { position: c, size: [150, 150], fill: grad('radial', 90, [[0, C('#13252d')], [1, C('#06090c')]]), stroke: solid('#000000', 0.6), strokeWidth: 2 }, { id: 'well' }),
      shapeLayer('ellipse', 'Well (visible)', { position: c, size: [150, 150], fill: grad('radial', 90, [[0, C('#13252d')], [1, C('#06090c')]]), stroke: solid('#000000', 0.6), strokeWidth: 2 }),
      shapeLayer('rect', 'Base plate', { position: c, size: [212, 212], radius: 56, fill: grad('linear', 160, [[0, C('#2c3542')], [1, C('#10151b')]]), stroke: solid('#000000', 0.45), strokeWidth: 2 }),
    ];
    return p;
  },
};
export function loadDemo(name) {
  Docs.open(DEMOS[name](), { saved: true });
}
