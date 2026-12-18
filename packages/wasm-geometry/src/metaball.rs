//! Metaball's field: each body's signed distance joined with a smooth minimum on a grid, outlined by marching squares.
//! The grid (and why it works) is in `src/core/geometry/metaball.ts`, which calls this; the sums are the same.
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

struct Body { edges: Vec<[f64; 4]>, x0: f64, y0: f64, x1: f64, y1: f64 }
impl Body {
    /// Negative inside (even-odd).
    fn distance(&self, px: f64, py: f64) -> f64 {
        let (mut best, mut inside) = (f64::INFINITY, false);
        for &[ax, ay, bx, by] in &self.edges {
            let (dx, dy, wx, wy) = (bx - ax, by - ay, px - ax, py - ay);
            let l = dx * dx + dy * dy;
            let t = if l > 0.0 { (wx * dx + wy * dy) / l } else { 0.0 }.clamp(0.0, 1.0);
            let (ex, ey) = (wx - dx * t, wy - dy * t);
            let d = ex * ex + ey * ey;
            if d < best { best = d; }
            if (ay > py) != (by > py) && px < ax + ((py - ay) / (by - ay)) * dx { inside = !inside; }
        }
        let d = best.sqrt();
        if inside { -d } else { d }
    }
}

/// `bodies`: `[edge count, (ax, ay, bx, by) × count, …]`; `grid`: `[ox, oy, h, gw, gh, k, reach, round]`.
/// The outlines of "below zero" as `[count, n, x, y, …]`.
#[wasm_bindgen]
pub fn metaball_outline(bodies: &[f64], grid: &[f64]) -> Vec<f64> {
    let &[ox, oy, h, gw, gh, k, reach, round] = grid else { return vec![0.0] };
    let (gw, gh, round) = (gw as usize, gh as usize, round != 0.0);
    let mut list = Vec::new();
    let mut i = 0;
    while i < bodies.len() {
        let n = bodies[i] as usize * 4;
        let edges: Vec<[f64; 4]> = bodies[i + 1..i + 1 + n].chunks_exact(4).map(|e| [e[0], e[1], e[2], e[3]]).collect();
        let f = |j: usize, a: f64, g: fn(f64, f64) -> f64| edges.iter().fold(a, |v, e| g(v, e[j]));
        list.push(Body { x0: f(0, f64::INFINITY, f64::min), y0: f(1, f64::INFINITY, f64::min), x1: f(0, f64::NEG_INFINITY, f64::max), y1: f(1, f64::NEG_INFINITY, f64::max), edges });
        i += 1 + n;
    }
    let reach2 = reach * reach;
    let at = |px: f64, py: f64| -> f64 {
        let mut f = 1e30f64;
        for b in &list {
            let dx = if px < b.x0 { b.x0 - px } else if px > b.x1 { px - b.x1 } else { 0.0 };
            let dy = if py < b.y0 { b.y0 - py } else if py > b.y1 { py - b.y1 } else { 0.0 };
            if dx * dx + dy * dy > reach2 { continue; }
            let d = b.distance(px, py);
            let (diff, m) = if f > d { (f - d, d) } else { (d - f, f) };
            if diff >= k { f = m; continue; }
            let s = (k - diff) / k;
            f = if round { m - k * 0.5 * (1.0 + s - (1.0 - s * (s - 2.0)).sqrt()) } else { m - s * s * s * (k / 6.0) };
        }
        f
    };
    // Coarse to fine: only cells the outline can cross are sampled finely.
    const C: usize = 4;
    let (cw, ch) = ((gw - 1).div_ceil(C) + 1, (gh - 1).div_ceil(C) + 1);
    let coarse: Vec<f64> = (0..cw * ch).map(|i| at(ox + ((i % cw) * C) as f64 * h, oy + ((i / cw) * C) as f64 * h)).collect();
    let mut f = vec![f64::NAN; gw * gh];
    let safe = C as f64 * h * 0.85 * if round { 1.45 } else { 1.0 };
    let sign = |cx: usize, cy: usize| -> i8 {
        let v = [coarse[cy * cw + cx], coarse[cy * cw + cx + 1], coarse[(cy + 1) * cw + cx], coarse[(cy + 1) * cw + cx + 1]];
        if v.iter().all(|a| *a > safe) { 1 } else if v.iter().all(|a| *a < -safe) { -1 } else { 0 }
    };
    for fine in [true, false] {
        for cy in 0..ch - 1 { for cx in 0..cw - 1 {
            let u = sign(cx, cy);
            if (u == 0) != fine { continue; }
            for gy in cy * C..=((cy + 1) * C).min(gh - 1) { for gx in cx * C..=((cx + 1) * C).min(gw - 1) {
                let i = gy * gw + gx;
                if f[i].is_nan() { f[i] = if fine { at(ox + gx as f64 * h, oy + gy as f64 * h) } else { u as f64 * safe }; }
            } }
        } }
    }
    for v in &mut f { if v.is_nan() { *v = safe; } }
    outline(&f, gw, gh, ox, oy, h)
}

/// Marching squares with linear edges; saddles settled by the cell's center.
fn outline(f: &[f64], gw: usize, gh: usize, ox: f64, oy: f64, h: f64) -> Vec<f64> {
    struct Dot { x: f64, y: f64, to: [usize; 2], n: u8, seen: bool }
    let mut dots: Vec<Dot> = Vec::new();
    let mut ids: HashMap<usize, usize> = HashMap::new();
    // Edge ids: 2·corner for the edge to the right of it, + 1 for the one below.
    let mut link = |p: usize, q: usize| {
        let mut get = |id: usize| *ids.entry(id).or_insert_with(|| {
            let c = id >> 1;
            let (x, y) = ((c % gw) as f64, (c / gw) as f64);
            let (a, b) = (f[c], if id & 1 == 1 { f[c + gw] } else { f[c + 1] });
            let t = a / (a - b);
            let (x, y) = if id & 1 == 1 { (ox + x * h, oy + (y + t) * h) } else { (ox + (x + t) * h, oy + y * h) };
            dots.push(Dot { x, y, to: [usize::MAX; 2], n: 0, seen: false });
            dots.len() - 1
        });
        let (i, j) = (get(p), get(q));
        for (a, b) in [(i, j), (j, i)] { let d = &mut dots[a]; if d.n < 2 { d.to[d.n as usize] = b; d.n += 1; } }
    };
    for y in 0..gh - 1 { for x in 0..gw - 1 {
        let i = y * gw + x;
        let v = [f[i], f[i + 1], f[i + gw + 1], f[i + gw]];
        let c = v.iter().enumerate().fold(0, |c, (b, v)| if *v < 0.0 { c | 1 << b } else { c });
        let (t, b, l, r) = (i * 2, (i + gw) * 2, i * 2 + 1, (i + 1) * 2 + 1);
        let low = (v[0] + v[1] + v[2] + v[3]) / 4.0 < 0.0;
        match c {
            1 | 14 => link(l, t), 2 | 13 => link(t, r), 3 | 12 => link(l, r), 4 | 11 => link(r, b), 6 | 9 => link(t, b), 7 | 8 => link(l, b),
            5 | 10 => if (c == 5) == low { link(t, r); link(b, l) } else { link(l, t); link(r, b) },
            _ => {}
        }
    } }
    let (mut out, mut count) = (vec![0.0], 0.0);
    for start in 0..dots.len() {
        if dots[start].seen { continue; }
        let head = out.len();
        out.push(0.0);
        let (mut prev, mut cur, mut n) = (usize::MAX, start, 0);
        while !dots[cur].seen {
            let d = &mut dots[cur];
            d.seen = true;
            out.push(d.x); out.push(d.y); n += 1;
            let next = if d.to[0] != prev { d.to[0] } else { d.to[1] };
            if next == usize::MAX { break; }
            prev = cur; cur = next;
        }
        if n >= 3 { out[head] = n as f64; count += 1.0; } else { out.truncate(head); }
    }
    out[0] = count;
    out
}
