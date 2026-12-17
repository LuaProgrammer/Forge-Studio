// 24-unit glyph icons, fill only (fill = currentColor, no strokes). Holes use fill-rule="evenodd";
import { setIcons } from '@forge/controls/host';
// a softer second tone uses opacity. Some shapes are built by small helpers so their geometry stays exact.
const f = (n: number) => +n.toFixed(2);
/** Rounded rectangle as path data (clockwise). */
const rr = (x: number, y: number, w: number, h: number, r: number) => { r = Math.min(r, w / 2, h / 2); return `M${f(x + r)} ${f(y)}h${f(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${f(h - 2 * r)}a${r} ${r} 0 0 1-${r} ${r}h${f(-(w - 2 * r))}a${r} ${r} 0 0 1-${r}-${r}v${f(-(h - 2 * r))}a${r} ${r} 0 0 1 ${r}-${r}Z`; };
/** Circle as path data. */
const ci = (cx: number, cy: number, r: number) => `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${f(2 * r)} 0a${r} ${r} 0 1 0 ${f(-2 * r)} 0Z`;
/** Ellipse as path data. */
const el = (cx: number, cy: number, rx: number, ry: number) => `M${f(cx - rx)} ${f(cy)}a${rx} ${ry} 0 1 0 ${f(2 * rx)} 0a${rx} ${ry} 0 1 0 ${f(-2 * rx)} 0Z`;
/** Polygon through points. */
const pg = (...p: number[]) => 'M' + p.map(f).reduce((s, v, i) => s + (i ? (i % 2 ? ' ' : 'L') : '') + v, '') + 'Z';
/** Four-point sparkle. */
const star = (cx: number, cy: number, r: number) => `M${cx} ${f(cy - r)}Q${cx} ${cy} ${f(cx + r)} ${cy}Q${cx} ${cy} ${cx} ${f(cy + r)}Q${cx} ${cy} ${f(cx - r)} ${cy}Q${cx} ${cy} ${cx} ${f(cy - r)}Z`;
/** Water drop with its round end at (cx, cy). */
const drop = (cx: number, cy: number, r: number) => `M${cx} ${f(cy - 2.1 * r)}C${f(cx + r * 0.35)} ${f(cy - r)} ${f(cx + r)} ${f(cy - 0.45 * r)} ${f(cx + r)} ${cy}a${r} ${r} 0 0 1 ${f(-2 * r)} 0C${f(cx - r)} ${f(cy - 0.45 * r)} ${f(cx - r * 0.35)} ${f(cy - r)} ${cx} ${f(cy - 2.1 * r)}Z`;
/** Rectangle (x, y, w, h relative to the pivot) turned by deg around (cx, cy), as a polygon. */
function rotRect(cx: number, cy: number, deg: number, x: number, y: number, w: number, hh: number) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  const pts = [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]].flatMap(([px, py]) => [cx + px * c - py * sn, cy + px * sn + py * c]);
  return pg(...pts);
}
const P_ = (d: string, extra = '') => `<path d="${d}"${extra}/>`;
const EO = ' fill-rule="evenodd"';
const SOFT = ' opacity=".45"';
/** n rays around a center (rounded bars), used by the sun and the gear. */
function rays(cx: number, cy: number, n: number, r0: number, r1: number, w: number) {
  let s = '';
  for (let i = 0; i < n; i++) { const a = (i * 360) / n; s += `<rect x="${f(cx - w / 2)}" y="${f(cy - r1)}" width="${w}" height="${f(r1 - r0)}" rx="${f(w / 2)}" transform="rotate(${f(a)} ${cx} ${cy})"/>`; }
  return s;
}
/** Dashed square outline from small bars. */
function dashedSquare(x: number, y: number, s: number, dash: number, gap: number, t: number) {
  let d = '';
  for (let p = 0; p < s - 0.01; p += dash + gap) {
    const l = Math.min(dash, s - p);
    d += rr(x + p, y, l, t, 0.3) + rr(x + p, y + s - t, l, t, 0.3) + rr(x, y + p, t, l, 0.3) + rr(x + s - t, y + p, t, l, 0.3);
  }
  return P_(d);
}
const hex = (cx: number, cy: number, r: number) => { const p: number[] = []; for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i - Math.PI / 2; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); } return pg(...p); };
function hexFan(cx: number, cy: number, r: number) {
  const v: [number, number][] = []; for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i - Math.PI / 2; v.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return v.map((p, i) => P_(pg(cx, cy, p[0], p[1], v[(i + 1) % 6][0], v[(i + 1) % 6][1]), i % 2 ? SOFT : '')).join('');
}
const plusD = (c: number, len: number, t: number) => { const a = c - t / 2, b = c - len / 2; return `M${f(a)} ${f(b)}h${t}v${f(len / 2 - t / 2)}h${f(len / 2 - t / 2)}v${t}h${f(-(len / 2 - t / 2))}v${f(len / 2 - t / 2)}h${-t}v${f(-(len / 2 - t / 2))}h${f(-(len / 2 - t / 2))}v${-t}h${f(len / 2 - t / 2)}Z`; };
const gear = () => {
  const n = 8, R = 9.6, r = 7.2, cx = 12, cy = 12; let d = '';
  for (let i = 0; i < n * 2; i++) {
    const a0 = (Math.PI * 2 * i) / (n * 2) - Math.PI / (n * 2) * 0.55, a1 = (Math.PI * 2 * (i + 1)) / (n * 2) - Math.PI / (n * 2) * 0.55;
    const rad = i % 2 ? r : R;
    d += (i ? 'L' : 'M') + f(cx + rad * Math.cos(a0)) + ' ' + f(cy + rad * Math.sin(a0)) + 'L' + f(cx + rad * Math.cos(a1)) + ' ' + f(cy + rad * Math.sin(a1));
  }
  return P_(d + 'Z' + ci(12, 12, 3.2), EO);
};

const P: Record<string, string> = {
  brush: P_('M20.8 2.4a1.7 1.7 0 0 1 0 2.4l-9.3 9.4-2.5-2.5 9.4-9.3a1.7 1.7 0 0 1 2.4 0Z') + P_('M7.9 12.6l2.6 2.6c-.3 3.2-2.8 5.8-6.6 5.8H1.7c1.3-1 1.7-2.3 1.8-3.8.1-2.6 2-4.6 4.4-4.6Z'),
  eraser: P_('M13.9 3.4a1.5 1.5 0 0 1 2.1 0l5.6 5.6a1.5 1.5 0 0 1 0 2.1l-7.3 7.3-7.7-7.7Z') + P_('M5.5 11.8l7.7 7.7-1.5 1.5H8.4l-6-6a1.5 1.5 0 0 1 0-2.1Z', ' opacity=".6"') + P_(rr(14, 19.2, 8, 1.8, 0.9)),
  // Bézier pen: a pen nib with its slit and breather hole, and a soft curve with handles behind it
  path: `<g transform="rotate(-38 12 12)">` + P_('M12 22.4L6.4 12.9C6 12.2 6.1 11.3 6.6 10.7L8.9 7.9H15.1L17.4 10.7C17.9 11.3 18 12.2 17.6 12.9Z' + ci(12, 13.4, 1.6) + 'M11.55 15.2h.9v6.1h-.9Z', EO) + P_(rr(8.2, 2.6, 7.6, 3.9, 1.1)) + `</g>` + P_('M2 21.2c2.4-.2 3.6-1.4 4.4-3.3l1.4.6c-1 2.4-2.7 4-5.7 4.2Z', SOFT),
  poly: hexFan(12, 12, 10),
  cfill: P_('M4 11.5 10.5 5l7 7-6.5 6.5a1.6 1.6 0 0 1-2.3 0L4 13.8a1.6 1.6 0 0 1 0-2.3Z', ' fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"') + P_('M4.6 12.4h12.3L11 18.6a1.6 1.6 0 0 1-2.3 0L4 13.8Z') + P_('M19.2 14.2s1.8 2.2 1.8 3.4a1.8 1.8 0 0 1-3.6 0c0-1.2 1.8-3.4 1.8-3.4Z'),
  gradtool: P_(rr(2.5, 5, 19, 14, 2.5) + rr(4, 6.5, 16, 11, 1.2), EO) + P_('M5.5 8h5v8h-5ZM12 8h2.6v8H12ZM16 8h1.3v8H16ZM18.4 8h.6v8h-.6Z'),
  picker: P_('M17.4 2.7a2.7 2.7 0 0 1 3.9 3.9l-2.3 2.3.9.9-1.8 1.8-6.6-6.6 1.8-1.8.9.9Z') + P_('M11.3 8l4.7 4.7-8 8c-.7.7-1.6 1-2.5 1H3.3l-.6-.6v-2.2c0-.9.3-1.8 1-2.5Z', ' opacity=".6"'),
  undo: P_('M8.5 3.3 2.3 9.4l6.2 6.1v-4.1H14a3.8 3.8 0 0 1 0 7.6h-3V21.6h3a6.6 6.6 0 0 0 0-13.2H8.5Z'),
  redo: `<g transform="translate(24 0) scale(-1 1)">${P_('M8.5 3.3 2.3 9.4l6.2 6.1v-4.1H14a3.8 3.8 0 0 1 0 7.6h-3V21.6h3a6.6 6.6 0 0 0 0-13.2H8.5Z')}</g>`,
  eye: P_('M12 4.5c-6.2 0-10.5 7.5-10.5 7.5S5.8 19.5 12 19.5 22.5 12 22.5 12 18.2 4.5 12 4.5Z' + ci(12, 12, 4.4), EO) + P_(ci(12, 12, 2.3)),
  eyeOff: P_('M12 4.5c-6.2 0-10.5 7.5-10.5 7.5S5.8 19.5 12 19.5 22.5 12 22.5 12 18.2 4.5 12 4.5Z' + ci(12, 12, 4.4), EO + ' opacity=".4"') + P_('M3.4 1.9 22.1 20.6l-1.5 1.5L1.9 3.4Z'),
  text: P_('M3.5 3h17v4.6h-2.4l-.7-2.1h-4.1v13l2.3.6V21h-7.2v-1.9l2.3-.6v-13H6.6l-.7 2.1H3.5Z'),
  grid: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => P_(rr(3 + c * 6.3, 3 + r * 6.3, 5.4, 5.4, 1), (r + c) % 2 ? SOFT : ''))).join(''),
  plus: P_(plusD(12, 17, 2.8)),
  // a small graph (three nodes, soft wires) with a plus: add a node
  addnode: P_(ci(6, 5, 3) + ci(6, 5, 1.15) + ci(6, 19, 3) + ci(6, 19, 1.15) + ci(17.5, 8.5, 3) + ci(17.5, 8.5, 1.15), EO) +
    P_(rr(5.2, 7.8, 1.6, 8.4, 0.8) + 'M5.2 14.2C5.2 11.2 8 9.2 11.2 9.1H14.4V10.7H11.5C9 10.8 6.8 12 6.8 14.2Z', SOFT) +
    P_(rr(17.1, 14.6, 1.8, 7, 0.9) + rr(14.5, 17.2, 7, 1.8, 0.9)),
  // a gear with an arrow leaving it: expose this setting as a parameter
  // a zip tie: the strap's loop (light tone), the strap and its locking head
  zip: P_(ci(9, 15, 6.2) + ci(9, 15, 4.2), EO + SOFT) + P_(rotRect(15.2, 8.8, -45, -5.6, -1.4, 11.2, 2.8) + rr(17, 2.5, 5, 5, 1.2)) + P_(rr(18.4, 3.9, 2.2, 2.2, 0.5), ' fill="#000" fill-opacity=".35"'),
  expose: P_(ci(11, 12.5, 6.4) + ci(11, 12.5, 3.3), EO + SOFT) + `<g${SOFT}>${rays(11, 12.5, 8, 6.8, 9.6, 2.4)}</g>` +
    P_(rotRect(14.6, 9.4, -45, -5.2, -1.1, 10.4, 2.2) + pg(21, 3, 21, 10, 14, 3)),

  paintLayer: P_(rr(3, 3, 18, 18, 2.5), SOFT) + P_('M6.4 17.2c1.5-4.8 4.5-8.2 10.4-10.1l.8 2.1c-5 1.7-7.5 4.4-8.9 8.7Z'),
  fillLayer: P_(rr(3, 3, 18, 18, 2.5), SOFT) + P_('M3 15.6l5.2-4.2 4.2 3.1 3.2-2.2L21 16v2.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5Z'),
  mask: P_(rr(3, 3, 18, 18, 2.5) + ci(12, 12, 5), EO),
  duplicate: P_(rr(2.5, 2.5, 13, 13, 2), SOFT) + P_(rr(8.5, 8.5, 13, 13, 2)),
  trash: P_('M9.2 2.5h5.6l.8 2H20a1 1 0 0 1 1 1V7H3V5.5a1 1 0 0 1 1-1h4.4Z') + P_('M4.8 8.5h14.4l-1.1 12a1.7 1.7 0 0 1-1.7 1.5H7.6a1.7 1.7 0 0 1-1.7-1.5Z' + rr(9.1, 11, 1.8, 7.5, 0.9) + rr(13.1, 11, 1.8, 7.5, 0.9), EO),
  chevron: P_('M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z'),
  chevronDown: `<g transform="rotate(90 12 12)">${P_('M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z')}</g>`,
  search: P_(ci(10.5, 10.5, 7.8) + ci(10.5, 10.5, 5), EO) + P_('M15.2 17.2l2-2 4.7 4.7a1.4 1.4 0 0 1-2 2Z'),
  hand: P_(rr(7.6, 5.4, 2.9, 9, 1.45)) + P_(rr(10.9, 3.2, 2.9, 9.5, 1.45)) + P_(rr(14.2, 5, 2.9, 8.5, 1.45)) + P_('M7.6 11h9.5v2.6c0 4.3-2.7 7.9-6.6 7.9-2.6 0-4.3-1.1-5.9-3.7l-2.2-3.9a1.6 1.6 0 0 1 2.7-1.6l2.5 3.5Z'),
  zoom: P_(ci(10.5, 10.5, 7.8) + ci(10.5, 10.5, 5), EO) + P_('M15.2 17.2l2-2 4.7 4.7a1.4 1.4 0 0 1-2 2Z') + P_(plusD(10.5, 6.2, 1.8)),
  refresh: P_('M12 4a8 8 0 0 1 6.2 2.9L20 5v6h-6l2.3-2.3A5.4 5.4 0 1 0 17.2 13.6l2.5.8A8 8 0 1 1 12 4Z'),
  // node editor: three boxes linked by curves
  nodes: P_(rr(2, 3, 7, 6, 1.5) + rr(2, 15, 7, 6, 1.5) + rr(15, 9, 7, 6, 1.5)) + P_('M9 6c3 0 3 6 6 6M9 18c3 0 3-6 6-6', ' fill="none" stroke="currentColor" stroke-width="1.6" opacity=".6"'),
  // arrange: boxes in columns
  sort: P_(rr(3, 4, 6, 5, 1.2) + rr(3, 15, 6, 5, 1.2) + rr(15, 9.5, 6, 5, 1.2)) + P_('M9 6.5h3v11H9M12 12h3', ' fill="none" stroke="currentColor" stroke-width="1.6" opacity=".6"'),
  // invert: a rounded square, half light and half dark, with a circle and an arrow that take the opposite tone of
  // whatever is under them (one evenodd path: every overlap flips the tone)
  invert: P_(rr(3, 3, 18, 18, 3.2), SOFT) + P_('M12 3H6.2A3.2 3.2 0 0 0 3 6.2v11.6A3.2 3.2 0 0 0 6.2 21H12Z' + ci(12, 12, 5.6) + 'M5.8 10.9h8.4v2.2H5.8Z' + pg(14.2, 8, 19, 12, 14.2, 16), EO),
  folder: P_('M2.5 6a1.8 1.8 0 0 1 1.8-1.8h5.5l2.1 2.6h7.8a1.8 1.8 0 0 1 1.8 1.8V18a1.8 1.8 0 0 1-1.8 1.8H4.3A1.8 1.8 0 0 1 2.5 18Z'),
  frame: P_('M3 4.2A1.2 1.2 0 0 1 4.2 3H9v2.4H5.4V9H3ZM21 4.2A1.2 1.2 0 0 0 19.8 3H15v2.4h3.6V9H21ZM21 19.8a1.2 1.2 0 0 1-1.2 1.2H15v-2.4h3.6V15H21ZM3 19.8A1.2 1.2 0 0 0 4.2 21H9v-2.4H5.4V15H3Z') + P_(ci(12, 12, 3.2)),
  cube: P_(pg(12, 2.4, 20.6, 7.2, 12, 12, 3.4, 7.2)) + P_(pg(2.8, 8.4, 11.2, 13.1, 11.2, 22, 2.8, 17.2), ' opacity=".7"') + P_(pg(21.2, 8.4, 21.2, 17.2, 12.8, 22, 12.8, 13.1), SOFT),
  square: P_(rr(3.5, 3.5, 17, 17, 2), SOFT) + P_('M3.5 13.2 9 7.7 20.3 19a2 2 0 0 1-1.8 1.5h-13a2 2 0 0 1-2-2Z'),
  split: P_(rr(2.5, 4, 8.7, 16, 1.8)) + P_(rr(12.8, 4, 8.7, 16, 1.8), SOFT),
  save: P_('M5 3h11.3L21 7.7V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z' + rr(7, 4.6, 7.6, 4.2, 0.6) + rr(7, 13, 10, 6.4, 0.8), EO),
  export: P_('M12 2.3l5.4 5.4-1.9 1.9-2.2-2.2V15h-2.6V7.4L8.5 9.6 6.6 7.7Z') + P_('M3.2 13.3h2.7v5.1h12.2v-5.1h2.7V20a1.5 1.5 0 0 1-1.5 1.5H4.7A1.5 1.5 0 0 1 3.2 20Z'),
  sym: P_('M10 5.5v13L3 12Z') + P_('M14 5.5 21 12l-7 6.5Z', SOFT) + P_(rr(11.2, 2, 1.6, 3.2, 0.8) + rr(11.2, 7.6, 1.6, 3.2, 0.8) + rr(11.2, 13.2, 1.6, 3.2, 0.8) + rr(11.2, 18.8, 1.6, 3.2, 0.8)),
  // padlocks for X / Y pairs: closed keeps the two values equal
  lock: P_(rr(4.5, 10.2, 15, 11.3, 2.2) + ci(12, 15.3, 1.7), EO) + P_('M7.3 10.2V7.6a4.7 4.7 0 0 1 9.4 0v2.6h-2.3V7.6a2.4 2.4 0 0 0-4.8 0v2.6Z'),
  unlock: P_(rr(4.5, 10.2, 15, 11.3, 2.2) + ci(12, 15.3, 1.7), EO) + P_('M7.3 10.2V7.1a4.7 4.7 0 0 1 9.2-1.4l-2.2.7a2.4 2.4 0 0 0-4.7.7v3.1Z', ' opacity=".75"'),
  link: `<g transform="rotate(-45 12 12)">${P_(rr(1.5, 8.3, 11.5, 7.4, 3.7) + rr(4, 10.8, 6.5, 2.4, 1.2), EO)}${P_(rr(11, 8.3, 11.5, 7.4, 3.7) + rr(13.5, 10.8, 6.5, 2.4, 1.2), EO)}</g>`,
  help: P_(ci(12, 12, 10) + ci(12, 12, 8.2), EO) + '<path d="M9.3 9.4a2.75 2.75 0 1 1 4.1 2.4c-.85.5-1.4 1-1.4 2.1v.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' + P_(ci(12, 17.4, 1.15)),
  close: `<g transform="rotate(45 12 12)">${P_(plusD(12, 20, 2.8))}</g>`,
  sun: P_(ci(12, 12, 4.6)) + rays(12, 12, 8, 7, 10.8, 2.2),
  warn: P_('M12 2.6c.6 0 1.1.3 1.4.8l8.4 15a1.6 1.6 0 0 1-1.4 2.4H3.6a1.6 1.6 0 0 1-1.4-2.4l8.4-15c.3-.5.8-.8 1.4-.8Z' + 'M10.8 8.4h2.4l-.4 6.4h-1.6Z' + ci(12, 17.2, 1.3), EO),
  sphere: P_(ci(12, 12, 9.5) + el(8.6, 8.4, 2.6, 2), EO),
  alpha: P_(ci(12, 12, 9.8), ' opacity=".25"') + P_(ci(12, 12, 6.8), ' opacity=".5"') + P_(ci(12, 12, 3.8)),
  geomask: P_(hex(7, 7.6, 5)) + P_(hex(17, 7.6, 5), SOFT) + P_(hex(12, 16.2, 5)),
  tilesS: [0, 1].flatMap((r) => [0, 1].map((c) => P_(rr(3.5 + c * 9.5, 3.5 + r * 9.5, 7.5, 7.5, 1.4)))).join(''),
  tilesL: P_(rr(3, 3, 18, 18, 2.5)),
  float: P_(rr(2.5, 8, 13.5, 13, 1.8), SOFT) + P_(rr(8, 3, 13.5, 12, 1.8)),
  decal: P_(rr(3, 3, 18, 18, 2.5) + 'M6 17.5l4.2-5.5 3.2 3.8 2.1-2.6L18.5 17.5Z' + ci(9, 8.5, 1.8), EO),
  // solid globe: the meridian ring and the equator are cut out (top and bottom halves, even-odd)
  env: P_('M2.22 11.3A9.8 9.8 0 0 1 21.78 11.3ZM7.01 11.3A5 9.8 0 0 1 16.99 11.3ZM8.41 11.3A3.6 8.4 0 0 1 15.59 11.3Z', EO) + P_('M2.22 12.7A9.8 9.8 0 0 0 21.78 12.7ZM7.01 12.7A5 9.8 0 0 0 16.99 12.7ZM8.41 12.7A3.6 8.4 0 0 0 15.59 12.7Z', EO),
  grip: [7, 12, 17].flatMap((y) => [9, 15].map((x) => P_(ci(x, y, 1.6)))).join(''),
  dot: P_(ci(12, 12, 4.5)),
  // a portable generator: a tubular frame round the engine (soft), the fuel tank on top, a bolt on the side, feet
  gen: P_(rr(2, 7.2, 20, 12.2, 2) + rr(3.7, 8.9, 16.6, 8.8, 1.1), EO) + P_(rr(3.7, 8.9, 16.6, 8.8, 1.1), SOFT) + P_(rr(5.5, 3.6, 9, 3.6, 1.1)) + P_(rr(15.6, 4.3, 2.8, 2.9, 0.7)) + P_(pg(13.1, 9.9, 9.1, 14.1, 11.7, 14.1, 10.6, 17.4, 14.9, 12.6, 12.3, 12.6)) + P_(rr(4, 19.4, 3.4, 2, 0.6) + rr(16.6, 19.4, 3.4, 2, 0.6)),
  // a painter's palette: soft board, solid paint dots
  palette: P_('M12 2.6c5.4 0 9.6 3.8 9.6 8.4 0 3-2.3 4.6-4.6 4.6h-1.6c-1 0-1.6.9-1.2 1.8l.4.8c.6 1.4-.4 3.2-2.4 3.2C6.8 21.4 2.4 17.2 2.4 12 2.4 6.8 6.7 2.6 12 2.6Z', SOFT) + P_(ci(7.4, 11.4, 1.7) + ci(9.9, 7, 1.7) + ci(14.8, 6.7, 1.7) + ci(17.9, 10.4, 1.7)),
  // path modes: paint along (a brush on a curve), ribbon (stamps along it), fill (a filled shape with an outer line), smudge along
  pmPaint: P_('M2.5 18.5c3-7 8.5-9.5 14-8.5', ' fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" opacity=".45"') + `<g transform="rotate(35 18 8)">` + P_(rr(16.6, 1, 2.8, 8.4, 1.3)) + P_('M16.4 10h3.2l-.3 2.6c-.1.9-.7 1.4-1.3 1.4s-1.2-.5-1.3-1.4Z') + `</g>`,
  pmRibbon: P_('M2.5 19c4-8 10-11 19-10.5', ' fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="1.6 2" opacity=".5"') + P_(ci(4.4, 16.2, 2.2) + ci(9.4, 11.4, 2.2) + ci(15.2, 9.1, 2.2) + ci(20.6, 8.6, 1.8)),
  pmFill: P_('M5.5 4.5h10.2l4 8.6-5.2 7H6.2l-3-8Z', SOFT) + P_('M5 2.6h11.9l4.9 10.5-6.3 8.5H5L1.3 11.4ZM6.1 4.5 3.4 11.6l3.1 8.1h8.1l5-6.8-3.8-8.4Z', EO),
  pmSmudge: P_('M2.5 17.5c2.5-1.6 4.6.4 7-.6s3.6-3 6.5-2.4', ' fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" opacity=".45"') + `<g transform="rotate(-32 15 8)">` + P_(rr(12.2, 1.4, 5.6, 11.4, 2.8)) + `</g>`,
  // a pattern of bricks in two tones
  texture: P_(rr(2.6, 3, 8.6, 5.4, 1) + rr(9.7, 9.3, 4.6, 5.4, 1) + rr(12.8, 15.6, 8.6, 5.4, 1)) + P_(rr(12.8, 3, 8.6, 5.4, 1) + rr(2.6, 9.3, 5.5, 5.4, 1) + rr(15.9, 9.3, 5.5, 5.4, 1) + rr(2.6, 15.6, 8.6, 5.4, 1), SOFT),
  levels: P_(rr(3.5, 10, 3.2, 11, 1)) + P_(rr(8.6, 3, 3.2, 18, 1)) + P_(rr(13.7, 13, 3.2, 8, 1)) + P_(rr(18.8, 7, 3.2, 14, 1)),
  // a half-filled circle turned 45°
  filter: `<g transform="rotate(45 12 12)">` + P_(ci(12, 12, 9.4) + ci(12, 12, 7.6), EO) + P_('M12 4.4a7.6 7.6 0 0 0 0 15.2Z') + P_('M12 4.4a7.6 7.6 0 0 1 0 15.2Z', SOFT) + `</g>`,
  colorsel: dashedSquare(3, 3, 18, 3, 2, 1.8) + P_(ci(12, 12, 4.2)),
  compare: P_(ci(15, 12, 7), SOFT) + P_(ci(9, 12, 7)),
  anchor: P_(ci(12, 5, 2.9) + ci(12, 5, 1.3), EO) + P_(rr(11, 7.4, 2, 13.6, 1)) + P_(rr(7.8, 10, 8.4, 2, 1)) + P_('M3.5 12.5h2.6a5.9 5.9 0 0 0 11.8 0h2.6a8.5 8.5 0 0 1-17 0Z'),
  bucket: P_(pg(4.5, 11, 12, 3.5, 19.5, 11), SOFT) + P_(pg(4.5, 11, 19.5, 11, 12, 18.5)) + P_('M19.8 14.2s2.4 2.7 2.4 4.3a2.4 2.4 0 0 1-4.8 0c0-1.6 2.4-4.3 2.4-4.3Z'),
  history: P_(ci(13, 12.5, 8.8) + 'M12.1 7.2h1.8v4.8l3.2 2.1-1 1.5-4-2.7Z', EO) + P_(pg(1.5, 4, 7.5, 10, 1.5, 10)),
  magnet: P_('M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0Z' + rr(5, 4, 4, 3, 0.5) + rr(15, 4, 4, 3, 0.5)),
  menu: P_(rr(4, 5.5, 16, 2.2, 1.1) + rr(4, 10.9, 16, 2.2, 1.1) + rr(4, 16.3, 16, 2.2, 1.1)),
  log: P_('M6 2.5h8.4l5.1 5.1V20a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5Z' + rr(8, 10.5, 8, 1.8, 0.9) + rr(8, 14.6, 8, 1.8, 0.9) + rr(8, 6.4, 4, 1.8, 0.9), EO),
  shelf: P_(rr(2.5, 3.5, 19, 17, 2) + rr(4.7, 5.7, 4, 4, 0.7) + rr(10, 5.7, 4, 4, 0.7) + rr(15.3, 5.7, 4, 4, 0.7) + rr(4.7, 11.7, 4, 4, 0.7) + rr(10, 11.7, 4, 4, 0.7) + rr(15.3, 11.7, 4, 4, 0.7), EO),
  display: P_(rr(2, 3.5, 20, 13.5, 1.8)) + P_('M9 18.4h6l.9 2.6H8.1Z', SOFT),
  // baking: an oven-like dome with a heat wave, close to Substance's bake mode glyph
  // baking: a croissant, like Substance Painter's bake button (a crescent with its layered grooves cut out)
  bake: P_('M4.89 19.75A9.4 9.4 0 1 1 19.11 19.75A7.2 7.2 0 1 0 4.89 19.75Z' + [-52, -18, 18, 52].map((a) => rotRect(12, 13.6, a, -0.45, -8.3, 0.9, 2.7)).join(''), EO),
  // smart material: a material ball with a small stack of layers
  // smart materials: a brain (two lobes, the middle fissure and folds cut out)
  smart: P_('M12 3.5C14.2 2.6 16.6 3.4 17.4 5.2C19.6 5.3 21 7.2 20.5 9.3C22 10.6 21.9 13 20.3 14.1C20.5 16.4 18.6 18 16.4 17.6C15.6 19.5 13.3 20.6 12 19.7C10.7 20.6 8.4 19.5 7.6 17.6C5.4 18 3.5 16.4 3.7 14.1C2.1 13 2 10.6 3.5 9.3C3 7.2 4.4 5.3 6.6 5.2C7.4 3.4 9.8 2.6 12 3.5Z' + 'M11.4 4.3c.8 1.6-.6 2.6.2 4.3c.8 1.7-.6 3 .2 4.6c.6 1.4-.3 2.6.2 4.4h1.1c-.5-1.7.4-2.9-.2-4.4c-.8-1.6.6-2.9-.2-4.6c-.8-1.7.7-2.7-.2-4.3Z' + 'M4.9 10.7c1.4-1 3.2-.6 4.1.6l-.9.7c-.6-.8-1.8-1.1-2.7-.4Z' + 'M19.1 10.7c-1.4-1-3.2-.6-4.1.6l.9.7c.6-.8 1.8-1.1 2.7-.4Z' + 'M5.3 14.6c1.3.7 2.8.4 3.6-.6l.9.7c-1.2 1.4-3.2 1.7-4.9.9Z' + 'M18.7 14.6c-1.3.7-2.8.4-3.6-.6l-.9.7c1.2 1.4 3.2 1.7 4.9.9Z' + 'M7.4 6.6c1 .7 1.4 1.8 1.1 2.9l-1.1-.2c.2-.7-.1-1.4-.6-1.8Z' + 'M16.6 6.6c-1 .7-1.4 1.8-1.1 2.9l1.1-.2c-.2-.7.1-1.4.6-1.8Z', EO),
  camera: P_('M8.2 4h7.6l1.7 2.6h2.8a1.7 1.7 0 0 1 1.7 1.7v10a1.7 1.7 0 0 1-1.7 1.7H3.7A1.7 1.7 0 0 1 2 18.3v-10a1.7 1.7 0 0 1 1.7-1.7h2.8Z' + ci(12, 13, 4.4), EO) + P_(ci(12, 13, 2.5)),
  texset: P_(rr(3, 3, 8.2, 8.2, 1.5)) + P_(rr(12.8, 3, 8.2, 8.2, 1.5), SOFT) + P_(rr(3, 12.8, 8.2, 8.2, 1.5), SOFT) + P_(rr(12.8, 12.8, 8.2, 8.2, 1.5)),
  uv: P_(rr(3, 3, 18, 18, 2), SOFT) + P_(pg(12, 4.6, 19.4, 12, 12, 19.4, 4.6, 12)),
  settings: gear(),
  meshmaps: P_('M12 12V2.5a9.5 9.5 0 0 1 9.5 9.5Z') + P_('M12 12h9.5a9.5 9.5 0 0 1-9.5 9.5Z', SOFT) + P_('M12 12v9.5A9.5 9.5 0 0 1 2.5 12Z') + P_('M12 12H2.5A9.5 9.5 0 0 1 12 2.5Z', SOFT),
  star: P_('M12 2.6l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17.2l-5.9 3.2 1.3-6.5L2.5 9.4l6.6-.8Z'),
  projection: P_(rr(9, 2.5, 13, 11, 1.6) + 'M11 11.5l3-3.6 2.3 2.6 1.4-1.6 2.3 2.6Z' + ci(13.2, 6, 1.3), EO) + P_(pg(2, 21.5, 9.6, 8, 9.6, 13.5, 16, 13.5), SOFT) + P_(ci(2.8, 20.7, 1.8)),
  clone: P_(ci(12, 5.5, 3.4)) + P_(rr(10.4, 8, 3.2, 5.5, 1)) + P_(rr(3.5, 13, 17, 4.6, 1.6)) + P_(rr(4.5, 19, 15, 2.2, 1.1), SOFT),
  smudge: `<g transform="rotate(-32 12 12)">${P_(rr(9.2, 1.5, 6.2, 13.5, 3.1))}</g>` + P_('M2.5 18.6c3.2-2.4 6.3 2.2 9.5 0s6.3-2.4 9.5 0v2.6c-3.2-2.4-6.3 2.2-9.5 0s-6.3-2.4-9.5 0Z', SOFT),
  // particle presets
  ppDrop: P_(drop(12, 15.5, 5.2)),
  ppRain: P_(drop(7, 10, 2.4)) + P_(drop(15, 8, 2.4)) + P_(drop(11, 18, 2.4)) + P_(drop(18.5, 16.5, 2.1)),
  ppSplat: P_(ci(11, 12.5, 5.6)) + P_(ci(18.5, 6.5, 1.7)) + P_(ci(4.6, 18.5, 1.5)) + P_(ci(19, 17.5, 1.3)) + P_(ci(5, 6, 1.1)),
  ppSpark: P_(star(10, 13, 7.5)) + P_(star(18.5, 6, 3.5), SOFT),
  ppGrit: [[5,6],[11,4],[17,7],[8,11],[14,12],[19,13],[5,16],[11,18],[17,19],[13,8]].map(([x, y]) => P_(ci(x, y, 1.3))).join(''),
  ppPool: P_(el(12, 16.5, 9, 4)) + P_(drop(12, 9, 2.6)),
  ppBranch: P_(rotRect(5, 20, -70, 0, -0.9, 17, 1.8)) + P_(rotRect(10.5, 9, -35, 0, -0.8, 8, 1.6)) + P_(rotRect(9.5, 13.5, -120, 0, -0.7, 7, 1.4)),
  ppBolt: P_(pg(13, 2, 6, 13, 11, 13, 9, 22, 18, 9.5, 12.5, 9.5, 15, 2)),
  ppCrack: P_(pg(3, 11, 9, 10.2, 12, 4, 13, 10, 21, 8, 14.2, 12.5, 18, 20, 12.2, 14.6, 7, 21, 9.6, 13.4)),
  ppBurn: P_(drop(12, 15, 6)) + P_(drop(12, 16.5, 2.6), ' fill="#000" opacity=".35"'),
  ppStream: P_(rotRect(4, 4, 45, 0, -1.2, 14, 2.4)) + P_(drop(17, 17, 3.2)),
  particle: P_(drop(8, 9.5, 3.4)) + P_(drop(16.5, 14, 3.6), SOFT) + P_(drop(8.5, 19.5, 2.1)),
  tool: P_('M15.6 2.6a5.2 5.2 0 0 0-5.1 6.9l-7.6 7.6a2.4 2.4 0 0 0 3.4 3.4l7.6-7.6a5.2 5.2 0 0 0 6.9-5.1l-3 3-3.1-.6-.6-3.1Z'),
  // ---- decal gizmo (two tones: the main shape solid, the context soft)
  gzSurface: P_('M2 19.5c3.2-5.3 16.8-5.3 20 0V22H2Z', SOFT) + P_(rotRect(12, 11, -8, -5, -4, 10, 7.5) ),
  gzMove: P_(ci(12, 12, 3.2), SOFT) + P_(rr(11.1, 5, 1.8, 14, 0.9) + rr(5, 11.1, 14, 1.8, 0.9) + pg(12, 1.5, 15.6, 5.6, 8.4, 5.6) + pg(12, 22.5, 8.4, 18.4, 15.6, 18.4) + pg(1.5, 12, 5.6, 8.4, 5.6, 15.6) + pg(22.5, 12, 18.4, 15.6, 18.4, 8.4)),
  gzRotate: P_(ci(12, 12, 2.6), SOFT) + P_('M12 3.2a8.8 8.8 0 1 1-8.8 8.8h2.2a6.6 6.6 0 1 0 6.6-6.6Z' + pg(12, 0.4, 16.2, 4.3, 12, 8.2)),
  gzScale: P_(rr(3, 3, 18, 18, 2.2), SOFT) + P_(rr(3, 12.5, 8.5, 8.5, 1.6) + rotRect(13.2, 10.8, -45, -0.9, -6.2, 1.8, 7) + pg(21, 3, 21, 10.2, 13.8, 3)),
  gzLocal: P_(ci(5, 16, 2.6), SOFT) + P_(rotRect(5, 16, 15, -0.95, -12.6, 1.9, 12.6) + rotRect(5, 16, 15, 0, -0.95, 12.6, 1.9) + pg(9, 1, 11.4, 6.6, 7.1, 5.4) + pg(20, 20.1, 16.5, 21.4, 17.7, 17.1)),
  // a decal's finish: a sticker with its corner turned over, and a thread running through a needle's stitches
  finSticker: P_('M5 3h14a2 2 0 0 1 2 2v8.500h-5.500a2 2 0 0 0-2 2V21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', SOFT) + P_('M15.2 20.600v-4.400a1 1 0 0 1 1-1h4.400Z'),
  finThread: P_(rr(2.5, 4, 19, 16, 2), SOFT) + P_([0, 1, 2].map((i) => [0, 1, 2, 3].map((k) => pg(4.600 + k * 4, 8.800 + i * 4.600, 7.200 + k * 4, 5.800 + i * 4.600, 8.800 + k * 4, 5.800 + i * 4.600, 6.200 + k * 4, 8.800 + i * 4.600)).join('')).join('')),
  // a picture turned over where it is (2D): the two-way arrow is under it, or beside it
  flipU: P_(rr(3.5, 2.5, 17, 11.5, 1.8), SOFT) + P_(pg(6, 12, 6, 4.5, 15.5, 12)) + P_('M2.5 18.8 7 15.4v2.3h10v-2.3l4.5 3.4-4.5 3.4v-2.3H7v2.3Z'),
  flipV: P_(rr(2.5, 3.5, 11.5, 17, 1.8), SOFT) + P_(pg(4.5, 6, 12, 6, 4.5, 15.5)) + P_('M18.8 2.5 22.2 7h-2.3v10h2.3l-3.4 4.5-3.4-4.5h2.3V7h-2.3Z'),
  mirrorH: P_(pg(2.5, 5, 10, 12, 2.5, 19), SOFT) + P_(pg(21.5, 5, 14, 12, 21.5, 19) + rr(11.2, 2.5, 1.6, 4, 0.8) + rr(11.2, 10, 1.6, 4, 0.8) + rr(11.2, 17.5, 1.6, 4, 0.8)),
  mirrorV: P_(pg(5, 2.5, 12, 10, 19, 2.5), SOFT) + P_(pg(5, 21.5, 12, 14, 19, 21.5) + rr(2.5, 11.2, 4, 1.6, 0.8) + rr(10, 11.2, 4, 1.6, 0.8) + rr(17.5, 11.2, 4, 1.6, 0.8)),
  // layer menu: rename (a text box and the cursor), cut, copy, paste, merge down
  rename: P_(rr(2, 6.5, 20, 11, 2.2) + rr(3.8, 8.3, 16.4, 7.4, 1.2), SOFT + EO) + P_(rr(11.2, 3, 1.6, 18, 0.8) + rr(8.8, 3, 6.4, 1.7, 0.85) + rr(8.8, 19.3, 6.4, 1.7, 0.85)),
  cut: P_(pg(9.3, 14.2, 17.4, 2.4, 19.2, 3.6, 11.2, 15.4), SOFT) + P_(pg(14.7, 14.2, 6.6, 2.4, 4.8, 3.6, 12.8, 15.4) + ci(7, 18, 3.4) + ci(7, 18, 1.7) + ci(17, 18, 3.4) + ci(17, 18, 1.7), EO),
  copy: P_(rr(2.5, 2.5, 12, 14, 2), SOFT) + P_(rr(8.5, 7.5, 13, 14, 2) + rr(11.5, 11, 7, 1.6, 0.8) + rr(11.5, 14.2, 7, 1.6, 0.8) + rr(11.5, 17.4, 4.5, 1.6, 0.8), EO),
  paste: P_(rr(3.5, 4, 17, 18, 2.2), SOFT) + P_(rr(8, 2, 8, 4.6, 1.6) + rr(7, 9, 10, 10.5, 1.2) + rr(9.2, 11.6, 5.6, 1.5, 0.75) + rr(9.2, 14.6, 5.6, 1.5, 0.75), EO),
  merge: P_(rr(3.5, 2.5, 17, 4.5, 1.6), SOFT) + P_(pg(10.6, 8.5, 13.4, 8.5, 13.4, 11.2, 16.6, 11.2, 12, 15.6, 7.4, 11.2, 10.6, 11.2) + rr(3.5, 17, 17, 4.5, 1.6)),
  check: P_('M9.5 16.2 4.8 11.5l-1.9 1.9 6.6 6.6L21.1 8.4l-1.9-1.9Z'),
  pin: P_('M14.6 2.6 21.4 9.4l-1.8 1.8-1.2-.4-3.6 3.6.6 4.2-1.8 1.8-3.4-3.4L4.6 21.6 3 22l.4-1.6 4.6-5.6-3.4-3.4 1.8-1.8 4.2.6 3.6-3.6-.4-1.2Z'),
  pause: P_('M6 4h4v16H6ZM14 4h4v16h-4Z'),
  timer: P_('M9 1.5h6v2.2H9ZM12 5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 2.4a6.1 6.1 0 1 1 0 12.2 6.1 6.1 0 0 1 0-12.2Zm-1.1 1.8h2.2v4.4l-1.1 1.1-1.1-1.1Z', EO),
  // ---- decal projections
  projPlanar: P_(pg(2, 8.5, 13, 4.5, 13, 19.5, 2, 15.5), SOFT) + P_(rr(14.5, 3, 4.2, 18, 1.4) + rr(20, 5, 2, 14, 1)),
  projWrap: P_(rr(5, 2.5, 14, 19, 7), SOFT) + P_('M5 8.8c4.6 2.7 9.4 2.7 14 0v6.4c-4.6 2.7-9.4 2.7-14 0Z'),
  proj2D: P_(rr(2.5, 2.5, 19, 19, 2.2), SOFT) + P_(rotRect(12, 12, 18, -4.5, -4.5, 9, 9)),
  // ---- polygon fill modes
  pTri: P_(pg(12, 3, 21.5, 20, 2.5, 20)),
  pPoly: P_(hex(12, 12, 9.5), SOFT) + P_(pg(12, 3.5, 20.1, 9.4, 17, 18.9, 7, 18.9, 3.9, 9.4)),
  pLoop: P_(rr(2.5, 2.5, 19, 19, 2), SOFT) + P_(rr(2.5, 9.2, 19, 5.6, 1.2)),
  pFace: P_(pg(12, 2.5, 21, 7.2, 12, 12, 3, 7.2) + pg(3, 8.6, 11.3, 13.1, 11.3, 21.7, 3, 17.2), SOFT) + P_(pg(21, 8.6, 21, 17.2, 12.7, 21.7, 12.7, 13.1)),
  pIsland: P_(rr(2.5, 2.5, 19, 19, 2.2), SOFT) + P_('M7 6.5c3-1.8 7.6-1.2 9.6 1.3 2.3 2.8 1.6 6.4-.7 8.6-2.7 2.6-7.5 2.6-9.6-.4C4.4 13.2 4.6 8 7 6.5Z'),
  pPiece: P_(pg(12, 2.5, 21, 7.2, 12, 12, 3, 7.2), SOFT) + P_(pg(3, 8.6, 11.3, 13.1, 11.3, 21.7, 3, 17.2) + pg(21, 8.6, 21, 17.2, 12.7, 21.7, 12.7, 13.1)),
  pPart: P_(rr(2.5, 2.5, 9, 9, 1.8) + rr(12.5, 12.5, 9, 9, 1.8), SOFT) + P_(rr(12.5, 2.5, 9, 9, 1.8) + rr(2.5, 12.5, 9, 9, 1.8)),
  // ---- selection shapes
  sClick: P_('M5 2.5 19 13.2l-6.3.9 3.6 6.6-2.4 1.3-3.6-6.6L5.6 19.8Z'),
  sRect: dashedSquare(3, 3, 18, 3.2, 1.6, 1.7) + P_(rr(7, 7, 10, 10, 1.4), SOFT),
  sLasso: P_('M12 3c5.2 0 9.5 2.9 9.5 6.6S17.2 16.2 12 16.2c-1.3 0-2.6-.2-3.7-.5l1-1.8c.9.2 1.8.3 2.7.3 4.2 0 7.3-2.2 7.3-4.6S16.2 5 12 5 4.7 7.2 4.7 9.6c0 1.1.6 2.1 1.7 2.9l-1.2 1.6C3.5 12.9 2.5 11.3 2.5 9.6 2.5 5.9 6.8 3 12 3Z') + P_(ci(7.2, 17.6, 2.6), SOFT) + P_('M6.4 19.8c-.5 1-1.4 1.7-2.7 1.9l-.3-1.6c.6-.1 1-.4 1.3-.9Z'),
  // ---- tiling and alignment
  tileOnce: P_(rr(2.5, 2.5, 19, 19, 2.2), SOFT) + P_(rr(7, 7, 10, 10, 1.6)),
  tileRepeat: P_(rr(2.5, 2.5, 8.5, 8.5, 1.6) + rr(13, 2.5, 8.5, 8.5, 1.6) + rr(2.5, 13, 8.5, 8.5, 1.6) + rr(13, 13, 8.5, 8.5, 1.6)),
  tileMirror: P_(pg(2.5, 3, 10.5, 3, 2.5, 11) + pg(21.5, 3, 13.5, 3, 21.5, 11) + pg(2.5, 21, 10.5, 21, 2.5, 13) + pg(21.5, 21, 13.5, 21, 21.5, 13)) + P_(rr(2.5, 2.5, 19, 19, 2.2), SOFT),
  alignL: P_(rr(3, 4, 18, 2.2, 1.1) + rr(3, 10.9, 12, 2.2, 1.1) + rr(3, 17.8, 15, 2.2, 1.1)),
  alignC: P_(rr(3, 4, 18, 2.2, 1.1) + rr(6, 10.9, 12, 2.2, 1.1) + rr(4.5, 17.8, 15, 2.2, 1.1)),
  alignR: P_(rr(3, 4, 18, 2.2, 1.1) + rr(9, 10.9, 12, 2.2, 1.1) + rr(6, 17.8, 15, 2.2, 1.1)),
  // ---- small choices in Properties
  toneOrig: P_(ci(9, 9.5, 5.6) + ci(15, 9.5, 5.6), SOFT) + P_(ci(12, 15, 5.6)),
  toneGray: P_(ci(12, 12, 9.5), SOFT) + P_('M12 2.5a9.5 9.5 0 0 0 0 19Z'),
  toneTint: P_(ci(12, 12, 9.5), SOFT) + P_(drop(12, 14.6, 4.6)),
  maskWhite: P_(rr(3, 3, 18, 18, 2.4)),
  maskBlack: P_(rr(3, 3, 18, 18, 2.4) + rr(5.2, 5.2, 13.6, 13.6, 1.2), EO),
  srcValue: P_(rr(2.5, 10.8, 19, 2.4, 1.2), SOFT) + P_(ci(14.5, 12, 3.6)),
  srcImage: P_(rr(2.5, 3.5, 19, 17, 2.2), SOFT) + P_(pg(4.5, 18.5, 10, 10.5, 13.4, 15, 15.6, 12.4, 19.5, 18.5) + ci(16.4, 7.8, 1.9)),
  raised: P_(rr(2, 18.5, 20, 3, 1), SOFT) + P_('M5 18.5c0-5.6 3.1-9.5 7-9.5s7 3.9 7 9.5Z'),
  sunk: P_('M2 9.5h3c0 5.6 3.1 9.5 7 9.5s7-3.9 7-9.5h3v3h-.2c-.8 6-4.7 9.5-9.8 9.5S3 19 2.2 12.5H2Z', SOFT) + P_('M6.6 9.5h10.8c-.5 4.4-2.7 7-5.4 7s-4.9-2.6-5.4-7Z'),
  bgSolid: P_(rr(2.5, 3.5, 19, 17, 2.2)),
  // ---- SVG editor (dual tone: the soft part is the "before" or the frame, the solid part what the tool makes)
  svSelect: P_('M5 2.6l13.4 10.2-6 .9 3.4 6.6-2.6 1.3-3.4-6.6-4.8 4.1Z'),
  svNode: P_('M3.6 19.6C5 10 9.2 6 12 6s7 4 8.4 13.6l-1.9.3C17.3 11.6 14.1 8 12 8s-5.3 3.6-6.5 11.9Z', SOFT) + P_(rr(1.8, 17.2, 5, 5, 1) + rr(17.2, 17.2, 5, 5, 1)) + P_(pg(12, 2.6, 15, 5.6, 12, 8.6, 9, 5.6)),
  svRect: P_(rr(3, 5, 18, 14, 2) + rr(5.4, 7.4, 13.2, 9.2, 0.8), EO) + P_(rr(5.4, 7.4, 13.2, 9.2, 0.8), SOFT),
  svEllipse: P_(el(12, 12, 9.5, 7.5) + el(12, 12, 7.2, 5.2), EO) + P_(el(12, 12, 7.2, 5.2), SOFT),
  svStar: P_(pg(12, 2, 14.9, 8.4, 21.8, 9.1, 16.6, 13.7, 18.1, 20.6, 12, 17, 5.9, 20.6, 7.4, 13.7, 2.2, 9.1, 9.1, 8.4)) ,
  svSpiral: P_('M12 11a1 1 0 1 1-1 1h-2a3 3 0 1 0 3-3 5 5 0 1 1-5 5H5a7 7 0 1 0 7-7 9 9 0 0 1 9 9h2A11 11 0 0 0 12 5v2a5 5 0 0 1 0 10v-2a3 3 0 0 0 0-6Z', SOFT) + P_(ci(12, 12, 2)),
  svPencil: P_('M16.2 2.8l5 5L9.4 19.6l-5 .1.1-5Z') + P_('M4.5 14.7l4.8 4.9L2.5 21.5Z', SOFT) + P_('M14.6 4.4l5 5-1.4 1.4-5-5Z', SOFT),
  svCalli: P_('M3 19.5C6.5 18.6 7 13 11 11.2s5.4-5 9.6-7.7l.9 1.4c-3.8 2.6-5.1 6-9.3 8.2C8.9 14.9 8.2 20.4 3.4 21.4Z') + P_('M2 22.4h20v-1.2H2Z', SOFT),
  svSpray: P_(rr(4, 10, 8, 12, 1.8)) + P_(rr(6, 6.5, 4, 3.5, 0.8)) + P_(ci(15.5, 6, 1.1) + ci(18.6, 9, 1.1) + ci(19.4, 4.2, 1.1) + ci(16.4, 11.5, 1) + ci(21, 12.6, 1) + ci(13.6, 2.6, 0.9), SOFT),
  svBuilder: P_(ci(9, 10, 6.6), SOFT) + P_(ci(15, 10, 6.6), SOFT) + P_('M12 4.1a6.6 6.6 0 0 1 0 11.8 6.6 6.6 0 0 1 0-11.8Z') + P_(pg(14.5, 14.5, 21.5, 19.8, 18.6, 20.3, 20.2, 23, 18.7, 23.6, 17.2, 21, 15.2, 22.7)),
  svUnion: P_(rr(3, 3, 12, 12, 1.5) + rr(9, 9, 12, 12, 1.5)),
  svDiff: P_(rr(9, 9, 12, 12, 1.5), SOFT) + P_('M4.5 3h9A1.5 1.5 0 0 1 15 4.5V9H10.5A1.5 1.5 0 0 0 9 10.5V15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3Z'),
  svInter: P_(rr(3, 3, 12, 12, 1.5) + rr(9, 9, 12, 12, 1.5), SOFT) + P_(rr(9, 9, 6, 6, 0.5)),
  svXor: P_(rr(3, 3, 12, 12, 1.5) + rr(9, 9, 6, 6, 0.3), EO) + P_(rr(9, 9, 12, 12, 1.5) + rr(9, 9, 6, 6, 0.3), EO + SOFT),
  svDivide: P_(rr(3, 3, 12, 12, 1.5), SOFT) + P_(rr(9, 9, 12, 12, 1.5), SOFT) + P_(rr(9.8, 9.8, 4.4, 4.4, 0.4)) + P_('M3 8.2h18v1H3ZM8.2 3h1v18h-1Z', SOFT),
  svCut: P_(rr(3, 6, 18, 12, 1.8), SOFT) + P_('M10.6 2h2.8v20h-2.8Z') + P_(pg(8, 2, 16, 2, 12, 5)),
  svCombine: P_(rr(2.5, 4, 8, 8, 1.5) + rr(13.5, 12, 8, 8, 1.5)) + P_('M9 14.5h4v1H9ZM11 12h1v6h-1Z', SOFT),
  svBreak: P_(rr(2.5, 4, 8, 8, 1.5) + rr(13.5, 12, 8, 8, 1.5), SOFT) + P_('M12.4 4.6l2.2-2.2 1.4 1.4-2.2 2.2ZM8 20l2.2-2.2 1.4 1.4L9.4 21.4ZM13 10l2-2 1.4 1.4-2 2ZM9 14l2-2 1.4 1.4-2 2Z'),
  svOutline: P_('M3.5 18.5C7 6 17 6 20.5 18.5l-2.6.8C15.2 9.6 8.8 9.6 6.1 19.3Z') + P_('M7.5 18.4C9.7 11.6 14.3 11.6 16.5 18.4l-1.4.4C13.4 13.6 10.6 13.6 8.9 18.8Z', SOFT),
  svOutset: P_(rr(2.5, 2.5, 19, 19, 5), SOFT) + P_(rr(7, 7, 10, 10, 1.4)),
  svInset: P_(rr(2.5, 2.5, 19, 19, 1.8) + rr(5.5, 5.5, 13, 13, 4), EO) + P_(rr(7.5, 7.5, 9, 9, 2.6), SOFT),
  svSimplify: P_('M2 17c3-9 6 3 9-4s5 4 8-5l2 .6c-3.4 9.6-6 0-9 5.6S5.4 6.6 4 17.6Z', SOFT) + P_('M2 19.2C7 6.8 15.6 6.8 21.6 13.8l-1.6 1.3C14.6 9 8.2 9 3.9 19.9Z'),
  svRoughen: P_('M2 13l2-3 2 4 2-5 2 6 2-6 2 5 2-4 2 3 2-2 2 2v2l-2-2-2 2-2-3-2 4-2-5-2 6-2-6-2 5-2-4-2 3Z'),
  svReverse: P_('M4 9.5h12.4l-3-3 1.4-1.4 5.4 5.4-5.4 5.4-1.4-1.4 3-3H4Z') + P_('M20 16.5H7.6l3 3-1.4 1.4-5.4-5.4 5.4-5.4 1.4 1.4-3 3H20Z', SOFT),
  svToPath: P_(rr(3, 3, 11, 11, 1.4), SOFT) + P_('M11 21c2-6 6-10 10-11l.4 1.9c-3.4.9-6.8 4.4-8.5 9.7Z') + P_(rr(9.5, 19.5, 3.6, 3.6, 0.6) + rr(19.6, 8.6, 3.6, 3.6, 0.6)),
  svRotL: P_('M12 4a8 8 0 1 1-8 8h2.4A5.6 5.6 0 1 0 12 6.4V9L7.6 5.2 12 1.4Z'),
  svRotR: P_('M12 4a8 8 0 1 0 8 8h-2.4A5.6 5.6 0 1 1 12 6.4V9l4.4-3.8L12 1.4Z'),
  svTop: P_(rr(4, 2.5, 16, 2.4, 1.2)) + P_('M12 6.5l5.5 5.5h-3.8v9.5h-3.4V12H6.5Z', SOFT),
  svUp: P_('M12 4l7 7h-4.6v9.5H9.6V11H5Z'),
  svDown: P_('M12 20l7-7h-4.6V3.5H9.6V13H5Z'),
  svBottom: P_(rr(4, 19.1, 16, 2.4, 1.2)) + P_('M12 17.5l5.5-5.5h-3.8V2.5h-3.4V12H6.5Z', SOFT),
  svGroup: P_(rr(2.5, 2.5, 19, 19, 2.4) + rr(4.5, 4.5, 15, 15, 1.4), EO + SOFT) + P_(rr(6.5, 6.5, 6, 6, 1) + ci(14.5, 14.5, 3.4)),
  svUngroup: P_(rr(3, 3, 8, 8, 1.2) + ci(16.5, 16.5, 4.5)) + P_('M13.6 4.4l6 6-1.4 1.4-6-6ZM4.4 13.6l6 6-1.4 1.4-6-6Z', SOFT),
  svFit: P_('M3 3h6v2.4H5.4V9H3ZM21 3h-6v2.4h3.6V9H21ZM3 21h6v-2.4H5.4V15H3ZM21 21h-6v-2.4h3.6V15H21Z') + P_(rr(7.5, 7.5, 9, 9, 1.4), SOFT),
  svZoomOut: P_(ci(10, 10, 7.5) + ci(10, 10, 5.4), EO) + P_('M15.3 16.7l1.4-1.4 5.6 5.6-1.4 1.4Z') + P_(rr(6.4, 9, 7.2, 2, 1), SOFT),
  svZoomIn: P_(ci(10, 10, 7.5) + ci(10, 10, 5.4), EO) + P_('M15.3 16.7l1.4-1.4 5.6 5.6-1.4 1.4Z') + P_(rr(6.4, 9, 7.2, 2, 1) + rr(9, 6.4, 2, 7.2, 1), SOFT),
  svWrap: P_(rr(7, 7, 10, 10, 1.4)) + P_(rr(1, 7, 4.5, 10, 1) + rr(18.5, 7, 4.5, 10, 1) + rr(7, 1, 10, 4.5, 1) + rr(7, 18.5, 10, 4.5, 1), SOFT),
  svAlignL: P_(rr(2.5, 2, 2.2, 20, 1.1)) + P_(rr(6.5, 5, 13, 5, 1.2) + rr(6.5, 13, 8, 5, 1.2), SOFT),
  svAlignCH: P_(rr(10.9, 2, 2.2, 20, 1.1)) + P_(rr(4, 5, 16, 5, 1.2) + rr(7, 13, 10, 5, 1.2), SOFT),
  svAlignR: P_(rr(19.3, 2, 2.2, 20, 1.1)) + P_(rr(4.5, 5, 13, 5, 1.2) + rr(9.5, 13, 8, 5, 1.2), SOFT),
  svAlignT: P_(rr(2, 2.5, 20, 2.2, 1.1)) + P_(rr(5, 6.5, 5, 13, 1.2) + rr(13, 6.5, 5, 8, 1.2), SOFT),
  svAlignCV: P_(rr(2, 10.9, 20, 2.2, 1.1)) + P_(rr(5, 4, 5, 16, 1.2) + rr(13, 7, 5, 10, 1.2), SOFT),
  svAlignB: P_(rr(2, 19.3, 20, 2.2, 1.1)) + P_(rr(5, 4.5, 5, 13, 1.2) + rr(13, 9.5, 5, 8, 1.2), SOFT),
  svDistH: P_(rr(2, 6, 4, 12, 1) + rr(10, 4, 4, 16, 1) + rr(18, 7, 4, 10, 1), SOFT) + P_(rr(3.3, 2, 1.4, 20, 0.7) + rr(11.3, 2, 1.4, 20, 0.7) + rr(19.3, 2, 1.4, 20, 0.7)),
  svDistV: P_(rr(6, 2, 12, 4, 1) + rr(4, 10, 16, 4, 1) + rr(7, 18, 10, 4, 1), SOFT) + P_(rr(2, 3.3, 20, 1.4, 0.7) + rr(2, 11.3, 20, 1.4, 0.7) + rr(2, 19.3, 20, 1.4, 0.7)),
  svGapH: P_(rr(2, 5, 5, 14, 1.2) + rr(17, 5, 5, 14, 1.2), SOFT) + P_('M8.5 11h7v2h-7ZM8.5 7.5h1.4v9H8.5ZM14.1 7.5h1.4v9h-1.4Z'),
  svGapV: P_(rr(5, 2, 14, 5, 1.2) + rr(5, 17, 14, 5, 1.2), SOFT) + P_('M11 8.5h2v7h-2ZM7.5 8.5h9v1.4h-9ZM7.5 14.1h9v1.4h-9Z'),
  svSameW: P_(rr(3, 4, 18, 6, 1.2) + rr(3, 14, 18, 6, 1.2), SOFT) + P_('M3 11.2h18v1.6H3Z'),
  svSameH: P_(rr(4, 3, 6, 18, 1.2) + rr(14, 3, 6, 18, 1.2), SOFT) + P_('M11.2 3h1.6v18h-1.6Z'),
  svSwap: P_('M7 4l-4 4 4 4V9h10V7H7Z') + P_('M17 12l4 4-4 4v-3H7v-2h10Z', SOFT),
  svStack: P_(rr(4, 3, 16, 5, 1.2)) + P_(rr(4, 10, 16, 5, 1.2) + rr(4, 17, 16, 4, 1.2), SOFT),
  svSpread: P_(ci(6, 7, 2.6) + ci(17, 6, 2.2) + ci(10, 16, 2.8) + ci(18.5, 17, 2), SOFT) + P_(ci(12, 11, 2)),
  svRadial: P_(ci(12, 12, 2)) + P_(ci(12, 4.5, 2.2) + ci(18.5, 8.3, 2.2) + ci(18.5, 15.7, 2.2) + ci(12, 19.5, 2.2) + ci(5.5, 15.7, 2.2) + ci(5.5, 8.3, 2.2), SOFT),
  svGridRep: P_(rr(3, 3, 5, 5, 1)) + P_(rr(9.5, 3, 5, 5, 1) + rr(16, 3, 5, 5, 1) + rr(3, 9.5, 5, 5, 1) + rr(9.5, 9.5, 5, 5, 1) + rr(16, 9.5, 5, 5, 1) + rr(3, 16, 5, 5, 1) + rr(9.5, 16, 5, 5, 1) + rr(16, 16, 5, 5, 1), SOFT),
  svJitter: P_(rotRect(7, 7, 18, -3, -3, 6, 6) + rotRect(17, 8, -25, -2.5, -2.5, 5, 5) + rotRect(8, 17, -12, -2.6, -2.6, 5.2, 5.2), SOFT) + P_(rotRect(16.5, 16.5, 30, -3, -3, 6, 6)),
  svCode: P_('M8.6 5.4L2 12l6.6 6.6 1.6-1.6-5-5 5-5ZM15.4 5.4L22 12l-6.6 6.6-1.6-1.6 5-5-5-5Z') + P_('M13.2 3.6l1.8.5-4.2 16.3-1.8-.5Z', SOFT),
  svPage: P_(rr(3, 3, 18, 18, 1.6) + rr(5, 5, 14, 14, 0.8), EO) + P_(rr(5, 5, 14, 14, 0.8), SOFT),
  svCorner: P_('M3 21V11A8 8 0 0 1 11 3h10v3H11a5 5 0 0 0-5 5v10Z') + P_(ci(9.2, 9.2, 2), SOFT),
  svShape: P_(rr(2.5, 9, 11, 11, 1.4), SOFT) + P_(ci(15, 9, 6.5)),
  svImage: P_(rr(2.5, 3.5, 19, 17, 2.2), SOFT) + P_(pg(4.5, 18.5, 10, 10.5, 13.4, 15, 15.6, 12.4, 19.5, 18.5) + ci(16.4, 7.8, 1.9)),
  caret: P_('M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z'),
  chevrons: P_('M3.3 5.2 5.2 3.3 13.9 12l-8.7 8.7-1.9-1.9L10.1 12Z') + P_('M10.3 5.2 12.2 3.3 20.9 12l-8.7 8.7-1.9-1.9L17.1 12Z', SOFT),
  more: P_(ci(5, 12, 2.1) + ci(12, 12, 2.1) + ci(19, 12, 2.1)),
  workspace: P_(rr(2.5, 3.5, 4.5, 17, 1.2) + rr(17, 3.5, 4.5, 17, 1.2)) + P_(rr(8.5, 3.5, 7, 17, 1.2), SOFT),
  layers: P_('M12 11.2l9.4 4.7L12 20.6 2.6 15.9Z', SOFT) + P_('M12 3.2l9.4 4.7L12 12.6 2.6 7.9Z'),
  sliders: P_(rr(3, 5.6, 18, 2, 1) + rr(3, 11, 18, 2, 1) + rr(3, 16.4, 18, 2, 1), SOFT) + P_(ci(8, 6.6, 2.7) + ci(15.6, 12, 2.7) + ci(10, 17.4, 2.7)),
};
setIcons((name) => (P as Record<string, string>)[name]);
export function icon(name: string, size = 16) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">${P[name] || ''}</svg>`;
}
