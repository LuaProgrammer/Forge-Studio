//! VectorForge geometry engine (Rust → WebAssembly).
//!
//! * Path booleans (union / subtract / intersect / exclude) with real non-zero and even-odd
//!   fill rules, built on `geo`'s robust i_overlay backend.
//! * Path offsetting (outset / inset) as an exact Minkowski buffer of the polygon boundary.
//! * Ramer–Douglas–Peucker node simplification for closed rings.
//! * Pixelfix-style PNG alpha edge-bleed so Roblox never shows dark halos on scaled ImageLabels.
//! * Trace Bitmap (`trace`): sub-pixel contours, corner detection and Schneider cubic fitting, stacked color layers.
//! * Spell checking (`spell`) for the app's own text-box menu.
//!
//! ## Ring-set wire format (shared with `src/core/geometry/boolean.ts`)
//! A flat `f64` array: `[ring_count, n0, x, y, x, y, …, n1, x, y, …]`.
//! Rings are closed implicitly (the last point is not repeated). Output ring sets are
//! normalized (exteriors + holes) and are meant to be filled with the even-odd rule.

use geo::algorithm::bool_ops::{BooleanOps, FillRule, OpType};
use geo::{Coord, LineString, MultiPolygon, Polygon};
use wasm_bindgen::prelude::*;

pub mod extra;
pub mod builder;
pub mod trace;
pub mod spell;
pub mod pixels;
pub mod metaball;

pub const RULE_NONZERO: u8 = 0;
pub const RULE_EVENODD: u8 = 1;

#[wasm_bindgen]
pub fn engine_version() -> String {
    format!("wasm-geometry {}", env!("CARGO_PKG_VERSION"))
}

// ───────────────────────── encoding ─────────────────────────

/// Decode a flat ring-set buffer into rings of coordinates.
pub fn decode_rings(buf: &[f64]) -> Vec<Vec<Coord<f64>>> {
    let mut out = Vec::new();
    if buf.is_empty() {
        return out;
    }
    let count = buf[0].max(0.0) as usize;
    let mut i = 1usize;
    for _ in 0..count {
        if i >= buf.len() {
            break;
        }
        let n = buf[i].max(0.0) as usize;
        i += 1;
        let mut ring = Vec::with_capacity(n);
        for _ in 0..n {
            if i + 1 >= buf.len() {
                break;
            }
            ring.push(Coord { x: buf[i], y: buf[i + 1] });
            i += 2;
        }
        out.push(ring);
    }
    out
}

/// Encode rings as a flat buffer (drops the closing duplicate point geo adds).
pub fn encode_rings(rings: &[Vec<Coord<f64>>]) -> Vec<f64> {
    let mut out = Vec::with_capacity(1 + rings.iter().map(|r| 1 + r.len() * 2).sum::<usize>());
    out.push(rings.len() as f64);
    for r in rings {
        out.push(r.len() as f64);
        for c in r {
            out.push(c.x);
            out.push(c.y);
        }
    }
    out
}

fn open_ring(ls: &LineString<f64>) -> Vec<Coord<f64>> {
    let mut v: Vec<Coord<f64>> = ls.0.clone();
    if v.len() > 1 && v.first() == v.last() {
        v.pop();
    }
    v
}

pub fn multipolygon_to_rings(mp: &MultiPolygon<f64>) -> Vec<Vec<Coord<f64>>> {
    let mut out = Vec::new();
    for p in &mp.0 {
        let e = open_ring(p.exterior());
        if e.len() >= 3 {
            out.push(e);
        }
        for h in p.interiors() {
            let r = open_ring(h);
            if r.len() >= 3 {
                out.push(r);
            }
        }
    }
    out
}

fn fill_rule(code: u8) -> FillRule {
    if code == RULE_EVENODD {
        FillRule::EvenOdd
    } else {
        FillRule::NonZero
    }
}

/// Ring soup (any orientation, possibly self-intersecting) → valid multipolygon under `rule`.
pub fn normalize_rings(rings: &[Vec<Coord<f64>>], rule: u8) -> MultiPolygon<f64> {
    let polys: Vec<Polygon<f64>> = rings
        .iter()
        .filter(|r| r.len() >= 3)
        .map(|r| Polygon::new(LineString::from(r.clone()), vec![]))
        .collect();
    if polys.is_empty() {
        return MultiPolygon::new(vec![]);
    }
    // A MultiPolygon of overlapping ring-polygons is exactly a "ring soup"; the overlay engine
    // counts crossings per fill rule, so union with nothing resolves it.
    let soup = MultiPolygon::new(polys);
    soup.union_with_fill_rule(&MultiPolygon::<f64>::new(vec![]), fill_rule(rule))
}

// ───────────────────────── booleans ─────────────────────────

pub fn boolean_rings(op: u8, a: &[Vec<Coord<f64>>], a_rule: u8, b: &[Vec<Coord<f64>>], b_rule: u8) -> MultiPolygon<f64> {
    let am = normalize_rings(a, a_rule);
    let bm = normalize_rings(b, b_rule);
    let op = match op {
        0 => OpType::Union,
        1 => OpType::Difference,
        2 => OpType::Intersection,
        _ => OpType::Xor,
    };
    am.boolean_op(&bm, op)
}

/// Boolean op between two ring sets. `op`: 0 union, 1 subtract (a − b), 2 intersect, 3 exclude (xor).
#[wasm_bindgen]
pub fn boolean_op(op: u8, a: &[f64], a_rule: u8, b: &[f64], b_rule: u8) -> Vec<f64> {
    let res = boolean_rings(op, &decode_rings(a), a_rule, &decode_rings(b), b_rule);
    encode_rings(&multipolygon_to_rings(&res))
}

/// Resolve a ring soup under a fill rule into clean exteriors + holes.
#[wasm_bindgen]
pub fn normalize(a: &[f64], rule: u8) -> Vec<f64> {
    encode_rings(&multipolygon_to_rings(&normalize_rings(&decode_rings(a), rule)))
}

// ───────────────────────── offset ─────────────────────────

#[cfg(test)]
fn disc(c: Coord<f64>, r: f64, segments: u32) -> Polygon<f64> {
    let n = segments.max(6);
    let pts: Vec<Coord<f64>> = (0..n)
        .map(|i| {
            let a = i as f64 / n as f64 * std::f64::consts::TAU;
            Coord { x: c.x + a.cos() * r, y: c.y + a.sin() * r }
        })
        .collect();
    Polygon::new(LineString::from(pts), vec![])
}

/// Outset (`distance > 0`) or inset (`distance < 0`) by an exact round-join buffer:
/// result = shape ± band, where the band covers every point within `|distance|` of the outline on the side that
/// grows (outset) or shrinks (inset). The band is made of one-sided edge strips plus round-join wedges only at the
/// corners that open towards that side (elsewhere the strips already cover it), resolved in one nonzero sweep. That
/// is the same shape as unioning a disc at every vertex, at a fraction of the work: curves flattened into hundreds of
/// short edges turn by tiny angles, so their wedges are a point or two instead of a full disc each.
pub fn offset_multipolygon(base: &MultiPolygon<f64>, distance: f64, segments: u32) -> MultiPolygon<f64> {
    if distance == 0.0 || base.0.is_empty() {
        return base.clone();
    }
    let r = distance.abs();
    let grow = if distance > 0.0 { 1.0 } else { -1.0 };
    let step = std::f64::consts::TAU / segments.max(6) as f64;
    let mut pieces: Vec<Vec<Coord<f64>>> = Vec::new();
    let mut push = |mut ring: Vec<Coord<f64>>| {
        if ring.len() < 3 {
            return;
        }
        if signed_area(&ring) < 0.0 {
            ring.reverse();
        }
        pieces.push(ring);
    };
    for poly in &base.0 {
        let rings = std::iter::once((poly.exterior(), false)).chain(poly.interiors().iter().map(|h| (h, true)));
        for (ls, hole) in rings {
            let ring = dedupe_ring(&open_ring(ls));
            let n = ring.len();
            if n < 3 {
                continue;
            }
            // σ turns an edge's right-hand normal into the one pointing out of the filled region.
            let ccw = signed_area(&ring) > 0.0;
            let sigma = if ccw != hole { 1.0 } else { -1.0 };
            // The side the band grows on, per edge: unit normal times r.
            let nrm: Vec<(f64, f64)> = (0..n)
                .map(|i| {
                    let (a, b) = (ring[i], ring[(i + 1) % n]);
                    let (dx, dy) = (b.x - a.x, b.y - a.y);
                    let len = (dx * dx + dy * dy).sqrt().max(1e-12);
                    (dy / len * r * sigma * grow, -dx / len * r * sigma * grow)
                })
                .collect();
            for i in 0..n {
                let (a, b) = (ring[i], ring[(i + 1) % n]);
                let (nx, ny) = nrm[i];
                push(vec![a, b, Coord { x: b.x + nx, y: b.y + ny }, Coord { x: a.x + nx, y: a.y + ny }]);
                // The join at b, between this edge's normal and the next one's, when the outline turns away from
                // the band side there (a corner the strips leave open).
                let (mx, my) = nrm[(i + 1) % n];
                let a0 = ny.atan2(nx);
                let mut sweep = my.atan2(mx) - a0;
                while sweep > std::f64::consts::PI {
                    sweep -= std::f64::consts::TAU;
                }
                while sweep < -std::f64::consts::PI {
                    sweep += std::f64::consts::TAU;
                }
                let (ex, ey) = (b.x - a.x, b.y - a.y);
                // Opening towards the band: the next normal turns the same way the edge direction→normal does.
                let opens = sweep * (ex * ny - ey * nx) < 0.0;
                if !opens || sweep.abs() < 1e-9 {
                    continue;
                }
                let k = (sweep.abs() / step).ceil().max(1.0) as usize;
                let mut wedge = Vec::with_capacity(k + 2);
                wedge.push(b);
                for j in 0..=k {
                    let t = a0 + sweep * j as f64 / k as f64;
                    wedge.push(Coord { x: b.x + t.cos() * r, y: b.y + t.sin() * r });
                }
                push(wedge);
            }
        }
    }
    if pieces.is_empty() {
        return base.clone();
    }
    let band = normalize_rings(&pieces, RULE_NONZERO);
    if distance > 0.0 {
        base.union(&band)
    } else {
        base.difference(&band)
    }
}

fn signed_area(r: &[Coord<f64>]) -> f64 {
    let n = r.len();
    let mut s = 0.0;
    for i in 0..n {
        let (a, b) = (r[i], r[(i + 1) % n]);
        s += a.x * b.y - b.x * a.y;
    }
    s / 2.0
}

fn dedupe_ring(r: &[Coord<f64>]) -> Vec<Coord<f64>> {
    let mut out: Vec<Coord<f64>> = Vec::with_capacity(r.len());
    for &p in r {
        if out.last().map_or(true, |q: &Coord<f64>| (p.x - q.x).abs() + (p.y - q.y).abs() > 1e-9) {
            out.push(p);
        }
    }
    while out.len() > 1 && {
        let (f, l) = (out[0], out[out.len() - 1]);
        (f.x - l.x).abs() + (f.y - l.y).abs() <= 1e-9
    } {
        out.pop();
    }
    out
}

#[wasm_bindgen]
pub fn offset_rings(a: &[f64], rule: u8, distance: f64, segments: u32) -> Vec<f64> {
    let base = normalize_rings(&decode_rings(a), rule);
    encode_rings(&multipolygon_to_rings(&offset_multipolygon(&base, distance, segments)))
}

// ───────────────────────── simplification ─────────────────────────

fn perp_dist(p: Coord<f64>, a: Coord<f64>, b: Coord<f64>) -> f64 {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = (dx * dx + dy * dy).sqrt();
    if len < 1e-12 {
        ((p.x - a.x).powi(2) + (p.y - a.y).powi(2)).sqrt()
    } else {
        ((p.x - a.x) * dy - (p.y - a.y) * dx).abs() / len
    }
}

/// Iterative Ramer–Douglas–Peucker on an open polyline.
pub fn rdp(pts: &[Coord<f64>], tol: f64) -> Vec<Coord<f64>> {
    if pts.len() < 3 {
        return pts.to_vec();
    }
    let mut keep = vec![false; pts.len()];
    keep[0] = true;
    keep[pts.len() - 1] = true;
    let mut stack = vec![(0usize, pts.len() - 1)];
    while let Some((s, e)) = stack.pop() {
        let (mut max, mut idx) = (-1.0f64, 0usize);
        for i in s + 1..e {
            let d = perp_dist(pts[i], pts[s], pts[e]);
            if d > max {
                max = d;
                idx = i;
            }
        }
        if max > tol && idx > 0 {
            keep[idx] = true;
            stack.push((s, idx));
            stack.push((idx, e));
        }
    }
    pts.iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| *p).collect()
}

/// Simplify a closed ring (flat `[x, y, …]`). Splits at the vertex farthest from vertex 0.
#[wasm_bindgen]
pub fn simplify_ring(ring: &[f64], tolerance: f64) -> Vec<f64> {
    let pts: Vec<Coord<f64>> = ring.chunks_exact(2).map(|c| Coord { x: c[0], y: c[1] }).collect();
    let out = simplify_closed(&pts, tolerance);
    out.iter().flat_map(|c| [c.x, c.y]).collect()
}

pub fn simplify_closed(pts: &[Coord<f64>], tol: f64) -> Vec<Coord<f64>> {
    if pts.len() < 4 {
        return pts.to_vec();
    }
    let p0 = pts[0];
    let far = (1..pts.len())
        .max_by(|&i, &j| {
            let di = (pts[i].x - p0.x).powi(2) + (pts[i].y - p0.y).powi(2);
            let dj = (pts[j].x - p0.x).powi(2) + (pts[j].y - p0.y).powi(2);
            di.partial_cmp(&dj).unwrap_or(std::cmp::Ordering::Equal)
        })
        .unwrap_or(1);
    let a = rdp(&pts[..=far], tol);
    let mut tail: Vec<Coord<f64>> = pts[far..].to_vec();
    tail.push(p0);
    let b = rdp(&tail, tol);
    let mut out = a;
    out.extend_from_slice(&b[1..b.len() - 1]);
    out
}

// ───────────────────────── PNG alpha bleed ─────────────────────────

/// Pixelfix-style edge padding, in place on straight-alpha RGBA8.
///
/// Every fully transparent pixel receives the average RGB of its already-coloured
/// 8-neighbours, expanding outward ring by ring (multi-source BFS) until the whole image
/// is filled. Alpha is untouched, so the image looks identical — but bilinear filtering
/// in Roblox now blends toward the edge colour instead of black.
#[wasm_bindgen]
pub fn alpha_bleed(rgba: &mut [u8], width: u32, height: u32) {
    let (w, h) = (width as usize, height as usize);
    let n = w * h;
    if rgba.len() < n * 4 || n == 0 {
        return;
    }
    let mut filled = vec![false; n];
    for i in 0..n {
        filled[i] = rgba[i * 4 + 3] > 0;
    }
    let neighbours4 = |i: usize| -> [Option<usize>; 4] {
        let (x, y) = (i % w, i / w);
        [
            if x > 0 { Some(i - 1) } else { None },
            if x + 1 < w { Some(i + 1) } else { None },
            if y > 0 { Some(i - w) } else { None },
            if y + 1 < h { Some(i + w) } else { None },
        ]
    };
    let mut queued = vec![false; n];
    let mut frontier: Vec<usize> = Vec::new();
    for i in 0..n {
        if !filled[i] && neighbours4(i).iter().flatten().any(|&j| filled[j]) {
            frontier.push(i);
            queued[i] = true;
        }
    }
    let mut colours: Vec<(usize, u8, u8, u8)> = Vec::new();
    while !frontier.is_empty() {
        colours.clear();
        for &i in &frontier {
            let (x, y) = ((i % w) as isize, (i / w) as isize);
            let (mut r, mut g, mut b, mut c) = (0u32, 0u32, 0u32, 0u32);
            for dy in -1isize..=1 {
                for dx in -1isize..=1 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let (nx, ny) = (x + dx, y + dy);
                    if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                        continue;
                    }
                    let j = ny as usize * w + nx as usize;
                    if filled[j] {
                        r += rgba[j * 4] as u32;
                        g += rgba[j * 4 + 1] as u32;
                        b += rgba[j * 4 + 2] as u32;
                        c += 1;
                    }
                }
            }
            if c > 0 {
                colours.push((i, ((r + c / 2) / c) as u8, ((g + c / 2) / c) as u8, ((b + c / 2) / c) as u8));
            }
        }
        for &(i, r, g, b) in &colours {
            rgba[i * 4] = r;
            rgba[i * 4 + 1] = g;
            rgba[i * 4 + 2] = b;
            filled[i] = true;
        }
        let mut next = Vec::new();
        for &i in &frontier {
            filled[i] = true;
            for j in neighbours4(i).into_iter().flatten() {
                if !filled[j] && !queued[j] {
                    queued[j] = true;
                    next.push(j);
                }
            }
        }
        frontier = next;
    }
}

// ───────────────────────── tests ─────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use geo::Area;

    fn square(x: f64, y: f64, s: f64) -> Vec<Coord<f64>> {
        vec![Coord { x, y }, Coord { x: x + s, y }, Coord { x: x + s, y: y + s }, Coord { x, y: y + s }]
    }
    fn area(rings: &[Vec<Coord<f64>>]) -> f64 {
        normalize_rings(rings, RULE_EVENODD).unsigned_area()
    }

    #[test]
    fn roundtrip_encoding() {
        let rings = vec![square(0.0, 0.0, 10.0), square(2.0, 2.0, 3.0)];
        let enc = encode_rings(&rings);
        assert_eq!(decode_rings(&enc), rings);
    }

    #[test]
    fn booleans_have_expected_area() {
        let a = vec![square(0.0, 0.0, 10.0)];
        let b = vec![square(5.0, 5.0, 10.0)];
        let u = multipolygon_to_rings(&boolean_rings(0, &a, 0, &b, 0));
        let s = multipolygon_to_rings(&boolean_rings(1, &a, 0, &b, 0));
        let i = multipolygon_to_rings(&boolean_rings(2, &a, 0, &b, 0));
        let x = multipolygon_to_rings(&boolean_rings(3, &a, 0, &b, 0));
        assert!((area(&u) - 175.0).abs() < 1e-6);
        assert!((area(&s) - 75.0).abs() < 1e-6);
        assert!((area(&i) - 25.0).abs() < 1e-6);
        assert!((area(&x) - 150.0).abs() < 1e-6);
    }

    #[test]
    fn fill_rules_differ_for_same_direction_rings() {
        // Two nested squares wound the same way: nonzero fills the hole, evenodd doesn't.
        let rings = vec![square(0.0, 0.0, 10.0), square(2.0, 2.0, 6.0)];
        assert!((normalize_rings(&rings, RULE_NONZERO).unsigned_area() - 100.0).abs() < 1e-6);
        assert!((normalize_rings(&rings, RULE_EVENODD).unsigned_area() - 64.0).abs() < 1e-6);
    }

    /// The plain definition (a disc at every vertex, a two-sided strip on every edge), to check the fast band against.
    fn offset_reference(base: &MultiPolygon<f64>, distance: f64, segments: u32) -> MultiPolygon<f64> {
        let r = distance.abs();
        let mut pieces: Vec<Polygon<f64>> = Vec::new();
        for ring in multipolygon_to_rings(base) {
            let n = ring.len();
            for i in 0..n {
                let (a, b) = (ring[i], ring[(i + 1) % n]);
                let (dx, dy) = (b.x - a.x, b.y - a.y);
                let len = (dx * dx + dy * dy).sqrt();
                let (nx, ny) = (-dy / len * r, dx / len * r);
                let mut q = vec![Coord { x: a.x - nx, y: a.y - ny }, Coord { x: b.x - nx, y: b.y - ny }, Coord { x: b.x + nx, y: b.y + ny }, Coord { x: a.x + nx, y: a.y + ny }];
                if signed_area(&q) < 0.0 { q.reverse(); }
                pieces.push(Polygon::new(LineString::from(q), vec![]));
                pieces.push(disc(a, r, segments));
            }
        }
        let band = geo::algorithm::bool_ops::unary_union(pieces.iter());
        if distance > 0.0 { base.union(&band) } else { base.difference(&band) }
    }

    #[test]
    fn offset_matches_reference() {
        use geo::Area;
        let l = vec![Coord { x: 0.0, y: 0.0 }, Coord { x: 30.0, y: 0.0 }, Coord { x: 30.0, y: 10.0 }, Coord { x: 10.0, y: 10.0 }, Coord { x: 10.0, y: 30.0 }, Coord { x: 0.0, y: 30.0 }];
        let mut hole = vec![Coord { x: 3.0, y: 3.0 }, Coord { x: 7.0, y: 3.0 }, Coord { x: 7.0, y: 7.0 }, Coord { x: 3.0, y: 7.0 }];
        hole.reverse();
        let wavy: Vec<Coord<f64>> = (0..300).map(|i| { let t = i as f64 / 300.0 * std::f64::consts::TAU; let rr = 20.0 + 4.0 * (5.0 * t).sin(); Coord { x: rr * t.cos(), y: rr * t.sin() } }).collect();
        let mut cw = l.clone();
        cw.reverse();
        for (rings, rule) in [(vec![l.clone()], RULE_NONZERO), (vec![cw], RULE_NONZERO), (vec![l.clone(), hole], RULE_EVENODD), (vec![wavy], RULE_NONZERO)] {
            let base = normalize_rings(&rings, rule);
            for d in [0.8, 2.5, 6.0, -0.8, -1.5, -3.0] {
                let fast = offset_multipolygon(&base, d, 48).unsigned_area();
                let slow = offset_reference(&base, d, 48).unsigned_area();
                assert!((fast - slow).abs() < 2e-4 * slow.max(1.0), "d {d}: fast {fast} slow {slow}");
            }
        }
    }

    #[test]
    fn offset_grows_and_shrinks() {
        let base = normalize_rings(&[square(0.0, 0.0, 10.0)], RULE_NONZERO);
        let out = offset_multipolygon(&base, 1.0, 32).unsigned_area();
        let inn = offset_multipolygon(&base, -1.0, 32).unsigned_area();
        // Outset by 1 with round joins ≈ 100 + 4·10 + π.
        assert!((out - (140.0 + std::f64::consts::PI)).abs() < 0.1, "outset area {out}");
        assert!((inn - 64.0).abs() < 1e-6, "inset area {inn}");
    }

    #[test]
    fn simplify_removes_collinear_points() {
        let pts: Vec<Coord<f64>> = (0..=10).map(|i| Coord { x: i as f64, y: 0.0 })
            .chain((1..=10).map(|i| Coord { x: 10.0, y: i as f64 }))
            .chain((0..10).rev().map(|i| Coord { x: i as f64, y: 10.0 }))
            .chain((1..10).rev().map(|i| Coord { x: 0.0, y: i as f64 }))
            .collect();
        let s = simplify_closed(&pts, 0.01);
        assert_eq!(s.len(), 4, "{s:?}");
    }

    #[test]
    fn alpha_bleed_fills_transparent_rgb_only() {
        // 3×1: [red opaque][transparent black][transparent black]
        let mut px = vec![255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0];
        alpha_bleed(&mut px, 3, 1);
        assert_eq!(&px[4..8], &[255, 0, 0, 0]);
        assert_eq!(&px[8..12], &[255, 0, 0, 0]);
        assert_eq!(px[3], 255);
    }
}
