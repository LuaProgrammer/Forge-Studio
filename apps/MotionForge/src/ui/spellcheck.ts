// Spelling for text fields. The red underlines are the system's own (WebView2); the right-click menu's suggestions
// come from the Rust engine with an English (US) Hunspell dictionary, since the app replaces the browser's menu.
import { loadEngine } from '../engine';
import { Speller } from '../engine/pkg/wasm_engine';

export type TextField = HTMLInputElement | HTMLTextAreaElement;
/** Fields that opted in with spellcheck="true" (names and text; not numbers, colors or searches). */
export const isSpellField = (t: EventTarget | null): t is TextField =>
  (t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type === 'text')) && t.spellcheck && !t.readOnly;

const LETTER = /[\p{L}\p{M}'’]/u;
/** The word at a caret position (or ending there). Null on numbers, spaces and mixed letters-and-digits. */
export function wordAt(text: string, pos: number): { start: number; end: number; word: string } | null {
  const part = (c: string | undefined) => !!c && (LETTER.test(c) || /\p{N}/u.test(c));
  let start = pos, end = pos;
  while (start > 0 && part(text[start - 1])) start--;
  while (end < text.length && part(text[end])) end++;
  while (start < end && /['’]/.test(text[start])) start++;
  while (end > start && /['’]/.test(text[end - 1])) end--;
  const word = text.slice(start, end);
  return word && !/\p{N}/u.test(word) ? { start, end, word } : null;
}

let speller: Promise<Speller> | null = null;
export function getSpeller(): Promise<Speller> {
  return (speller ??= (async () => {
    await loadEngine();
    const [aff, dic] = await Promise.all([import('../engine/dict/en_US.aff?raw'), import('../engine/dict/en_US.dic?raw')]);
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
