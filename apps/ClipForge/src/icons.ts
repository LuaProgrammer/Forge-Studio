// ClipForge's icons, until the user's own set arrives: plain filled shapes on a 24 × 24 grid, one place to swap them.
// The shared controls draw them by name (host.ts `setIcons`); names the controls also know (check, caret, search…)
// fall back to the controls' own.
import { setIcons } from '@forge/controls/host';
import { svgIcon } from '@forge/controls/dom';

const R = (x: number, y: number, w: number, h: number, r = 1.5) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`;
const P = (d: string, o = 1) => `<path d="${d}"${o < 1 ? ` opacity="${o}"` : ''}/>`;
export const ICONS: Record<string, string> = {
  film: R(3, 5, 18, 14, 2.5) + `<g fill="#000" opacity=".35">${R(5, 7, 2, 2, 0.5)}${R(5, 11, 2, 2, 0.5)}${R(5, 15, 2, 2, 0.5)}${R(17, 7, 2, 2, 0.5)}${R(17, 11, 2, 2, 0.5)}${R(17, 15, 2, 2, 0.5)}</g>`,
  bin: P('M3 6.5A1.5 1.5 0 0 1 4.5 5h5l2 2h8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z'),
  play: P('M7 4.5v15l12-7.5z'),
  pause: R(6, 5, 4, 14, 1) + R(14, 5, 4, 14, 1),
  stop: R(6, 6, 12, 12, 1.5),
  record: `<circle cx="12" cy="12" r="7"/>` + P('M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19zm0 2a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z', 0.45),
  mic: R(9, 3, 6, 11, 3) + P('M6 11h1.8a4.2 4.2 0 0 0 8.4 0H18a6 6 0 0 1-5 5.9V20h3v1.5H8V20h3v-3.1A6 6 0 0 1 6 11z', 0.6),
  stepBack: P('M6 5h2.5v14H6zM19 5v14l-9-7z'),
  stepFwd: P('M15.5 5H18v14h-2.5zM5 5v14l9-7z'),
  markIn: P('M6 4h3v16H6zM9 4h6v3H9zM9 17h6v3H9z'),
  markOut: P('M15 4h3v16h-3zM9 4h6v3H9zM9 17h6v3H9z'),
  effects: P('M12 2l2.2 5.8L20 10l-5.8 2.2L12 18l-2.2-5.8L4 10l5.8-2.2z') + P('M18.5 15l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z', 0.6),
  transition: R(3, 6, 9, 12, 1.5) + P('M12 6h7.5A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5H12z', 0.5),
  title: P('M5 5h14v3.5h-2.5V7.5H13V17h2v2H9v-2h2V7.5H7.5v1H5z'),
  // A MotionForge animation: a shape with its path of motion.
  // The vertical copy: a phone standing up.
  phone: `<rect x="7" y="2.5" width="10" height="19" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="10" y="18" width="4" height="1.4" rx=".7"/>`,
  // Audio meters: two level bars with a peak mark.
  meters: `<rect x="5" y="9" width="5" height="11" rx="1"/><rect x="14" y="6" width="5" height="14" rx="1"/><rect x="5" y="5" width="5" height="2" opacity=".6"/><rect x="14" y="2.5" width="5" height="2" opacity=".6"/>`,
  motion: `<path d="M3 19c3-1 5-4 7-8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2" opacity=".6"/>` + `<circle cx="16" cy="7.5" r="4.5"/>`,
  volume: P('M4 9h4l5-4v14l-5-4H4z') + P('M16 8.5a5 5 0 0 1 0 7l-1.4-1.4a3 3 0 0 0 0-4.2zM18.6 6a8.5 8.5 0 0 1 0 12l-1.4-1.4a6.5 6.5 0 0 0 0-9.2z', 0.6),
  mute: P('M4 9h4l5-4v14l-5-4H4z') + P('M15 9.4l1.4-1.4 2.1 2.1 2.1-2.1L22 9.4 19.9 11.5 22 13.6l-1.4 1.4-2.1-2.1-2.1 2.1-1.4-1.4 2.1-2.1z', 0.6),
  sliders: R(4, 5, 16, 2.5, 1.2) + R(4, 11, 16, 2.5, 1.2) + R(4, 17, 16, 2.5, 1.2) + `<circle cx="9" cy="6.25" r="2.6"/><circle cx="15" cy="12.25" r="2.6"/><circle cx="8" cy="18.25" r="2.6"/>`,
  timeline: R(3, 4, 18, 3, 1) + R(3, 9, 11, 4, 1) + R(10, 15, 11, 4, 1) + P('M16 3h2v18h-2z', 0.6),
  sequence: R(3, 6, 18, 12, 2) + P('M10 9.5v5l4.5-2.5z', 0.5),
  vertical: R(7, 2.5, 10, 19, 2),
  horizontal: R(2.5, 7, 19, 10, 2),
  custom: R(4, 4, 16, 16, 2) + P('M8 8h8v2H8zM8 12h5v2H8z', 0.5),
  safe: R(3, 5, 18, 14, 2) + `<path d="M6 8h12v8H6z" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="1.4" stroke-dasharray="2 1.5"/>`,
  split: R(3, 6, 8.5, 12, 1.5) + R(12.5, 6, 8.5, 12, 1.5),
  settings: P('M10.3 2h3.4l.5 2.6 1.9.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.9 2.6.5v3.4l-2.6.5-.8 1.9 1.5 2.2-2.4 2.4-2.2-1.5-1.9.8-.5 2.6h-3.4l-.5-2.6-1.9-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.9L2 13.7v-3.4l2.6-.5.8-1.9-1.5-2.2 2.4-2.4 2.2 1.5 1.9-.8zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z'),
  sparkle: P('M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'),
  trash: P('M8 3h8l1 2h4v2H3V5h4zM5 8h14l-1 13H6z'),
  newDoc: P('M6 2h8l5 5v13.5A1.5 1.5 0 0 1 17.5 22h-11A1.5 1.5 0 0 1 5 20.5v-17A1.5 1.5 0 0 1 6.5 2z') + P('M11 10h2v3h3v2h-3v3h-2v-3H8v-2h3z', 0.4),
  import: P('M11 3h2v9.6l3.3-3.3 1.4 1.4L12 16.4l-5.7-5.7 1.4-1.4 3.3 3.3zM4 18h16v3H4z'),
  layers: P('M12 3l9 5-9 5-9-5z') + P('M3 13l9 5 9-5v2.5l-9 5-9-5z', 0.6),
  workspace: R(3, 4, 18, 16, 2) + P('M13 6h6v12h-6z', 0.5),
};
setIcons((name) => ICONS[name]);
/** An icon as an element. */
export const icon = (name: string, size = 16) => svgIcon(ICONS[name] ?? '', size);
