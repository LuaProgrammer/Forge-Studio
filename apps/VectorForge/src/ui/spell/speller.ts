// Corrections for the text boxes' right-click menu: the Rust engine with an English (US) Hunspell dictionary
// (LICENSE.txt beside it). The red underlines are the system's own (WebView2).
export interface Speller { check(word: string): boolean; suggest(word: string, max: number): string[] }
interface SpellModule { default: (input?: unknown) => Promise<unknown>; Speller: new (aff: string, dic: string) => Speller }

// Empty when `npm run wasm` has not been run: the menu then has no suggestions.
const engine = import.meta.glob('../../../../../packages/wasm-geometry/pkg/wasm_geometry.js');
let speller: Promise<Speller> | null = null;

export function getSpeller(): Promise<Speller> {
  return (speller ??= (async () => {
    const load = Object.values(engine)[0];
    if (!load) throw new Error('the Rust engine is not built');
    const m = (await load()) as SpellModule;
    await m.default();
    const [aff, dic] = await Promise.all([import('./en_US.aff?raw'), import('./en_US.dic?raw')]);
    return new m.Speller(aff.default, dic.default);
  })().catch((e) => { speller = null; throw e; }));
}

/** Corrections for a word, or null when it's spelled right (or the dictionary can't be loaded). */
export async function suggestionsFor(word: string): Promise<string[] | null> {
  try {
    const s = await getSpeller(), w = word.replace(/’/g, "'");
    return s.check(w) ? null : s.suggest(w, 7);
  } catch (e) { console.warn('spell check unavailable', e); return null; }
}
