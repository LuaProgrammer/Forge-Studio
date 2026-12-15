// Units (Inkscape): everything is stored in px (96 per inch); fields, rulers and documents can show other units.
/** Angles shown and typed as 0…360 (Inkscape): anything else wraps around. */
export const deg360 = (v: number) => { const r = ((v % 360) + 360) % 360; return Math.abs(r - 360) < 1e-9 ? 0 : Math.round(r * 1000) / 1000; };

export type Unit = 'px' | 'pt' | 'pc' | 'mm' | 'cm' | 'in';
export const UNITS: Record<Unit, number> = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
export const UNIT_LIST = Object.keys(UNITS) as Unit[];
/** px → unit */
export const toUnit = (px: number, u: Unit) => px / UNITS[u];
/** unit → px */
export const fromUnit = (v: number, u: Unit) => v * UNITS[u];
/** Sensible decimals for a unit (mm: 0.01, in: 0.001…). */
export const unitDigits = (u: Unit) => (u === 'in' ? 3 : u === 'px' || u === 'pt' ? 2 : 2);
