//! More of the engine in Rust (each has a JS fallback in the app):
//!
//! * `fit_ring` — flattened points → Bézier anchors (Schneider's fitting, corners kept), the port of `fit.ts`.
//! * `stroke_polylines` — the area a stroke paints (joins, caps, miter limit) via i_overlay's stroker, unioned.
//! * `width_outline` — a variable-width stroke (the Width tool) as rings.
//! * `planar_regions` — the Shape Builder's regions: every overlap of the shapes as its own piece.
//! * `mesh_raster` — mesh gradient pixels (Catmull-Rom color across the grid).
//! * `halftone_dots` — the Color Halftone's dots (where, how much ink) from pixels; `hard_mask`.
//! * `mask_rings` — Trace Bitmap's pixel-edge outlines of a mask.
//! * `pack_rects` — sprite sheet packing (skyline, tallest first).
//!
//! Wire formats: ring sets as in `lib.rs`; anchors as `[n, x, y, ix, iy, ox, oy, smooth, …]`.

use crate::{decode_rings, encode_rings, multipolygon_to_rings, normalize_rings, RULE_EVENODD, RULE_NONZERO};
use geo::algorithm::bool_ops::BooleanOps;
use geo::{Area, Coord, MultiPolygon};
use i_overlay::mesh::stroke::offset::StrokeOffset;
use i_overlay::mesh::style::{LineCap, LineJoin, StrokeStyle};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[derive(Clone, Copy, Debug)]
struct P { x: f64, y: f64 }
impl P {
    fn sub(self, o: P) -> P { P { x: self.x - o.x, y: self.y - o.y } }
    fn add(self, o: P) -> P { P { x: self.x + o.x, y: self.y + o.y } }
    fn mul(self, s: f64) -> P { P { x: self.x * s, y: self.y * s } }
    fn dot(self, o: P) -> f64 { self.x * o.x + self.y * o.y }
    fn len(self) -> f64 { self.x.hypot(self.y) }
    fn norm(self) -> P { let l = self.len(); if l == 0.0 { P { x: self.x, y: self.y } } else { self.mul(1.0 / l) } }
}

fn pts_of(buf: &[f64]) -> Vec<P> { buf.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect() }

// ───────────────────────── curve fitting ─────────────────────────

#[derive(Clone, Copy, Debug)]
struct Anchor { x: f64, y: f64, ix: f64, iy: f64, ox: f64, oy: f64, smooth: bool }
fn anchor(p: P) -> Anchor { Anchor { x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y, smooth: false } }

fn dedupe(input: &[P], closed: bool) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(input.len());
    for &p in input { if out.last().map_or(true, |q: &P| (p.x - q.x).hypot(p.y - q.y) > 1e-4) { out.push(p); } }
    if closed && out.len() > 1 { let (a, b) = (out[0], out[out.len() - 1]); if (a.x - b.x).hypot(a.y - b.y) < 1e-4 { out.pop(); } }
    out
}

fn fit_ring_impl(input: &[P], closed: bool, error: f64, corner_deg: f64) -> Vec<Anchor> {
    let pts = dedupe(input, closed);
    if pts.len() < 3 { return pts.iter().map(|&p| anchor(p)).collect(); }
    let n = pts.len();
    let cos_limit = (corner_deg.to_radians()).cos();
    let mut corners = Vec::new();
    for i in 0..n {
        if !closed && (i == 0 || i == n - 1) { corners.push(i); continue; }
        let (a, b, c) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
        let (u, v) = (b.sub(a), c.sub(b));
        let (lu, lv) = (u.len(), v.len());
        if lu == 0.0 || lv == 0.0 { continue; }
        if u.dot(v) / (lu * lv) < cos_limit { corners.push(i); }
    }
    let mut nodes: Vec<Anchor> = Vec::new();
    if closed && corners.is_empty() {
        let mut run = pts.clone(); run.push(pts[0]);
        fit_run(&run, error, &mut nodes, true);
        let last = nodes.pop().unwrap();
        nodes[0].ix = last.ix; nodes[0].iy = last.iy;
        align_seam(&mut nodes[0]);
        return nodes;
    }
    let count = if closed { corners.len() } else { corners.len() - 1 };
    for k in 0..count {
        let (s, e) = (corners[k], corners[(k + 1) % corners.len()]);
        let mut run = Vec::new();
        let mut i = s;
        loop { run.push(pts[i]); if i == e && run.len() > 1 { break; } i = (i + 1) % n; }
        fit_run(&run, error, &mut nodes, k == 0);
    }
    if closed { let last = nodes.pop().unwrap(); nodes[0].ix = last.ix; nodes[0].iy = last.iy; }
    nodes
}

fn align_seam(a: &mut Anchor) {
    let (ix, iy, ox, oy) = (a.ix - a.x, a.iy - a.y, a.ox - a.x, a.oy - a.y);
    let (li, lo) = (ix.hypot(iy), ox.hypot(oy));
    if li == 0.0 || lo == 0.0 { return; }
    let (mut tx, mut ty) = (ox / lo - ix / li, oy / lo - iy / li);
    let lt = { let l = tx.hypot(ty); if l == 0.0 { 1.0 } else { l } };
    tx /= lt; ty /= lt;
    a.ix = a.x - tx * li; a.iy = a.y - ty * li; a.ox = a.x + tx * lo; a.oy = a.y + ty * lo; a.smooth = true;
}

fn fit_run(run: &[P], error: f64, nodes: &mut Vec<Anchor>, include_start: bool) {
    if include_start || nodes.is_empty() { nodes.push(anchor(run[0])); }
    if run.len() == 2 || is_straight(run, error) { nodes.push(anchor(run[run.len() - 1])); return; }
    let t1 = run[1].sub(run[0]).norm();
    let t2 = run[run.len() - 2].sub(run[run.len() - 1]).norm();
    fit_cubic(run, 0, run.len() - 1, t1, t2, error, nodes);
}

fn is_straight(run: &[P], error: f64) -> bool {
    let (a, b) = (run[0], run[run.len() - 1]);
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = dx.hypot(dy);
    if len < 1e-9 { return false; }
    run.iter().all(|p| ((p.x - a.x) * dy - (p.y - a.y) * dx).abs() / len <= error * 0.5)
}

fn bez(b: &[P; 4], t: f64) -> P {
    let mt = 1.0 - t;
    b[0].mul(mt * mt * mt).add(b[1].mul(3.0 * mt * mt * t)).add(b[2].mul(3.0 * mt * t * t)).add(b[3].mul(t * t * t))
}

fn push_curve(nodes: &mut Vec<Anchor>, b: &[P; 4]) {
    let prev = nodes.last_mut().unwrap();
    prev.ox = b[1].x; prev.oy = b[1].y;
    if prev.ix != prev.x || prev.iy != prev.y { prev.smooth = true; }
    nodes.push(Anchor { x: b[3].x, y: b[3].y, ix: b[2].x, iy: b[2].y, ox: b[3].x, oy: b[3].y, smooth: false });
}

fn chord_length(pts: &[P], first: usize, last: usize) -> Vec<f64> {
    let mut u = vec![0.0];
    for i in first + 1..=last { let d = pts[i].sub(pts[i - 1]).len(); u.push(u[u.len() - 1] + d); }
    let total = { let t = u[u.len() - 1]; if t == 0.0 { 1.0 } else { t } };
    u.iter().map(|v| v / total).collect()
}

fn generate(pts: &[P], first: usize, last: usize, u: &[f64], t1: P, t2: P) -> [P; 4] {
    let (p0, p3) = (pts[first], pts[last]);
    let (mut c00, mut c01, mut c11, mut x0, mut x1) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (i, &t) in u.iter().enumerate() {
        let mt = 1.0 - t;
        let (b0, b1, b2, b3) = (mt * mt * mt, 3.0 * t * mt * mt, 3.0 * t * t * mt, t * t * t);
        let (a1, a2) = (t1.mul(b1), t2.mul(b2));
        c00 += a1.dot(a1); c01 += a1.dot(a2); c11 += a2.dot(a2);
        let tmp = pts[first + i].sub(p0.mul(b0 + b1).add(p3.mul(b2 + b3)));
        x0 += a1.dot(tmp); x1 += a2.dot(tmp);
    }
    let det = c00 * c11 - c01 * c01;
    let (mut al1, mut al2) = (0.0, 0.0);
    if det.abs() > 1e-12 { al1 = (x0 * c11 - x1 * c01) / det; al2 = (c00 * x1 - c01 * x0) / det; }
    let seg = p3.sub(p0).len();
    let eps = 1e-6 * seg;
    if al1 < eps || al2 < eps { al1 = seg / 3.0; al2 = seg / 3.0; }
    [p0, p0.add(t1.mul(al1)), p3.add(t2.mul(al2)), p3]
}

fn max_error(pts: &[P], first: usize, last: usize, b: &[P; 4], u: &[f64]) -> (f64, usize) {
    let (mut max, mut split) = (0.0, (last - first + 1) / 2 + first);
    for i in first + 1..last {
        let d = bez(b, u[i - first]).sub(pts[i]).len();
        if d >= max { max = d; split = i; }
    }
    (max, split)
}

fn reparam(pts: &[P], first: usize, u: &[f64], b: &[P; 4]) -> Vec<f64> {
    let d1 = [b[1].sub(b[0]).mul(3.0), b[2].sub(b[1]).mul(3.0), b[3].sub(b[2]).mul(3.0)];
    let d2 = [d1[1].sub(d1[0]).mul(2.0), d1[2].sub(d1[1]).mul(2.0)];
    u.iter().enumerate().map(|(i, &t)| {
        let p = pts[first + i];
        let q = bez(b, t);
        let mt = 1.0 - t;
        let q1 = d1[0].mul(mt * mt).add(d1[1].mul(2.0 * mt * t)).add(d1[2].mul(t * t));
        let q2 = d2[0].mul(mt).add(d2[1].mul(t));
        let num = q.sub(p).dot(q1);
        let den = q1.dot(q1) + q.sub(p).dot(q2);
        if den.abs() < 1e-12 { t } else { (t - num / den).clamp(0.0, 1.0) }
    }).collect()
}

fn fit_cubic(pts: &[P], first: usize, last: usize, t1: P, t2: P, error: f64, nodes: &mut Vec<Anchor>) {
    if last - first == 1 {
        let d = pts[last].sub(pts[first]).len() / 3.0;
        push_curve(nodes, &[pts[first], pts[first].add(t1.mul(d)), pts[last].add(t2.mul(d)), pts[last]]);
        return;
    }
    let mut u = chord_length(pts, first, last);
    let mut b = generate(pts, first, last, &u, t1, t2);
    let (mut err, mut split) = max_error(pts, first, last, &b, &u);
    if err < error { push_curve(nodes, &b); return; }
    if err < error * 4.0 {
        for _ in 0..6 {
            u = reparam(pts, first, &u, &b);
            b = generate(pts, first, last, &u, t1, t2);
            let r = max_error(pts, first, last, &b, &u);
            err = r.0; split = r.1;
            if err < error { push_curve(nodes, &b); return; }
        }
    }
    let center = pts[split - 1].sub(pts[split + 1]).norm();
    fit_cubic(pts, first, split, t1, center, error, nodes);
    fit_cubic(pts, split, last, center.mul(-1.0), t2, error, nodes);
}

/// Points `[x, y, …]` → anchors `[n, x, y, ix, iy, ox, oy, smooth, …]`.
#[wasm_bindgen]
pub fn fit_ring(pts: &[f64], closed: bool, error: f64, corner_deg: f64) -> Vec<f64> {
    let nodes = fit_ring_impl(&pts_of(pts), closed, error, corner_deg);
    let mut out = Vec::with_capacity(1 + nodes.len() * 7);
    out.push(nodes.len() as f64);
    for a in nodes { out.extend_from_slice(&[a.x, a.y, a.ix, a.iy, a.ox, a.oy, if a.smooth { 1.0 } else { 0.0 }]); }
    out
}

// ───────────────────────── strokes ─────────────────────────

/// Polylines `[count, n, closed, x, y, …]`.
fn decode_polylines(buf: &[f64]) -> Vec<(bool, Vec<[f64; 2]>)> {
    let mut out = Vec::new();
    if buf.is_empty() { return out; }
    let count = buf[0].max(0.0) as usize;
    let mut i = 1;
    for _ in 0..count {
        if i + 1 >= buf.len() { break; }
        let n = buf[i].max(0.0) as usize;
        let closed = buf[i + 1] != 0.0;
        i += 2;
        let mut pts = Vec::with_capacity(n);
        for _ in 0..n { if i + 1 >= buf.len() { break; } pts.push([buf[i], buf[i + 1]]); i += 2; }
        out.push((closed, pts));
    }
    out
}

fn shapes_to_rings(shapes: &[Vec<Vec<[f64; 2]>>], into: &mut Vec<Vec<Coord<f64>>>) {
    for shape in shapes { for c in shape { if c.len() >= 3 { into.push(c.iter().map(|p| Coord { x: p[0], y: p[1] }).collect()); } } }
}

/// The area a stroke of `width` paints along polylines: `join` 0 miter / 1 round / 2 bevel (miter past
/// `miter_limit`, measured like SVG, becomes bevel), `cap` 0 butt / 1 round / 2 square. A non-zero-cleaned ring set.
#[wasm_bindgen]
pub fn stroke_polylines(buf: &[f64], width: f64, join: u8, cap: u8, miter_limit: f64) -> Vec<f64> {
    if width <= 0.0 { return encode_rings(&[]); }
    let lines = decode_polylines(buf);
    // i_overlay's miter takes the sharpest angle still mitered: SVG's limit L allows angles θ with 1/sin(θ/2) ≤ L.
    let j = match join {
        1 => LineJoin::Round(0.12),
        2 => LineJoin::Bevel,
        _ => if miter_limit >= 1.0 { LineJoin::Miter(2.0 * (1.0 / miter_limit).clamp(0.0, 1.0).asin()) } else { LineJoin::Bevel },
    };
    let c = |k: u8| -> LineCap<[f64; 2], f64> { match k { 1 => LineCap::Round(0.12), 2 => LineCap::Square, _ => LineCap::Butt } };
    let style = StrokeStyle { width, start_cap: c(cap), end_cap: c(cap), join: j };
    let open: Vec<Vec<[f64; 2]>> = lines.iter().filter(|(cl, p)| !cl && !p.is_empty()).map(|(_, p)| p.clone()).collect();
    let closed: Vec<Vec<[f64; 2]>> = lines.iter().filter(|(cl, p)| *cl && p.len() >= 2).map(|(_, p)| p.clone()).collect();
    let mut rings = Vec::new();
    if !open.is_empty() { shapes_to_rings(&open.stroke(style.clone(), false), &mut rings); }
    if !closed.is_empty() { shapes_to_rings(&closed.stroke(style, true), &mut rings); }
    encode_rings(&multipolygon_to_rings(&normalize_rings(&rings, RULE_NONZERO)))
}

fn orient_ccw(mut r: Vec<Coord<f64>>) -> Vec<Coord<f64>> {
    let mut a = 0.0;
    let n = r.len();
    for i in 0..n { let (p, q) = (r[(i + n - 1) % n], r[i]); a += (p.x + q.x) * (p.y - q.y); }
    if a < 0.0 { r.reverse(); }
    r
}

/// A variable-width stroke (the Width tool): polyline `[x, y, …]` with a half width per point. Each segment is a
/// trapezoid, each inner point a round join of its own width; all unioned (non-zero).
#[wasm_bindgen]
pub fn width_outline(pts: &[f64], closed: bool, half: &[f64]) -> Vec<f64> {
    let p = pts_of(pts);
    let n = p.len();
    if n < 2 || half.len() < n { return encode_rings(&[]); }
    let mut pieces: Vec<Vec<Coord<f64>>> = Vec::new();
    let segs = if closed { n } else { n - 1 };
    for i in 0..segs {
        let (a, b) = (p[i], p[(i + 1) % n]);
        let (wa, wb) = (half[i].max(0.0), half[(i + 1) % n].max(0.0));
        let d = b.sub(a);
        let l = d.len();
        if l < 1e-12 || (wa <= 0.0 && wb <= 0.0) { continue; }
        let nn = P { x: -d.y / l, y: d.x / l };
        pieces.push(orient_ccw(vec![
            Coord { x: a.x + nn.x * wa, y: a.y + nn.y * wa }, Coord { x: b.x + nn.x * wb, y: b.y + nn.y * wb },
            Coord { x: b.x - nn.x * wb, y: b.y - nn.y * wb }, Coord { x: a.x - nn.x * wa, y: a.y - nn.y * wa },
        ]));
    }
    let joins = if closed { 0..n } else { 1..n.saturating_sub(1) };
    for i in joins {
        let r = half[i];
        if r <= 1e-9 { continue; }
        let k = ((r * 2.0).sqrt() * 4.0).clamp(12.0, 48.0) as usize;
        pieces.push((0..k).map(|j| { let t = j as f64 / k as f64 * std::f64::consts::TAU; Coord { x: p[i].x + t.cos() * r, y: p[i].y + t.sin() * r } }).collect());
    }
    encode_rings(&multipolygon_to_rings(&normalize_rings(&pieces, RULE_NONZERO)))
}

// ───────────────────────── Shape Builder regions ─────────────────────────

/// Every region the shapes make where they overlap: input `[count, ringset, ringset, …]` (each in the ring-set
/// format, bottom shape first); output `[count, top, ringset, …]` — one connected piece per entry, `top` = the topmost
/// shape covering it. Slivers under `min_area` are dropped.
#[wasm_bindgen]
pub fn planar_regions(buf: &[f64], min_area: f64) -> Vec<f64> {
    let mut shapes: Vec<MultiPolygon<f64>> = Vec::new();
    if !buf.is_empty() {
        let count = buf[0].max(0.0) as usize;
        let mut i = 1;
        for _ in 0..count {
            if i >= buf.len() { break; }
            // Measure this ring set's length to slice it out.
            let rc = buf[i].max(0.0) as usize;
            let mut j = i + 1;
            for _ in 0..rc { if j >= buf.len() { break; } let n = buf[j].max(0.0) as usize; j += 1 + n * 2; }
            shapes.push(normalize_rings(&decode_rings(&buf[i..j.min(buf.len())]), RULE_EVENODD));
            i = j;
        }
    }
    let mut frags: Vec<(MultiPolygon<f64>, usize)> = Vec::new();
    let mut all = MultiPolygon::<f64>::new(vec![]);
    for (si, s) in shapes.iter().enumerate() {
        if s.0.is_empty() { continue; }
        let mut next = Vec::new();
        for (f, top) in &frags {
            let inter = f.intersection(s);
            let diff = f.difference(s);
            if !inter.0.is_empty() { next.push((inter, si)); }
            if !diff.0.is_empty() { next.push((diff, *top)); }
        }
        let rest = s.difference(&all);
        if !rest.0.is_empty() { next.push((rest, si)); }
        all = all.union(s);
        frags = next;
    }
    let mut out = vec![0.0];
    let mut count = 0;
    for (mp, top) in frags {
        // Each polygon of a multipolygon is one connected piece (its exterior and holes).
        for poly in mp.0 {
            if poly.unsigned_area() <= min_area { continue; }
            let rings = multipolygon_to_rings(&MultiPolygon::new(vec![poly]));
            if rings.is_empty() { continue; }
            out.push(top as f64);
            out.extend(encode_rings(&rings));
            count += 1;
        }
    }
    out[0] = count as f64;
    out
}

// ───────────────────────── pixels ─────────────────────────

fn inv_bilinear(p: P, a: P, b: P, c: P, d: P, slack: f64) -> Option<(f64, f64)> {
    let cross = |u: P, v: P| u.x * v.y - u.y * v.x;
    let (e, f, g, h) = (b.sub(a), d.sub(a), P { x: a.x - b.x + c.x - d.x, y: a.y - b.y + c.y - d.y }, p.sub(a));
    let (k2, k1, k0) = (cross(g, f), cross(e, f) + cross(h, g), cross(h, e));
    let solve_u = |v: f64| { let (dx, dy) = (e.x + g.x * v, e.y + g.y * v); if dx.abs() > dy.abs() { (h.x - f.x * v) / dx } else { (h.y - f.y * v) / dy } };
    let ok = |u: f64, v: f64| u >= -slack && u <= 1.0 + slack && v >= -slack && v <= 1.0 + slack;
    if k2.abs() < 1e-10 {
        if k1.abs() < 1e-12 { return None; }
        let v = -k0 / k1; let u = solve_u(v);
        return if ok(u, v) { Some((u.clamp(0.0, 1.0), v.clamp(0.0, 1.0))) } else { None };
    }
    let w = k1 * k1 - 4.0 * k0 * k2;
    if w < 0.0 { return None; }
    let w = w.sqrt();
    for v in [(-k1 - w) / (2.0 * k2), (-k1 + w) / (2.0 * k2)] { let u = solve_u(v); if ok(u, v) { return Some((u.clamp(0.0, 1.0), v.clamp(0.0, 1.0))); } }
    None
}

fn cr(t: f64) -> [f64; 4] {
    let (t2, t3) = (t * t, t * t * t);
    [(-t3 + 2.0 * t2 - t) / 2.0, (3.0 * t3 - 5.0 * t2 + 2.0) / 2.0, (-3.0 * t3 + 4.0 * t2 + t) / 2.0, (t3 - t2) / 2.0]
}

/// Mesh gradient pixels: `pts` `[x, y, …]` in 0…1 of the box ((rows+1) × (cols+1) points, row by row), `colors`
/// `[r, g, b, a, …]` (0…255, a 0…1) per point. W × H RGBA.
#[wasm_bindgen]
pub fn mesh_raster(pts: &[f64], colors: &[f64], rows: u32, cols: u32, w: u32, h: u32) -> Vec<u8> {
    let (rows, cols, w, h) = (rows as usize, cols as usize, w as usize, h as usize);
    let mut px = vec![0u8; w * h * 4];
    let mi = |r: usize, c: usize| r * (cols + 1) + c;
    if pts.len() < (rows + 1) * (cols + 1) * 2 || colors.len() < (rows + 1) * (cols + 1) * 4 { return px; }
    let slack = 0.75 / (1.0f64).max((w.min(h)) as f64 / (rows.max(cols)) as f64);
    for r in 0..rows {
        for c in 0..cols {
            let at = |rr: usize, cc: usize| { let k = mi(rr, cc) * 2; P { x: pts[k] * w as f64, y: pts[k + 1] * h as f64 } };
            let (a, b, cc_, d) = (at(r, c), at(r, c + 1), at(r + 1, c + 1), at(r + 1, c));
            let x0 = ((a.x.min(b.x).min(cc_.x).min(d.x) - 1.0).floor()).max(0.0) as usize;
            let x1 = ((a.x.max(b.x).max(cc_.x).max(d.x) + 1.0).ceil()).min(w as f64 - 1.0).max(0.0) as usize;
            let y0 = ((a.y.min(b.y).min(cc_.y).min(d.y) - 1.0).floor()).max(0.0) as usize;
            let y1 = ((a.y.max(b.y).max(cc_.y).max(d.y) + 1.0).ceil()).min(h as f64 - 1.0).max(0.0) as usize;
            for y in y0..=y1 {
                for x in x0..=x1 {
                    let k = (y * w + x) * 4;
                    if px[k + 3] != 0 { continue; }
                    let Some((s, t)) = inv_bilinear(P { x: x as f64 + 0.5, y: y as f64 + 0.5 }, a, b, cc_, d, slack) else { continue };
                    let (ws, wt) = (cr(s), cr(t));
                    let mut o = [0.0f64; 4];
                    for (j, wj) in wt.iter().enumerate() {
                        let rr = (r as i64 - 1 + j as i64).clamp(0, rows as i64) as usize;
                        for (i, wi) in ws.iter().enumerate() {
                            let ccc = (c as i64 - 1 + i as i64).clamp(0, cols as i64) as usize;
                            let wgt = wi * wj;
                            let q = mi(rr, ccc) * 4;
                            for z in 0..4 { o[z] += colors[q + z] * wgt; }
                        }
                    }
                    px[k] = o[0].round().clamp(0.0, 255.0) as u8;
                    px[k + 1] = o[1].round().clamp(0.0, 255.0) as u8;
                    px[k + 2] = o[2].round().clamp(0.0, 255.0) as u8;
                    px[k + 3] = ((o[3].clamp(0.0, 1.0) * 255.0).round() as u8).max(1);
                }
            }
        }
    }
    px
}

/// Color Halftone dots from RGBA pixels: `mode` 0 CMYK / 1 RGB / 2 mono; `angles` per channel in degrees; `radius`
/// the largest dot (px). Output `[channel, cx, cy, ink, …]` (ink 0…1); the app draws them in its dot shape.
/// Only the color sets the ink (a half-transparent pixel counts fully); no color at all, no dot.
#[wasm_bindgen]
pub fn halftone_dots(rgba: &[u8], w: u32, h: u32, mode: u8, radius: f64, angles: &[f64]) -> Vec<f32> {
    let (w, h) = (w as i64, h as i64);
    let r_ = radius.max(0.75);
    let cell = r_ * 2.0;
    let chans = match mode { 1 => 3, 2 => 1, _ => 4 };
    let at = |x: f64, y: f64| -> usize { let xi = (x as i64).clamp(0, w - 1); let yi = (y as i64).clamp(0, h - 1); ((yi * w + xi) * 4) as usize };
    let sample = |cx: f64, cy: f64| -> Option<(f64, f64, f64)> {
        let (mut r, mut g, mut b, mut a) = (0.0, 0.0, 0.0, 0.0);
        let q = r_ * 0.5;
        for (ox, oy) in [(0.0, 0.0), (-q, -q), (q, -q), (-q, q), (q, q)] {
            let i = at(cx + ox, cy + oy);
            let al = rgba[i + 3] as f64 / 255.0;
            r += rgba[i] as f64 * al; g += rgba[i + 1] as f64 * al; b += rgba[i + 2] as f64 * al; a += al;
        }
        if a > 0.0 && a / 5.0 > 0.01 { Some((r / a, g / a, b / a)) } else { None }
    };
    let inks = |r: f64, g: f64, b: f64| -> [f64; 4] {
        match mode {
            1 => [r / 255.0, g / 255.0, b / 255.0, 0.0],
            2 => [1.0 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0, 0.0, 0.0, 0.0],
            _ => { let (c, m, y) = (1.0 - r / 255.0, 1.0 - g / 255.0, 1.0 - b / 255.0); let k = c.min(m).min(y) * 0.7; [c - k, m - k, y - k, k] }
        }
    };
    let mut out = Vec::new();
    let diag = (w as f64).hypot(h as f64);
    let n = (diag / cell).ceil() as i64 + 1;
    for ci in 0..chans {
        let ang = angles.get(ci).copied().unwrap_or(45.0).to_radians();
        let (co, si) = (ang.cos(), ang.sin());
        for gy in -n..=n {
            for gx in -n..=n {
                let (u, v) = (gx as f64 * cell, gy as f64 * cell);
                let (cx, cy) = (w as f64 / 2.0 + u * co - v * si, h as f64 / 2.0 + u * si + v * co);
                if cx < -cell || cy < -cell || cx > w as f64 + cell || cy > h as f64 + cell { continue; }
                let Some((r, g, b)) = sample(cx, cy) else { continue };
                let ink = inks(r, g, b)[ci];
                if ink <= 0.004 { continue; }
                out.extend_from_slice(&[ci as f32, cx as f32, cy as f32, ink as f32]);
            }
        }
    }
    out
}

/// The coverage as a hard-edged mask, in place: any alpha → fully on.
#[wasm_bindgen]
pub fn hard_mask(rgba: &mut [u8]) { for a in rgba.iter_mut().skip(3).step_by(4) { *a = if *a > 4 { 255 } else { 0 }; } }

/// Trace Bitmap: the "on" pixels (mask value 1) outlined along pixel edges as closed rings (holes the other way).
#[wasm_bindgen]
pub fn mask_rings(mask: &[u8], w: u32, h: u32) -> Vec<f64> {
    let (w, h) = (w as i64, h as i64);
    let on = |x: i64, y: i64| x >= 0 && y >= 0 && x < w && y < h && mask[(y * w + x) as usize] == 1;
    let vid = |x: i64, y: i64| (y * (w + 1) + x) as u64;
    let mut next: HashMap<u64, Vec<u64>> = HashMap::new();
    let mut order: Vec<u64> = Vec::new();
    let mut add = |a: u64, b: u64, next: &mut HashMap<u64, Vec<u64>>| { next.entry(a).or_insert_with(|| { order.push(a); Vec::new() }).push(b); };
    for y in 0..h {
        for x in 0..w {
            if !on(x, y) { continue; }
            if !on(x, y - 1) { add(vid(x, y), vid(x + 1, y), &mut next); }
            if !on(x + 1, y) { add(vid(x + 1, y), vid(x + 1, y + 1), &mut next); }
            if !on(x, y + 1) { add(vid(x + 1, y + 1), vid(x, y + 1), &mut next); }
            if !on(x - 1, y) { add(vid(x, y + 1), vid(x, y), &mut next); }
        }
    }
    let wv = (w + 1) as u64;
    let dir_of = |from: u64, to: u64| -> i32 {
        let dx = (to % wv) as i64 - (from % wv) as i64;
        let dy = (to / wv) as i64 - (from / wv) as i64;
        if dx == 1 { 0 } else if dy == 1 { 1 } else if dx == -1 { 2 } else { 3 }
    };
    let mut rings: Vec<Vec<Coord<f64>>> = Vec::new();
    for &start in &order {
        while next.get(&start).map_or(false, |l| !l.is_empty()) {
            let mut ring = Vec::new();
            let (mut cur, mut prev_dir, mut guard) = (start, -1i32, 0u64);
            loop {
                let outs = next.get_mut(&cur).unwrap();
                // At a pinch point (two ways out) keep turning the same way so loops don't cross.
                let mut k = 0;
                if outs.len() > 1 && prev_dir >= 0 {
                    if let Some(p) = outs.iter().position(|&o| dir_of(cur, o) == (prev_dir + 1) % 4) { k = p; }
                }
                let to = outs.remove(k);
                if outs.is_empty() { next.remove(&cur); }
                prev_dir = dir_of(cur, to);
                ring.push(Coord { x: (cur % wv) as f64, y: (cur / wv) as f64 });
                cur = to;
                guard += 1;
                if cur == start || !next.contains_key(&cur) || guard > 10_000_000 { break; }
            }
            if ring.len() >= 4 { rings.push(ring); }
        }
    }
    encode_rings(&rings)
}

/// Sprite sheet packing: sizes `[w, h, …]`, a sheet at most `max_w` wide, `pad` around each. Skyline bottom-left,
/// tallest first. Output `[sheet_w, sheet_h, x, y, …]` (positions in the input order).
#[wasm_bindgen]
pub fn pack_rects(sizes: &[f64], max_w: f64, pad: f64) -> Vec<f64> {
    let items: Vec<(f64, f64)> = sizes.chunks_exact(2).map(|c| (c[0] + pad * 2.0, c[1] + pad * 2.0)).collect();
    let n = items.len();
    if n == 0 { return vec![0.0, 0.0]; }
    let area: f64 = items.iter().map(|(a, b)| a * b).sum();
    let widest = items.iter().fold(0.0f64, |m, (a, _)| m.max(*a));
    let sheet_w = (area.sqrt() * 1.15).max(widest).min(max_w.max(widest)).ceil();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| items[b].1.partial_cmp(&items[a].1).unwrap().then(items[b].0.partial_cmp(&items[a].0).unwrap()));
    // Skyline: (x, y, width) segments.
    let mut sky: Vec<(f64, f64, f64)> = vec![(0.0, 0.0, sheet_w)];
    let mut pos = vec![(0.0, 0.0); n];
    let mut height = 0.0f64;
    for &i in &order {
        let (iw, ih) = items[i];
        let mut best: Option<(usize, f64, f64)> = None; // (segment, y, x)
        for s in 0..sky.len() {
            let x = sky[s].0;
            if x + iw > sheet_w + 1e-9 { continue; }
            // The highest skyline under the item's width.
            let (mut y, mut left, mut j) = (0.0f64, iw, s);
            while left > 1e-9 && j < sky.len() { y = y.max(sky[j].1); left -= sky[j].2; j += 1; }
            if left > 1e-9 { continue; }
            if best.map_or(true, |(_, by, bx)| y < by - 1e-9 || ((y - by).abs() < 1e-9 && x < bx)) { best = Some((s, y, x)); }
        }
        let (s, y, x) = best.unwrap_or((0, height, 0.0));
        pos[i] = (x + pad, y + pad);
        height = height.max(y + ih);
        // Raise the skyline under the item.
        let mut new_sky = Vec::new();
        for (k, seg) in sky.iter().enumerate() {
            let (sx, sy, sw) = *seg;
            let (ix0, ix1) = (x, x + iw);
            if k < s || sx + sw <= ix0 || sx >= ix1 { new_sky.push((sx, sy, sw)); continue; }
            if sx < ix0 { new_sky.push((sx, sy, ix0 - sx)); }
            if sx + sw > ix1 { new_sky.push((ix1, sy, sx + sw - ix1)); }
        }
        new_sky.push((x, y + ih, iw));
        new_sky.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        // Merge equal neighbours.
        let mut merged: Vec<(f64, f64, f64)> = Vec::new();
        for seg in new_sky { if let Some(l) = merged.last_mut() { if (l.1 - seg.1).abs() < 1e-9 && (l.0 + l.2 - seg.0).abs() < 1e-9 { l.2 += seg.2; continue; } } merged.push(seg); }
        sky = merged;
    }
    let mut out = vec![sheet_w, height.ceil()];
    for (x, y) in pos { out.push(x); out.push(y); }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fits_a_square_as_four_corners() {
        let sq = [0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 0.0, 10.0];
        let a = fit_ring(&sq, true, 0.5, 40.0);
        assert_eq!(a[0] as usize, 4);
    }
    #[test]
    fn fits_a_circle_with_few_curves() {
        let pts: Vec<f64> = (0..64).flat_map(|i| { let t = i as f64 / 64.0 * std::f64::consts::TAU; [t.cos() * 50.0, t.sin() * 50.0] }).collect();
        let a = fit_ring(&pts, true, 0.5, 40.0);
        assert!((a[0] as usize) >= 2 && (a[0] as usize) <= 8, "{}", a[0]);
    }
    #[test]
    fn strokes_a_line() {
        let buf = [1.0, 2.0, 0.0, 0.0, 0.0, 10.0, 0.0];
        let r = decode_rings(&stroke_polylines(&buf, 2.0, 0, 0, 4.0));
        assert_eq!(r.len(), 1);
        let xs: Vec<f64> = r[0].iter().map(|c| c.x).collect();
        assert!(xs.iter().cloned().fold(f64::MIN, f64::max) <= 10.0 + 1e-6);
    }
    #[test]
    fn regions_of_two_overlapping_squares() {
        let sq = |x: f64| vec![1.0, 4.0, x, 0.0, x + 10.0, 0.0, x + 10.0, 10.0, x, 10.0];
        let mut buf = vec![2.0];
        buf.extend(sq(0.0)); buf.extend(sq(5.0));
        let out = planar_regions(&buf, 0.05);
        assert_eq!(out[0] as usize, 3);
    }
    #[test]
    fn packs_without_overlap() {
        let sizes = [10.0, 10.0, 20.0, 5.0, 7.0, 7.0, 30.0, 12.0];
        let o = pack_rects(&sizes, 64.0, 1.0);
        let rects: Vec<(f64, f64, f64, f64)> = (0..4).map(|i| (o[2 + i * 2], o[3 + i * 2], sizes[i * 2], sizes[i * 2 + 1])).collect();
        for i in 0..4 { for j in i + 1..4 {
            let (a, b) = (rects[i], rects[j]);
            assert!(a.0 + a.2 <= b.0 || b.0 + b.2 <= a.0 || a.1 + a.3 <= b.1 || b.1 + b.3 <= a.1, "{:?} {:?}", a, b);
        } }
    }
    #[test]
    fn traces_a_square_with_a_hole() {
        let mut m = vec![1u8; 25]; m[12] = 0;
        let r = decode_rings(&mask_rings(&m, 5, 5));
        assert_eq!(r.len(), 2);
    }
}
