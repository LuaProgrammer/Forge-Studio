// The shared code editor: colors per language and the block formatter (JS braces, Luau keywords, JSON, SVG tags).
import { describe, expect, it } from 'vitest';
import { formatCode, guessLang, highlight } from '../src/ui/components/codeeditor';

describe('CodeEditor', () => {
  it('colors keywords, strings, comments and numbers', () => {
    const js = highlight('const a = "x"; // hi\nreturn 42;', 'js');
    expect(js).toContain('<span class="ce-kw">const</span>');
    expect(js).toContain('<span class="ce-str">"x"</span>');
    expect(js).toContain('<span class="ce-com">// hi</span>');
    expect(js).toContain('<span class="ce-num">42</span>');
    const lua = highlight('local t = {} -- note\nif t then print(nil) end', 'luau');
    expect(lua).toContain('<span class="ce-kw">local</span>');
    expect(lua).toContain('<span class="ce-com">-- note</span>');
    expect(lua).toContain('<span class="ce-lit">nil</span>');
    expect(highlight('def f(x):\n  return None  # c', 'python')).toContain('<span class="ce-kw">def</span>');
    expect(highlight('<svg a="1"/>', 'svg')).toContain('<span class="ce-key">a</span>');
    // HTML in code is escaped, never live.
    expect(highlight('"<b>"', 'js')).toContain('&lt;b&gt;');
  });
  it('formats blocks', () => {
    expect(formatCode('function f() {\nif (a) {\nb();\n}\n}', 'js')).toBe('function f() {\n  if (a) {\n    b();\n  }\n}');
    expect(formatCode('local function f(a)\nif a then\nreturn 1\nelse\nreturn 2\nend\nend', 'luau')).toBe('local function f(a)\n  if a then\n    return 1\n  else\n    return 2\n  end\nend');
    expect(formatCode('{"a":[1,2]}', 'json')).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(formatCode('<svg>\n<g>\n<path d="M0 0"/>\n</g>\n</svg>', 'svg')).toBe('<svg>\n  <g>\n    <path d="M0 0"/>\n  </g>\n</svg>');
  });
  it('guesses the language', () => {
    expect(guessLang('local x = 1\nprint(x)\nend')).toBe('luau');
    expect(guessLang('<svg viewBox="0 0 1 1"/>')).toBe('svg');
    expect(guessLang('def f():\n  pass')).toBe('python');
    expect(guessLang('vf.register({})')).toBe('js');
  });
});
