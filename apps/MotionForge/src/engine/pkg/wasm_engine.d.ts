/* tslint:disable */
/* eslint-disable */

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
 * Add files one at a time, then `finish`.
 */
export class ZipWriter {
    free(): void;
    [Symbol.dispose](): void;
    add(name: string, data: Uint8Array | number[]): void;
    finish(): Uint8Array;
    /**
     * `time` and `date` in MS-DOS form, stamped on every file.
     */
    constructor(time: number, date: number);
}

/**
 * `op`: 0 union, 1 intersect, 2 difference (a − b), 3 exclude (xor).
 */
export function path_boolean(a: Float64Array | number[], b: Float64Array | number[], op: number): Float64Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_speller_free: (a: number, b: number) => void;
    readonly __wbg_zipwriter_free: (a: number, b: number) => void;
    readonly path_boolean: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly speller_add: (a: number, b: number, c: number) => number;
    readonly speller_check: (a: number, b: number, c: number) => number;
    readonly speller_new: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly speller_suggest: (a: number, b: number, c: number, d: number) => [number, number];
    readonly zipwriter_add: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly zipwriter_finish: (a: number) => [number, number];
    readonly zipwriter_new: (a: number, b: number) => number;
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
