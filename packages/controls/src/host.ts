// What the controls take from the app they are in: its icons, and what number boxes can refer to by name
// (`Rect.rotation`). Both are optional: without them the controls use their own three icons and plain math.
import { svgIcon } from './dom';

/** The controls' own icons. */
const OWN: Record<string, string> = {
  check: '<path d="M9.5 16.2 4.8 11.5l-1.9 1.9 6.6 6.6L21.1 8.4l-1.9-1.9Z"/>',
  chevronDown: '<g transform="rotate(90 12 12)"><path d="M8.3 5.2 10.2 3.3 18.9 12l-8.7 8.7-1.9-1.9L15.1 12Z"/></g>',
  eyedropper: '<path d="M17.4 2.7a2.7 2.7 0 0 1 3.9 3.9l-2.3 2.3.9.9-1.8 1.8-6.6-6.6 1.8-1.8.9.9Z"/><path d="M11.3 8l4.7 4.7-8 8c-.7.7-1.6 1-2.5 1H3.3l-.6-.6v-2.2c0-.9.3-1.8 1-2.5Z" opacity=".45"/>',
  undo: '<path d="M8.5 3.3 2.3 9.4l6.2 6.1v-4.1H14a3.8 3.8 0 0 1 0 7.6h-3V21.6h3a6.6 6.6 0 0 0 0-13.2H8.5Z"/>',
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
