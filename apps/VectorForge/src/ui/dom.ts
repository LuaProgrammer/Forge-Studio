import { mathInput } from './mathfield';
type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown> & { class?: string; style?: string | Partial<CSSStyleDeclaration> };

/** Tiny hyperscript helper: h('div', {class:'x', onclick}, children...) */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  // Every number field takes math (see mathfield.ts); it is set up before the field's own listeners.
  if (tag === 'input' && attrs.type === 'number') { const { type: _t, ...rest } = attrs; attrs = rest; mathInput(el as HTMLInputElement); }
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export function svgIcon(path: string, size = 16): SVGSVGElement {
  const wrap = document.createElement('div');
  wrap.innerHTML = `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">${path}</svg>`;
  return wrap.firstElementChild as SVGSVGElement;
}

export function clear(el: Element) { while (el.firstChild) el.firstChild.remove(); }

let toastTimer = 0;
export function toast(msg: string, kind: 'info' | 'error' = 'info') {
  let el = document.getElementById('vf-toast');
  if (!el) { el = h('div', { id: 'vf-toast', class: 'toast' }); document.body.append(el); }
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), 2600);
}
