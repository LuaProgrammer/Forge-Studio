// A text layer's font is a CSS family list ("Impact, system-ui, sans-serif"). Canvas needs real family names quoted
// ("Exo 2" fails without quotes) and generic ones unquoted (a quoted "system-ui" is not the system font).
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong', '-apple-system', 'blinkmacsystemfont', 'inherit']);
const names = (font: string) => font.split(',').map((n) => n.trim().replace(/^["']|["']$/g, '')).filter(Boolean);

export function cssFont(font: string | undefined): string {
  const list = names(font || '');
  if (!list.length) return 'system-ui, sans-serif';
  return list.map((n) => GENERIC.has(n.toLowerCase()) ? n : `"${n.replace(/["\\]/g, '')}"`).join(', ');
}
/** The first family of the list: what the font picker shows. */
export const primaryFamily = (font: string | undefined) => names(font || '')[0] ?? 'system-ui';
