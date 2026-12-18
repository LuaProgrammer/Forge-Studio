/* ================= utilities ================= */
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, u) => a + (b - a) * u;
export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MODK = IS_MAC ? '⌘' : 'Ctrl';
export const uid = (() => { let n = Date.now() % 1e6; return (p = 'id') => p + (n++).toString(36); })();
export const deep = o => JSON.parse(JSON.stringify(o));
export const store = {
  get(k, d) { try { const v = localStorage.getItem('mf.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('mf.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem('mf.' + k); } catch (e) { } }
};
export function h(tag, attrs?: any, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
export function mkCanvas(w, hh) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; }
export const cx = c => c.getContext('2d');
export const scratchMap: any = {};
export function scratch(name, w, hh) {
  let c = scratchMap[name];
  if (!c) c = scratchMap[name] = mkCanvas(w, hh);
  if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
  const x = cx(c); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, w, hh);
  return c;
}
export function fmtNum(v, d = 1) { if (!isFinite(v)) return '0'; const p = Math.pow(10, d); return String(Math.round(v * p) / p); }
export function canvasBlob(c) { return new Promise(r => c.toBlob(r, 'image/png')); }
export function safeName(s) { return (s || 'untitled').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'untitled'; }
