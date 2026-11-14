// The app's name, logo and sample content come from brand/brand.json (read at build time, see REBRAND.md), so the
// product can be renamed in one place. Saved keys (localStorage 'sp.*', project 'app' fields, layer ids) keep their
// values on purpose: renaming does not break anyone's files or settings.
import raw from '../../brand/brand.json';

export type AssetFileKind = 'smart-material' | 'material' | 'smart-mask' | 'generator' | 'filter' | 'brush' | 'export-preset';
export const BRAND = {
  name: raw.name as string,
  tagline: raw.tagline as string,
  /** The logo, served from app/dist/brand/ (also the window's favicon). */
  logo: '/app/brand/' + raw.logo,
  /** The sample project Library thumbnails are drawn on (Library/Presets/Sample Projects), and its camera. */
  thumbnailSample: raw.thumbnailSample as string,
  thumbnailCamera: raw.thumbnailCamera as string,
  assetExt: Object.fromEntries(Object.entries(raw.assetFiles).filter(([k]) => !k.startsWith('_'))) as Record<AssetFileKind, string>,
};
export const logoImg = (size = 16) => `<img class="brand-logo" src="${BRAND.logo}" width="${size}" height="${size}" alt="">`;
