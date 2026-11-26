// Lorem Ipsum (Extensions › Text › Lorem Ipsum…): placeholder text as words, sentences or paragraphs. Pure and
// seeded, so the same settings always give the same text (and tests can check it).
//  • Classic: the usual "Lorem ipsum dolor sit amet…" pseudo-Latin, shuffled from its word list.
//  • Cicero: the real passage it comes from (de Finibus 1.10.32–33, public domain), in order, repeated as needed.
//  • Short words / Long words: the classic list filtered by length, for testing tight or wide text boxes.

export type LoremUnit = 'words' | 'sentences' | 'paragraphs';
export type LoremStyle = 'classic' | 'cicero' | 'short' | 'long';
export interface LoremOptions {
  unit: LoremUnit;
  count: number;
  style?: LoremStyle;
  /** Start with "Lorem ipsum dolor sit amet, consectetur adipiscing elit". Default on. */
  classicStart?: boolean;
  /** Words per sentence and sentences per paragraph (ranges). */
  sentenceWords?: [number, number];
  paragraphSentences?: [number, number];
  /** Same seed, same text. */
  seed?: number;
  /** Between paragraphs (default a blank line). */
  paragraphBreak?: string;
  /** Leave out the final period of each sentence (handy for button labels and titles). */
  noPunctuation?: boolean;
  /** Letter case of the result. */
  case?: 'sentence' | 'lower' | 'upper' | 'title';
}

const CLASSIC = ('lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ' +
  'ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat duis aute irure dolor in ' +
  'reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt in ' +
  'culpa qui officia deserunt mollit anim id est laborum curabitur pretium tincidunt lacus nulla gravida orci a odio nullam varius turpis ' +
  'et commodo pharetra est eros bibendum elit nec luctus magna felis sollicitudin mauris integer in mauris eu nibh euismod gravida duis ' +
  'ac tellus et risus vulputate vehicula donec lobortis risus a elit etiam tempor ut ullamcorper ligula eu tempor congue eros est ' +
  'euismod turpis id tincidunt sapien risus a quam maecenas fermentum consequat mi donec fermentum pellentesque malesuada nulla a mi ' +
  'duis sapien sem aliquet nec commodo eget consequat quis neque aliquam faucibus elit ut dictum aliquet felis nisl adipiscing sapien ' +
  'sed malesuada diam lacus eget erat cras mollis scelerisque nunc nullam arcu aliquam consequat curabitur augue lorem dapibus quis ' +
  'laoreet et pretium ac nisi aenean magna nisl mollis quis molestie eu feugiat in orci in hac habitasse platea dictumst').split(' ');
const WORDS = [...new Set(CLASSIC)];

/** de Finibus Bonorum et Malorum 1.10.32–33 (45 BC), the source of the classic text. */
export const CICERO = 'Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, ' +
  'eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo. Nemo enim ipsam voluptatem quia ' +
  'voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos qui ratione voluptatem sequi nesciunt. Neque ' +
  'porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit, sed quia non numquam eius modi tempora ' +
  'incidunt ut labore et dolore magnam aliquam quaerat voluptatem. Ut enim ad minima veniam, quis nostrum exercitationem ullam ' +
  'corporis suscipit laboriosam, nisi ut aliquid ex ea commodi consequatur? Quis autem vel eum iure reprehenderit qui in ea voluptate ' +
  'velit esse quam nihil molestiae consequatur, vel illum qui dolorem eum fugiat quo voluptas nulla pariatur? At vero eos et accusamus ' +
  'et iusto odio dignissimos ducimus qui blanditiis praesentium voluptatum deleniti atque corrupti quos dolores et quas molestias ' +
  'excepturi sint occaecati cupiditate non provident, similique sunt in culpa qui officia deserunt mollitia animi, id est laborum et ' +
  'dolorum fuga. Et harum quidem rerum facilis est et expedita distinctio. Nam libero tempore, cum soluta nobis est eligendi optio ' +
  'cumque nihil impedit quo minus id quod maxime placeat facere possimus, omnis voluptas assumenda est, omnis dolor repellendus.';

const START = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur', 'adipiscing', 'elit'];

/** A small fast seeded random generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** Generate the text. */
export function lorem(o: LoremOptions): string {
  const count = Math.max(0, Math.floor(o.count));
  if (!count) return '';
  const style = o.style ?? 'classic';
  const rand = rng(o.seed ?? 1);
  const between = (r: [number, number]) => r[0] + Math.floor(rand() * (Math.max(r[0], r[1]) - r[0] + 1));
  const sw = o.sentenceWords ?? [6, 14], ps = o.paragraphSentences ?? [3, 6];
  const pool = style === 'short' ? WORDS.filter((w) => w.length <= 4) : style === 'long' ? WORDS.filter((w) => w.length >= 7) : WORDS;
  // Cicero reads the passage in order (words keep their own commas); the others draw words at random.
  const cic = CICERO.replace(/[.?]/g, '').split(/\s+/);
  let ci = 0;
  let lastWord = '';
  const next = () => {
    if (style === 'cicero') { const w = cic[ci % cic.length]; ci++; return w.toLowerCase(); }
    let w = pool[Math.floor(rand() * pool.length)];
    if (w === lastWord) w = pool[(pool.indexOf(w) + 1) % pool.length];
    lastWord = w;
    return w;
  };
  const useStart = o.classicStart !== false && style !== 'cicero';
  let started = false;
  const words = (n: number) => {
    const out: string[] = [];
    if (useStart && !started) { started = true; out.push(...START.slice(0, n)); }
    while (out.length < n) out.push(next());
    return out;
  };
  const sentence = () => {
    const n = between(sw);
    const ws = words(n).map((w) => w.replace(/,$/, ''));
    // A comma after a word or two in longer sentences, like real prose.
    if (ws.length > 7) { const at = 2 + Math.floor(rand() * (ws.length - 5)); ws[at] += ','; }
    if (useStart && ws[0] === 'lorem' && ws[4] === 'amet' && ws.length > 5) ws[4] = 'amet,';
    return cap(ws.join(' ')) + (o.noPunctuation ? '' : '.');
  };
  let text: string;
  if (o.unit === 'words') {
    const ws = words(count).map((w) => w.replace(/,$/, ''));
    text = cap(ws.join(' ')) + (o.noPunctuation || count < 3 ? '' : '.');
  } else if (o.unit === 'sentences') {
    text = Array.from({ length: count }, sentence).join(' ');
  } else {
    text = Array.from({ length: count }, () => Array.from({ length: between(ps) }, sentence).join(' ')).join(o.paragraphBreak ?? '\n\n');
  }
  switch (o.case) {
    case 'lower': return text.toLowerCase();
    case 'upper': return text.toUpperCase();
    case 'title': return text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    default: return text;
  }
}

/** Word, sentence and character counts of a text (for the dialog's readout). */
export function textStats(t: string) {
  const words = t.trim() ? t.trim().split(/\s+/).length : 0;
  return { words, chars: t.length, sentences: (t.match(/[.?!](\s|$)/g) ?? []).length || (words ? 1 : 0), paragraphs: t.trim() ? t.trim().split(/\n\s*\n/).length : 0 };
}
