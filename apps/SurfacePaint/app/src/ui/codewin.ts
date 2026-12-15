// A code window in the middle of the screen: SVG (XML) shown formatted and colored, editable, with line numbers, a
// live check, Format, Load / Save file and Apply. Used by the SVG and SVG to Spline nodes.
import { h } from '../util';
import { prettySvg, parseSvg } from '../proc/svgdoc';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** XML coloring: tags, attribute names, values, comments, the declaration. */
function highlight(src: string) {
  let out = ''; const re = /(<!--[\s\S]*?-->)|(<\?[\s\S]*?\?>)|(<\/?)([\w:.-]+)([^>]*?)(\/?>)|([^<]+)/g; let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1]) out += `<span class="cw-c">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="cw-d">${esc(m[2])}</span>`;
    else if (m[4]) {
      const attrs = m[5].replace(/([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')|([^\s=]+)|(\s+)/g, (_a, n, eq, v, junk, sp) => sp ?? (junk ? esc(junk) : `<span class="cw-a">${esc(n)}</span>${esc(eq)}<span class="cw-v">${esc(v)}</span>`));
      out += `<span class="cw-p">${esc(m[3])}</span><span class="cw-t">${esc(m[4])}</span>${attrs}<span class="cw-p">${esc(m[6])}</span>`;
    } else if (m[7]) out += esc(m[7]);
    else { out += esc(src.slice(re.lastIndex)); break; }
  }
  return out + '\n';
}

/** Open the window; resolves with the new text (Apply) or null (Cancel / Esc). */
export function codeWindow(o: { title: string; text: string; fileName?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    const back = h('div.modal-back.cw-back');
    const ta = h('textarea.cw-ta', { spellcheck: 'false', wrap: 'off', 'aria-label': 'SVG code' }) as HTMLTextAreaElement;
    const pre = h('pre.cw-hl', { 'aria-hidden': 'true' }) as HTMLElement; const nums = h('div.cw-nums', { 'aria-hidden': 'true' }) as HTMLElement;
    const status = h('span.cw-status'); const pos = h('span.cw-pos');
    const paint = () => {
      pre.innerHTML = highlight(ta.value); const n = ta.value.split('\n').length; nums.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
      const ok = !!parseSvg(ta.value); status.textContent = ok ? '✓ Valid SVG' : '✕ Not valid SVG yet (Apply is off)'; status.className = 'cw-status ' + (ok ? 'ok' : 'bad'); applyBtn.disabled = !ok;
    };
    const sync = () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; nums.scrollTop = ta.scrollTop; };
    const caret = () => { const s = ta.value.slice(0, ta.selectionStart).split('\n'); pos.textContent = `Ln ${s.length}, Col ${s[s.length - 1].length + 1}`; };
    ta.addEventListener('input', () => { paint(); sync(); }); ta.addEventListener('scroll', sync); ta.addEventListener('keyup', caret); ta.addEventListener('click', caret);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart, en = ta.selectionEnd; ta.setRangeText('  ', s, en, 'end'); paint(); }
      if (e.key === 'Enter') { e.preventDefault(); const s = ta.selectionStart; const line = ta.value.slice(0, s).split('\n').pop()!; const ind = line.match(/^\s*/)![0] + (/<[\w][^/]*>$/.test(line.trim()) && !line.trim().startsWith('</') ? '  ' : ''); ta.setRangeText('\n' + ind, s, ta.selectionEnd, 'end'); paint(); sync(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (!applyBtn.disabled) done(ta.value); }
      e.stopPropagation();
    });
    const btn = (label: string, fn: () => void, cls = '', title = '') => h('button.btn' + cls, { type: 'button', text: label, title, onclick: fn }) as HTMLButtonElement;
    const applyBtn = btn('Apply', () => done(ta.value), '.primary', 'Use this SVG (Ctrl+S)');
    const load = btn('Load .svg…', () => { const inp = h('input', { type: 'file', accept: '.svg,image/svg+xml' }) as HTMLInputElement; inp.onchange = async () => { const f = inp.files?.[0]; if (f) { ta.value = prettySvg(await f.text()); paint(); } }; inp.click(); }, '.ghost');
    const save = btn('Save .svg…', () => { const a = h('a', { href: URL.createObjectURL(new Blob([ta.value], { type: 'image/svg+xml' })), download: o.fileName || 'drawing.svg' }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, '.ghost');
    const fmt = btn('Format', () => { ta.value = prettySvg(ta.value); paint(); }, '.ghost', 'Indent it again, one element per line');
    const copy = btn('Copy', () => navigator.clipboard?.writeText(ta.value), '.ghost');
    const win = h('div.modal.cw-win', { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title },
      h('div.modal-head', {}, h('h2', { text: o.title }), h('span.cw-lang', { text: 'SVG · XML' })),
      h('div.cw-body', {}, nums, h('div.cw-edit', {}, pre, ta)),
      h('div.cw-foot', {}, status, pos, h('span.cw-sp'), fmt, copy, load, save, btn('Cancel', () => done(null), '.ghost'), applyBtn));
    let closed = false;
    const done = (v: string | null) => { if (closed) return; closed = true; back.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', key, true);
    back.append(win); document.body.append(back);
    ta.value = prettySvg(o.text); paint(); caret(); ta.focus(); ta.setSelectionRange(0, 0);
  });
}
