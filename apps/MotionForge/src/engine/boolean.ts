// Path booleans, done by the Rust engine (wasm-engine/src/boolean.rs). Shapes are the usual nested arrays:
// MultiPolygon = polygons, each an outline ring followed by its holes, each ring closed (first point repeated).
import { path_boolean } from './pkg/wasm_engine';

export type Pt = number[];
export type MultiPolygon = Pt[][][];

function encode(mp: MultiPolygon): Float64Array {
  const out: number[] = [mp.length];
  for (const poly of mp) {
    out.push(poly.length);
    for (const ring of poly) {
      const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.length - 1 : ring.length;
      out.push(n);
      for (let i = 0; i < n; i++) out.push(ring[i][0], ring[i][1]);
    }
  }
  return Float64Array.from(out);
}

function decode(buf: Float64Array): MultiPolygon {
  let i = 0;
  const mp: MultiPolygon = [];
  for (let s = buf[i++] ?? 0; s > 0; s--) {
    const poly: Pt[][] = [];
    for (let r = buf[i++]; r > 0; r--) {
      const ring: Pt[] = [];
      for (let n = buf[i++]; n > 0; n--) ring.push([buf[i++], buf[i++]]);
      if (ring.length) ring.push([ring[0][0], ring[0][1]]);
      poly.push(ring);
    }
    mp.push(poly);
  }
  return mp;
}

const OP = { union: 0, intersection: 1, difference: 2, xor: 3 } as const;
const run = (a: MultiPolygon, b: MultiPolygon, op: keyof typeof OP) => decode(path_boolean(encode(a), encode(b), OP[op]));

export const union = (first: MultiPolygon, ...rest: MultiPolygon[]) => rest.reduce((a, b) => run(a, b, 'union'), first);
export const intersection = (a: MultiPolygon, b: MultiPolygon) => run(a, b, 'intersection');
export const difference = (a: MultiPolygon, ...minus: MultiPolygon[]) => minus.reduce((r, b) => run(r, b, 'difference'), a);
export const xor = (a: MultiPolygon, b: MultiPolygon) => run(a, b, 'xor');
