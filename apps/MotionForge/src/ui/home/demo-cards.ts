// Home › Demos: the example compositions, each with a picture of one of its frames. Add a demo to DEMOS and a line here.
import { groupify } from '../../core/groups';
import { P, setProject } from '../../core/model/project';
import { h } from '../../core/util';
import { DEMOS, loadDemo } from '../../demos/demos';
import { renderFrameCanvas } from '../../render/draw';

export const DEMO_LIST: [id: string, name: string, about: string, at: number][] = [
  ['star', 'Star fill', 'liquid + mask', 0.5], ['dial', 'Sci-fi dial', 'parenting + pop', 0.7], ['spinner', 'Spinner', 'trim paths', 0.4],
  ['bar', 'Loading bar', 'masks + stripes', 0.55], ['type', 'Typewriter', 'text animators', 0.8],
];

const pictures = new Map<string, string>();
/** The demo is drawn by standing in for the composition in front for a moment. */
function picture(id: string, at: number) {
  let url = pictures.get(id);
  if (url !== undefined) return url;
  const keep = P;
  try {
    const demo = DEMOS[id]();
    groupify(demo);
    setProject(demo);
    const k = Math.min(1, 240 / Math.max(demo.w, demo.h));
    url = renderFrameCanvas(demo.duration * at, Math.round(demo.w * k), Math.round(demo.h * k)).toDataURL('image/png');
  } catch (e) { console.warn('demo picture failed', e); url = ''; } finally { setProject(keep); }
  pictures.set(id, url!);
  return url!;
}

export const demoCards = (match: (name: string) => boolean) => DEMO_LIST.filter(([, name, about]) => match(`${name} ${about}`)).map(([id, name, about, at]) => {
  const url = picture(id, at);
  return h('button', { class: 'ndx-card file', title: `${name}: opens in a new tab`, 'data-demo': id, onclick: () => loadDemo(id) },
    h('span', { class: 'ndx-art thumb' }, url ? h('img', { src: url, alt: '', draggable: 'false' }) : h('span', { class: 'ndx-page' })), h('b', null, name), h('small', null, about));
});
