// Which animatable properties effects, repeaters, particles and warping add to a layer. Plain data with no imports, so the
// schema can use it without pulling in the renderer (which would load the app's modules in a loop).
export const WARP_TYPES = ['shape', 'path', 'text', 'image', 'null', 'model'];
export const FX_DEFS = {
  glow: { label: 'Outer glow', props: ['glowColor', 'glowSize', 'glowStrength'], tip: 'A soft colored halo around the layer — neon, energy, highlights.' },
  iglow: { label: 'Inner glow', props: ['iglowColor', 'iglowSize', 'iglowStrength'], tip: 'Light along the inside edges — makes shapes look lit or glassy.' },
  shadow: { label: 'Drop shadow', props: ['shColor', 'shOffset', 'shBlur'], tip: 'A blurred, offset copy behind the layer.' },
  blur: { label: 'Blur', props: ['blurAmt', 'blurAspect'], tip: 'Blurs the whole layer (great for motion smears and soft fades).' },
  displace: { label: 'Turbulent displace', props: ['dpAmt', 'dpScale', 'dpSpeed', 'dpDrift'], tip: 'Pushes the layer around with moving noise: flames, water, heat haze, magic.' },
  noise: { label: 'Fractal noise', props: ['nzAmt', 'nzScale', 'nzContrast', 'nzBright', 'nzSpeed', 'nzDrift', 'nzLevel', 'nzSoft', 'nzEdge'], tip: 'Clouds, smoke and energy inside the layer, or dissolve it. Add a Gradient map to color it.' },
  echo: { label: 'Echo trail', props: ['ecCount', 'ecGap', 'ecFade', 'ecColor'], tip: 'Copies of where the layer just was: sword slashes, dashes, ghosts.' },
  chroma: { label: 'Chromatic split', props: ['chAmt', 'chAngle'], tip: 'Pulls red and blue apart: glitches, impacts, lens fringes.' },
  adjust: { label: 'Color adjust', props: ['hsHue', 'hsSat', 'hsBright', 'hsContrast'], tip: 'Hue, saturation, brightness and contrast of the whole layer or group.' },
  gmap: { label: 'Gradient map', props: ['gmAmt', 'gmLow', 'gmMid', 'gmHigh'], tip: 'Recolors by brightness: dark parts take the first color, bright parts the last. Colors can be see-through.' },
  tint: { label: 'Tint', props: ['tiAmt', 'tiColor'], tip: 'Blends the layer toward one color: hit flashes, silhouettes.' },
  halftone: { label: 'Color halftone', props: ['htRadius'], tip: 'Redraws the layer as a grid of printed dots (VectorForge’s Color Halftone).' },
};
export const REP_PROPS = { linear: ['repCount', 'repOffset', 'repRot', 'repScale', 'repFade'], grid: ['repCount', 'repOffset', 'repRot', 'repScale', 'repFade'], radial: ['repCount', 'repRadius', 'repArc', 'repRot', 'repScale', 'repFade'] };
export const PT_PROPS = ['ptSpeed', 'ptDir', 'ptSpread', 'ptGravity', 'ptLife', 'ptSize', 'ptSizeEnd', 'ptColor', 'ptColorEnd', 'ptSpin', 'ptEmit'];
export function extraPropNames(L) {
  const o: any[] = [];
  if (L.type === 'particles') o.push(...PT_PROPS);
  if (L.warpOn && WARP_TYPES.includes(L.type)) o.push('warp');
  if (L.rep && L.rep.on && L.type !== 'null') o.push(...REP_PROPS[L.rep.mode || 'linear']);
  if (L.mblur) o.push('mbAngle', 'mbPhase', 'mbMix');
  if (L.follow && L.follow.path) o.push('pathProgress');
  if (L.fx) for (const k in FX_DEFS) if (L.fx[k]) o.push(...FX_DEFS[k].props);
  return o;
}
