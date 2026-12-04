import { css } from '../core/color';
import { P } from '../core/model/project';
import { S } from '../state/app-state';
import { PHI, gridO } from './aids-settings';


export const Grid = {
  TYPES: [['lines', 'Lines (square)'], ['dots', 'Dots'], ['pixel', 'Pixel grid (1 px)'], ['iso', 'Isometric (2 : 1)'], ['tri', 'Triangles (60°)'], ['polar', 'Polar (rings + spokes)'], ['thirds', 'Rule of thirds'], ['golden', 'Golden ratio']],
  step() { const g = gridO(); if (g.type === 'pixel') return [1, 1]; if (g.type === 'thirds' || g.type === 'golden') return [P.w, P.h]; return g.unit === 'div' ? [P.w / Math.max(1, g.divX), P.h / Math.max(1, g.divY)] : [Math.max(0.5, g.size), Math.max(0.5, g.size)]; },
  /* fixed lines for the composition-proportion grids */
  fixedLines() {
    const g = gridO();
    if (g.type === 'thirds') return { xs: [P.w / 3, P.w * 2 / 3], ys: [P.h / 3, P.h * 2 / 3] };
    if (g.type === 'golden') { const a = 1 / PHI / PHI, b = 1 / PHI; return { xs: [P.w * a, P.w * b], ys: [P.h * a, P.h * b] }; }
    return null;
  },
  isLattice() { const t = gridO().type; return t === 'iso' || t === 'tri' || t === 'polar'; },
  /* nearest grid line per axis (line-type grids) */
  axisNear(v, axis) {
    const f = this.fixedLines(); if (f) { const arr = axis ? f.ys : f.xs; let best: any = null, bd = Infinity; for (const a of arr) { const d = Math.abs(a - v); if (d < bd) { bd = d; best = a; } } return best; }
    if (this.isLattice()) return null;
    const s = this.step()[axis]; return Math.round(v / s) * s;
  },
  /* nearest lattice point (isometric / triangle / polar) */
  pointNear(c) {
    const g = gridO(), [sx] = this.step();
    if (g.type === 'iso') { const hy = sx / 2; let best: any = null, bd = Infinity; const j0 = Math.round(c[1] / hy); for (let j = j0 - 1; j <= j0 + 1; j++) { const off = (j & 1) ? sx / 2 : 0, i = Math.round((c[0] - off) / sx); const q = [i * sx + off, j * hy], d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd) { bd = d; best = q; } } return best; }
    if (g.type === 'tri') { const hy = sx * Math.sqrt(3) / 2; let best: any = null, bd = Infinity; const j0 = Math.round(c[1] / hy); for (let j = j0 - 1; j <= j0 + 1; j++) { const off = (j & 1) ? sx / 2 : 0, i = Math.round((c[0] - off) / sx); const q = [i * sx + off, j * hy], d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd) { bd = d; best = q; } } return best; }
    if (g.type === 'polar') {
      const cx0 = P.w / 2, cy0 = P.h / 2, R = Math.min(P.w, P.h) / 2, rs = R / Math.max(1, g.rings), dx = c[0] - cx0, dy = c[1] - cy0, r = Math.round(Math.hypot(dx, dy) / rs) * rs;
      if (r < 1e-6) return [cx0, cy0]; const st = Math.PI * 2 / Math.max(1, g.spokes), a = Math.round((Math.atan2(dy, dx) + Math.PI / 2) / st) * st - Math.PI / 2; return [cx0 + Math.cos(a) * r, cy0 + Math.sin(a) * r];
    }
    return null;
  },
  draw(x, x0, y0, W, H) {
    const g = gridO(), z = S.zoom, col = g.color, minor = css(col), major = css([col[0], col[1], col[2], Math.min(1, col[3] * 2)]);
    x.save(); x.beginPath(); x.rect(x0, y0, W, H); x.clip(); x.lineWidth = 1;
    const line = (ax, ay, bx, by) => { x.moveTo(ax, ay); x.lineTo(bx, by); };
    const R = v => Math.round(v) + 0.5;
    const t = g.type, [sx, sy] = this.step();
    if (t === 'thirds' || t === 'golden') {
      const f = this.fixedLines(); x.strokeStyle = major; x.beginPath(); for (const v of f.xs) line(R(x0 + v * z), y0, R(x0 + v * z), y0 + H); for (const v of f.ys) line(x0, R(y0 + v * z), x0 + W, R(y0 + v * z)); x.stroke();
      if (t === 'golden' && g.spiral) this.drawSpiral(x, x0, y0, z, major, g.corner);
    } else if (t === 'polar') {
      const cx0 = x0 + P.w / 2 * z, cy0 = y0 + P.h / 2 * z, Rr = Math.min(P.w, P.h) / 2 * z, n = Math.max(1, g.rings);
      x.strokeStyle = minor; x.beginPath(); for (let i = 1; i <= n; i++) { x.moveTo(cx0 + Rr * i / n, cy0); x.arc(cx0, cy0, Rr * i / n, 0, Math.PI * 2); } x.stroke();
      x.beginPath(); const sp = Math.max(1, g.spokes), Rm = Math.hypot(W, H); for (let i = 0; i < sp; i++) { const a = i / sp * Math.PI * 2 - Math.PI / 2; line(cx0, cy0, cx0 + Math.cos(a) * Rm, cy0 + Math.sin(a) * Rm); } x.strokeStyle = sp % 4 === 0 ? minor : minor; x.stroke();
      x.strokeStyle = major; x.beginPath(); line(cx0, y0, cx0, y0 + H); line(x0, cy0, x0 + W, cy0); x.stroke();
    } else if (t === 'iso' || t === 'tri') {
      const g2 = sx * z; if (g2 < 5) { x.restore(); return; }
      const slope = t === 'iso' ? 0.5 : Math.sqrt(3), span = W + H / slope + 2 * g2;
      x.strokeStyle = minor; x.beginPath();
      if (t === 'tri') { const hy = sx * Math.sqrt(3) / 2 * z; for (let yy = y0; yy <= y0 + H + 0.5; yy += hy) line(x0, R(yy), x0 + W, R(yy)); }
      const dx = t === 'iso' ? g2 : g2; // line spacing along x
      for (let k = -Math.ceil(H / slope / dx) - 1; k * dx <= W + dx; k++) { const xa = x0 + k * dx; line(xa, y0, xa + H / slope, y0 + H); line(xa + H / slope, y0, xa, y0 + H); }
      x.stroke(); void span;
    } else {
      if (t === 'pixel' && z < 6) { x.restore(); return; }
      const gx = sx * z, gy = sy * z; if (gx < 4 || gy < 4) { x.restore(); return; }
      const mj = Math.max(1, Math.round(g.major || 0));
      if (t === 'dots') {
        x.fillStyle = major; for (let i = 0, X = x0; X <= x0 + W + 0.5; i++, X = x0 + i * gx) for (let j = 0, Y = y0; Y <= y0 + H + 0.5; j++, Y = y0 + j * gy) { const big = mj > 1 && i % mj === 0 && j % mj === 0; const r = big ? 1.8 : 1.1; x.fillRect(X - r, Y - r, r * 2, r * 2); }
      } else {
        for (const pass of [0, 1]) {
          x.strokeStyle = pass ? major : minor; x.beginPath();
          for (let i = 0, X = x0; X <= x0 + W + 0.5; i++, X = x0 + i * gx) if ((mj > 1 && i % mj === 0) === !!pass && (pass || mj <= 1 || i % mj)) line(R(X), y0, R(X), y0 + H);
          for (let j = 0, Y = y0; Y <= y0 + H + 0.5; j++, Y = y0 + j * gy) if ((mj > 1 && j % mj === 0) === !!pass && (pass || mj <= 1 || j % mj)) line(x0, R(Y), x0 + W, R(Y));
          x.stroke();
        }
      }
    }
    x.restore();
  },
  /* golden spiral made of quarter arcs inside successively smaller golden rectangles */
  drawSpiral(x, x0, y0, z, col, corner) {
    // build the spiral in a PHI x 1 golden rectangle, then stretch it onto the canvas (portrait canvases get it rotated)
    const port = P.h > P.w, GW = PHI, GH = 1; let rx = 0, ry = 0, rw = GW, rh = GH; const pts: any[] = [];
    for (let i = 0; i < 12; i++) {
      const d = i % 4; let cx0, cy0, r, a0;
      if (d === 0) { r = rh; cx0 = rx + r; cy0 = ry + r; a0 = Math.PI; rx += r; rw -= r; }
      else if (d === 1) { r = rw; cx0 = rx; cy0 = ry + r; a0 = -Math.PI / 2; ry += r; rh -= r; }
      else if (d === 2) { r = rh; cx0 = rx + rw - r; cy0 = ry; a0 = 0; rw -= r; }
      else { r = rw; cx0 = rx + r; cy0 = ry + rh - r; a0 = Math.PI / 2; rh -= r; }
      for (let s2 = 0; s2 <= 16; s2++) { const a = a0 + s2 / 16 * Math.PI / 2; pts.push([cx0 + Math.cos(a) * r, cy0 + Math.sin(a) * r]); }
    }
    const flipX = corner === 'tr' || corner === 'br', flipY = corner === 'bl' || corner === 'br';
    x.save(); x.strokeStyle = col; x.lineWidth = 1.2; x.beginPath();
    pts.forEach((q, k) => { let u = q[0] / GW, v = q[1] / GH; if (port) [u, v] = [v, u]; if (flipX) u = 1 - u; if (flipY) v = 1 - v; const X = x0 + u * P.w * z, Y = y0 + v * P.h * z; k ? x.lineTo(X, Y) : x.moveTo(X, Y); });
    x.stroke(); x.restore();
  },
};
