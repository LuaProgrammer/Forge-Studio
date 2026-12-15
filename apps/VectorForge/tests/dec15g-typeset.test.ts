// @vitest-environment node
// OpenType shaping with HarfBuzz: features change the glyphs (fractions), variable axes change the width, outlines
// come out as closed paths. Runs where the test fonts are installed (skipped elsewhere).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createNode } from '@forge/drawing/model/factory';
import type { TextNode } from '@forge/drawing/model/types';
import { faceFor, harfbuzzReady, runOutline, shapeRun, typeHooks, casedText, featuresOf, typeCss, typeFromCss } from '@forge/drawing/geometry/typeset';

const INTER = '/usr/share/fonts/opentype/inter/Inter-Regular.otf';
const OPEN = '/usr/share/fonts/truetype/google-fonts/ofl/opensans/OpenSans[wdth,wght].ttf';
const have = existsSync(INTER) && existsSync(OPEN);
const text = (extra: Partial<TextNode>) => Object.assign(createNode({ type: 'text', text: 'x' }), { fontSize: 100, fontWeight: 400, fontStyle: 'normal', letterSpacing: 0, ...extra }) as TextNode;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('type settings', () => {
  it('case, features, CSS round trip', () => {
    const t = text({ text: 'hello world-wide', caps: 'title', kerning: false, ot: { ss01: 1 }, axes: { wght: 650 }, wordSpacing: 4 });
    expect(casedText(t)).toBe('Hello World-Wide');
    expect(featuresOf({ ...t, caps: 'allsmall' })).toMatchObject({ kern: 0, smcp: 1, c2sc: 1, ss01: 1 });
    const back = typeFromCss(Object.fromEntries(typeCss(t).split(';').map((d) => d.split(':'))));
    expect(back).toMatchObject({ ot: { ss01: 1 }, axes: { wght: 650 }, kerning: false, wordSpacing: 4 });
  });
});

describe.skipIf(!have)('HarfBuzz shaping', () => {
  it('shapes features and axes from the font files', async () => {
    typeHooks.load = async (family) => {
      const path = family === 'Inter' ? INTER : family === 'Open Sans' ? OPEN : null;
      if (!path) return null;
      const b = readFileSync(path);
      return { data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), index: 0, style: 'Regular', family };
    };
    expect(await harfbuzzReady()).toBe(true);
    faceFor('Inter', 400, false); faceFor('Open Sans', 400, false);
    for (let i = 0; i < 50 && !(faceFor('Inter', 400, false) && faceFor('Open Sans', 400, false)); i++) await wait(20);
    const font = '400 normal 100px Inter'.replace('400 normal', 'normal 400');
    const plain = shapeRun(text({ fontFamily: 'Inter', ot: { kern: 1 } }), '1/2', font)!;
    const frac = shapeRun(text({ fontFamily: 'Inter', ot: { frac: 1 } }), '1/2', font)!;
    expect(plain.glyphs.map((g) => g.gid)).not.toEqual(frac.glyphs.map((g) => g.gid));
    const narrow = shapeRun(text({ fontFamily: 'Open Sans', axes: { wdth: 75 } }), 'Wide text', 'normal 400 100px Open Sans')!;
    const wide = shapeRun(text({ fontFamily: 'Open Sans', axes: { wdth: 100 } }), 'Wide text', 'normal 400 100px Open Sans')!;
    expect(narrow.width).toBeLessThan(wide.width * 0.95);
    const out = runOutline(frac, 0, 0);
    expect(out.length).toBeGreaterThan(2);
    expect(out.every((sp) => sp.closed)).toBe(true);
  });
});
