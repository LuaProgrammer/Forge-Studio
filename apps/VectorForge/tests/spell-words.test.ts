// What the right-click menu takes for a word.
import { describe, expect, it } from 'vitest';
import { wordAt, wordsIn } from '../src/ui/spell/words';

describe('spell checker words', () => {
  it('keeps inner apostrophes and trims quoting ones', () => {
    expect(wordsIn("the 'player's' score").map((w) => w.word)).toEqual(['the', "player's", 'score']);
  });
  it('leaves anything with a digit alone', () => {
    expect(wordsIn('HUD v2 3D ok').map((w) => w.word)).toEqual(['HUD', 'ok']);
  });
  it('finds the word anywhere along it', () => {
    for (const at of [5, 8, 13]) expect(wordAt('helo animaton', at)?.word).toBe('animaton');
    expect(wordAt('a  b', 2)).toBeNull();
  });
});
