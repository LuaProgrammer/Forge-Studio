/* @ts-self-types="./wasm_engine.d.ts" */

export class GifFrames {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        GifFramesFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_gifframes_free(ptr, 0);
    }
    /**
     * One frame as a GIF image block, its graphic control included. `prev`: the picture before, when what hasn't
     * changed may be left as it is (empty: none).
     * @param {Uint8Array | number[]} px
     * @param {Uint8Array | number[]} prev
     * @param {number} delay
     * @returns {Uint8Array}
     */
    frame(px, prev, delay) {
        const val3 = +delay;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray8ToWasm0(px, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray8ToWasm0(prev, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.gifframes_frame(this.__wbg_ptr, ptr0, len0, ptr1, len1, val3);
        var v4 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v4;
    }
    /**
     * `clear`: the index that means see-through; `see`: the animation has see-through parts (each frame stands alone).
     * @param {Uint8Array | number[]} pal
     * @param {number} w
     * @param {number} h
     * @param {number} clear
     * @param {number} bits
     * @param {number} dither
     * @param {boolean} see
     */
    constructor(pal, w, h, clear, bits, dither, see) {
        const val2 = +w;
        const val3 = +h;
        const val4 = +clear;
        const val5 = +bits;
        const val6 = +dither;
        const val7 = +see;
        const ptr0 = passArray8ToWasm0(pal, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.gifframes_new(ptr0, len0, val2, val3, val4, val5, val6, val7);
        this.__wbg_ptr = ret;
        GifFramesFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
}
if (Symbol.dispose) GifFrames.prototype[Symbol.dispose] = GifFrames.prototype.free;

export class Speller {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        SpellerFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_speller_free(ptr, 0);
    }
    /**
     * Teach it a word ("Add to dictionary").
     * @param {string} word
     * @returns {boolean}
     */
    add(word) {
        const ptr0 = passStringToWasm0(word, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.speller_add(this.__wbg_ptr, ptr0, len0);
        return ret !== 0;
    }
    /**
     * @param {string} word
     * @returns {boolean}
     */
    check(word) {
        const ptr0 = passStringToWasm0(word, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.speller_check(this.__wbg_ptr, ptr0, len0);
        return ret !== 0;
    }
    /**
     * Build from the contents of a Hunspell `.aff` and `.dic` pair.
     * @param {string} aff
     * @param {string} dic
     */
    constructor(aff, dic) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(aff, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passStringToWasm0(dic, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        const ret = wasm.speller_new(ptr0, len0, ptr1, len1);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0];
        SpellerFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Up to `max` corrections, best first.
     * @param {string} word
     * @param {number} max
     * @returns {string[]}
     */
    suggest(word, max) {
        const val2 = +max;
        const ptr0 = passStringToWasm0(word, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.speller_suggest(this.__wbg_ptr, ptr0, len0, val2);
        var v3 = getArrayJsValueFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
        return v3;
    }
}
if (Symbol.dispose) Speller.prototype[Symbol.dispose] = Speller.prototype.free;

/**
 * Add files one at a time (`take` what is ready now and then, so nothing large is ever held), then `finish`. Any number
 * of files and any total size: past 65,535 files or 4 GB the ZIP64 records are written too.
 */
export class ZipWriter {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ZipWriterFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_zipwriter_free(ptr, 0);
    }
    /**
     * @param {string} name
     * @param {Uint8Array | number[]} data
     */
    add(name, data) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passStringToWasm0(name, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        wasm.zipwriter_add(this.__wbg_ptr, ptr0, len0, ptr1, len1);
    }
    /**
     * The rest of the file.
     * @returns {Uint8Array}
     */
    finish() {
        const ptr = this.__destroy_into_raw();
        const ret = wasm.zipwriter_finish(ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
    /**
     * `time` and `date` in MS-DOS form, stamped on every file.
     * @param {number} time
     * @param {number} date
     */
    constructor(time, date) {
        const ret = wasm.zipwriter_new(time, date);
        this.__wbg_ptr = ret;
        ZipWriterFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * What is written so far, handed over.
     * @returns {Uint8Array}
     */
    take() {
        const ret = wasm.zipwriter_take(this.__wbg_ptr);
        var v1 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        return v1;
    }
}
if (Symbol.dispose) ZipWriter.prototype[Symbol.dispose] = ZipWriter.prototype.free;

/**
 * Pixelfix-style edge padding, in place on straight-alpha RGBA8.
 *
 * Every fully transparent pixel receives the average RGB of its already-coloured
 * 8-neighbours, expanding outward ring by ring (multi-source BFS) until the whole image
 * is filled. Alpha is untouched, so the image looks identical — but bilinear filtering
 * in Roblox now blends toward the edge colour instead of black.
 * @param {Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 */
export function alpha_bleed(rgba, width, height) {
    const val2 = +width;
    const val3 = +height;
    var ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_malloc);
    var len0 = WASM_VECTOR_LEN;
    wasm.alpha_bleed(ptr0, len0, rgba, val2, val3);
}

/**
 * Boolean op between two ring sets. `op`: 0 union, 1 subtract (a − b), 2 intersect, 3 exclude (xor).
 * @param {number} op
 * @param {Float64Array | number[]} a
 * @param {number} a_rule
 * @param {Float64Array | number[]} b
 * @param {number} b_rule
 * @returns {Float64Array}
 */
export function boolean_op(op, a, a_rule, b, b_rule) {
    const val3 = +op;
    const val4 = +a_rule;
    const val5 = +b_rule;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(b, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.boolean_op(val3, ptr0, len0, val4, ptr1, len1, val5);
    var v6 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v6;
}

/**
 * The areas the shapes (`[count, ringset, …]`) enclose, gaps up to `gap` closed, each a piece bigger than `min_area`.
 * @param {Float64Array | number[]} buf
 * @param {number} gap
 * @param {number} segments
 * @param {number} min_area
 * @returns {Float64Array}
 */
export function enclosed_regions(buf, gap, segments, min_area) {
    const val2 = +gap;
    const val3 = +segments;
    const val4 = +min_area;
    const ptr0 = passArrayF64ToWasm0(buf, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.enclosed_regions(ptr0, len0, val2, val3, val4);
    var v5 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v5;
}

/**
 * @returns {string}
 */
export function engine_version() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.engine_version();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

/**
 * Points `[x, y, …]` → anchors `[n, x, y, ix, iy, ox, oy, smooth, …]`.
 * @param {Float64Array | number[]} pts
 * @param {boolean} closed
 * @param {number} error
 * @param {number} corner_deg
 * @returns {Float64Array}
 */
export function fit_ring(pts, closed, error, corner_deg) {
    const val2 = +closed;
    const val3 = +error;
    const val4 = +corner_deg;
    const ptr0 = passArrayF64ToWasm0(pts, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.fit_ring(ptr0, len0, val2, val3, val4);
    var v5 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v5;
}

/**
 * How many of each 5-bit color the pixels use and the sums for their averages, added to `[n × 32768, r…, g…, b…]`.
 * @param {Float64Array} sums
 * @param {Uint8Array | number[]} px
 * @param {number} step
 */
export function gif_count(sums, px, step) {
    const val3 = +step;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(sums, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArray8ToWasm0(px, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 1, 1); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    wasm.gif_count(ptr0, len0, sums, ptr1, len1, val3);
}

/**
 * GIF's LZW, in blocks of up to 255 bytes, with the code size first and an empty block last.
 * @param {Uint8Array | number[]} idx
 * @param {number} min
 * @returns {Uint8Array}
 */
export function gif_lzw(idx, min) {
    const val2 = +min;
    const ptr0 = passArray8ToWasm0(idx, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.gif_lzw(ptr0, len0, val2);
    var v3 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v3;
}

/**
 * Color Halftone dots from RGBA pixels: `mode` 0 CMYK / 1 RGB / 2 mono; `angles` per channel in degrees; `radius`
 * the largest dot (px). Output `[channel, cx, cy, ink, …]` (ink 0…1); the app draws them in its dot shape.
 * Only the color sets the ink (a half-transparent pixel counts fully); no color at all, no dot.
 * @param {Uint8Array | number[]} rgba
 * @param {number} w
 * @param {number} h
 * @param {number} mode
 * @param {number} radius
 * @param {Float64Array | number[]} angles
 * @returns {Float32Array}
 */
export function halftone_dots(rgba, w, h, mode, radius, angles) {
    const val3 = +w;
    const val4 = +h;
    const val5 = +mode;
    const val6 = +radius;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(angles, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.halftone_dots(ptr0, len0, val3, val4, val5, val6, ptr1, len1);
    var v7 = getArrayF32FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v7;
}

/**
 * The coverage as a hard-edged mask, in place: any alpha → fully on.
 * @param {Uint8Array} rgba
 */
export function hard_mask(rgba) {
    var ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_malloc);
    var len0 = WASM_VECTOR_LEN;
    wasm.hard_mask(ptr0, len0, rgba);
}

/**
 * `fx`: exposure, contrast, highlights, shadows, saturation, temperature, tint, hue, grayscale, sepia, invert,
 * posterize, vignette (each as the panel shows it, 0 = off).
 * @param {Uint8Array} px
 * @param {number} w
 * @param {number} h
 * @param {Float64Array | number[]} fx
 */
export function image_fx(px, w, h, fx) {
    const val3 = +w;
    const val4 = +h;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(px, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(fx, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    wasm.image_fx(ptr0, len0, px, val3, val4, ptr1, len1);
}

/**
 * Trace Bitmap: the "on" pixels (mask value 1) outlined along pixel edges as closed rings (holes the other way).
 * @param {Uint8Array | number[]} mask
 * @param {number} w
 * @param {number} h
 * @returns {Float64Array}
 */
export function mask_rings(mask, w, h) {
    const val2 = +w;
    const val3 = +h;
    const ptr0 = passArray8ToWasm0(mask, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.mask_rings(ptr0, len0, val2, val3);
    var v4 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v4;
}

/**
 * Mesh gradient pixels: `pts` `[x, y, …]` in 0…1 of the box ((rows+1) × (cols+1) points, row by row), `colors`
 * `[r, g, b, a, …]` (0…255, a 0…1) per point. W × H RGBA.
 * @param {Float64Array | number[]} pts
 * @param {Float64Array | number[]} colors
 * @param {number} rows
 * @param {number} cols
 * @param {number} w
 * @param {number} h
 * @returns {Uint8Array}
 */
export function mesh_raster(pts, colors, rows, cols, w, h) {
    const val3 = +rows;
    const val4 = +cols;
    const val5 = +w;
    const val6 = +h;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(pts, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(colors, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.mesh_raster(ptr0, len0, ptr1, len1, val3, val4, val5, val6);
    var v7 = getArrayU8FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    return v7;
}

/**
 * `bodies`: `[edge count, (ax, ay, bx, by) × count, …]`; `grid`: `[ox, oy, h, gw, gh, k, reach, round]`.
 * The outlines of "below zero" as `[count, n, x, y, …]`.
 * @param {Float64Array | number[]} bodies
 * @param {Float64Array | number[]} grid
 * @returns {Float64Array}
 */
export function metaball_outline(bodies, grid) {
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(bodies, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(grid, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.metaball_outline(ptr0, len0, ptr1, len1);
    var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v3;
}

/**
 * Resolve a ring soup under a fill rule into clean exteriors + holes.
 * @param {Float64Array | number[]} a
 * @param {number} rule
 * @returns {Float64Array}
 */
export function normalize(a, rule) {
    const val2 = +rule;
    const ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.normalize(ptr0, len0, val2);
    var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v3;
}

/**
 * @param {Float64Array | number[]} a
 * @param {number} rule
 * @param {number} distance
 * @param {number} segments
 * @returns {Float64Array}
 */
export function offset_rings(a, rule, distance, segments) {
    const val2 = +rule;
    const val3 = +distance;
    const val4 = +segments;
    const ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.offset_rings(ptr0, len0, val2, val3, val4);
    var v5 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v5;
}

/**
 * Sprite sheet packing: sizes `[w, h, …]`, a sheet at most `max_w` wide, `pad` around each. Skyline bottom-left,
 * tallest first. Output `[sheet_w, sheet_h, x, y, …]` (positions in the input order).
 * @param {Float64Array | number[]} sizes
 * @param {number} max_w
 * @param {number} pad
 * @returns {Float64Array}
 */
export function pack_rects(sizes, max_w, pad) {
    const val2 = +max_w;
    const val3 = +pad;
    const ptr0 = passArrayF64ToWasm0(sizes, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.pack_rects(ptr0, len0, val2, val3);
    var v4 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v4;
}

/**
 * `op`: 0 union, 1 intersect, 2 difference (a − b), 3 exclude (xor).
 * @param {Float64Array | number[]} a
 * @param {Float64Array | number[]} b
 * @param {number} op
 * @returns {Float64Array}
 */
export function path_boolean(a, b, op) {
    const val3 = +op;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(a, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(b, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.path_boolean(ptr0, len0, ptr1, len1, val3);
    var v4 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v4;
}

/**
 * Average blocks of `n` × `n` pixels, in place.
 * @param {Uint8Array} px
 * @param {number} w
 * @param {number} h
 * @param {number} n
 */
export function pixelate(px, w, h, n) {
    const val2 = +w;
    const val3 = +h;
    const val4 = +n;
    var ptr0 = passArray8ToWasm0(px, wasm.__wbindgen_malloc);
    var len0 = WASM_VECTOR_LEN;
    wasm.pixelate(ptr0, len0, px, val2, val3, val4);
}

/**
 * Every region the shapes make where they overlap: input `[count, ringset, ringset, …]` (each in the ring-set
 * format, bottom shape first); output `[count, top, ringset, …]` — one connected piece per entry, `top` = the topmost
 * shape covering it. Slivers under `min_area` are dropped.
 * @param {Float64Array | number[]} buf
 * @param {number} min_area
 * @returns {Float64Array}
 */
export function planar_regions(buf, min_area) {
    const val2 = +min_area;
    const ptr0 = passArrayF64ToWasm0(buf, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.planar_regions(ptr0, len0, val2);
    var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v3;
}

/**
 * Simplify a closed ring (flat `[x, y, …]`). Splits at the vertex farthest from vertex 0.
 * @param {Float64Array | number[]} ring
 * @param {number} tolerance
 * @returns {Float64Array}
 */
export function simplify_ring(ring, tolerance) {
    const val2 = +tolerance;
    const ptr0 = passArrayF64ToWasm0(ring, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.simplify_ring(ptr0, len0, val2);
    var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v3;
}

/**
 * A ring soup (even-odd) as its connected pieces.
 * @param {Float64Array | number[]} buf
 * @returns {Float64Array}
 */
export function split_components(buf) {
    const ptr0 = passArrayF64ToWasm0(buf, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.split_components(ptr0, len0);
    var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v2;
}

/**
 * The area a stroke of `width` paints along polylines: `join` 0 miter / 1 round / 2 bevel (miter past
 * `miter_limit`, measured like SVG, becomes bevel), `cap` 0 butt / 1 round / 2 square. A non-zero-cleaned ring set.
 * @param {Float64Array | number[]} buf
 * @param {number} width
 * @param {number} join
 * @param {number} cap
 * @param {number} miter_limit
 * @returns {Float64Array}
 */
export function stroke_polylines(buf, width, join, cap, miter_limit) {
    const val2 = +width;
    const val3 = +join;
    const val4 = +cap;
    const val5 = +miter_limit;
    const ptr0 = passArrayF64ToWasm0(buf, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.stroke_polylines(ptr0, len0, val2, val3, val4, val5);
    var v6 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v6;
}

/**
 * Trace an RGBA picture into colored layers (layer format, bottom first).
 * `params`: `[mode, threshold, edge, scans, invert, speckle, cornerDeg, smooth, stack, removeBg, edgeBg, ignoreR, ignoreG, ignoreB, blur]`
 * with mode 0 alpha, 1 brightness, 2 edges, 3 colors, 4 brightness steps, 5 grays; ignore = -1 for the lightest.
 * @param {Uint8Array | number[]} rgba
 * @param {number} w
 * @param {number} h
 * @param {Float64Array | number[]} params
 * @returns {Float64Array}
 */
export function trace_bitmap(rgba, w, h, params) {
    const val3 = +w;
    const val4 = +h;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArray8ToWasm0(rgba, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(params, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
        throw e;
    }
    const ret = wasm.trace_bitmap(ptr0, len0, val3, val4, ptr1, len1);
    var v5 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v5;
}

/**
 * Fitted outlines of `field > iso` (sub-path format). `field` is sampled at pixel centers.
 * @param {Float32Array | number[]} field
 * @param {number} w
 * @param {number} h
 * @param {number} iso
 * @param {number} corner_deg
 * @param {number} smooth
 * @param {number} speckle
 * @returns {Float64Array}
 */
export function trace_field(field, w, h, iso, corner_deg, smooth, speckle) {
    const val2 = +w;
    const val3 = +h;
    const val4 = +iso;
    const val5 = +corner_deg;
    const val6 = +smooth;
    const val7 = +speckle;
    const ptr0 = passArrayF32ToWasm0(field, wasm.__wbindgen_malloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.trace_field(ptr0, len0, val2, val3, val4, val5, val6, val7);
    var v8 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v8;
}

/**
 * A variable-width stroke (the Width tool): polyline `[x, y, …]` with a half width per point. Each segment is a
 * trapezoid, each inner point a round join of its own width; all unioned (non-zero).
 * @param {Float64Array | number[]} pts
 * @param {boolean} closed
 * @param {Float64Array | number[]} half
 * @returns {Float64Array}
 */
export function width_outline(pts, closed, half) {
    const val3 = +closed;
    let ptr0, len0, ptr1, len1;
    try {
        ptr0 = passArrayF64ToWasm0(pts, wasm.__wbindgen_malloc);
        len0 = WASM_VECTOR_LEN;
        ptr1 = passArrayF64ToWasm0(half, wasm.__wbindgen_malloc);
        len1 = WASM_VECTOR_LEN;
    } catch (e) {
        if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
        if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
        throw e;
    }
    const ret = wasm.width_outline(ptr0, len0, val3, ptr1, len1);
    var v4 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
    wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
    return v4;
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_copy_to_typed_array_680b191e71920dc1: function(arg0, arg1, arg2) {
            new Uint8Array(arg2.buffer, arg2.byteOffset, arg2.byteLength).set(getArrayU8FromWasm0(arg0, arg1));
        },
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_generic_0000000000000001: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./wasm_engine_bg.js": import0,
    };
}

const GifFramesFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_gifframes_free(ptr, 1));
const SpellerFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_speller_free(ptr, 1));
const ZipWriterFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_zipwriter_free(ptr, 1));

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayJsValueFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    const mem = getDataViewMemory0();
    const result = [];
    for (let i = ptr; i < ptr + 4 * len; i += 4) {
        result.push(wasm.__wbindgen_externrefs.get(mem.getUint32(i, true)));
    }
    wasm.__externref_drop_slice(ptr, len);
    return result;
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat32ArrayMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('wasm_engine_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
