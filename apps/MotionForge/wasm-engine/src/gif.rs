//! The GIF encoder's heavy part: frames as indexes into one palette (with ordered dithering, so still areas stay still
//! and pack well), only the part that changed, and LZW. One of these runs in each export worker.
use wasm_bindgen::prelude::*;

const BAYER: [u8; 64] = [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57,
    25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

/// How many of each 5-bit color the pixels use and the sums for their averages, added to `[n × 32768, r…, g…, b…]`.
#[wasm_bindgen]
pub fn gif_count(sums: &mut [f64], px: &[u8], step: usize) {
    if sums.len() < 4 << 15 { return; }
    for p in px.chunks_exact(4).step_by(step.max(1)) {
        if p[3] < 128 { continue; }
        let k = (p[0] as usize >> 3) << 10 | (p[1] as usize >> 3) << 5 | p[2] as usize >> 3;
        sums[k] += 1.0;
        for c in 0..3 { sums[((c + 1) << 15) + k] += p[c] as f64; }
    }
}

#[wasm_bindgen]
pub struct GifFrames { w: usize, h: usize, pal: Vec<i32>, map: Vec<i16>, clear: u8, bits: u8, see: bool, offs: [f64; 64] }

#[wasm_bindgen]
impl GifFrames {
    /// `clear`: the index that means see-through; `see`: the animation has see-through parts (each frame stands alone).
    #[wasm_bindgen(constructor)]
    pub fn new(pal: &[u8], w: usize, h: usize, clear: u8, bits: u8, dither: f64, see: bool) -> GifFrames {
        let mut offs = [0.0; 64];
        for (o, b) in offs.iter_mut().zip(BAYER) { *o = (b as f64 / 64.0 - 0.5) * dither; }
        GifFrames { w, h, pal: pal.iter().map(|v| *v as i32).collect(), map: vec![-1; 1 << 15], clear, bits, see, offs }
    }
    /// The nearest palette entry for a 5-bit color, found once.
    fn find(&mut self, k: usize) -> u8 {
        if self.map[k] >= 0 { return self.map[k] as u8; }
        let (r, g, b) = ((k >> 10 << 3) as i32 + 4, ((k >> 5 & 31) << 3) as i32 + 4, ((k & 31) << 3) as i32 + 4);
        let (mut best, mut bd) = (0, i32::MAX);
        for (i, p) in self.pal.chunks_exact(3).enumerate() {
            let (x, y, z) = (p[0] - r, p[1] - g, p[2] - b);
            let d = x * x * 3 + y * y * 4 + z * z * 2;
            if d < bd { bd = d; best = i; }
        }
        self.map[k] = best as i16;
        best as u8
    }
    /// One frame as a GIF image block, its graphic control included. `prev`: the picture before, when what hasn't
    /// changed may be left as it is (empty: none).
    pub fn frame(&mut self, px: &[u8], prev: &[u8], delay: u16) -> Vec<u8> {
        let (w, h) = (self.w, self.h);
        if px.len() < w * h * 4 { return Vec::new(); }
        let prev = (prev.len() == px.len()).then_some(prev);
        let same = |i: usize| prev.is_some_and(|p| p[i..i + 4] == px[i..i + 4]);
        // Only the part that changed (or holds anything) is written.
        let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
        for y in 0..h {
            let row = y * w * 4;
            if prev.is_some_and(|p| p[row..row + w * 4] == px[row..row + w * 4]) { continue; }
            let used = |x: usize| if prev.is_some() { !same(row + x * 4) } else { !self.see || px[row + x * 4 + 3] >= 128 };
            let Some(a) = (0..w).find(|x| used(*x)) else { continue };
            let b = (0..w).rfind(|x| used(*x)).unwrap();
            x0 = x0.min(a); x1 = x1.max(b); y0 = y0.min(y); y1 = y;
        }
        if x0 == w { (x0, y0, x1, y1) = (0, 0, 0, 0); }
        let (fw, fh) = (x1 - x0 + 1, y1 - y0 + 1);
        let mut idx = Vec::with_capacity(fw * fh);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let i = (y * w + x) * 4;
                if px[i + 3] < 128 || same(i) { idx.push(self.clear); continue; }
                let d = self.offs[(y & 7) * 8 + (x & 7)];
                // (Cut to whole numbers as they are binned, after the dither.)
                let c = |v: u8| ((v as f64 + d).clamp(0.0, 255.0) as usize) >> 3;
                idx.push(self.find(c(px[i]) << 10 | c(px[i + 1]) << 5 | c(px[i + 2])));
            }
        }
        let two = |v: usize| [v as u8, (v >> 8) as u8];
        let mut out = vec![0x21, 0xf9, 4, (if self.see { 2 } else { 1 }) << 2 | 1];
        out.extend(two(delay as usize)); out.extend([self.clear, 0, 0x2c]);
        for v in [x0, y0, fw, fh] { out.extend(two(v)); }
        out.push(0);
        out.extend(gif_lzw(&idx, self.bits.max(2)));
        out
    }
}

/// GIF's LZW, in blocks of up to 255 bytes, with the code size first and an empty block last.
#[wasm_bindgen]
pub fn gif_lzw(idx: &[u8], min: u8) -> Vec<u8> {
    let clear = 1u32 << min;
    let mut raw = Vec::with_capacity(idx.len() / 2 + 16);
    // Open addressing: (string << 8 | next byte) → its code.
    let (mut keys, mut codes) = (vec![u32::MAX; 1 << 14], vec![0u16; 1 << 14]);
    let (mut size, mut next, mut acc, mut have) = (min as u32 + 1, clear + 2, 0u64, 0u32);
    let mut put = |c: u32, size: u32, raw: &mut Vec<u8>, end: bool| {
        acc |= (c as u64) << have; have += size;
        while have >= 8 || (end && have > 0) { raw.push(acc as u8); acc >>= 8; have = have.saturating_sub(8); }
    };
    put(clear, size, &mut raw, false);
    if let Some((first, rest)) = idx.split_first() {
        let mut cur = *first as u32;
        for c in rest {
            let key = cur << 8 | *c as u32;
            let mut s = (key.wrapping_mul(0x9e37_79b1) >> 18) as usize;
            while keys[s] != u32::MAX && keys[s] != key { s = (s + 1) & 0x3fff; }
            if keys[s] == key { cur = codes[s] as u32; continue; }
            put(cur, size, &mut raw, false);
            if next < 4096 { if next == 1 << size { size += 1; } keys[s] = key; codes[s] = next as u16; next += 1; }
            else { put(clear, size, &mut raw, false); keys.fill(u32::MAX); size = min as u32 + 1; next = clear + 2; }
            cur = *c as u32;
        }
        // The decoder has one more code by now, which may need a wider one.
        put(cur, size, &mut raw, false);
        if next == 1 << size && size < 12 { size += 1; }
    }
    put(clear + 1, size, &mut raw, true);
    let mut out = Vec::with_capacity(raw.len() + raw.len() / 255 + 3);
    out.push(min);
    for b in raw.chunks(255) { out.push(b.len() as u8); out.extend_from_slice(b); }
    out.push(0);
    out
}
