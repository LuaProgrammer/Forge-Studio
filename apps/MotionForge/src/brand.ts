// The app's name and look, from brand/brand.json (edit that file to rebrand; see brand/README.md).
// Write user-visible names as `${BRAND.name}`; saved ids (.mfproj, the 'motionforge' format, mf.* keys) stay as they are.
import brand from '../brand/brand.json';

export const BRAND = brand as { name: string; badge: string; tagline: string; description: string; themeColor: string; accentColor: string; accentColor2: string; appId: string; logo: string };
