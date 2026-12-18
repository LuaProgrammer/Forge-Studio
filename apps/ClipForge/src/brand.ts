// The app's name, colors and ids: one home, brand/brand.json (`npm run brand` writes it into the files that can't import it).
import brand from '../brand/brand.json';
export const BRAND = brand as { name: string; badge: string; tagline: string; description: string; themeColor: string; accentColor: string; accentColor2: string; appId: string };
declare const __APP_VERSION__: string;
export const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
