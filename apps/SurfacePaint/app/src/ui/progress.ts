// Feedback for slow jobs (opening, saving, exporting, baking, switching workspaces): a thin moving bar with what is
// happening, just above the status bar, and the busy pointer. The bar is a compositor animation, so it keeps moving
// while the job holds the page.
import { h } from '../util';

let el: HTMLElement | null = null, label: HTMLElement | null = null;
const jobs: string[] = [];
function draw() {
  if (!el) { label = h('span.pbar-l'); el = h('div.pbar', { role: 'progressbar', 'aria-busy': 'true' }, h('div.pbar-track', {}, h('div.pbar-run')), label); document.body.appendChild(el); }
  el.hidden = !jobs.length; label!.textContent = jobs[jobs.length - 1] || '';
  document.body.classList.toggle('is-busy', jobs.length > 0);
}
/** Run a slow job with the progress bar showing `what` ("Exporting textures…"). The bar shows a frame before the job
 *  starts, so a job that holds the page still shows it. */
export async function busy<T>(what: string, job: () => Promise<T> | T): Promise<T> {
  jobs.push(what); draw();
  await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try { return await job(); } finally { jobs.splice(jobs.lastIndexOf(what), 1); draw(); }
}
export const isBusy = () => jobs.length > 0;
