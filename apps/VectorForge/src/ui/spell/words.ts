// Words in a piece of text, as the spell checker sees them.
export interface Word { start: number; end: number; word: string }

/** Every word: letters with inner apostrophes. Anything with a digit in it (v2, 3D) is left alone. */
export function wordsIn(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)) {
    let start = m.index, end = start + m[0].length;
    while (start < end && /['’]/.test(text[start])) start++;
    while (end > start && /['’]/.test(text[end - 1])) end--;
    const word = text.slice(start, end);
    if (word && !/\p{N}/u.test(word)) out.push({ start, end, word });
  }
  return out;
}

/** The word at a caret position (or ending there). */
export const wordAt = (text: string, pos: number): Word | null => wordsIn(text).find((w) => pos >= w.start && pos <= w.end) ?? null;
