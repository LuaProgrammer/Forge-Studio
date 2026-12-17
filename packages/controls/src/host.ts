// What the controls take from the app they are in: its icons, and what number boxes can refer to by name
// (`Rect.rotation`). Both are optional: without them the controls use their own icons and plain math.
import { svgIcon } from './dom';

/** The controls' own icons. */
const OWN: Record<string, string> = {
  check: '<path d="M9.5 16.2 4.8 11.5l-1.9 1.9 6.6 6.6L21.1 8.4l-1.9-1.9Z"/>',
  chevronDown: '<g transform="rotate(90 12 12)"><path d="M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z"/></g>',
  eyedropper: '<path d="M17.4 2.7a2.7 2.7 0 0 1 3.9 3.9l-2.3 2.3.9.9-1.8 1.8-6.6-6.6 1.8-1.8.9.9Z"/><path d="M11.3 8l4.7 4.7-8 8c-.7.7-1.6 1-2.5 1H3.3l-.6-.6v-2.2c0-.9.3-1.8 1-2.5Z" opacity=".45"/>',
  undo: '<path d="M8.5 3.3 2.3 9.4l6.2 6.1v-4.1H14a3.8 3.8 0 0 1 0 7.6h-3V21.6h3a6.6 6.6 0 0 0 0-13.2H8.5Z"/>',
  swap: '<path d="M5 4.5h9.5a4.5 4.5 0 0 1 4.5 4.5v5.5h2.5L17.8 19l-3.7-4.5h2.5V9a2.1 2.1 0 0 0-2.1-2.1H5Z"/><path d="M2.5 5.7L7 1.8L7 9.6Z" opacity=".45"/>',
  plus: '<path d="M10.6 3.5h2.8v7.1h7.1v2.8h-7.1v7.1h-2.8v-7.1h-7.1v-2.8h7.1Z"/>',
  minus: '<path d="M4.9 10.6h14.2a1.4 1.4 0 0 1 1.4 1.4v0a1.4 1.4 0 0 1-1.4 1.4h-14.2a1.4 1.4 0 0 1-1.4-1.4v0a1.4 1.4 0 0 1 1.4-1.4Z"/>',
  distH: '<path d="M3.5 6h2a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1ZM11 3h2a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1ZM18.5 7.5h2a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z"/><path d="M7.3 11.2h1.9a0.8 0.8 0 0 1 0.8 0.8v0a0.8 0.8 0 0 1-0.8 0.8h-1.9a0.8 0.8 0 0 1-0.8-0.8v0a0.8 0.8 0 0 1 0.8-0.8ZM14.8 11.2h1.9a0.8 0.8 0 0 1 0.8 0.8v0a0.8 0.8 0 0 1-0.8 0.8h-1.9a0.8 0.8 0 0 1-0.8-0.8v0a0.8 0.8 0 0 1 0.8-0.8Z" opacity=".45"/>',
  desaturate: '<path d="M12 2.5C8 7.5 5 11 5 14.5a7 7 0 0 0 14 0C19 11 16 7.5 12 2.5Z" opacity=".45"/><path d="M12 2.5C8 7.5 5 11 5 14.5a7 7 0 0 0 7 7Z"/>',
  invertColors: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0Z" opacity=".45"/><path d="M12 3a9 9 0 0 1 0 18Z"/>',
  simplify: '<path d="M3 16 6 9l3 7 3-8 3 8 3-7 3 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity=".45"/><path d="M3 15c4.5-9 13.5-9 18 0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  close: '<g transform="rotate(45 12 12)"><path d="M10.6 2h2.8v8.6h8.6v2.8h-8.6v8.6h-2.8v-8.6h-8.6v-2.8h8.6Z"/></g>',
  popout: '<path d="M4.5 5h9v2.6H5.6v10.8h10.8v-7.9H19V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6.5A1.5 1.5 0 0 1 4.5 5Z" opacity=".45"/><path d="M13 2.5h8.5V11h-2.7V7.1l-6.9 6.9-1.9-1.9 6.9-6.9H13Z"/>',
  bold: '<path d="M6 3h6.5a4 4 0 0 1 0 8H6Zm0 8h7.5a5 5 0 0 1 0 10H6ZM9.6 6.2h2.6a1.4 1.4 0 0 1 0 2.8H9.6Zm0 8h3.4a1.8 1.8 0 0 1 0 3.6H9.6Z" fill-rule="evenodd"/><path d="M9.6 6.2h2.6a1.4 1.4 0 0 1 0 2.8H9.6Zm0 8h3.4a1.8 1.8 0 0 1 0 3.6H9.6Z" opacity=".45"/>',
  italic: '<path d="M11.2 5.6L14.8 5.6L12.8 18.4L9.2 18.4Z"/><path d="M10.3 3h7.4a1.3 1.3 0 0 1 1.3 1.3v0a1.3 1.3 0 0 1-1.3 1.3h-7.4a1.3 1.3 0 0 1-1.3-1.3v0a1.3 1.3 0 0 1 1.3-1.3ZM6.3 18.4h7.4a1.3 1.3 0 0 1 1.3 1.3v0a1.3 1.3 0 0 1-1.3 1.3h-7.4a1.3 1.3 0 0 1-1.3-1.3v0a1.3 1.3 0 0 1 1.3-1.3Z" opacity=".45"/>',
  underline: '<path d="M5.6 3.2L5.6 11.5L8.4 11.5L8.4 3.2ZM5.6 3.2a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM5.6 11.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM5.62 11.75L5.9 13.29L8.66 12.79L8.38 11.25ZM6.1 13.79L6.86 14.99L9.22 13.49L8.46 12.29ZM7.19 15.35L8.31 16.2L10.01 13.98L8.89 13.12ZM8.67 16.4L10.03 16.91L11.01 14.29L9.65 13.78ZM10.36 16.99L11.84 17.17L12.16 14.38L10.68 14.21ZM12.16 17.17L13.64 16.99L13.32 14.21L11.84 14.38ZM13.97 16.91L15.33 16.4L14.35 13.78L12.99 14.29ZM15.69 16.2L16.81 15.35L15.11 13.12L13.99 13.98ZM17.14 14.99L17.9 13.79L15.54 12.29L14.78 13.49ZM18.1 13.29L18.38 11.75L15.62 11.25L15.34 12.79ZM5.6 11.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM5.88 13.04a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM6.64 14.24a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM7.76 15.09a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM9.12 15.6a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM10.6 15.77a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM12.08 15.6a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM13.44 15.09a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM14.56 14.24a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM15.32 13.04a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM15.6 11.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM18.4 11.5L18.4 3.2L15.6 3.2L15.6 11.5ZM15.6 11.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM15.6 3.2a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z"/><path d="M5.2 19.4h13.6a1.2 1.2 0 0 1 1.2 1.2v0a1.2 1.2 0 0 1-1.2 1.2h-13.6a1.2 1.2 0 0 1-1.2-1.2v0a1.2 1.2 0 0 1 1.2-1.2Z" opacity=".45"/>',
  caret: '<path d="M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z"/>',
  eye: '<path d="M12 4.5c-6.2 0-10.5 7.5-10.5 7.5S5.8 19.5 12 19.5 22.5 12 22.5 12 18.2 4.5 12 4.5ZM7.6 12a4.4 4.4 0 1 0 8.8 0a4.4 4.4 0 1 0 -8.8 0Z" fill-rule="evenodd"/><path d="M9.7 12a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0 -4.6 0Z"/>',
  eyeOff: '<path d="M12 4.5c-6.2 0-10.5 7.5-10.5 7.5S5.8 19.5 12 19.5 22.5 12 22.5 12 18.2 4.5 12 4.5ZM7.6 12a4.4 4.4 0 1 0 8.8 0a4.4 4.4 0 1 0 -8.8 0Z" fill-rule="evenodd" opacity=".45"/><path d="M3.4 1.9 22.1 20.6l-1.5 1.5L1.9 3.4Z"/>',
  lock: '<path d="M6.7 10.2h10.6a2.2 2.2 0 0 1 2.2 2.2v6.9a2.2 2.2 0 0 1-2.2 2.2h-10.6a2.2 2.2 0 0 1-2.2-2.2v-6.9a2.2 2.2 0 0 1 2.2-2.2ZM10.3 15.3a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0Z" fill-rule="evenodd"/><path d="M7.3 10.2V7.6a4.7 4.7 0 0 1 9.4 0v2.6h-2.3V7.6a2.4 2.4 0 0 0-4.8 0v2.6Z"/>',
  unlock: '<path d="M6.7 10.2h10.6a2.2 2.2 0 0 1 2.2 2.2v6.9a2.2 2.2 0 0 1-2.2 2.2h-10.6a2.2 2.2 0 0 1-2.2-2.2v-6.9a2.2 2.2 0 0 1 2.2-2.2ZM10.3 15.3a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0Z" fill-rule="evenodd"/><path d="M7.3 10.2V7.1a4.7 4.7 0 0 1 9.2-1.4l-2.2.7a2.4 2.4 0 0 0-4.7.7v3.1Z" opacity=".45"/>',
  transparency: '<path d="M8 12a7 7 0 1 0 14 0a7 7 0 1 0 -14 0Z" opacity=".45"/><path d="M2 12a7 7 0 1 0 14 0a7 7 0 1 0 -14 0Z"/>',
  history: '<path d="M4.2 12.5a8.8 8.8 0 1 0 17.6 0a8.8 8.8 0 1 0 -17.6 0ZM12.1 7.2h1.8v4.8l3.2 2.1-1 1.5-4-2.7Z" fill-rule="evenodd"/><path d="M1.5 4L7.5 10L1.5 10Z"/>',
  search: '<path d="M2.7 10.5a7.8 7.8 0 1 0 15.6 0a7.8 7.8 0 1 0 -15.6 0ZM5.5 10.5a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z" fill-rule="evenodd"/><path d="M15.2 17.2l2-2 4.7 4.7a1.4 1.4 0 0 1-2 2Z"/>',
  cards: '<path d="M4.5 3h5.2a1.5 1.5 0 0 1 1.5 1.5v5.2a1.5 1.5 0 0 1-1.5 1.5h-5.2a1.5 1.5 0 0 1-1.5-1.5v-5.2a1.5 1.5 0 0 1 1.5-1.5Z"/><path d="M14.3 3h5.2a1.5 1.5 0 0 1 1.5 1.5v5.2a1.5 1.5 0 0 1-1.5 1.5h-5.2a1.5 1.5 0 0 1-1.5-1.5v-5.2a1.5 1.5 0 0 1 1.5-1.5Z" opacity=".45"/><path d="M4.5 12.8h5.2a1.5 1.5 0 0 1 1.5 1.5v5.2a1.5 1.5 0 0 1-1.5 1.5h-5.2a1.5 1.5 0 0 1-1.5-1.5v-5.2a1.5 1.5 0 0 1 1.5-1.5Z" opacity=".45"/><path d="M14.3 12.8h5.2a1.5 1.5 0 0 1 1.5 1.5v5.2a1.5 1.5 0 0 1-1.5 1.5h-5.2a1.5 1.5 0 0 1-1.5-1.5v-5.2a1.5 1.5 0 0 1 1.5-1.5Z"/>',
  rows: '<path d="M6 2.5h8.4l5.1 5.1V20a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5ZM8.9 10.5h6.2a0.9 0.9 0 0 1 0.9 0.9v0a0.9 0.9 0 0 1-0.9 0.9h-6.2a0.9 0.9 0 0 1-0.9-0.9v0a0.9 0.9 0 0 1 0.9-0.9ZM8.9 14.6h6.2a0.9 0.9 0 0 1 0.9 0.9v0a0.9 0.9 0 0 1-0.9 0.9h-6.2a0.9 0.9 0 0 1-0.9-0.9v0a0.9 0.9 0 0 1 0.9-0.9ZM8.9 6.4h2.2a0.9 0.9 0 0 1 0.9 0.9v0a0.9 0.9 0 0 1-0.9 0.9h-2.2a0.9 0.9 0 0 1-0.9-0.9v0a0.9 0.9 0 0 1 0.9-0.9Z" fill-rule="evenodd"/>',
  tilesS: '<path d="M4.9 3.5h4.7a1.4 1.4 0 0 1 1.4 1.4v4.7a1.4 1.4 0 0 1-1.4 1.4h-4.7a1.4 1.4 0 0 1-1.4-1.4v-4.7a1.4 1.4 0 0 1 1.4-1.4Z"/><path d="M14.4 3.5h4.7a1.4 1.4 0 0 1 1.4 1.4v4.7a1.4 1.4 0 0 1-1.4 1.4h-4.7a1.4 1.4 0 0 1-1.4-1.4v-4.7a1.4 1.4 0 0 1 1.4-1.4Z"/><path d="M4.9 13h4.7a1.4 1.4 0 0 1 1.4 1.4v4.7a1.4 1.4 0 0 1-1.4 1.4h-4.7a1.4 1.4 0 0 1-1.4-1.4v-4.7a1.4 1.4 0 0 1 1.4-1.4Z"/><path d="M14.4 13h4.7a1.4 1.4 0 0 1 1.4 1.4v4.7a1.4 1.4 0 0 1-1.4 1.4h-4.7a1.4 1.4 0 0 1-1.4-1.4v-4.7a1.4 1.4 0 0 1 1.4-1.4Z"/>',
  tilesL: '<path d="M5.5 3h13a2.5 2.5 0 0 1 2.5 2.5v13a2.5 2.5 0 0 1-2.5 2.5h-13a2.5 2.5 0 0 1-2.5-2.5v-13a2.5 2.5 0 0 1 2.5-2.5Z"/>',
  file: '<path d="M5.5 2.5h8.4l4.6 4.6v14.4h-13ZM7.9 4.9v14.2h8.2V8.2h-3.5V4.9Z" fill-rule="evenodd" opacity=".45"/><path d="M10.9 9.8h2.2v2.6h2.6v2.2h-2.6v2.6h-2.2v-2.6h-2.6v-2.2h2.6Z"/>',
  folder: '<path d="M2.5 6a1.8 1.8 0 0 1 1.8-1.8h5.5l2.1 2.6h7.8a1.8 1.8 0 0 1 1.8 1.8V18a1.8 1.8 0 0 1-1.8 1.8H4.3A1.8 1.8 0 0 1 2.5 18Z"/>',
};
let drawings: (name: string) => string | undefined = () => undefined;
/** The app's icons by name, as the inside of a 24 × 24 SVG. */
export function setIcons(find: (name: string) => string | undefined) { drawings = find; }
export const icon = (name: string, size: number): SVGSVGElement => svgIcon(OWN[name] ?? drawings(name) ?? '', size);

/** Object properties number boxes know by name. */
export interface References {
  /** Which property a box shows, guessed from its label or tip. */
  guess(label: string, title: string): string | null;
  /** The ends a property keeps to (a stroke is never thinner than 0). */
  ends(prop: string): [number | undefined, number | undefined] | undefined;
  /** `name.prop` (name null: the first copied object). `length`: in px, shown in the box's own unit. */
  resolve(name: string | null, prop: string): { value: number; length?: boolean } | null;
  /** Does this pasted text stand for objects copied in the app? */
  isObjectPaste(text: string): boolean;
  /** What pasting them into a box showing `prop` writes. */
  paste(prop: string | null): string | null;
}
const NONE: References = { guess: () => null, ends: () => undefined, resolve: () => null, isObjectPaste: () => false, paste: () => null };
export let refs: References = NONE;
export function setReferences(r: References) { refs = r; }
