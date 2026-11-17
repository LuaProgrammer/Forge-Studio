// Number fields that take math ("120/3", "(50+12)*2", "2^4", "45deg"), and scrubbing that glides: dragging a field's
// label or a slider locks the pointer, so the value keeps changing as long as the mouse moves, even at the screen edge.
// Shift glides (one tenth of the speed), Ctrl goes ten times faster.

/** Evaluate + - * / ^ % and parentheses; units after numbers (px, %, °, deg, pt) are ignored. Null when invalid. */
export function evalMath(src: string): number | null {
  const s = src.replace(/,/g, '.').replace(/(px|pt|deg|°)/gi, '').trim();
  if (!s) return null;
  let i = 0;
  const peek = () => s[i];
  const ws = () => { while (s[i] === ' ') i++; };
  const num = (): number => {
    ws();
    if (peek() === '(') { i++; const v = expr(); ws(); if (s[i] !== ')') throw 0; i++; return v; }
    if (peek() === '-') { i++; return -num(); }
    if (peek() === '+') { i++; return num(); }
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const pow = (): number => { const b = num(); ws(); if (peek() === '^') { i++; return b ** pow(); } return b; };
  const term = (): number => {
    let v = pow();
    for (;;) {
      ws();
      const c = peek();
      if (c === '*') { i++; v *= pow(); } else if (c === '/') { i++; v /= pow(); } else if (c === '%') { i++; v %= pow(); } else return v;
    }
  };
  const expr = (): number => { let v = term(); for (;;) { ws(); const c = peek(); if (c === '+') { i++; v += term(); } else if (c === '-') { i++; v -= term(); } else return v; } };
  try { const v = expr(); ws(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

const plain = /^\s*-?\d*\.?\d+\s*$/;
/** True when the text is a plain number (safe to apply live while typing). */
export const isPlainNumber = (t: string) => plain.test(t);

/**
 * Turn an <input type=number> into a text field that understands math. Runs before the field's own listeners:
 * on change (Enter or leaving the field) the expression is replaced by its result; ↑/↓ step (Shift ×10).
 */
export function mathInput(input: HTMLInputElement) {
  input.type = 'text';
  input.inputMode = 'decimal';
  input.classList.add('num');
  input.spellcheck = false;
  const fix = () => {
    if (isPlainNumber(input.value)) return;
    const v = evalMath(input.value);
    if (v !== null) input.value = String(Math.round(v * 1e4) / 1e4);
  };
  input.addEventListener('change', fix);
  // Drag across the box to change the value (every number box in the app, also the task bar's): one step per pixel,
  // Shift finer, Ctrl coarser, gliding past the screen edge. A click without dragging edits it as text.
  input.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || document.activeElement === input || input.disabled || input.readOnly) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    let started = false;
    const st = parseFloat(input.getAttribute('step') ?? '1') || 1;
    const lo = parseFloat(input.min), hi = parseFloat(input.max);
    let v = evalMath(input.value) ?? 0;
    const pre = (ev: PointerEvent) => {
      if (started || Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 3) return;
      started = true;
      window.removeEventListener('pointermove', pre, true);
      window.removeEventListener('pointerup', click, true);
      glideDrag(input, ev, (dx) => {
        v += dx * st;
        if (!Number.isNaN(lo)) v = Math.max(lo, v);
        if (!Number.isNaN(hi)) v = Math.min(hi, v);
        input.value = String(Math.round(v * 1e4) / 1e4);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, () => input.dispatchEvent(new Event('change', { bubbles: true })));
    };
    const click = () => {
      window.removeEventListener('pointermove', pre, true);
      window.removeEventListener('pointerup', click, true);
      if (!started) { input.focus(); input.select(); }
    };
    window.addEventListener('pointermove', pre, true);
    window.addEventListener('pointerup', click, true);
  });
  // Mouse wheel over the focused box: one step per notch (Shift ×10, Ctrl ×0.1), like SurfacePaint.
  input.addEventListener('wheel', (e) => {
    if (document.activeElement !== input || input.disabled || input.readOnly) return;
    e.preventDefault(); e.stopPropagation();
    const st = parseFloat(input.getAttribute('step') ?? '1') || 1, k = e.shiftKey ? 10 : e.ctrlKey ? 0.1 : 1;
    let v = (evalMath(input.value) ?? 0) + (e.deltaY < 0 ? 1 : -1) * st * k;
    const lo = parseFloat(input.min), hi = parseFloat(input.max);
    if (!Number.isNaN(lo)) v = Math.max(lo, v);
    if (!Number.isNaN(hi)) v = Math.min(hi, v);
    input.value = String(Math.round(v * 1e4) / 1e4);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, { passive: false });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { fix(); return; }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.defaultPrevented) {
      const v = evalMath(input.value) ?? 0, st = parseFloat(input.getAttribute('step') ?? '1') || 1;
      input.value = String(Math.round((v + (e.key === 'ArrowUp' ? st : -st) * (e.shiftKey ? 10 : 1)) * 1e4) / 1e4);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      e.preventDefault();
    }
  });
}

/**
 * Glide drag: calls onDelta(dx) with the raw horizontal motion scaled by the modifiers, with the pointer locked
 * so motion never stops at the edge of the screen. onEnd runs on release.
 */
export function glideDrag(el: HTMLElement, e: PointerEvent, onDelta: (dx: number, ev: PointerEvent) => void, onEnd: () => void) {
  e.preventDefault();
  let locked = false;
  try { const r = el.requestPointerLock?.() as unknown as Promise<void> | undefined; locked = true; r?.catch?.(() => { locked = false; }); } catch { locked = false; }
  if (!locked) try { el.setPointerCapture(e.pointerId); } catch { /* */ }
  document.body.classList.add('scrubbing');
  const mv = (ev: PointerEvent) => onDelta(ev.movementX * (ev.shiftKey ? 0.1 : ev.ctrlKey || ev.metaKey ? 10 : 1), ev);
  const up = () => {
    document.removeEventListener('pointermove', mv, true);
    document.removeEventListener('pointerup', up, true);
    if (document.pointerLockElement) document.exitPointerLock();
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
