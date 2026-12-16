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
