// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isSpellBox, textBoxOf } from '../src/ui/spell/textfield';
import { wordAt } from '../src/ui/spell/words';

describe('the word under the pointer', () => {
  it('is found from anywhere inside it', () => {
    for (const pos of [5, 7, 12]) expect(wordAt('Blue elefant!', pos)?.word).toBe('elefant');
  });
  it('keeps apostrophes inside a word but not quotes around it', () => {
    expect(wordAt("don't", 2)?.word).toBe("don't");
    expect(wordAt("'quoted'", 3)?.word).toBe('quoted');
  });
  it('ignores numbers, spaces and codes', () => {
    expect(wordAt('frame 24', 7)).toBeNull();
    expect(wordAt('a  b', 2)).toBeNull();
    expect(wordAt('x2y', 1)).toBeNull();
  });
});

describe('which fields are spell checked', () => {
  const make = (tag: string, attrs: Record<string, string> = {}) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    document.documentElement.setAttribute('spellcheck', 'false');
    document.body.append(el);
    Object.defineProperty(el, 'spellcheck', { value: attrs.spellcheck === 'true' }); // happy-dom has no such property
    return el;
  };
  it('only text fields that opted in', () => {
    const spell = (el: Element) => { const box = textBoxOf(el); return !!box && isSpellBox(box); };
    expect(spell(make('textarea', { spellcheck: 'true' }))).toBe(true);
    expect(spell(make('input', { spellcheck: 'true' }))).toBe(true);
    expect(spell(make('input', { spellcheck: 'false' }))).toBe(false);
    expect(spell(make('input', { type: 'range', spellcheck: 'true' }))).toBe(false);
    expect(spell(make('div', { spellcheck: 'true' }))).toBe(false);
  });
});
