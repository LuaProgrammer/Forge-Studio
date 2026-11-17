// Busy overlay (SurfacePaint's progress.ts): long jobs dim the window and show what's running after a short delay,
// so quick jobs never flash it. busy('Tracing', async () => …) returns the job's result.
import { h } from './dom';

let depth = 0;
let el: HTMLElement | null = null;
let timer = 0;

export async function busy<T>(label: string, job: () => T | Promise<T>): Promise<T> {
  depth++;
  if (depth === 1) {
    timer = window.setTimeout(() => {
      el = h('div', { class: 'busy' }, h('div', { class: 'busy-box' }, h('i', { class: 'busy-spin' }), h('span', {}, `${label}…`)));
      document.body.append(el);
    }, 180);
  } else el?.querySelector('span')?.replaceChildren(`${label}…`);
  // Let the overlay paint before a synchronous job blocks the thread.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try { return await job(); }
  finally {
    depth--;
    if (!depth) { clearTimeout(timer); el?.remove(); el = null; }
  }
}
