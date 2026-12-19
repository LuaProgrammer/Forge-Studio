// The suite's extensions (packages/controls/src/extensions.ts) and the code editor's per-line colors: syntax errors and
// errors while running carry their line, answers from an assistant give their code, every app's examples are valid.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildPrompt, codeFromAnswer, errorPlace, extName, syntaxProblem, syntaxProblems } from '@forge/controls/extensions';
import { highlight, highlightLine } from '../src/ui/components/codeeditor';

const ex = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('extensions', () => {
  it('finds syntax errors with their line and column', () => {
    expect(syntaxProblem('const a = 1;\nvf.register({ id: "x", name: "X", run() {} });')).toBeNull();
    const p = syntaxProblem('const a = 1;\nconst b = ;\n');
    expect(p?.line).toBe(2);
    expect(p?.col).toBe(11);
    expect(p?.message).toMatch(/Unexpected token/);
    expect(syntaxProblem('function f() {\n  return 1;\n')?.line).toBe(3);
  });
  it('finds every syntax error, not only the first', () => {
    const ps = syntaxProblems('const a = ;\nconst ok = 1;\nlet b = = 2;\nvf.register({ id: "x", name: "X", run() {} });\nconst c = 3 +;\n');
    expect(ps.map((p) => p.line)).toEqual([1, 3, 5]);
    expect(syntaxProblems('vf.register({ id: "x", name: "X", run() {} });')).toEqual([]);
    // A line whose brackets don't balance stops the search: what follows it could be wrong.
    expect(syntaxProblems('function f( {\n  return 1;\n}\nconst z = ;\n').length).toBe(1);
  });
  it('maps an error while running to the line of the extension', () => {
    const code = 'const a = 1;\n\nfunction f() {\n  null.x;\n}\nf();';
    let err: unknown = null;
    try { new Function('vf', 'console', `"use strict";\n${code}\n//# sourceURL=vectorforge-ext-t1.js`)({}, console); } catch (e) { err = e; }
    expect(errorPlace(err, 'vectorforge-ext-t1.js').line).toBe(4);
  });
  it('takes the code out of an assistant’s answer', () => {
    const a = 'Here it is:\n\n```js\n// @name Tiny\nvf.register({ id: "t", name: "T", run() {} });\n```\n\nUse it from the menu.';
    expect(codeFromAnswer(a)).toBe('// @name Tiny\nvf.register({ id: "t", name: "T", run() {} });\n');
    expect(extName(codeFromAnswer(a))).toBe('Tiny');
  });
  it('builds the prompt from the app’s part and the request', () => {
    const p = buildPrompt({ app: 'SurfacePaint', global: 'sp', apiVersion: 1, apiDoc: '## About SurfacePaint\n\nx', fileSuffix: '.spext.js' }, 'Cut silences');
    expect(p).toContain('# Writing a SurfacePaint extension');
    expect(p).toContain('`sp.register(');
    expect(p).toContain('## What to make\n\nCut silences');
  });
  it('every app’s examples are valid JavaScript that registers a command', () => {
    for (const [file, g] of [['VectorForge/docs/examples/palette-from-art.vfext.js', 'vf'], ['MotionForge/docs/examples/wiggle.mfext.js', 'mf'], ['SurfacePaint/docs/examples/material-variations.spext.js', 'sp']]) {
      const code = ex(file);
      expect(syntaxProblem(code), file).toBeNull();
      expect(code).toContain(`${g}.register(`);
      const got: unknown[] = [];
      new Function(g, 'console', code)({ register: (c: unknown) => got.push(c) }, console);
      expect(got.length, file).toBe(1);
    }
  });
});

describe('code editor lines', () => {
  it('colors a block comment and a template string across lines', () => {
    const a = highlightLine('/* start', 'js', null);
    expect(a.html).toContain('ce-com');
    const b = highlightLine('still comment */ const x = 1;', 'js', a.state);
    expect(b.html).toMatch(/^<span class="ce-com">still comment \*\/<\/span>/);
    expect(b.html).toContain('<span class="ce-kw">const</span>');
    expect(b.state).toBeNull();
    const t = highlightLine('const s = `one', 'js', null);
    expect(highlightLine('two`; let y;', 'js', t.state).html).toContain('<span class="ce-kw">let</span>');
  });
  it('colors 5000 lines quickly', () => {
    const text = Array.from({ length: 5000 }, (_, i) => `const v${i} = "s" + ${i}; // c`).join('\n');
    const t0 = performance.now(); const out = highlight(text, 'js');
    expect(out.split('\n').length).toBe(5000);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
