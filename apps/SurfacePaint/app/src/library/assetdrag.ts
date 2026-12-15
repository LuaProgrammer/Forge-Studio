// An asset being dragged out of the Assets panel: the card that follows the pointer, and which asset it is (the browser
// keeps a drag's data secret until it is dropped, and the layer list wants to show where a material would go before that).
import { nativeCard } from '@forge/controls/dragflow';

export const assetDragged: { id: string | null } = { id: null };
export function assetDrag(e: DragEvent, id: string, name: string, el: HTMLElement) {
  assetDragged.id = id;
  const img = el.querySelector('.card-img img, .card-img canvas, img') as HTMLImageElement | HTMLCanvasElement | null;
  let pic: HTMLElement | null = null;
  if (img instanceof HTMLImageElement) { const c = new Image(); c.src = img.currentSrc || img.src; pic = c; }
  else if (img) { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d')!.drawImage(img, 0, 0); pic = c; }
  nativeCard(e, { title: name, picture: pic });
  const end = () => { assetDragged.id = null; document.body.classList.remove('dragging-asset'); for (const t of ['dragend', 'pointerdown']) window.removeEventListener(t, end, true); };
  for (const t of ['dragend', 'pointerdown']) window.addEventListener(t, end, true);
}
