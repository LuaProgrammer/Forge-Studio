import { hex2rgba } from '@forge/motion/core/color';
import { V, subsBounds } from '@forge/motion/core/geometry/path';
import { h } from '@forge/motion/core/util';


/* ================= SVG path parsing ================= */
export function arcToCubics(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
  const out: any[] = []; if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  rx = Math.abs(rx); ry = Math.abs(ry); const ph = phi * Math.PI / 180, cp = Math.cos(ph), sp = Math.sin(ph);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
  let lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry); if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const sign = fa === fs ? -1 : 1, num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p, den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = sign * Math.sqrt(Math.max(0, num / den)), cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
  const ccx = cp * cxp - sp * cyp + (x1 + x2) / 2, ccy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  let t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry), dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
  const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2)), d = dt / segs, k = 4 / 3 * Math.tan(d / 4);
  const pt = a => { const x = rx * Math.cos(a), y = ry * Math.sin(a); return [cp * x - sp * y + ccx, sp * x + cp * y + ccy]; };
  const dv = a => { const x = -rx * Math.sin(a), y = ry * Math.cos(a); return [cp * x - sp * y, sp * x + cp * y]; };
  for (let i = 0; i < segs; i++) {
    const a0 = t1 + i * d, a1 = a0 + d, p0 = pt(a0), p1 = pt(a1), d0 = dv(a0), d1 = dv(a1);
    out.push([p0[0] + k * d0[0], p0[1] + k * d0[1], p1[0] - k * d1[0], p1[1] - k * d1[1], p1[0], p1[1]]);
  }
  return out;
}
export function parseSvgPath(d, mtx?: any) {
  const toks = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const subs: any[] = []; let cur: any = null, i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lcx: any = null, lcy: any = null, lqx: any = null, lqy: any = null;
  const num = () => parseFloat(toks[i++]);
  const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
  const start = (nx, ny) => { cur = { c: false, p: [V(nx, ny)] }; subs.push(cur); sx = nx; sy = ny; };
  const last = () => cur.p[cur.p.length - 1];
  const cubic = (x1, y1, x2, y2, nx, ny) => { const l = last(); l[4] = x1 - l[0]; l[5] = y1 - l[1]; cur.p.push(V(nx, ny, x2 - nx, y2 - ny)); };
  while (i < toks.length) {
    if (/^[a-zA-Z]$/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === 'Z') { if (cur) { cur.c = true; const f = cur.p[0], l = last(); if (cur.p.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-3) { f[2] = l[2]; f[3] = l[3]; cur.p.pop(); } x = sx; y = sy; cur = null; } lcx = lqx = null; if (!isNum()) continue; }
    if (!isNum()) continue;
    const bx = rel ? x : 0, by = rel ? y : 0;
    if (C === 'M') { x = bx + num(); y = by + num(); start(x, y); cmd = rel ? 'l' : 'L'; lcx = lqx = null; continue; }
    if (!cur) start(x, y);
    if (C === 'L') { x = bx + num(); y = by + num(); cur.p.push(V(x, y)); lcx = lqx = null; }
    else if (C === 'H') { x = (rel ? x : 0) + num(); cur.p.push(V(x, y)); lcx = lqx = null; }
    else if (C === 'V') { y = (rel ? y : 0) + num(); cur.p.push(V(x, y)); lcx = lqx = null; }
    else if (C === 'C') { const x1 = bx + num(), y1 = by + num(), x2 = bx + num(), y2 = by + num(); x = bx + num(); y = by + num(); cubic(x1, y1, x2, y2, x, y); lcx = x2; lcy = y2; lqx = null; }
    else if (C === 'S') { const x1 = lcx == null ? x : 2 * x - lcx, y1 = lcy == null ? y : 2 * y - lcy, x2 = bx + num(), y2 = by + num(); x = bx + num(); y = by + num(); cubic(x1, y1, x2, y2, x, y); lcx = x2; lcy = y2; lqx = null; }
    else if (C === 'Q' || C === 'T') {
      let qx, qy; if (C === 'Q') { qx = bx + num(); qy = by + num(); } else { qx = lqx == null ? x : 2 * x - lqx; qy = lqy == null ? y : 2 * y - lqy; }
      const nx = bx + num(), ny = by + num();
      cubic(x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), nx + 2 / 3 * (qx - nx), ny + 2 / 3 * (qy - ny), nx, ny); x = nx; y = ny; lqx = qx; lqy = qy; lcx = null;
    }
    else if (C === 'A') {
      const rx = num(), ry = num(), ph = num(), fa = num(), fs = num(), nx = bx + num(), ny = by + num();
      for (const c of arcToCubics(x, y, rx, ry, ph, !!fa, !!fs, nx, ny)) (cubic as any)(...c); x = nx; y = ny; lcx = lqx = null;
    } else i++;
  }
  const res = subs.filter(s => s.p.length > 1 || s.c);
  if (mtx) for (const s of res) for (const v of s.p) {
    const p = mtx.transformPoint(new DOMPoint(v[0], v[1])), a = mtx.transformPoint(new DOMPoint(v[0] + v[2], v[1] + v[3])), b = mtx.transformPoint(new DOMPoint(v[0] + v[4], v[1] + v[5]));
    v[0] = p.x; v[1] = p.y; v[2] = a.x - p.x; v[3] = a.y - p.y; v[4] = b.x - p.x; v[5] = b.y - p.y;
  }
  return res;
}
export function centerPath(subs) { const b = subsBounds(subs), cxp = b.x + b.w / 2, cyp = b.y + b.h / 2; for (const s of subs) for (const v of s.p) { v[0] -= cxp; v[1] -= cyp; } return [cxp, cyp]; }
/* parse an SVG document into path layers (paths, rects, circles, ellipses, polygons) */
export function svgToLayers(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml'), svg = doc.querySelector('svg'); if (!svg) return [];
  const host = h('div', { style: 'position:fixed;left:-9999px;top:0;width:10px;height:10px;overflow:hidden' }); document.body.append(host);
  const live = document.importNode(svg, true); host.append(live);
  const out: any[] = [];
  try {
    for (const el of live.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line')) {
      let d = '';
      const g = n => parseFloat(el.getAttribute(n)) || 0;
      switch (el.tagName.toLowerCase()) {
        case 'path': d = el.getAttribute('d') || ''; break;
        case 'rect': { const x = g('x'), y = g('y'), w = g('width'), hh = g('height'); let rx = g('rx') || g('ry'); rx = Math.min(rx, w / 2, hh / 2); d = rx ? `M${x + rx},${y}H${x + w - rx}A${rx},${rx} 0 0 1 ${x + w},${y + rx}V${y + hh - rx}A${rx},${rx} 0 0 1 ${x + w - rx},${y + hh}H${x + rx}A${rx},${rx} 0 0 1 ${x},${y + hh - rx}V${y + rx}A${rx},${rx} 0 0 1 ${x + rx},${y}Z` : `M${x},${y}H${x + w}V${y + hh}H${x}Z`; break; }
        case 'circle': case 'ellipse': { const c1 = g('cx'), c2 = g('cy'), rx = g('r') || g('rx'), ry = g('r') || g('ry'); d = `M${c1 - rx},${c2}A${rx},${ry} 0 1 0 ${c1 + rx},${c2}A${rx},${ry} 0 1 0 ${c1 - rx},${c2}Z`; break; }
        case 'polygon': case 'polyline': { const pts = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number); d = 'M' + pts.join(' ') + (el.tagName.toLowerCase() === 'polygon' ? 'Z' : ''); break; }
        case 'line': d = `M${g('x1')},${g('y1')}L${g('x2')},${g('y2')}`; break;
      }
      if (!d) continue;
      let m: any = null; try { const ctm = (el as SVGGraphicsElement).getCTM(), root = live.getCTM(); if (ctm && root) m = root.inverse().multiply(ctm); } catch (e) { }
      const subs = parseSvgPath(d, m ? new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]) : null); if (!subs.length) continue;
      const cs = getComputedStyle(el);
      const col = s => { if (!s || s === 'none' || s.startsWith('url')) return null; const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000'; c.fillStyle = s; const v = c.fillStyle as string; return v.startsWith('#') ? hex2rgba(v) : (m2 => m2 ? [+m2[1], +m2[2], +m2[3], m2[4] != null ? +m2[4] : 1] : [0, 0, 0, 1])(v.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/)); };
      const fc = col(cs.fill), sc = col(cs.stroke), op = parseFloat(cs.fillOpacity); if (fc && !isNaN(op)) fc[3] *= op;
      out.push({ subs, fill: fc, stroke: sc, sw: parseFloat(cs.strokeWidth) || 0, name: el.id || el.tagName.toLowerCase() });
    }
  } finally { host.remove(); }
  return out;
}
