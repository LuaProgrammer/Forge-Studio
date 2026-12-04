// The exe's local server hands out the key to its native API (files, commands). These settings keep that key inside the
// app's own window; see "Desktop security" in README.md.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const config = JSON.parse(readFileSync(new URL('../neutralino.config.json', import.meta.url), 'utf8'));

describe('desktop config', () => {
  it('gives the access token to the app window only', () => {
    expect(config.tokenSecurity).toBe('one-time');
  });
  it('injects the token exactly once', () => {
    expect(config.modes.window.injectClientLibrary).toBe(true);
    expect(config.modes.window.injectGlobals).toBe(false);
  });
});
