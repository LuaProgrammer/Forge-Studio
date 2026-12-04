// MotionForge's icon names → the shared fill-style, two-tone glyphs (ui/glyphs.ts, from VectorForge).
import { ICONS, type IconName } from './glyphs';
import { h } from '../core/util';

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
  warpt: 'envelope',
  folder: 'folder',
  folderOpen: 'folderOpen',
  measure: 'measureLine',
  particles: 'mfParticles',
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
  ruler: 'mfRuler',
} satisfies Record<string, IconName>;

export type MfIcon = keyof typeof GLYPH;

/** The glyph behind one of MotionForge's icon names. */
export const glyphOf = (name: string): IconName | undefined => (GLYPH as Record<string, IconName>)[name] ?? (name in ICONS ? (name as IconName) : undefined);

export function icon(name: string, size = 18, extra = '') {
  const g = glyphOf(name);
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true" ${extra}>${g ? ICONS[g] : ''}</svg>`;
}
export function iconEl(name: string, size = 18) { const s = h('span'); s.innerHTML = icon(name, size); return s.firstChild as SVGSVGElement; }
export const LAYER_ICON = L => L.type === 'shape' ? L.kind : L.type === 'null' ? (L.collapsed ? 'folder' : 'folderOpen') : L.type;
