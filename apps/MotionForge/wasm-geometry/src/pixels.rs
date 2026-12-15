//! Picture fills: the Image panel's adjustments, in place on straight-alpha RGBA. The same sums in the same order as
//! `src/core/paint/imagefx.ts`, so a picture looks the same whichever one ran.
use wasm_bindgen::prelude::*;

/// What a `Uint8ClampedArray` does with a number: clamped, halves to the even one.
#[inline] fn byte(v: f64) -> u8 { v.clamp(0.0, 255.0).round_ties_even() as u8 }

/// `fx`: exposure, contrast, highlights, shadows, saturation, temperature, tint, hue, grayscale, sepia, invert,
/// posterize, vignette (each as the panel shows it, 0 = off).
#[wasm_bindgen]
pub fn image_fx(px: &mut [u8], w: u32, h: u32, fx: &[f64]) {
    let g = |i: usize| fx.get(i).copied().unwrap_or(0.0);
    let exp = 2f64.powf(g(0) / 50.0);
    let con = g(1) / 100.0;
    let cf = if con >= 0.0 { 1.0 + con * 2.0 } else { 1.0 + con };
    let (hi, sh) = (g(2) / 100.0, g(3) / 100.0);
    let sat = 1.0 + g(4) / 100.0 * if g(4) > 0.0 { 1.5 } else { 1.0 };
    let (temp, tint) = (g(5) / 100.0 * 40.0, g(6) / 100.0 * 40.0);
    let hue = g(7) * std::f64::consts::PI / 180.0;
    let (hc, hs) = (hue.cos(), hue.sin());
    let m = [
        0.213 + hc * 0.787 - hs * 0.213, 0.715 - hc * 0.715 - hs * 0.715, 0.072 - hc * 0.072 + hs * 0.928,
        0.213 - hc * 0.213 + hs * 0.143, 0.715 + hc * 0.285 + hs * 0.140, 0.072 - hc * 0.072 - hs * 0.283,
        0.213 - hc * 0.213 - hs * 0.787, 0.715 - hc * 0.715 + hs * 0.715, 0.072 + hc * 0.928 + hs * 0.072,
    ];
    let (gray, sep, inv) = (g(8) / 100.0, g(9) / 100.0, g(10) / 100.0);
    let post = if g(11) > 0.0 { (32.0 - g(11) / 100.0 * 30.0 + 0.5).floor().max(2.0) } else { 0.0 };
    let vig = g(12) / 100.0;
    let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
    let rmax = { let r = (cx * cx + cy * cy).sqrt(); if r == 0.0 { 1.0 } else { r } };
    let luma = |r: f64, g: f64, b: f64| 0.299 * r + 0.587 * g + 0.114 * b;
    let w = w.max(1) as usize;
    let adjust = |c: &[u8]| -> [f64; 3] {
        let (mut r, mut gg, mut b) = (c[0] as f64, c[1] as f64, c[2] as f64);
        if exp != 1.0 { r *= exp; gg *= exp; b *= exp; }
        if hi != 0.0 || sh != 0.0 {
            let l = luma(r, gg, b) / 255.0;
            let k = 1.0 + hi * (l - 0.5).max(0.0) * 1.6 + sh * (0.5 - l).max(0.0) * 2.4;
            r *= k; gg *= k; b *= k;
        }
        if cf != 1.0 { r = (r - 128.0) * cf + 128.0; gg = (gg - 128.0) * cf + 128.0; b = (b - 128.0) * cf + 128.0; }
        if temp != 0.0 || tint != 0.0 { r += temp; b -= temp; gg -= tint; r += tint * 0.5; b += tint * 0.5; }
        if hue != 0.0 { let (x, y, z) = (r, gg, b); r = m[0] * x + m[1] * y + m[2] * z; gg = m[3] * x + m[4] * y + m[5] * z; b = m[6] * x + m[7] * y + m[8] * z; }
        if sat != 1.0 { let l = luma(r, gg, b); r = l + (r - l) * sat; gg = l + (gg - l) * sat; b = l + (b - l) * sat; }
        if gray != 0.0 { let l = luma(r, gg, b); r += (l - r) * gray; gg += (l - gg) * gray; b += (l - b) * gray; }
        if sep != 0.0 {
            let (x, y, z) = (0.393 * r + 0.769 * gg + 0.189 * b, 0.349 * r + 0.686 * gg + 0.168 * b, 0.272 * r + 0.534 * gg + 0.131 * b);
            r += (x - r) * sep; gg += (y - gg) * sep; b += (z - b) * sep;
        }
        if inv != 0.0 { r += (255.0 - 2.0 * r) * inv; gg += (255.0 - 2.0 * gg) * inv; b += (255.0 - 2.0 * b) * inv; }
        if post != 0.0 { let q = 255.0 / (post - 1.0); let f = |v: f64| (v.clamp(0.0, 255.0) / q + 0.5).floor() * q; r = f(r); gg = f(gg); b = f(b); }
        [r, gg, b]
    };
    if vig == 0.0 {
        for c in px.chunks_exact_mut(4) { let v = adjust(c); for k in 0..3 { c[k] = byte(v[k]); } }
        return;
    }
    // The vignette is the same left and right of the middle, and above and below: worked out for one quarter. (Column 0
    // and row 0 mirror onto the one past the end, so they only serve themselves.)
    let h = px.len() / 4 / w;
    let mut shade = vec![1.0f64; w / 2 + 1];
    for y in 0..=h / 2 {
        for (x, k) in shade.iter_mut().enumerate() {
            let (dx, dy) = (x as f64 - cx, y as f64 - cy);
            let t = (((dx * dx + dy * dy).sqrt() / rmax - 0.35) / 0.65).clamp(0.0, 1.0);
            *k = if t > 0.0 { 1.0 - vig * t.powf(1.6) } else { 1.0 };
        }
        for yy in [y, h - y] {
            if yy >= h { continue; }
            for (x, c) in px[yy * w * 4..(yy + 1) * w * 4].chunks_exact_mut(4).enumerate() {
                let (v, k) = (adjust(c), shade[x.min(w - x)]);
                for j in 0..3 { c[j] = byte(v[j] * k); }
            }
            if y == h - y { break; }
        }
    }
}

/// Average blocks of `n` × `n` pixels, in place.
#[wasm_bindgen]
pub fn pixelate(px: &mut [u8], w: u32, h: u32, n: u32) {
    let (w, h, n) = (w as usize, h as usize, n as usize);
    if n <= 1 || px.len() < w * h * 4 { return; }
    for by in (0..h).step_by(n) {
        for bx in (0..w).step_by(n) {
            let (ex, ey) = ((bx + n).min(w), (by + n).min(h));
            let mut s = [0u64; 4];
            for y in by..ey { for p in px[(y * w + bx) * 4..(y * w + ex) * 4].chunks_exact(4) { for k in 0..4 { s[k] += p[k] as u64; } } }
            let c = ((ex - bx) * (ey - by)) as f64;
            let v = s.map(|t| byte(t as f64 / c));
            for y in by..ey { for p in px[(y * w + bx) * 4..(y * w + ex) * 4].chunks_exact_mut(4) { p.copy_from_slice(&v); } }
        }
    }
}
