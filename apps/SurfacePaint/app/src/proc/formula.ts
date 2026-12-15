// The Formula node (Material Graph): a few lines of math for every pixel, like Designer's Pixel processor but typed. The
// text is read by the small parser below and written out again as shader code, so nothing a formula holds reaches the
// graphics card as it was typed, and a mistake is told in words.
import * as THREE from 'three';
import { defineOp, dropOp, hasOp, type Graph } from './engine';

type Node = { t: 'n'; v: number } | { t: 'v'; n: string; at: number } | { t: 'u'; o: string; a: Node } | { t: 'b'; o: string; a: Node; b: Node } | { t: '?'; c: Node; a: Node; b: Node } | { t: 'f'; n: string; a: Node[]; at: number };
type Tok = { k: 'n' | 'i' | 'o' | 'end' | ';'; s: string; at: number };
export class FormulaError extends Error { constructor(m: string, public at: number) { super(m); } }
const MAX = 2000;
function lex(s: string): Tok[] {
  if (s.length > MAX) throw new FormulaError('The formula is too long', MAX);
  const out: Tok[] = []; let i = 0;
  while (i < s.length) {
    const c = s[i]; if (c === '\n' || c === ';') { out.push({ k: ';', s: c, at: i++ }); continue; } if (/\s/.test(c)) { i++; continue; } if (c === '#' || s.startsWith('//', i)) { while (i < s.length && s[i] !== '\n') i++; continue; }
    let m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i)); if (m) { out.push({ k: 'n', s: m[0], at: i }); i += m[0].length; continue; }
    m = /^[A-Za-z_]\w*/.exec(s.slice(i)); if (m) { out.push({ k: 'i', s: m[0], at: i }); i += m[0].length; continue; }
    m = /^(<=|>=|==|!=|&&|\|\||[-+*/%^<>!?:(),=])/.exec(s.slice(i)); if (m) { out.push({ k: 'o', s: m[0], at: i }); i += m[0].length; continue; }
    throw new FormulaError(`“${c}” is not understood`, i);
  }
  out.push({ k: 'end', s: '', at: s.length }); return out;
}
const VARS = ['a', 'b', 'c', 'd', 'x', 'y', 'r', 'angle', 'pi', 'k1', 'k2', 'k3', 'k4'];
// name → [fewest, most arguments, the GLSL made from them]
const F: Record<string, [number, number, (a: string[]) => string]> = {
  sin: [1, 1, ([a]) => `sin(${a})`], cos: [1, 1, ([a]) => `cos(${a})`], tan: [1, 1, ([a]) => `tan(${a})`], asin: [1, 1, ([a]) => `asin(clamp(${a}, -1.0, 1.0))`], acos: [1, 1, ([a]) => `acos(clamp(${a}, -1.0, 1.0))`], atan: [1, 2, ([a, b]) => (b ? `atan(${a}, ${b})` : `atan(${a})`)],
  abs: [1, 1, ([a]) => `abs(${a})`], floor: [1, 1, ([a]) => `floor(${a})`], ceil: [1, 1, ([a]) => `ceil(${a})`], round: [1, 1, ([a]) => `floor(${a} + 0.5)`], fract: [1, 1, ([a]) => `fract(${a})`], sign: [1, 1, ([a]) => `sign(${a})`],
  sqrt: [1, 1, ([a]) => `sqrt(max(${a}, 0.0))`], exp: [1, 1, ([a]) => `exp(min(${a}, 60.0))`], log: [1, 1, ([a]) => `log(max(${a}, 1e-8))`], pow: [2, 2, ([a, b]) => `pow(max(${a}, 1e-8), ${b})`], mod: [2, 2, ([a, b]) => `fMod(${a}, ${b})`],
  min: [2, 8, (a) => a.reduce((x, y) => `min(${x}, ${y})`)], max: [2, 8, (a) => a.reduce((x, y) => `max(${x}, ${y})`)], clamp: [1, 3, ([a, b, c]) => `clamp(${a}, ${b || 'vec3(0.0)'}, ${c || 'vec3(1.0)'})`], mix: [3, 3, ([a, b, c]) => `mix(${a}, ${b}, ${c})`],
  step: [2, 2, ([a, b]) => `step(${a}, ${b})`], smoothstep: [3, 3, ([a, b, c]) => `fSmooth(${a}, ${b}, ${c})`], if: [3, 3, ([a, b, c]) => `mix(${c}, ${b}, step(0.5, ${a}))`],
  noise: [1, 1, ([a]) => `vec3(fbm(vUv, vec2(max(1.0, floor(${a}.x + 0.5))), 5, 0.5))`], cells: [1, 1, ([a]) => `vec3(cells(vUv, vec2(max(1.0, floor(${a}.x + 0.5))), 1.0).x)`], random: [1, 1, ([a]) => `vec3(hash12(floor(vUv*max(1.0, floor(${a}.x + 0.5)))))`],
  red: [1, 1, ([a]) => `vec3(${a}.x)`], green: [1, 1, ([a]) => `vec3(${a}.y)`], blue: [1, 1, ([a]) => `vec3(${a}.z)`], gray: [1, 1, ([a]) => `vec3(lum(${a}))`], rgb: [3, 3, ([a, b, c]) => `vec3(${a}.x, ${b}.x, ${c}.x)`],
  tri: [1, 1, ([a]) => `(1.0 - abs(fract(${a})*2.0 - 1.0))`], at: [3, 3, () => ''],
};
export const FORMULA_HELP: [string, string][] = [
  ['a b c d', 'the linked inputs (nothing linked: 0)'], ['x y', 'where the pixel is, 0 to 1'], ['r angle', 'distance from the middle, and the angle round it (0 to 1)'], ['k1 … k4', 'the four sliders below'],
  ['+ − * / % ^', 'math; ^ is “to the power of”'], ['< > <= == && ||', 'tests: 1 when true, else 0'], ['t ? a : b', 'a where t is true, else b'], ['mix(a, b, t)', 'from a to b'], ['min max clamp abs', 'the usual ones'], ['floor fract mod round', 'for steps and repeats'], ['smoothstep(lo, hi, v)', 'a soft step'],
  ['sin cos sqrt pow exp log', 'angles are in radians'], ['noise(8) cells(8) random(8)', 'noises that tile; the number is the scale'], ['at(a, 0.01, 0)', 'input a, read a little to the right'], ['red green blue gray', 'one channel of a color'], ['rgb(r, g, b)', 'a color'], ['h = a * 2', 'a line can name a value for the lines after it; the last line is the result']];
export const FORMULA_PRESETS: { name: string; f: string }[] = [
  { name: 'Height difference', f: 'abs(a - b)' }, { name: 'Soft maximum', f: '# melts two heights together (k1: how much)\nk = k1 * 0.5 + 0.001\nh = clamp(0.5 + 0.5 * (a - b) / k)\nmix(b, a, h) + k * h * (1 - h)' },
  { name: 'Terraces', f: '# steps with soft edges (k1: how many, k2: softness)\nn = floor(k1 * 14) + 2\ns = a * n\n(floor(s) + smoothstep(0.5 - k2 * 0.5, 0.5 + k2 * 0.5, fract(s))) / n' },
  { name: 'Waves through a height', f: '0.5 + 0.5 * sin((y * (floor(k1 * 30) + 1) + a * k2 * 3) * 2 * pi)' }, { name: 'Contour lines', f: 'l = abs(fract(a * (2 + k1 * 20)) - 0.5)\nsmoothstep(0.5 - k2 * 0.2, 0.5, l)' },
  { name: 'Outline from a mask', f: 'w = 0.002 + k1 * 0.02\nmax(at(a, w, 0), at(a, -w, 0), at(a, 0, w), at(a, 0, -w)) - a' }, { name: 'Rainbow by value', f: 't = a + k1\nrgb(0.5 + 0.5 * cos(6.283 * t), 0.5 + 0.5 * cos(6.283 * (t - 0.33)), 0.5 + 0.5 * cos(6.283 * (t - 0.67)))' }];
export const FORMULA_DEF = 'a * (1 - k1) + noise(8) * k1';

function parse(src: string) {
  const T = lex(src); let i = 0; const lets: { n: string; e: Node }[] = []; const known = new Set<string>(); let depth = 0;
  const peek = () => T[i]; const is = (s: string) => peek().k === 'o' && peek().s === s; const eat = (s: string) => { if (!is(s)) throw new FormulaError(peek().k === 'end' || peek().k === ';' ? `“${s}” is missing at the end` : `“${s}” is missing before “${peek().s}”`, peek().at); i++; };
  const bin = (next: () => Node, ops: string[]) => (): Node => { let a = next(); while (peek().k === 'o' && ops.includes(peek().s)) { const o = T[i++].s; a = { t: 'b', o, a, b: next() }; } return a; };
  const prim = (): Node => {
    const t = peek();
    if (t.k === 'n') { i++; const v = parseFloat(t.s); if (!Number.isFinite(v) || Math.abs(v) > 1e30) throw new FormulaError('That number is too big', t.at); return { t: 'n', v }; }
    if (t.k === 'i') { i++;
      if (is('(')) { const f = Object.prototype.hasOwnProperty.call(F, t.s) ? F[t.s] : undefined; if (!f) throw new FormulaError(`There is no function “${t.s}”`, t.at); i++; const args: Node[] = []; if (!is(')')) { args.push(tern()); while (is(',')) { i++; args.push(tern()); } } eat(')');
        if (args.length < f[0] || args.length > f[1]) throw new FormulaError(`${t.s}( ) takes ${f[0] === f[1] ? f[0] : f[0] + ' to ' + f[1]} value${f[1] === 1 ? '' : 's'}, not ${args.length}`, t.at);
        if (t.s === 'at' && !(args[0].t === 'v' && 'abcd'.includes(args[0].n) && args[0].n.length === 1 && !known.has(args[0].n))) throw new FormulaError('at( ) starts with an input: a, b, c or d', t.at); return { t: 'f', n: t.s, a: args, at: t.at }; }
      if (!known.has(t.s) && !VARS.includes(t.s)) throw new FormulaError(Object.prototype.hasOwnProperty.call(F, t.s) ? `${t.s} needs ( ) after it` : `“${t.s}” is not known`, t.at); return { t: 'v', n: t.s, at: t.at }; }
    if (is('(')) { i++; const e = tern(); eat(')'); return e; }
    throw new FormulaError(t.k === 'end' || t.k === ';' ? 'Something is missing at the end' : `“${t.s}” is not expected here`, t.at);
  };
  const pw = (): Node => { const a = prim(); if (is('^')) { i++; return { t: 'f', n: 'pow', a: [a, un()], at: 0 }; } return a; };
  const un = (): Node => { if (++depth > 200) throw new FormulaError('The formula is nested too deeply', peek().at); try { if (is('-') || is('!')) { const o = T[i++].s; return { t: 'u', o, a: un() }; } if (is('+')) { i++; return un(); } return pw(); } finally { depth--; } };
  const mul = bin(un, ['*', '/', '%']), add = bin(mul, ['+', '-']), cmp = bin(add, ['<', '>', '<=', '>=', '==', '!=']), and = bin(cmp, ['&&']), or = bin(and, ['||']);
  function tern(): Node { if (++depth > 200) throw new FormulaError('The formula is nested too deeply', peek().at); try { const c = or(); if (is('?')) { i++; const a = tern(); eat(':'); return { t: '?', c, a, b: tern() }; } return c; } finally { depth--; } }
  let last: Node | null = null;
  for (;;) {
    while (peek().k === ';') i++; if (peek().k === 'end') break; const t = peek(); const nx = T[i + 1];
    if (t.k === 'i' && nx.k === 'o' && nx.s === '=') { if (VARS.includes(t.s) || Object.prototype.hasOwnProperty.call(F, t.s)) throw new FormulaError(`“${t.s}” already means something: use another name`, t.at); i += 2; const e = tern(); lets.push({ n: t.s, e }); known.add(t.s); last = { t: 'v', n: t.s, at: t.at }; }
    else last = tern();
    if (peek().k !== ';' && peek().k !== 'end') throw new FormulaError(`“${peek().s}” is not expected here`, peek().at);
  }
  if (!last) throw new FormulaError('Write a formula', 0);
  return { lets, last };
}
const fl = (v: number) => { const s = String(v); return /[.e]/.test(s) ? s : s + '.0'; };
function emit(n: Node): string {
  switch (n.t) {
    case 'n': return `vec3(${fl(n.v)})`;
    case 'v': return VARS.includes(n.n) ? 'v_' + n.n : 'u_' + n.n;
    case 'u': return n.o === '-' ? `(-${emit(n.a)})` : `(1.0 - step(0.5, ${emit(n.a)}))`;
    case '?': return `mix(${emit(n.b)}, ${emit(n.a)}, step(0.5, ${emit(n.c)}))`;
    case 'f': if (n.n === 'at') { const k = 'abcd'.indexOf((n.a[0] as any).n); return `texture2D(u${'ABCD'[k]}, vUv + vec2(${emit(n.a[1])}.x, ${emit(n.a[2])}.x)).rgb`; } return F[n.n][2](n.a.map(emit));
    case 'b': { const a = emit(n.a), b = emit(n.b); switch (n.o) { case '/': return `fDiv(${a}, ${b})`; case '%': return `fMod(${a}, ${b})`; case '<': return `(1.0 - step(${b}, ${a}))`; case '>': return `(1.0 - step(${a}, ${b}))`; case '<=': return `step(${a}, ${b})`; case '>=': return `step(${b}, ${a})`;
      case '==': return `step(abs(${a} - ${b}), vec3(0.002))`; case '!=': return `step(vec3(0.002), abs(${a} - ${b}))`; case '&&': return `(step(0.5, ${a})*step(0.5, ${b}))`; case '||': return `max(step(0.5, ${a}), step(0.5, ${b}))`; default: return `(${a} ${n.o} ${b})`; } }
  }
}
const uses = (n: Node, f: string): boolean => (n.t === 'f' && n.n === f) || (n.t === 'f' && n.a.some((x) => uses(x, f))) || (n.t === 'b' && (uses(n.a, f) || uses(n.b, f))) || (n.t === 'u' && uses(n.a, f)) || (n.t === '?' && (uses(n.c, f) || uses(n.a, f) || uses(n.b, f)));
type Compiled = { op: string; rgb: boolean } | { err: string; at: number };
const done = new Map<string, Compiled>(); let nextOp = 1;
/** Read a formula: the engine pass for it, or what is wrong and where. Kept for the same text. */
export function compileFormula(src: string): Compiled {
  const got = done.get(src); if (got) { done.delete(src); done.set(src, got); return got; }
  let r: Compiled;
  try {
    const { lets, last } = parse(src); let body = ''; const seen = new Set<string>();
    for (const l of lets) { body += `${seen.has(l.n) ? '' : 'vec3 '}u_${l.n} = ${emit(l.e)};\n`; seen.add(l.n); }
    if (body.length > 60000) throw new FormulaError('The formula is too long', 0);
    const op = 'formula' + nextOp++;
    defineOp(op, /* glsl */`uniform sampler2D uA, uB, uC, uD; uniform vec4 uHas, uK; uniform float uClamp;
      vec3 fDiv(vec3 a, vec3 b){ return a/mix(vec3(1e-6), b, step(vec3(1e-6), abs(b))); } vec3 fMod(vec3 a, vec3 b){ b = mix(vec3(1e-6), b, step(vec3(1e-6), abs(b))); return a - b*floor(a/b); }
      vec3 fSmooth(vec3 a, vec3 b, vec3 v){ vec3 t = clamp(fDiv(v - a, b - a), 0.0, 1.0); return t*t*(3.0 - 2.0*t); }
      void main(){
        vec3 v_a = texture2D(uA, vUv).rgb*uHas.x, v_b = texture2D(uB, vUv).rgb*uHas.y, v_c = texture2D(uC, vUv).rgb*uHas.z, v_d = texture2D(uD, vUv).rgb*uHas.w; vec2 q = vUv - 0.5;
        vec3 v_x = vec3(vUv.x), v_y = vec3(vUv.y), v_r = vec3(length(q)), v_angle = vec3(fract(atan(q.y, q.x + 1e-9)/6.2831853 + 1.0)), v_pi = vec3(3.14159265), v_k1 = vec3(uK.x), v_k2 = vec3(uK.y), v_k3 = vec3(uK.z), v_k4 = vec3(uK.w);
        ${body}vec3 o = ${emit(last)}; if(uClamp > 0.5) o = clamp(o, 0.0, 1.0); gl_FragColor = vec4(o, 1.0); }`,
      { uA: { value: null }, uB: { value: null }, uC: { value: null }, uD: { value: null }, uHas: { value: new THREE.Vector4() }, uK: { value: new THREE.Vector4() }, uClamp: { value: 1 } });
    r = { op, rgb: uses(last, 'rgb') || lets.some((l) => uses(l.e, 'rgb')) };
  } catch (e: any) { r = { err: e.message, at: e.at ?? 0 }; }
  done.set(src, r);
  if (done.size > 80) { const [k, v] = done.entries().next().value!; done.delete(k); if ('op' in v && v !== r) dropOp(v.op); }
  return r;
}
/** Build a Formula node (a formula with a mistake in it gives input a, or black). */
export function formula(g: Graph, i: Record<string, number | undefined>, p: Record<string, any>): number {
  const c = compileFormula(String(p.f ?? FORMULA_DEF)); if ('err' in c || !hasOp(c.op)) return i.a ?? g.constant(0);
  const has = ['a', 'b', 'c', 'd'].map((k) => (i[k] != null ? 1 : 0));
  return g.op(c.op, { uA: i.a, uB: i.b, uC: i.c, uD: i.d }, { uHas: new THREE.Vector4(...(has as [number, number, number, number])), uK: new THREE.Vector4(p.k1 ?? 0.5, p.k2 ?? 0.5, p.k3 ?? 0.5, p.k4 ?? 0.5), uClamp: p.clamp === false ? 0 : 1, uSeed: g.seed + (p.seed || 0) });
}
