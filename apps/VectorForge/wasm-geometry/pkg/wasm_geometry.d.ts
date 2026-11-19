/* tslint:disable */
/* eslint-disable */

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

export function engine_version(): string;

/**
 * Resolve a ring soup under a fill rule into clean exteriors + holes.
 */
export function normalize(a: Float64Array | number[], rule: number): Float64Array;

export function offset_rings(a: Float64Array | number[], rule: number, distance: number, segments: number): Float64Array;

/**
 * Simplify a closed ring (flat `[x, y, …]`). Splits at the vertex farthest from vertex 0.
 */
export function simplify_ring(ring: Float64Array | number[], tolerance: number): Float64Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly alpha_bleed: (a: number, b: number, c: any, d: number, e: number) => void;
    readonly boolean_op: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly engine_version: () => [number, number];
    readonly normalize: (a: number, b: number, c: number) => [number, number];
    readonly offset_rings: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly simplify_ring: (a: number, b: number, c: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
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
