// RGB → CMYK the way a print workflow does it (Acrobat's Output Preview, Illustrator's CMYK readout): through an ICC
// output profile, not the naive 1 − RGB formula. The profile is Coated FOGRA39 (ISO 12647-2 offset on coated paper,
// the European default; "free of known copyright restrictions"), sampled from sRGB with Little CMS at relative
// colorimetric intent with black point compensation (Adobe's default) into a 33 × 33 × 33 grid of CMYK values.
// Between grid points the values are blended tetrahedrally, as color engines do: against Little CMS itself the
// difference averages 0.13 % ink and stays under about 1 % in the worst corners of the gamut.

export interface Cmyk { c: number; m: number; y: number; k: number }
export interface CmykProfile { id: string; name: string; /** Total ink limit of the press condition, percent. */ tac: number; n: number; lut: Uint8Array }

export const FOGRA39 = { id: 'fogra39', name: 'Coated FOGRA39 (ISO 12647-2:2004)', tac: 330 };

/** CMYK (each 0–100) of an sRGB color through a sampled profile grid, tetrahedral interpolation. */
export function rgbToCmykLut(lut: Uint8Array, n: number, r: number, g: number, b: number): Cmyk {
  const s = (n - 1) / 255;
  const x = Math.min(n - 1, Math.max(0, r * s)), y = Math.min(n - 1, Math.max(0, g * s)), z = Math.min(n - 1, Math.max(0, b * s));
  const i = Math.min(n - 2, Math.floor(x)), j = Math.min(n - 2, Math.floor(y)), k = Math.min(n - 2, Math.floor(z));
  const fr = x - i, fg = y - j, fb = z - k;
  const at = (a: number, bb: number, c: number, ch: number) => lut[(((i + a) * n + (j + bb)) * n + (k + c)) * 4 + ch];
  const out = [0, 0, 0, 0];
  for (let ch = 0; ch < 4; ch++) {
    const c000 = at(0, 0, 0, ch), c111 = at(1, 1, 1, ch);
    let v: number;
    if (fr >= fg && fg >= fb) v = c000 + fr * (at(1, 0, 0, ch) - c000) + fg * (at(1, 1, 0, ch) - at(1, 0, 0, ch)) + fb * (c111 - at(1, 1, 0, ch));
    else if (fr >= fb && fb >= fg) v = c000 + fr * (at(1, 0, 0, ch) - c000) + fb * (at(1, 0, 1, ch) - at(1, 0, 0, ch)) + fg * (c111 - at(1, 0, 1, ch));
    else if (fb >= fr && fr >= fg) v = c000 + fb * (at(0, 0, 1, ch) - c000) + fr * (at(1, 0, 1, ch) - at(0, 0, 1, ch)) + fg * (c111 - at(1, 0, 1, ch));
    else if (fg >= fr && fr >= fb) v = c000 + fg * (at(0, 1, 0, ch) - c000) + fr * (at(1, 1, 0, ch) - at(0, 1, 0, ch)) + fb * (c111 - at(1, 1, 0, ch));
    else if (fg >= fb && fb >= fr) v = c000 + fg * (at(0, 1, 0, ch) - c000) + fb * (at(0, 1, 1, ch) - at(0, 1, 0, ch)) + fr * (c111 - at(0, 1, 1, ch));
    else v = c000 + fb * (at(0, 0, 1, ch) - c000) + fg * (at(0, 1, 1, ch) - at(0, 0, 1, ch)) + fr * (c111 - at(0, 1, 1, ch));
    out[ch] = (v / 255) * 100;
  }
  return { c: out[0], m: out[1], y: out[2], k: out[3] };
}

/** The textbook device formula (no profile): only for comparison; real presses never print this. */
export function rgbToCmykNaive(r: number, g: number, b: number): Cmyk {
  const k = 1 - Math.max(r, g, b) / 255;
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  const f = (v: number) => ((1 - v / 255 - k) / (1 - k)) * 100;
  return { c: f(r), m: f(g), y: f(b), k: k * 100 };
}

let loaded: Promise<CmykProfile> | null = null;
/** The FOGRA39 grid, loaded once on first use (kept out of the startup bundle). */
export function loadFogra39(): Promise<CmykProfile> {
  loaded ??= import('./fogra39-lut').then((m) => {
    const bin = atob(m.FOGRA39_LUT_33), lut = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) lut[i] = bin.charCodeAt(i);
    return { ...FOGRA39, n: 33, lut };
  });
  return loaded;
}

/** Hex `#rrggbb` → CMYK through a profile. */
export function hexToCmyk(p: CmykProfile, hex: string): Cmyk {
  const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return rgbToCmykLut(p.lut, p.n, (v >> 16) & 255, (v >> 8) & 255, v & 255);
}
