// RGB → CMYK the way a print workflow does it (Acrobat's Output Preview, Illustrator's CMYK readout): through an ICC
// output profile, not the naive 1 − RGB formula. The profile is Coated FOGRA39 (ISO 12647-2 offset on coated paper,
// the European default; "free of known copyright restrictions"), sampled from sRGB with Little CMS at relative
// colorimetric intent with black point compensation (Adobe's default) into a 33 × 33 × 33 grid of CMYK values.
// Between grid points the values are blended tetrahedrally, as color engines do: against Little CMS itself the
// difference averages 0.13 % ink and stays under about 1 % in the worst corners of the gamut.

export interface Cmyk { c: number; m: number; y: number; k: number }
export interface CmykProfile { id: string; name: string; /** Total ink limit of the press condition, percent. */ tac: number; n: number; lut: Uint8Array }

export const FOGRA39 = { id: 'fogra39', name: 'Coated FOGRA39 (ISO 12647-2:2004)', tac: 330 };

/**
 * Every profile the checker offers: the press condition, its usual total ink limit and what it is for. All but FOGRA39 are
 * 25-step grids in luts/ (scripts/build_cmyk_luts.py), each loaded on first use.
 */
export const CMYK_PROFILES = [
  { id: 'fogra39', name: 'Coated FOGRA39 (ISO 12647-2:2004)', tac: 330, group: 'Europe', note: 'Offset on gloss or matt coated paper: the European default' },
  { id: 'fogra27', name: 'Coated FOGRA27', tac: 330, group: 'Europe', note: 'Older offset standard for coated paper' },
  { id: 'fogra47', name: 'Uncoated FOGRA47', tac: 300, group: 'Europe', note: 'Offset on white uncoated paper: letterheads, books' },
  { id: 'fogra29', name: 'Uncoated FOGRA29', tac: 300, group: 'Europe', note: 'Older offset standard for white uncoated paper' },
  { id: 'fogra30', name: 'Uncoated yellowish FOGRA30', tac: 300, group: 'Europe', note: 'Offset on yellowish uncoated paper' },
  { id: 'fogra45', name: 'Web coated (LWC) FOGRA45', tac: 300, group: 'Europe', note: 'Magazines and catalogs on light coated paper' },
  { id: 'fogra28', name: 'Web coated FOGRA28', tac: 300, group: 'Europe', note: 'Older magazine standard' },
  { id: 'fogra40', name: 'SC paper FOGRA40', tac: 280, group: 'Europe', note: 'Supercalendered paper: thin magazines, flyers' },
  { id: 'gracol', name: 'GRACoL 2006 coated (CGATS TR 006)', tac: 320, group: 'United States', note: 'Sheet-fed offset on premium coated paper: the US commercial default' },
  { id: 'swop3', name: 'SWOP 2006 coated 3 (CGATS TR 003)', tac: 300, group: 'United States', note: 'US magazines on grade 3 paper' },
  { id: 'swop5', name: 'SWOP 2006 coated 5 (CGATS TR 005)', tac: 300, group: 'United States', note: 'US magazines on grade 5 paper' },
  { id: 'ifra26', name: 'Newspaper IFRA26', tac: 240, group: 'Newspaper', note: 'Coldset newsprint (ISO 12647-3)' },
  { id: 'snap', name: 'Newspaper SNAP (CGATS TR 002)', tac: 260, group: 'Newspaper', note: 'US newsprint' },
  { id: 'naive', name: 'Home printer / no profile', tac: 400, group: 'No profile', note: 'Home inkjets (HP DeskJet and the like) take RGB and mix the inks themselves, so these are estimates' },
] as const;
export type CmykProfileId = (typeof CMYK_PROFILES)[number]['id'];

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

const grids = import.meta.glob<{ LUT: string }>('./luts/*.ts');
const kept = new Map<CmykProfileId, Promise<CmykProfile | null>>();
/** Any profile's grid, loaded once (null for `naive`, which has none). */
export function loadCmykProfile(id: CmykProfileId): Promise<CmykProfile | null> {
  if (id === 'fogra39') return loadFogra39();
  const get = grids[`./luts/${id}.ts`], info = CMYK_PROFILES.find((p) => p.id === id);
  if (!get || !info) return Promise.resolve(null);
  let p = kept.get(id);
  if (!p) kept.set(id, (p = get().then((m) => ({ id, name: info.name, tac: info.tac, n: 25, lut: Uint8Array.from(atob(m.LUT), (c) => c.charCodeAt(0)) }))));
  return p;
}

/** Hex `#rrggbb` → CMYK through a profile. */
export function hexToCmyk(p: CmykProfile, hex: string): Cmyk {
  const v = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return rgbToCmykLut(p.lut, p.n, (v >> 16) & 255, (v >> 8) & 255, v & 255);
}
