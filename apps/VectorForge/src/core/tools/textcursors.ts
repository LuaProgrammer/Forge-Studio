// The Text tool's pointers (Inkscape 1.5): an I-beam, with a badge when a click will put the text inside the shape
// under it (a T in a box) or along its outline (a T on a curve). Dual tone, with a white halo so they show on any art.
const svg = (body: string) => `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${body}</svg>`)}") 8 12, text`;
const beam = '<path d="M5 3h6M8 3v18M5 21h6" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M5 3h6M8 3v18M5 21h6" fill="none" stroke="#111" stroke-width="1.6" stroke-linecap="round"/>';
const T = (x: number, y: number, s: number) => `<path d="M${x} ${y}h${7 * s}v${2 * s}h${-2.5 * s}v${7 * s}h${-2 * s}v${-7 * s}h${-2.5 * s}Z" fill="#111"/>`;
/** Text inside the shape under the pointer. */
export const CURSOR_TEXT_IN_SHAPE = svg(`${beam}<rect x="13.5" y="14.5" width="16" height="15" rx="3.5" fill="#fff"/><rect x="15" y="16" width="13" height="12" rx="2.5" fill="#111" opacity=".45"/>${T(18, 18.2, 1)}`);
/** Text along the outline under the pointer. */
export const CURSOR_TEXT_ON_PATH = svg(`${beam}<path d="M13 29c3-8 9-11 17-9" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M13 29c3-8 9-11 17-9" fill="none" stroke="#111" stroke-width="2.4" stroke-linecap="round" opacity=".45"/><g transform="rotate(-24 21 17)"><path d="M17 11h9v4h-2.6v7h-3.8v-7H17Z" fill="#fff"/>${T(17.8, 11.8, 1)}</g>`);
