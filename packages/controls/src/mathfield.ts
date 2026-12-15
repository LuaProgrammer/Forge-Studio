// Number fields that take math ("120/3", "(50+12)*2", "2^4", "45deg"), and scrubbing that glides: dragging a field's
// label or a slider locks the pointer, so the value keeps changing as long as the mouse moves, even at the screen edge.
// Shift glides (one tenth of the speed), Ctrl goes ten times faster.

/** Looks up `name.prop` (name null for a bare `prop`) while evaluating; null when unknown. */
export type RefResolver = (name: string | null, prop: string) => number | null;

/**
 * Evaluate + - * / ^ % and parentheses; units right after numbers (px, %, °, deg, pt) are ignored. With a resolver,
 * references to object properties work too: `Rect.rotation`, `[Rect 2].w / 2`, `"My star".points + 1`. Null when invalid.
 */
export function evalMath(src: string, resolve?: RefResolver): number | null {
  const s = src.replace(/(\d|\.)\s*(px|pt|deg|°)/gi, '$1').replace(/(\d),(\d)/g, '$1.$2').trim();
  if (!s) return null;
  let i = 0;
  const peek = () => s[i];
  const ws = () => { while (s[i] === ' ') i++; };
  const word = () => { const m = /^[A-Za-z_\u00c0-\uffff][\w\u00c0-\uffff]*/.exec(s.slice(i)); if (!m) throw 0; i += m[0].length; return m[0]; };
  const ref = (): number => {
    let name: string;
    if (peek() === '[') { const e = s.indexOf(']', i); if (e < 0) throw 0; name = s.slice(i + 1, e); i = e + 1; }
    else if (peek() === '"' || peek() === "'") { const q = peek(), e = s.indexOf(q, i + 1); if (e < 0) throw 0; name = s.slice(i + 1, e); i = e + 1; }
    else name = word();
    ws();
    let prop: string | null = null;
    if (peek() === '.') { i++; ws(); prop = word(); }
    if (!resolve) throw 0;
    const v = prop === null ? resolve(null, name) : resolve(name.trim(), prop);
    if (v === null || !Number.isFinite(v)) throw 0;
    return v;
  };
  const num = (): number => {
    ws();
    if (peek() === '(') { i++; const v = expr(); ws(); if (s[i] !== ')') throw 0; i++; return v; }
    if (peek() === '-') { i++; return -num(); }
    if (peek() === '+') { i++; return num(); }
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) return ref();
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const pow = (): number => { const b = num(); ws(); if (peek() === '^') { i++; return b ** pow(); } return b; };
  const term = (): number => {
    let v = pow();
    for (;;) {
      ws();
      const c = peek();
      if (c === '*') { i++; v *= pow(); } else if (c === '/') { i++; v /= pow(); } else if (c === '%') { i++; ws(); if (i >= s.length || /[-+*/)]/.test(peek())) return v; v %= pow(); } else return v;
    }
  };
  const expr = (): number => { let v = term(); for (;;) { ws(); const c = peek(); if (c === '+') { i++; v += term(); } else if (c === '-') { i++; v -= term(); } else return v; } };
  try { const v = expr(); ws(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

/** True when the text refers to an object property (so it should not be applied while typing). */
export const hasReference = (t: string) => /[A-Za-z_\[\]"']/.test(t.replace(/(\d)\s*(px|pt|deg|e[+-]?\d)/gi, '$1'));

const plain = /^\s*-?\d*\.?\d+\s*$/;
/** True when the text is a plain number (safe to apply live while typing). */
export const isPlainNumber = (t: string) => plain.test(t);

/** Installed by components/numbox.ts: the shared number box behavior for bare inputs. */
let enhancer: ((input: HTMLInputElement) => void) | null = null;
export function setNumberEnhancer(fn: (input: HTMLInputElement) => void) { enhancer = fn; }
/** Give a bare <input type=number> the app's number box behavior (math, references, scrub, wheel, Ctrl+V). */
export function mathInput(input: HTMLInputElement) {
  if (enhancer) { enhancer(input); return; }
  input.type = 'text'; input.inputMode = 'decimal'; input.classList.add('num'); input.spellcheck = false;
}

/**
 * Glide drag: calls onDelta(dx) with the raw horizontal motion scaled by the modifiers, with the pointer locked
 * so motion never stops at the edge of the screen. onEnd runs on release.
 */
const SPIKE = 120, MAX_STEP = 40;

/**
 * How much one pixel of drag changes a number. A box with both ends known crosses its whole range in about
 * 400 px (opacity 0–100 % moves a quarter of a percent per pixel), never faster than `step` per pixel; an open-ended
 * box moves half a step per pixel. Shift is ten times finer and Ctrl ten times coarser (see glideDrag).
 */
export function dragRateFor(step: number, min?: number, max?: number) {
  if (min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max) && max > min) return Math.min(step, (max - min) / 400);
  return step * 0.5;
}

export function glideDrag(el: HTMLElement, e: PointerEvent, onDelta: (dx: number, ev: PointerEvent) => void, onEnd: () => void) {
  e.preventDefault();
  // The pointer is locked only once it really moves (a plain click never locks it), and a lock that arrives after
  // the button is already up is let go at once, so the next click always reaches what it's aimed at.
  let over = false, asked = false;
  try { el.setPointerCapture(e.pointerId); } catch { /* */ }
  const lock = () => {
    if (asked) return; asked = true;
    try { const r = el.requestPointerLock?.() as unknown as Promise<void> | undefined; r?.catch?.(() => { /* no lock: capture still works */ }); } catch { /* */ }
  };
  const late = () => { if (over && document.pointerLockElement) document.exitPointerLock(); };
  document.addEventListener('pointerlockchange', late);
  document.body.classList.add('scrubbing');
  // Chrome sometimes reports a huge jump in movementX the moment the pointer lock engages (and now and then while it
  // is held), which used to send a value thousands of units away in one event. A real hand move between two events is
  // never more than a few dozen pixels, so anything bigger is dropped.
  const mv = (ev: PointerEvent) => {
    if (ev.movementX || ev.movementY) lock();
    let dx = ev.movementX;
    if (!Number.isFinite(dx) || Math.abs(dx) > SPIKE) return;
    dx = Math.max(-MAX_STEP, Math.min(MAX_STEP, dx));
    onDelta(dx * (ev.shiftKey ? 0.1 : ev.ctrlKey || ev.metaKey ? 10 : 1), ev);
  };
  const up = () => {
    over = true;
    document.removeEventListener('pointermove', mv, true);
    document.removeEventListener('pointerup', up, true);
    if (document.pointerLockElement) document.exitPointerLock();
    setTimeout(() => document.removeEventListener('pointerlockchange', late), 1000);
    document.body.classList.remove('scrubbing');
    onEnd();
  };
  document.addEventListener('pointermove', mv, true);
  document.addEventListener('pointerup', up, true);
}

/** Every slider in the app glides too: press sets the value under the pointer, dragging moves it relatively. */
export function installSliderGlide() {
  document.addEventListener('input', (e) => { if (e.target instanceof HTMLInputElement && e.target.type === 'range') syncRanges(e.target.parentElement ?? document); }, true);
  new MutationObserver(() => syncRangesSoon()).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', (e) => {
    const r = e.target as HTMLInputElement;
    if (!(r instanceof HTMLInputElement) || r.type !== 'range' || e.button !== 0 || r.disabled) return;
    const min = +r.min || 0, max = r.max === '' ? 100 : +r.max, step = parseFloat(r.step) || 1;
    const box = r.getBoundingClientRect();
    const span = max - min, perPx = span / Math.max(1, box.width - 10);
    let v = min + Math.min(1, Math.max(0, (e.clientX - box.left - 5) / Math.max(1, box.width - 10))) * span;
    const put = () => {
      const q = Math.min(max, Math.max(min, Math.round((v - min) / step) * step + min));
      if (String(q) !== r.value) { r.value = String(q); r.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    put();
    glideDrag(r, e, (dx) => { v = Math.min(max, Math.max(min, v + dx * perPx)); put(); }, () => r.dispatchEvent(new Event('change', { bubbles: true })));
  }, true);
}

/** Keep every slider's filled part (--p) in step with its value. */
export function syncRanges(root: ParentNode = document) {
  root.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((r) => {
    const min = +r.min || 0, max = r.max === '' ? 100 : +r.max;
    r.style.setProperty('--p', `${((+r.value - min) / (max - min || 1)) * 100}%`);
  });
}
let queued = false;
/** Sync on the next frame (cheap to call often). */
export function syncRangesSoon() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; syncRanges(); }); }
