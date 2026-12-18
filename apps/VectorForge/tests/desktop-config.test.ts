// The desktop app's promises: one version and one name everywhere, the page's side and the Rust side agree, and its
// shared parts stay free of this app's own things.
import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const brand = JSON.parse(read('brand/brand.json')), tauri = JSON.parse(read('desktop/app/tauri.conf.json'));

it('takes its name, id and version from one place', () => {
  expect(tauri.productName).toBe(brand.name);
  expect(tauri.identifier).toBe(brand.appId);
  expect(tauri.version).toBe('../../package.json');
});
it('every call the page makes is one the desktop side answers', () => {
  const rust = read('../../packages/desktop/shell/src/lib.rs'), page = read('../../packages/desktop/web/index.ts');
  const calls = [...page.matchAll(/call\('([a-z/]+)'/g)].map((m) => m[1]);
  expect(calls.length).toBeGreaterThan(20);
  for (const c of new Set(calls)) expect(rust.includes(`"${c}"`) || (c.startsWith('window/') && rust.includes('starts_with("window/")')), c).toBe(true);
});
it('only answers its own page: a key made at each start, its own host name, no other origin', () => {
  const rust = read('../../packages/desktop/shell/src/lib.rs');
  expect(rust).toMatch(/get\("x-forge-token"\) == sh\.token/);
  expect(rust).toMatch(/get\("host"\) != format!\("127\.0\.0\.1:\{port\}"\)/);
  expect(rust).not.toMatch(/0\.0\.0\.0|execCommand/);
});
it('the shared shell names neither app outside its notes', () => {
  for (const f of readdirSync(new URL('../../../packages/desktop/shell/src', import.meta.url))) {
    const code = read(`../../packages/desktop/shell/src/${f}`).split('#[cfg(test)]')[0].split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    expect(code, f).not.toMatch(/VectorForge|MotionForge|vforge|mfproj/);
  }
});
