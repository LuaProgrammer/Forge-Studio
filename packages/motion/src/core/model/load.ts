// Reading a MotionForge project (.mfproj) into something the renderer draws: the project filled out to the present
// version, and its pictures as assets. MotionForge opens its files through these; ClipForge draws them as clips.
// Sounds, 3D models and fonts are the app's to load (they need what the app has).
import { Assets, newProject } from './project';
import { PD, layerPropNames } from './schema';
import { ownTrims } from './paints';
import { deep, uid } from '../util';

/** A project read from a file, with what is missing filled in and old settings moved to where they are now. */
export function normalizeProject(p) {
  p = Object.assign(newProject(), p);
  for (const L of p.layers) { if (L.parent === undefined) L.parent = null; ownTrims(L); for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: deep(PD[n].def) }; }
  // Before 0.11 the shutter was the composition's: its blurred layers take it over.
  if (p.shutter != null || p.blurSamples != null) {
    for (const L of p.layers) if (L.mblur) { if (p.shutter != null && !L.props.mbAngle?.k) L.props.mbAngle = { v: p.shutter }; if (p.blurSamples != null) L.mb = { ...(L.mb || {}), samples: p.blurSamples }; }
    delete p.shutter; delete p.blurSamples;
  }
  return p;
}
/** A picture (a data URL) as an asset under `id`. */
export function addAsset(data, name, id = uid('a'), w0?: any, h0?: any) {
  return new Promise<any>(res => {
    const img = new Image();
    img.onload = () => {
      let w = w0 || img.naturalWidth, hh = h0 || img.naturalHeight;
      if (!w || !hh) { w = 300; hh = 300; }
      Assets[id] = { name, data, img, w, h: hh }; res(id);
    };
    img.onerror = () => { Assets[id] = { name, data, img: null, w: w0 || 100, h: h0 || 100 }; res(id); };
    img.src = data;
  });
}
