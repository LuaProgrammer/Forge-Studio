// The app's name and look, from brand/brand.json (edit that file to rebrand; see brand/README.md).
// Write user-visible names as `${BRAND.name}`; saved ids (the .vforge format, vf.* keys) stay as they are.
import brand from '../brand/brand.json';

export const BRAND = brand as { name: string; badge: string; tagline: string; description: string; themeColor: string; accentColor: string; appId: string; logo: string };
