// VectorForge's solid colors on the suite's color picker: with the page's colors, the document's swatches and the recent ones.
import type { Editor } from '../../../core/editor';
import type { Paint } from '@forge/drawing/model/types';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { ColorPicker, type ColorValue, type Swatch } from '@forge/controls/colorpicker';
import { PREFS } from '../../prefs';
import { DEFAULT_SWATCHES } from '../../swatch-lib';
import '../colorfmt';
import { documentColors } from '../painthost';
import { pickScreenColor } from '../screenpicker';

export type { ColorValue };
export interface SolidPickerOptions {
  get(): ColorValue;
  set(c: ColorValue, final: boolean): void;
  ed?: Editor;
  /** The page's colors / swatches / recent row (default true). */
  swatches?: boolean;
  /** A swatch that is not a plain color (a gradient swatch) was clicked. */
  onPaint?: (p: Paint) => void;
}
/** Pick a color from anywhere on the screen: the shared screen picker (components/screenpicker.ts). */
export { pickScreenColor };

const plain = (cols: string[]): Swatch[] => cols.map((c) => ({ bg: c, title: c.toUpperCase(), color: c }));
export class SolidPicker extends ColorPicker {
  constructor(o: SolidPickerOptions) {
    super({
      get: () => o.get(), set: (c, f) => o.set(c, f), eyedropper: () => pickScreenColor(),
      lists: o.swatches === false ? [] : [
        { value: 'page', label: 'On this page', none: 'No colors yet', items: () => plain(o.ed ? documentColors(o.ed) : []) },
        { value: 'swatches', label: 'Swatches', none: 'No colors yet', items: () => (o.ed?.store.doc.swatches ?? DEFAULT_SWATCHES).filter((s) => s.paint.type !== 'none').map((s) => {
          const p = s.paint;
          return p.type === 'solid' ? { bg: paintPreview(p), title: s.name, color: p.color, alpha: p.alpha } : { bg: paintPreview(p), title: s.name, pick: () => o.onPaint?.(p) };
        }) },
        { value: 'recent', label: 'Recent', none: 'No recent colors yet', items: () => plain(PREFS.recentColors ?? []) },
      ],
    });
  }
}
