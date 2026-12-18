import { P } from '@forge/motion/core/model/project';
import { cx, scratch } from '@forge/motion/core/util';
import { renderComp } from '@forge/motion/render/draw';
import { S } from '../state/app-state';
import { onionO } from './aids-settings';
import { View } from './viewport';


/* ---- onion skin ---- */
export const Onion = {
  draw(x) {
    const o = onionO(); if (!o.on || S.playing || S.mode !== 'animate') return;
    const W = View.c.width, H = View.c.height, fd = 1 / P.fps, base = View.base();
    const ghost = (k, col) => {
      const t = S.t + k * o.step * fd; if (t < -1e-6 || t > P.duration + 1e-6) return;
      const c = scratch('onion', W, H), g = cx(c); renderComp(g, t, base, { noBg: true });
      if (o.tint) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-atop'; g.fillStyle = col; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; }
      x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = o.opacity * (1 - (Math.abs(k) - 1) / (Math.max(o.before, o.after) + 1)); x.drawImage(c, 0, 0); x.restore();
    };
    for (let k = o.before; k >= 1; k--) ghost(-k, 'rgba(255,70,110,.55)');
    for (let k = o.after; k >= 1; k--) ghost(k, 'rgba(60,220,150,.55)');
  },
};
