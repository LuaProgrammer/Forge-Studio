// MotionForge's icon names → the shared fill-style, two-tone glyphs (ui/glyphs.ts, from VectorForge).
import { BOX_SHAPES, boxAspect, boxParams } from '@forge/motion/core/geometry/live-shapes';
import { ICONS, type IconName } from './glyphs';
import { h } from '@forge/motion/core/util';

export const GLYPH = {
  node: 'direct',
  'null': 'mfNull',
  burst: 'mfBurst',
  spiral: 'spiral',
  zoomt: 'zoomT',
  pencil: 'pencil',
  line: 'line',
  scissors: 'scissors',
  motion: 'motion',
  builder: 'builder',
  anchort: 'mfAnchor',
  gradt: 'gradientT',
  drop: 'eyedropper',
  select: 'select',
  pen: 'pen',
  rect: 'rect',
  ellipse: 'ellipse',
  polygon: 'polygon',
  star: 'star',
  wave: 'mfWave',
  text: 'text',
  hand: 'hand',
  image: 'image',
  path: 'path',
  eye: 'eye',
  plus: 'plus',
  trash: 'trash',
  dup: 'duplicate',
  x: 'close',
  chev: 'caret',
  play: 'mfPlay',
  pause: 'mfPause',
  prev: 'mfPrev',
  next: 'mfNext',
  first: 'mfFirst',
  last: 'mfLast',
  loop: 'mfLoop',
  diamond: 'mfKey',
  diamondO: 'mfKeyOff',
  autokey: 'mfAutoKey',
  settings: 'settings',
  kprev: 'mfKeyPrev',
  knext: 'mfKeyNext',
  matte: 'clipMask',
  link: 'link',
  fit: 'mfFit',
  zin: 'mfZoomIn',
  zout: 'mfZoomOut',
  anchor: 'mfAnchor',
  sheet: 'tileGrid',
  film: 'mfFilm',
  down: 'download',
  warpt: 'mfPerspective',
  envt: 'envelope',
  folder: 'folder',
  folderOpen: 'folderOpen',
  measure: 'measureLine',
  particles: 'mfParticles',
  model: 'mfModel',
  sound: 'mfSound',
  model3d: 'mfModel',
  fx: 'mfFx',
  repeat: 'mfRepeat',
  wiggle: 'mfWiggle',
  alL: 'alignL',
  alCH: 'alignHC',
  alR: 'alignR',
  alT: 'alignT',
  alCV: 'alignVC',
  alB: 'alignB',
  distH: 'distH',
  distV: 'distV',
  magnet: 'magnet',
  gridI: 'grid',
  onion: 'mfOnion',
  graph: 'mfGraph', mfFitY: 'mfFitY',
  marker: 'mfMarker',
  mblur: 'mfBlur',
  video: 'mfVideo',
  ruler: 'mfRuler',
} satisfies Record<string, IconName>;

export type MfIcon = keyof typeof GLYPH;

/** The glyph behind one of MotionForge's icon names. */
/* Box shapes draw their own icons from their recipes (filled, two tones, like the other glyphs). */
const f2 = (n: number) => Math.round(n * 100) / 100;
function shapeGlyph(kind: string) {
  const shape = BOX_SHAPES[kind], a = Math.max(0.6, Math.min(1.7, boxAspect(kind)));
  const p = boxParams(kind, {}); if ('round' in p) p.round = kind === 'bubble' ? 3 : 0.001;
  const w = a >= 1 ? 20 : 20 * a, hh = a >= 1 ? 20 / a : 20;
  const d = shape.build(w, hh, p);
  const path = (k: number) => d.map((sp) => {
    const X = (x: number) => f2(12 + (x - w / 2) * k), Y = (y: number) => f2(12 + (y - hh / 2) * k);
    let out = `M${X(sp.nodes[0].x)} ${Y(sp.nodes[0].y)}`;
    const n = sp.nodes.length, segs = sp.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) { const u = sp.nodes[i], v = sp.nodes[(i + 1) % n]; out += `C${X(u.ox)} ${Y(u.oy)} ${X(v.ix)} ${Y(v.iy)} ${X(v.x)} ${Y(v.y)}`; }
    return out + 'Z';
  }).join('');
  // Solid shapes get a ring and a soft middle; shapes with holes are drawn as they are.
  return d.length > 1 ? `<path d="${path(1)}"/>` : `<path d="${path(1)}${path(0.56)}" fill-rule="evenodd"/><path d="${path(0.56)}" opacity=".45"/>`;
}
for (const kind of Object.keys(BOX_SHAPES)) (ICONS as Record<string, string>)['sh_' + kind] = shapeGlyph(kind);
/** The icon name of a shape kind. */
export const shapeIcon = (kind: string) => (BOX_SHAPES[kind] ? 'sh_' + kind : kind);

export const glyphOf = (name: string): IconName | undefined => (GLYPH as Record<string, IconName>)[name] ?? (name in ICONS ? (name as IconName) : undefined);

export function icon(name: string, size = 18, extra = '') {
  const g = glyphOf(name);
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true" ${extra}>${g ? ICONS[g] : ''}</svg>`;
}
export function iconEl(name: string, size = 18) { const s = h('span'); s.innerHTML = icon(name, size); return s.firstChild as SVGSVGElement; }
export const LAYER_ICON = L => L.type === 'shape' ? shapeIcon(L.kind) : L.type === 'null' ? (L.collapsed ? 'folder' : 'folderOpen') : L.type;
