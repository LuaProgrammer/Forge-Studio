/* tslint:disable */
/* eslint-disable */

export class GifFrames {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * One frame as a GIF image block, its graphic control included. `prev`: the picture before, when what hasn't
     * changed may be left as it is (empty: none).
     */
    frame(px: Uint8Array | number[], prev: Uint8Array | number[], delay: number): Uint8Array;
    /**
     * `clear`: the index that means see-through; `see`: the animation has see-through parts (each frame stands alone).
     */
    constructor(pal: Uint8Array | number[], w: number, h: number, clear: number, bits: number, dither: number, see: boolean);
}

export class Speller {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Teach it a word ("Add to dictionary").
     */
    add(word: string): boolean;
    check(word: string): boolean;
    /**
     * Build from the contents of a Hunspell `.aff` and `.dic` pair.
     */
    constructor(aff: string, dic: string);
    /**
     * Up to `max` corrections, best first.
     */
    suggest(word: string, max: number): string[];
}

/**
 * Add files one at a time (`take` what is ready now and then, so nothing large is ever held), then `finish`. Any number
 * of files and any total size: past 65,535 files or 4 GB the ZIP64 records are written too.
 */
export class ZipWriter {
    free(): void;
    [Symbol.dispose](): void;
    add(name: string, data: Uint8Array | number[]): void;
    /**
     * The rest of the file.
     */
    finish(): Uint8Array;
    /**
     * `time` and `date` in MS-DOS form, stamped on every file.
     */
    constructor(time: number, date: number);
    /**
     * What is written so far, handed over.
     */
    take(): Uint8Array;
}

/**
 * Pixelfix-style edge padding, in place on straight-alpha RGBA8.
 *
 * Every fully transparent pixel receives the average RGB of its already-coloured
 * 8-neighbours, expanding outward ring by ring (multi-source BFS) until the whole image
 * is filled. Alpha is untouched, so the image looks identical — but bilinear filtering
 * in Roblox now blends toward the edge colour instead of black.
 */
export function alpha_bleed(rgba: Uint8Array, width: number, height: number): void;

/**
 * Boolean op between two ring sets. `op`: 0 union, 1 subtract (a − b), 2 intersect, 3 exclude (xor).
 */
export function boolean_op(op: number, a: Float64Array | number[], a_rule: number, b: Float64Array | number[], b_rule: number): Float64Array;

/**
 * The areas the shapes (`[count, ringset, …]`) enclose, gaps up to `gap` closed, each a piece bigger than `min_area`.
 */
export function enclosed_regions(buf: Float64Array | number[], gap: number, segments: number, min_area: number): Float64Array;

export function engine_version(): string;

/**
 * Points `[x, y, …]` → anchors `[n, x, y, ix, iy, ox, oy, smooth, …]`.
 */
export function fit_ring(pts: Float64Array | number[], closed: boolean, error: number, corner_deg: number): Float64Array;

/**
 * How many of each 5-bit color the pixels use and the sums for their averages, added to `[n × 32768, r…, g…, b…]`.
 */
export function gif_count(sums: Float64Array, px: Uint8Array | number[], step: number): void;

/**
 * GIF's LZW, in blocks of up to 255 bytes, with the code size first and an empty block last.
 */
export function gif_lzw(idx: Uint8Array | number[], min: number): Uint8Array;

/**
 * Color Halftone dots from RGBA pixels: `mode` 0 CMYK / 1 RGB / 2 mono; `angles` per channel in degrees; `radius`
 * the largest dot (px). Output `[channel, cx, cy, ink, …]` (ink 0…1); the app draws them in its dot shape.
 * Only the color sets the ink (a half-transparent pixel counts fully); no color at all, no dot.
 */
export function halftone_dots(rgba: Uint8Array | number[], w: number, h: number, mode: number, radius: number, angles: Float64Array | number[]): Float32Array;

/**
 * The coverage as a hard-edged mask, in place: any alpha → fully on.
 */
export function hard_mask(rgba: Uint8Array): void;

/**
 * `fx`: exposure, contrast, highlights, shadows, saturation, temperature, tint, hue, grayscale, sepia, invert,
 * posterize, vignette (each as the panel shows it, 0 = off).
 */
export function image_fx(px: Uint8Array, w: number, h: number, fx: Float64Array | number[]): void;

/**
 * Trace Bitmap: the "on" pixels (mask value 1) outlined along pixel edges as closed rings (holes the other way).
 */
export function mask_rings(mask: Uint8Array | number[], w: number, h: number): Float64Array;

/**
 * Mesh gradient pixels: `pts` `[x, y, …]` in 0…1 of the box ((rows+1) × (cols+1) points, row by row), `colors`
 * `[r, g, b, a, …]` (0…255, a 0…1) per point. W × H RGBA.
 */
export function mesh_raster(pts: Float64Array | number[], colors: Float64Array | number[], rows: number, cols: number, w: number, h: number): Uint8Array;

/**
 * `bodies`: `[edge count, (ax, ay, bx, by) × count, …]`; `grid`: `[ox, oy, h, gw, gh, k, reach, round]`.
 * The outlines of "below zero" as `[count, n, x, y, …]`.
 */
export function metaball_outline(bodies: Float64Array | number[], grid: Float64Array | number[]): Float64Array;

/**
 * Resolve a ring soup under a fill rule into clean exteriors + holes.
 */
export function normalize(a: Float64Array | number[], rule: number): Float64Array;

export function offset_rings(a: Float64Array | number[], rule: number, distance: number, segments: number): Float64Array;

/**
 * Sprite sheet packing: sizes `[w, h, …]`, a sheet at most `max_w` wide, `pad` around each. Skyline bottom-left,
 * tallest first. Output `[sheet_w, sheet_h, x, y, …]` (positions in the input order).
 */
export function pack_rects(sizes: Float64Array | number[], max_w: number, pad: number): Float64Array;

/**
 * `op`: 0 union, 1 intersect, 2 difference (a − b), 3 exclude (xor).
 */
export function path_boolean(a: Float64Array | number[], b: Float64Array | number[], op: number): Float64Array;

/**
 * Average blocks of `n` × `n` pixels, in place.
 */
export function pixelate(px: Uint8Array, w: number, h: number, n: number): void;

/**
 * Every region the shapes make where they overlap: input `[count, ringset, ringset, …]` (each in the ring-set
 * format, bottom shape first); output `[count, top, ringset, …]` — one connected piece per entry, `top` = the topmost
 * shape covering it. Slivers under `min_area` are dropped.
 */
export function planar_regions(buf: Float64Array | number[], min_area: number): Float64Array;

/**
 * Simplify a closed ring (flat `[x, y, …]`). Splits at the vertex farthest from vertex 0.
 */
export function simplify_ring(ring: Float64Array | number[], tolerance: number): Float64Array;

/**
 * A ring soup (even-odd) as its connected pieces.
 */
export function split_components(buf: Float64Array | number[]): Float64Array;

/**
 * The area a stroke of `width` paints along polylines: `join` 0 miter / 1 round / 2 bevel (miter past
 * `miter_limit`, measured like SVG, becomes bevel), `cap` 0 butt / 1 round / 2 square. A non-zero-cleaned ring set.
 */
export function stroke_polylines(buf: Float64Array | number[], width: number, join: number, cap: number, miter_limit: number): Float64Array;

/**
 * Trace an RGBA picture into colored layers (layer format, bottom first).
 * `params`: `[mode, threshold, edge, scans, invert, speckle, cornerDeg, smooth, stack, removeBg, edgeBg, ignoreR, ignoreG, ignoreB, blur]`
 * with mode 0 alpha, 1 brightness, 2 edges, 3 colors, 4 brightness steps, 5 grays; ignore = -1 for the lightest.
 */
export function trace_bitmap(rgba: Uint8Array | number[], w: number, h: number, params: Float64Array | number[]): Float64Array;

/**
 * Fitted outlines of `field > iso` (sub-path format). `field` is sampled at pixel centers.
 */
export function trace_field(field: Float32Array | number[], w: number, h: number, iso: number, corner_deg: number, smooth: number, speckle: number): Float64Array;

/**
 * A variable-width stroke (the Width tool): polyline `[x, y, …]` with a half width per point. Each segment is a
 * trapezoid, each inner point a round join of its own width; all unioned (non-zero).
 */
export function width_outline(pts: Float64Array | number[], closed: boolean, half: Float64Array | number[]): Float64Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_gifframes_free: (a: number, b: number) => void;
    readonly __wbg_speller_free: (a: number, b: number) => void;
    readonly __wbg_zipwriter_free: (a: number, b: number) => void;
    readonly alpha_bleed: (a: number, b: number, c: any, d: number, e: number) => void;
    readonly boolean_op: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly enclosed_regions: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly engine_version: () => [number, number];
    readonly fit_ring: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly gif_count: (a: number, b: number, c: any, d: number, e: number, f: number) => void;
    readonly gif_lzw: (a: number, b: number, c: number) => [number, number];
    readonly gifframes_frame: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly gifframes_new: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => number;
    readonly halftone_dots: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly hard_mask: (a: number, b: number, c: any) => void;
    readonly image_fx: (a: number, b: number, c: any, d: number, e: number, f: number, g: number) => void;
    readonly mask_rings: (a: number, b: number, c: number, d: number) => [number, number];
    readonly mesh_raster: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly metaball_outline: (a: number, b: number, c: number, d: number) => [number, number];
    readonly normalize: (a: number, b: number, c: number) => [number, number];
    readonly offset_rings: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly pack_rects: (a: number, b: number, c: number, d: number) => [number, number];
    readonly path_boolean: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly pixelate: (a: number, b: number, c: any, d: number, e: number, f: number) => void;
    readonly planar_regions: (a: number, b: number, c: number) => [number, number];
    readonly simplify_ring: (a: number, b: number, c: number) => [number, number];
    readonly speller_add: (a: number, b: number, c: number) => number;
    readonly speller_check: (a: number, b: number, c: number) => number;
    readonly speller_new: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly speller_suggest: (a: number, b: number, c: number, d: number) => [number, number];
    readonly split_components: (a: number, b: number) => [number, number];
    readonly stroke_polylines: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly trace_bitmap: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly trace_field: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly width_outline: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly zipwriter_add: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly zipwriter_finish: (a: number) => [number, number];
    readonly zipwriter_new: (a: number, b: number) => number;
    readonly zipwriter_take: (a: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
