// Corrections for the text fields' right-click menu: the Rust engine with an English (US) Hunspell dictionary. The
// red underlines are the system's own (WebView2).
import { loadEngine } from '../../engine';
import { Speller } from '../../engine/pkg/wasm_engine';

let speller: Promise<Speller> | null = null;
export function getSpeller(): Promise<Speller> {
  return (speller ??= (async () => {
    await loadEngine();
    const [aff, dic] = await Promise.all([import('../../engine/dict/en_US.aff?raw'), import('../../engine/dict/en_US.dic?raw')]);
    return new Speller(aff.default, dic.default);
  })().catch((e) => { speller = null; throw e; }));
}

/** Corrections for a word, or null when it's spelled right (or the dictionary can't be loaded). */
export async function suggestionsFor(word: string): Promise<string[] | null> {
  try {
    const s = await getSpeller(), w = word.replace(/’/g, "'");
    return s.check(w) ? null : s.suggest(w, 7);
  } catch (e) { console.warn('spell check unavailable', e); return null; }
}
