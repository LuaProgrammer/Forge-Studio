import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { difference, intersection, union, xor, type MultiPolygon } from '../src/engine/boolean';
import { loadEngineFrom } from '../src/engine';
import { Speller } from '../src/engine/pkg/wasm_engine';
import { zipBytes } from '../src/engine/zip';

const read = (p: string) => readFileSync(new URL(`../src/engine/${p}`, import.meta.url));
beforeAll(() => loadEngineFrom(read('pkg/wasm_engine_bg.wasm')));

const square = (x: number, y: number, s: number): MultiPolygon => [[[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]];
const area = (mp: MultiPolygon) => mp.reduce((total, poly) => total + poly.reduce((a, ring, i) => {
  let s = 0;
  for (let k = 0; k + 1 < ring.length; k++) s += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1];
  return a + (i ? -1 : 1) * Math.abs(s / 2);
}, 0), 0);

describe('path booleans', () => {
  const a = square(0, 0, 10), b = square(5, 5, 10);
  it('unites, intersects, subtracts and excludes', () => {
    expect(area(union(a, b))).toBeCloseTo(175);
    expect(area(intersection(a, b))).toBeCloseTo(25);
    expect(area(difference(a, b))).toBeCloseTo(75);
    expect(area(xor(a, b))).toBeCloseTo(150);
  });
  it('keeps holes and closes every ring', () => {
    const ring = difference(square(0, 0, 10), square(2, 2, 4));
    expect(ring).toHaveLength(1);
    expect(ring[0]).toHaveLength(2);
    for (const r of ring[0]) expect(r[0]).toEqual(r[r.length - 1]);
    expect(area(ring)).toBeCloseTo(84);
  });
  it('takes several shapes at once and gives nothing for disjoint intersections', () => {
    expect(area(union(a, b, square(30, 30, 2)))).toBeCloseTo(179);
    expect(intersection(a, square(50, 50, 5))).toEqual([]);
  });
});

describe('zip', () => {
  it('stores files that read back unchanged', () => {
    const files = [{ name: 'a.txt', data: new TextEncoder().encode('hello') }, { name: 'frames/é.bin', data: Uint8Array.from({ length: 3000 }, (_, i) => i % 251) }];
    const z = Buffer.from(zipBytes(files));
    const end = z.length - 22;
    expect(z.readUInt32LE(end)).toBe(0x06054b50);
    expect(z.readUInt16LE(end + 10)).toBe(2);
    let p = z.readUInt32LE(end + 16);
    for (const f of files) {
      expect(z.readUInt32LE(p)).toBe(0x02014b50);
      const method = z.readUInt16LE(p + 10), size = z.readUInt32LE(p + 20), nameLen = z.readUInt16LE(p + 28), local = z.readUInt32LE(p + 42);
      expect(z.subarray(p + 46, p + 46 + nameLen).toString('utf8')).toBe(f.name);
      const start = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28);
      const body = z.subarray(start, start + size);
      expect(Buffer.from(method === 0 ? body : inflateRawSync(body)).equals(Buffer.from(f.data))).toBe(true);
      p += 46 + nameLen + z.readUInt16LE(p + 30) + z.readUInt16LE(p + 32);
    }
  });
});

describe('spelling', () => {
  it('knows English words and suggests corrections', () => {
    const s = new Speller(read('dict/en_US.aff').toString(), read('dict/en_US.dic').toString());
    for (const w of ['animation', "don't", 'gradient']) expect(s.check(w)).toBe(true);
    expect(s.check('elefant')).toBe(false);
    expect(s.suggest('elefant', 7)).toContain('elephant');
  });
});
