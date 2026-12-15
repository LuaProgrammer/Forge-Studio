//! Trace Bitmap: pixels → clean closed cubic Bézier paths (few nodes, smooth handles, sharp corners kept).
//!
//! Pipeline
//! 1. **Field.** Every mode turns the picture into a scalar field sampled at pixel centers, "inside" above an iso
//!    level: the alpha channel (white icons on transparency trace by their coverage, never as black), darkness after
//!    compositing transparent pixels onto white (Brightness), Sobel edge strength (Edges), or, per color layer, the
//!    coverage of that layer estimated from the anti-aliased edge pixels (Colors).
//! 2. **Sub-pixel contours.** Marching squares on that field (saddles resolved by the cell's center value) gives
//!    closed, non-crossing outlines that sit between pixels where the anti-aliasing says the edge is.
//! 3. **Corners.** The turning angle at a 2 px scale finds corners (local maxima above the Corner threshold); each
//!    corner moves to where the straight runs on either side meet, so squares stay square instead of chamfered.
//! 4. **Curves.** The runs between corners are fitted with Philip Schneider's least-squares cubic Béziers
//!    (Newton reparameterization, split at the worst point with a shared tangent so joins stay smooth), then
//!    neighbouring curves are merged while one curve still fits — a simple icon comes out as tens of nodes.
//!
//! Colors: k-means palette from the flat (non anti-aliased) pixels, edge pixels only take a color found next to
//! them (no false slivers of a third color along a border), small specks merge into their neighbours, and the layers
//! are **stacked**: layer k covers its own color and every color painted above it. A border between two colors is
//! therefore drawn once, by the upper layer, over solid paint — no double lines and no gaps. Cut-out (not stacked)
//! layers are the difference of two consecutive stacked outlines, so neighbours share exactly the same curve.
//!
//! Wire formats (shared with `src/core/geometry/wasm.ts`):
//! * sub-paths: `[count, (closed, n, (x, y, ix, iy, ox, oy) × n) × count]`
//! * layers: `[count, (r, g, b, sub-paths) × count]`, bottom layer first.

use wasm_bindgen::prelude::*;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P { pub x: f64, pub y: f64 }
impl P {
    #[inline] fn new(x: f64, y: f64) -> P { P { x, y } }
    #[inline] fn sub(self, o: P) -> P { P::new(self.x - o.x, self.y - o.y) }
    #[inline] fn add(self, o: P) -> P { P::new(self.x + o.x, self.y + o.y) }
    #[inline] fn mul(self, s: f64) -> P { P::new(self.x * s, self.y * s) }
    #[inline] fn dot(self, o: P) -> f64 { self.x * o.x + self.y * o.y }
    #[inline] fn cross(self, o: P) -> f64 { self.x * o.y - self.y * o.x }
    #[inline] fn len(self) -> f64 { self.x.hypot(self.y) }
    #[inline] fn norm(self) -> P { let l = self.len(); if l < 1e-12 { P::new(1.0, 0.0) } else { self.mul(1.0 / l) } }
}

/// One anchor: position, incoming and outgoing handle.
#[derive(Clone, Copy, Debug)]
pub struct Node { pub x: f64, pub y: f64, pub ix: f64, pub iy: f64, pub ox: f64, pub oy: f64 }
impl Node { fn at(p: P) -> Node { Node { x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y } } }

/// Fitting settings.
#[derive(Clone, Copy, Debug)]
pub struct Fit {
    /// Turning angle (degrees, over ~2 px) above which a point is a corner.
    pub corner_deg: f64,
    /// 0 = follow the pixels closely, 1 = smoothest curves / fewest nodes.
    pub smooth: f64,
    /// Outlines enclosing less than this many px² are left out.
    pub speckle: f64,
}
impl Fit {
    /// Largest distance (px) between the fitted curve and the sub-pixel outline.
    fn tolerance(&self) -> f64 { 0.12 + self.smooth.clamp(0.0, 1.0) * 0.8 }
}

// ───────────────────────── marching squares ─────────────────────────

/// Closed outlines of `field > iso` (pixel centers at x + 0.5, y + 0.5; outside the picture counts as 0), the
/// inside always on the same side, so holes run the other way and nothing crosses.
pub fn contours(field: &[f32], w: usize, h: usize, iso: f32) -> Vec<Vec<P>> {
    if w == 0 || h == 0 { return Vec::new(); }
    let (wi, hi) = (w as i64, h as i64);
    let v = |x: i64, y: i64| -> f32 { if x < 0 || y < 0 || x >= wi || y >= hi { 0.0 } else { field[(y * wi + x) as usize] } };
    // Edge ids: horizontal edge (x, y)→(x+1, y) for x ∈ [-1, w-1], y ∈ [-1, h]; vertical (x, y)→(x, y+1) for x ∈ [-1, w], y ∈ [-1, h-1].
    let nh = (w + 1) * (h + 2);
    let hid = |x: i64, y: i64| ((y + 1) * (wi + 1) + (x + 1)) as usize;
    let vid = |x: i64, y: i64| nh + ((y + 1) * (wi + 2) + (x + 1)) as usize;
    let total = nh + (w + 2) * (h + 1);
    let mut next = vec![u32::MAX; total];
    let mut starts: Vec<u32> = Vec::new();
    for cy in -1..hi {
        for cx in -1..wi {
            let c = [v(cx, cy), v(cx + 1, cy), v(cx + 1, cy + 1), v(cx, cy + 1)];
            let inn = [c[0] > iso, c[1] > iso, c[2] > iso, c[3] > iso];
            if inn[0] == inn[1] && inn[1] == inn[2] && inn[2] == inn[3] { continue; }
            // The cell's edges clockwise: top, right, bottom, left (edge k runs from corner k to corner k+1).
            let ids = [hid(cx, cy), vid(cx + 1, cy), hid(cx, cy + 1), vid(cx, cy)];
            let mut xs: [(usize, bool); 4] = [(0, false); 4];
            let mut n = 0;
            for k in 0..4 {
                let (a, b) = (inn[k], inn[(k + 1) % 4]);
                if a != b { xs[n] = (ids[k], b); n += 1; } // b: an entry (outside → inside)
            }
            let center_in = (c[0] + c[1] + c[2] + c[3]) * 0.25 > iso;
            for j in 0..n {
                if !xs[j].1 { continue; }
                let partner = if center_in { xs[(j + n - 1) % n] } else { xs[(j + 1) % n] };
                next[xs[j].0] = partner.0 as u32;
                starts.push(xs[j].0 as u32);
            }
        }
    }
    let point = |id: usize| -> P {
        let (a, b) = if id < nh {
            let (x, y) = ((id % (w + 1)) as i64 - 1, (id / (w + 1)) as i64 - 1);
            ((x, y), (x + 1, y))
        } else {
            let k = id - nh;
            let (x, y) = ((k % (w + 2)) as i64 - 1, (k / (w + 2)) as i64 - 1);
            ((x, y), (x, y + 1))
        };
        let (va, vb) = (v(a.0, a.1), v(b.0, b.1));
        let t = if (vb - va).abs() < 1e-9 { 0.5 } else { ((iso - va) / (vb - va)).clamp(0.0, 1.0) } as f64;
        P::new(a.0 as f64 + 0.5 + (b.0 - a.0) as f64 * t, a.1 as f64 + 0.5 + (b.1 - a.1) as f64 * t)
    };
    let mut out = Vec::new();
    for s in starts {
        let s = s as usize;
        if next[s] == u32::MAX { continue; }
        let mut ring = Vec::new();
        let mut cur = s;
        let mut guard = 0usize;
        while next[cur] != u32::MAX && guard <= total {
            ring.push(point(cur));
            let nx = next[cur] as usize;
            next[cur] = u32::MAX;
            cur = nx;
            guard += 1;
        }
        if ring.len() >= 3 { out.push(ring); }
    }
    out
}

pub fn ring_area(r: &[P]) -> f64 {
    let mut a = 0.0;
    for i in 0..r.len() { let (p, q) = (r[i], r[(i + 1) % r.len()]); a += p.x * q.y - q.x * p.y; }
    a * 0.5
}

// ───────────────────────── corners & curve fitting ─────────────────────────

/// The point `dist` along the closed polyline from point `i` (negative: backwards).
fn along(pts: &[P], i: usize, dist: f64) -> P {
    let n = pts.len();
    let mut rem = dist.abs();
    let mut j = i;
    for _ in 0..n {
        let k = if dist >= 0.0 { (j + 1) % n } else { (j + n - 1) % n };
        let l = pts[k].sub(pts[j]).len();
        if l >= rem { return pts[j].add(pts[k].sub(pts[j]).mul(if l > 0.0 { rem / l } else { 0.0 })); }
        rem -= l;
        j = k;
    }
    pts[j]
}

/// Principal direction and centroid of points.
fn line_fit(pts: &[P]) -> Option<(P, P)> {
    if pts.len() < 2 { return None; }
    let n = pts.len() as f64;
    let c = pts.iter().fold(P::new(0.0, 0.0), |a, &p| a.add(p)).mul(1.0 / n);
    let (mut sxx, mut sxy, mut syy) = (0.0, 0.0, 0.0);
    for p in pts { let d = p.sub(c); sxx += d.x * d.x; sxy += d.x * d.y; syy += d.y * d.y; }
    let ang = 0.5 * (2.0 * sxy).atan2(sxx - syy);
    Some((c, P::new(ang.cos(), ang.sin())))
}

fn intersect(p: P, d: P, q: P, e: P) -> Option<P> {
    let den = d.cross(e);
    if den.abs() < 0.25 { return None; } // nearly parallel (< ~15°)
    let t = q.sub(p).cross(e) / den;
    Some(p.add(d.mul(t)))
}

/// Fit one closed outline. `None` when it is too small to keep.
pub fn fit_contour(raw: &[P], fit: &Fit) -> Option<Vec<Node>> {
    // Drop repeated points.
    let mut pts: Vec<P> = Vec::with_capacity(raw.len());
    for &p in raw { if pts.last().map_or(true, |q: &P| p.sub(*q).len() > 0.02) { pts.push(p); } }
    while pts.len() > 1 && pts[0].sub(pts[pts.len() - 1]).len() <= 0.02 { pts.pop(); }
    let n = pts.len();
    if n < 3 { return None; }
    if ring_area(&pts).abs() < fit.speckle.max(0.05) { return None; }
    let mut s = vec![0.0; n];
    for i in 1..n { s[i] = s[i - 1] + pts[i].sub(pts[i - 1]).len(); }
    let total = s[n - 1] + pts[0].sub(pts[n - 1]).len();
    if total < 1.0 { return None; }
    if n < 6 { return Some(pts.iter().map(|&p| Node::at(p)).collect()); }

    // Corners: turning angle over ±r of arc length; local maxima above the threshold.
    let r = 2.0f64.min(total / 6.0);
    let turn: Vec<f64> = (0..n).map(|i| {
        let (a, b) = (pts[i].sub(along(&pts, i, -r)), along(&pts, i, r).sub(pts[i]));
        let (la, lb) = (a.len(), b.len());
        if la < 1e-9 || lb < 1e-9 { 0.0 } else { (a.dot(b) / (la * lb)).clamp(-1.0, 1.0).acos().to_degrees() }
    }).collect();
    let arc = |i: usize, j: usize| -> f64 { let d = (s[j] - s[i]).abs(); d.min(total - d) };
    let mut corners: Vec<usize> = Vec::new();
    for i in 0..n {
        if turn[i] <= fit.corner_deg { continue; }
        let mut best = true;
        // Neighbours within r (both ways): a larger turn (or an equal one earlier) wins.
        let mut j = (i + 1) % n;
        while j != i && arc(i, j) <= r { if turn[j] > turn[i] { best = false; break; } j = (j + 1) % n; }
        if best {
            let mut j = (i + n - 1) % n;
            while j != i && arc(i, j) <= r { if turn[j] >= turn[i] { best = false; break; } j = (j + n - 1) % n; }
        }
        if best { corners.push(i); }
    }
    // Corner positions: where the straight-ish runs on either side meet (undoes the chamfer of the pixel grid).
    let mut cpos: Vec<P> = corners.iter().map(|&c| pts[c]).collect();
    let mut skip = vec![0.0f64; corners.len()]; // arc length around the corner left out of the runs
    if !corners.is_empty() {
        for (k, &c) in corners.iter().enumerate() {
            let prev = corners[(k + corners.len() - 1) % corners.len()];
            let nextc = corners[(k + 1) % corners.len()];
            let lim_b = if corners.len() > 1 { arc(prev, c) * 0.5 } else { total * 0.25 };
            let lim_f = if corners.len() > 1 { arc(c, nextc) * 0.5 } else { total * 0.25 };
            let (b0, b1) = (0.75f64.min(lim_b * 0.5), (r * 2.5).min(lim_b));
            let (f0, f1) = (0.75f64.min(lim_f * 0.5), (r * 2.5).min(lim_f));
            let mut back = Vec::new();
            let mut j = (c + n - 1) % n;
            while j != c { let d = arc(j, c); if d > b1 { break; } if d >= b0 { back.push(pts[j]); } j = (j + n - 1) % n; }
            let mut fwd = Vec::new();
            let mut j = (c + 1) % n;
            while j != c { let d = arc(c, j); if d > f1 { break; } if d >= f0 { fwd.push(pts[j]); } j = (j + 1) % n; }
            if back.len() >= 2 && fwd.len() >= 2 {
                if let (Some((pb, db)), Some((pf, df))) = (line_fit(&back), line_fit(&fwd)) {
                    if let Some(x) = intersect(pb, db, pf, df) {
                        if x.sub(pts[c]).len() < 2.0 { cpos[k] = x; skip[k] = 0.9f64.min(lim_b.min(lim_f) * 0.5); }
                    }
                }
            }
        }
    }

    let tol = fit.tolerance();
    let mut nodes: Vec<Node> = Vec::new();
    if corners.is_empty() {
        // A smooth loop: start where the outline turns most, tangent from both sides so the seam is smooth.
        let mut start = (0..n).max_by(|&a, &b| turn[a].partial_cmp(&turn[b]).unwrap()).unwrap_or(0);
        {
            // Begin at a straight side, if there is one, so the seam sits on a line's end.
            let probe: Vec<P> = (0..=n).map(|k| pts[(start + k) % n]).collect();
            if let Some(&(i, _)) = find_lines(&probe, (tol * 0.6).min(0.3)).first() { start = (start + i) % n; }
        }
        let mut run: Vec<P> = (0..=n).map(|k| pts[(start + k) % n]).collect();
        smooth_run(&mut run, fit, true);
        let t = along(&pts, start, 1.5).sub(along(&pts, start, -1.5)).norm();
        nodes.push(Node::at(run[0]));
        fit_run(&run, t, t.mul(-1.0), tol, &mut nodes);
        let last = nodes.pop().unwrap();
        nodes[0].ix = last.ix; nodes[0].iy = last.iy;
    } else {
        let m = corners.len();
        for k in 0..m {
            let (c0, c1) = (corners[k], corners[(k + 1) % m]);
            let mut run = vec![cpos[k]];
            let mut j = (c0 + 1) % n;
            let span = if m == 1 { total } else { let d = s[c1] - s[c0]; if d <= 0.0 { d + total } else { d } };
            while j != c1 {
                let d = { let d = s[j] - s[c0]; if d < 0.0 { d + total } else { d } };
                if d > skip[k] && d < span - skip[(k + 1) % m] { run.push(pts[j]); }
                j = (j + 1) % n;
            }
            run.push(cpos[(k + 1) % m]);
            smooth_run(&mut run, fit, false);
            if nodes.is_empty() { nodes.push(Node::at(run[0])); }
            let t1 = end_tangent(&run, false);
            let t2 = end_tangent(&run, true);
            fit_run(&run, t1, t2, tol, &mut nodes);
        }
        // The last corner is the first node: it keeps the closing curve's incoming handle.
        let last = nodes.pop().unwrap();
        nodes[0].ix = last.ix; nodes[0].iy = last.iy;
    }
    tidy(&mut nodes);
    if nodes.len() < 2 { return None; }
    Some(nodes)
}

/// Clean-up of a closed node list: nodes on a straight line between two lines go, and a node a hair's breadth
/// after the previous one is folded into it.
fn tidy(nodes: &mut Vec<Node>) {
    let is_line = |a: &Node, b: &Node| a.ox == a.x && a.oy == a.y && b.ix == b.x && b.iy == b.y;
    let mut guard = 0;
    loop {
        guard += 1;
        let n = nodes.len();
        if n < 4 || guard > 10_000 { return; }
        let mut done = true;
        for i in 0..n {
            let (a, m, b) = (nodes[(i + n - 1) % n], nodes[i], nodes[(i + 1) % n]);
            let (u, v) = (P::new(m.x - a.x, m.y - a.y), P::new(b.x - m.x, b.y - m.y));
            if is_line(&a, &m) && is_line(&m, &b) && u.len() > 1e-9 && v.len() > 1e-9 && u.norm().dot(v.norm()) > 0.99966 {
                nodes.remove(i); done = false; break;
            }
            if v.len() < 1.0 {
                // Fold b into m: m keeps its incoming handle and takes b's outgoing one.
                let k = (i + 1) % n;
                let nb = nodes[k];
                nodes[i].ox = nb.ox - nb.x + m.x; nodes[i].oy = nb.oy - nb.y + m.y;
                nodes.remove(k); done = false; break;
            }
        }
        if done { return; }
    }
}

/// Light Laplacian smoothing of a run's inner points (the pixel grid's ripple); ends stay put.
fn smooth_run(run: &mut Vec<P>, fit: &Fit, closed: bool) {
    let passes = 1 + (fit.smooth.clamp(0.0, 1.0) * 2.0).round() as usize;
    let n = run.len();
    if n < 4 { return; }
    for _ in 0..passes {
        let prev = run.clone();
        for i in 1..n - 1 { run[i] = prev[i - 1].add(prev[i].mul(2.0)).add(prev[i + 1]).mul(0.25); }
        if closed {
            // run[0] == run[n-1]: smooth the seam too.
            let p = prev[n - 2].add(prev[0].mul(2.0)).add(prev[1]).mul(0.25);
            run[0] = p; run[n - 1] = p;
        }
    }
}

/// Unit tangent at a run's start (pointing in) or end (pointing back in), from the points within ~2.5 px.
fn end_tangent(run: &[P], at_end: bool) -> P {
    let n = run.len();
    let get = |k: usize| if at_end { run[n - 1 - k] } else { run[k] };
    let p0 = get(0);
    let mut total = 0.0;
    let reach = 2.5f64.min(path_len(run) / 3.0).max(0.5);
    let mut acc = P::new(0.0, 0.0);
    for k in 1..n {
        let q = get(k);
        let d = q.sub(p0);
        acc = acc.add(d.norm().mul(1.0 / (k as f64)));
        total += get(k).sub(get(k - 1)).len();
        if total >= reach { break; }
    }
    acc.norm()
}

fn path_len(run: &[P]) -> f64 { run.windows(2).map(|w| w[1].sub(w[0]).len()).sum() }

fn bez(b: &[P; 4], t: f64) -> P {
    let mt = 1.0 - t;
    b[0].mul(mt * mt * mt).add(b[1].mul(3.0 * mt * mt * t)).add(b[2].mul(3.0 * mt * t * t)).add(b[3].mul(t * t * t))
}

fn push_curve(nodes: &mut Vec<Node>, b: &[P; 4]) {
    let prev = nodes.last_mut().unwrap();
    prev.ox = b[1].x; prev.oy = b[1].y;
    nodes.push(Node { x: b[3].x, y: b[3].y, ix: b[2].x, iy: b[2].y, ox: b[3].x, oy: b[3].y });
}
fn push_line(nodes: &mut Vec<Node>, p: P) { nodes.push(Node::at(p)); }

/// One run (its first point already in `nodes`): straight stretches become lines, the rest the fewest cubics that
/// stay within `tol`, joined smoothly (shared tangents), and touching the lines without a kink. Two lines that
/// nearly meet become a corner where they cross.
fn fit_run(run: &[P], t1: P, t2: P, tol: f64, nodes: &mut Vec<Node>) {
    let m = run.len();
    if m == 2 || straight(run, 0, m - 1, tol * 0.5, tol * 0.5) { push_line(nodes, run[m - 1]); return; }
    let lines = find_lines(run, (tol * 0.6).min(0.3));
    // Each line: (start index, end index, start point, end point).
    let mut ls: Vec<(usize, usize, P, P)> = lines.iter().map(|&(i, j)| (i, j, run[i], run[j])).collect();
    for k in 1..ls.len() {
        let (a, b) = (ls[k - 1], ls[k]);
        if path_len(&run[a.1..=b.0]) > 4.5 { continue; }
        let (da, db) = (a.3.sub(a.2).norm(), b.3.sub(b.2).norm());
        if da.dot(db) > 0.985 { continue; }
        if let Some(x) = intersect(a.2, da, b.2, db) {
            if x.sub(run[a.1]).len() < 3.5 && x.sub(run[b.0]).len() < 3.5 { ls[k - 1].3 = x; ls[k].2 = x; ls[k].0 = a.1; }
        }
    }
    let (mut pos, mut ts) = (0usize, t1);
    let mut at = run[0];
    for &(i, j, ps, pe) in &ls {
        let dir = pe.sub(ps).norm();
        if i > pos {
            fit_curves(run, pos, i, ts, dir.mul(-1.0), tol, nodes);
        } else if ps.sub(at).len() > 1e-6 && i != 0 {
            push_line(nodes, ps);
        }
        push_line(nodes, pe);
        at = pe;
        ts = dir;
        pos = j;
    }
    if pos < m - 1 { fit_curves(run, pos, m - 1, ts, t2, tol, nodes); }
    else if at.sub(run[m - 1]).len() > 1e-6 { push_line(nodes, run[m - 1]); }
}

/// All points between `a` and `b` within the allowed distance of the chord: `rel` of its length, between 0.1 px
/// and `dev`.
fn straight(run: &[P], a: usize, b: usize, rel: f64, dev: f64) -> bool {
    let (p, q) = (run[a], run[b]);
    let c = q.sub(p);
    let l = c.len();
    if l < 1e-9 { return false; }
    let lim = (l * rel).clamp(0.1f64.min(dev), dev);
    (a + 1..b).all(|k| { let d = run[k].sub(p); (d.cross(c) / l).abs() <= lim && d.dot(c) > -lim * l && d.dot(c) < l * l + lim * l })
}

/// Maximal straight stretches at least 8 px long whose points stay within 1.2 % of their length (at most `dev`)
/// of the chord: real straight edges, not gentle curves.
fn find_lines(run: &[P], dev: f64) -> Vec<(usize, usize)> {
    let m = run.len();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 3 < m {
        let mut best = None;
        let mut j = i + 2;
        while j < m && straight(run, i, j, 0.012, dev) {
            if run[j].sub(run[i]).len() >= 8.0 { best = Some(j); }
            j += 1;
        }
        match best {
            Some(b) => {
                // Curves that bend away gently (a rounded corner after a side) start where the points leave the
                // line through the stretch's middle: trim the ends back to there.
                let q = (b - i) / 5;
                let (mut a2, mut b2) = (i, b);
                if let Some((c, d)) = line_fit(&run[i + q..=b - q]) {
                    let off = |k: usize| run[k].sub(c).cross(d).abs();
                    let tight = 0.15f64.min(dev);
                    let mut k = i + q;
                    while k > i && off(k - 1) <= tight { k -= 1; }
                    a2 = k;
                    let mut k = b - q;
                    while k < b && off(k + 1) <= tight { k += 1; }
                    b2 = k;
                }
                if b2 > a2 + 1 && run[b2].sub(run[a2]).len() >= 8.0 { out.push((a2, b2)); }
                i = b;
            }
            None => i += 1,
        }
    }
    out
}

/// Unit tangent (forward) of a run at point k, from the points about 1.5 px either side.
fn local_tangent(run: &[P], k: usize) -> P {
    let m = run.len();
    let reach = 1.5;
    let (mut a, mut d) = (k, 0.0);
    while a > 0 && d < reach { d += run[a].sub(run[a - 1]).len(); a -= 1; }
    let (mut b, mut d) = (k, 0.0);
    while b + 1 < m && d < reach { d += run[b + 1].sub(run[b]).len(); b += 1; }
    run[b].sub(run[a]).norm()
}

fn try_fit(run: &[P], a: usize, b: usize, t1: P, t2: P, tol: f64) -> Option<[P; 4]> {
    // One curve turns at most ~115° (a circle is four curves, not two).
    if b - a > 1 && t1.dot(t2.mul(-1.0)) < -0.42 { return None; }
    if b - a == 1 {
        let d = run[b].sub(run[a]).len() / 3.0;
        return Some([run[a], run[a].add(t1.mul(d)), run[b].add(t2.mul(d)), run[b]]);
    }
    let mut u = chord_params(run, a, b);
    let mut bz = generate(run, a, b, &u, t1, t2);
    let mut err = max_error(run, a, b, &bz, &u).0;
    if err < tol { return Some(bz); }
    if err > tol * 5.0 { return None; }
    for _ in 0..6 {
        u = reparam(run, a, &u, &bz);
        bz = generate(run, a, b, &u, t1, t2);
        err = max_error(run, a, b, &bz, &u).0;
        if err < tol { return Some(bz); }
    }
    None
}

/// Greedy: from each start, the farthest point one cubic still reaches within `tol` (binary search).
fn fit_curves(run: &[P], a: usize, b: usize, t1: P, t2: P, tol: f64, nodes: &mut Vec<Node>) {
    let (mut s, mut ts) = (a, t1);
    let mut guard = 0;
    while s < b && guard < 100_000 {
        guard += 1;
        if let Some(bz) = try_fit(run, s, b, ts, t2, tol) { push_curve(nodes, &bz); return; }
        let (mut lo, mut hi) = (s + 1, b - 1);
        let mut best: Option<(usize, [P; 4])> = None;
        while lo <= hi {
            let mid = (lo + hi) / 2;
            match try_fit(run, s, mid, ts, local_tangent(run, mid).mul(-1.0), tol) {
                Some(bz) => { best = Some((mid, bz)); lo = mid + 1; }
                None => { if mid == 0 { break; } hi = mid - 1; }
            }
        }
        let (e, bz) = best.unwrap_or_else(|| { let e = s + 1; (e, try_fit(run, s, e, ts, local_tangent(run, e).mul(-1.0), tol).unwrap()) });
        push_curve(nodes, &bz);
        ts = local_tangent(run, e);
        s = e;
    }
}

fn chord_params(pts: &[P], first: usize, last: usize) -> Vec<f64> {
    let mut u = vec![0.0];
    for i in first + 1..=last { let d = pts[i].sub(pts[i - 1]).len(); u.push(u[u.len() - 1] + d); }
    let t = u[u.len() - 1];
    let t = if t == 0.0 { 1.0 } else { t };
    u.iter().map(|v| v / t).collect()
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
    let seg = p3.sub(p0).len();
    let (mut al1, mut al2) = (seg / 3.0, seg / 3.0);
    if det.abs() > 1e-12 { al1 = (x0 * c11 - x1 * c01) / det; al2 = (c00 * x1 - c01 * x0) / det; }
    let eps = 1e-6 * seg;
    // Handles that point backwards or run far past the chord make loops: fall back to the Wu–Barsky heuristic.
    if al1 < eps || al2 < eps || al1 > seg * 2.0 || al2 > seg * 2.0 { al1 = seg / 3.0; al2 = seg / 3.0; }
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
    let mut out: Vec<f64> = u.iter().enumerate().map(|(i, &t)| {
        let p = pts[first + i];
        let q = bez(b, t);
        let mt = 1.0 - t;
        let q1 = d1[0].mul(mt * mt).add(d1[1].mul(2.0 * mt * t)).add(d1[2].mul(t * t));
        let q2 = d2[0].mul(mt).add(d2[1].mul(t));
        let num = q.sub(p).dot(q1);
        let den = q1.dot(q1) + q.sub(p).dot(q2);
        if den.abs() < 1e-12 { t } else { (t - num / den).clamp(0.0, 1.0) }
    }).collect();
    // Keep the parameters in order (Newton can swap neighbours on tight bends).
    for i in 1..out.len() { if out[i] < out[i - 1] { out[i] = out[i - 1]; } }
    out
}

/// `f(0) … f(n - 1)` in order, side by side on every core in the desktop program.
#[cfg(feature = "parallel")]
fn each<T: Send>(n: usize, f: impl Fn(usize) -> T + Sync + Send) -> Vec<T> { use rayon::prelude::*; (0..n).into_par_iter().map(f).collect() }
#[cfg(not(feature = "parallel"))]
fn each<T>(n: usize, f: impl Fn(usize) -> T) -> Vec<T> { (0..n).map(f).collect() }

/// Fitted outlines of `field > iso`.
pub fn trace_field_impl(field: &[f32], w: usize, h: usize, iso: f32, fit: &Fit) -> Vec<Vec<Node>> {
    let rings = contours(field, w, h, iso);
    each(rings.len(), |i| fit_contour(&rings[i], fit)).into_iter().flatten().collect()
}

// ───────────────────────── pictures → fields ─────────────────────────

#[inline] fn luma(r: f32, g: f32, b: f32) -> f32 { (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0 }

/// Box blur ×3 (≈ Gaussian) of premultiplied color, so transparent pixels never bleed black into edges.
fn blur_premultiplied(rgba: &[u8], w: usize, h: usize, radius: f64) -> Vec<u8> {
    let r = radius.round().max(0.0) as i64;
    if r == 0 { return rgba.to_vec(); }
    let n = w * h;
    let mut a = vec![0f32; n * 4];
    for i in 0..n {
        let al = rgba[i * 4 + 3] as f32 / 255.0;
        a[i * 4] = rgba[i * 4] as f32 * al; a[i * 4 + 1] = rgba[i * 4 + 1] as f32 * al; a[i * 4 + 2] = rgba[i * 4 + 2] as f32 * al; a[i * 4 + 3] = al;
    }
    let mut b = vec![0f32; n * 4];
    let pass = |src: &[f32], dst: &mut [f32], horiz: bool| {
        let (len, lines) = if horiz { (w as i64, h) } else { (h as i64, w) };
        let norm = 1.0 / (2 * r + 1) as f32;
        for j in 0..lines {
            let idx = |i: i64| -> usize { let k = i.clamp(0, len - 1) as usize; if horiz { j * w + k } else { k * w + j } };
            for c in 0..4 {
                let mut acc = 0f32;
                for i in -r..=r { acc += src[idx(i) * 4 + c]; }
                for i in 0..len {
                    dst[idx(i) * 4 + c] = acc * norm;
                    acc += src[idx(i + r + 1) * 4 + c] - src[idx(i - r) * 4 + c];
                }
            }
        }
    };
    for _ in 0..3 { pass(&a, &mut b, true); pass(&b, &mut a, false); }
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let al = a[i * 4 + 3];
        let k = if al > 1e-6 { 1.0 / al } else { 0.0 };
        for c in 0..3 { out[i * 4 + c] = (a[i * 4 + c] * k).round().clamp(0.0, 255.0) as u8; }
        out[i * 4 + 3] = (al * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    out
}

/// Darkness after compositing on white: transparent = white = 0.
fn darkness(rgba: &[u8], n: usize) -> Vec<f32> {
    (0..n).map(|i| {
        let a = rgba[i * 4 + 3] as f32 / 255.0;
        let l = luma(rgba[i * 4] as f32, rgba[i * 4 + 1] as f32, rgba[i * 4 + 2] as f32) * a + (1.0 - a);
        1.0 - l
    }).collect()
}

/// Mean color of the pixels inside (`field > iso`) away from the outline (all of them when none is).
fn sampled_color(rgba: &[u8], field: &[f32], w: usize, h: usize, iso: f32) -> [f64; 3] {
    let mut acc = [0.0f64; 4];
    let mut edge = [0.0f64; 4];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if field[i] <= iso { continue; }
            let a = rgba[i * 4 + 3] as f64 / 255.0;
            if a <= 0.0 { continue; }
            let core = x > 0 && y > 0 && x + 1 < w && y + 1 < h
                && field[i - 1] > iso && field[i + 1] > iso && field[i - w] > iso && field[i + w] > iso
                && rgba[i * 4 + 3] >= 250;
            let t = if core { &mut acc } else { &mut edge };
            for c in 0..3 { t[c] += rgba[i * 4 + c] as f64 * a; }
            t[3] += a;
        }
    }
    let t = if acc[3] > 0.0 { acc } else { edge };
    if t[3] <= 0.0 { return [0.0, 0.0, 0.0]; }
    [t[0] / t[3], t[1] / t[3], t[2] / t[3]]
}

// ───────────────────────── colors ─────────────────────────

struct Lcg(u64);
impl Lcg { fn next(&mut self) -> u64 { self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); self.0 >> 33 } }

#[inline] fn d2(a: &[f64; 3], b: &[f64; 3]) -> f64 { let (x, y, z) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]); x * x + y * y + z * z }
#[inline] fn px3(rgba: &[u8], i: usize) -> [f64; 3] { [rgba[i * 4] as f64, rgba[i * 4 + 1] as f64, rgba[i * 4 + 2] as f64] }

/// Flat pixels: opaque, and their 4 neighbours (opaque too) within a small color difference.
fn flat_mask(rgba: &[u8], w: usize, h: usize) -> Vec<bool> {
    let n = w * h;
    let mut flat = vec![false; n];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if rgba[i * 4 + 3] < 250 { continue; }
            let p = px3(rgba, i);
            let mut ok = true;
            for (dx, dy) in [(-1i64, 0i64), (1, 0), (0, -1), (0, 1)] {
                let (xx, yy) = (x as i64 + dx, y as i64 + dy);
                if xx < 0 || yy < 0 || xx >= w as i64 || yy >= h as i64 { continue; }
                let j = yy as usize * w + xx as usize;
                if rgba[j * 4 + 3] < 250 || d2(&p, &px3(rgba, j)) > 18.0 * 18.0 { ok = false; break; }
            }
            flat[i] = ok;
        }
    }
    flat
}

/// Up to `k` colors (k-means++ seeded, deterministic), near-duplicates merged.
fn palette(rgba: &[u8], w: usize, h: usize, k: usize, flat: &[bool]) -> Vec<[f64; 3]> {
    let n = w * h;
    let mut sample: Vec<[f64; 3]> = Vec::new();
    let nflat = flat.iter().filter(|&&f| f).count();
    let use_flat = nflat > 64;
    let pool = if use_flat { nflat } else { (0..n).filter(|&i| rgba[i * 4 + 3] >= 128).count() };
    let step = (pool / 40000).max(1);
    let mut c = 0usize;
    for i in 0..n {
        let ok = if use_flat { flat[i] } else { rgba[i * 4 + 3] >= 128 };
        if !ok { continue; }
        if c % step == 0 { sample.push(px3(rgba, i)); }
        c += 1;
    }
    if sample.is_empty() { return Vec::new(); }
    let mut rng = Lcg(0x5eed_1234_abcd);
    let mut centers: Vec<[f64; 3]> = vec![sample[sample.len() / 2]];
    let mut dist: Vec<f64> = sample.iter().map(|p| d2(p, &centers[0])).collect();
    while centers.len() < k {
        let sum: f64 = dist.iter().sum();
        if sum <= 1e-9 { break; }
        let mut target = (rng.next() as f64 / (1u64 << 31) as f64) * sum;
        let mut pick = sample.len() - 1;
        for (i, &d) in dist.iter().enumerate() { if target <= d { pick = i; break; } target -= d; }
        let c = sample[pick];
        centers.push(c);
        for (i, p) in sample.iter().enumerate() { let d = d2(p, &c); if d < dist[i] { dist[i] = d; } }
    }
    for _ in 0..16 {
        let mut acc = vec![[0.0f64; 4]; centers.len()];
        for p in &sample {
            let (mut bi, mut bd) = (0, f64::MAX);
            for (k, c) in centers.iter().enumerate() { let d = d2(p, c); if d < bd { bd = d; bi = k; } }
            let a = &mut acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3] += 1.0;
        }
        let mut moved = false;
        for (k, c) in centers.iter_mut().enumerate() {
            if acc[k][3] > 0.0 {
                let nc = [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]];
                if d2(&nc, c) > 0.01 { moved = true; }
                *c = nc;
            }
        }
        if !moved { break; }
    }
    // Merge colors that ended up close; drop ones almost nobody uses.
    let mut counts = vec![0usize; centers.len()];
    for p in &sample {
        let (mut bi, mut bd) = (0, f64::MAX);
        for (k, c) in centers.iter().enumerate() { let d = d2(p, c); if d < bd { bd = d; bi = k; } }
        counts[bi] += 1;
    }
    let min_count = (sample.len() as f64 * 0.0005).ceil() as usize;
    let mut order: Vec<usize> = (0..centers.len()).collect();
    order.sort_by(|&a, &b| counts[b].cmp(&counts[a]));
    let mut out: Vec<[f64; 3]> = Vec::new();
    for k in order {
        if counts[k] < min_count.max(1) { continue; }
        if out.iter().any(|q| d2(q, &centers[k]) < 14.0 * 14.0) { continue; }
        out.push(centers[k]);
    }
    out
}

/// 4-connected components of equal labels smaller than `min_area` take the label they border most.
fn merge_specks(label: &mut [i32], w: usize, h: usize, min_area: usize) {
    if min_area <= 1 { return; }
    let n = w * h;
    let mut comp = vec![u32::MAX; n];
    let mut stack: Vec<usize> = Vec::new();
    let mut members: Vec<usize> = Vec::new();
    for s in 0..n {
        if comp[s] != u32::MAX { continue; }
        let l = label[s];
        members.clear();
        stack.push(s); comp[s] = s as u32;
        while let Some(i) = stack.pop() {
            members.push(i);
            let (x, y) = (i % w, i / w);
            let mut push = |j: usize| { if comp[j] == u32::MAX && label[j] == l { comp[j] = s as u32; stack.push(j); } };
            if x > 0 { push(i - 1); } if x + 1 < w { push(i + 1); } if y > 0 { push(i - w); } if y + 1 < h { push(i + w); }
        }
        if members.len() >= min_area { continue; }
        // Border votes.
        let mut votes: Vec<(i32, usize)> = Vec::new();
        for &i in &members {
            let (x, y) = (i % w, i / w);
            let mut vote = |j: usize| { let lj = label[j]; if lj != l { if let Some(v) = votes.iter_mut().find(|v| v.0 == lj) { v.1 += 1; } else { votes.push((lj, 1)); } } };
            if x > 0 { vote(i - 1); } if x + 1 < w { vote(i + 1); } if y > 0 { vote(i - w); } if y + 1 < h { vote(i + w); }
        }
        if let Some(&(best, _)) = votes.iter().max_by_key(|v| v.1) {
            for &i in &members { label[i] = best; }
        }
    }
}

/// Colors that only exist as thin bands (under ~1.6 px on average: halos and ringing along the borders of
/// resampled or JPEG pictures) go to the nearest color found next to each of their pixels.
fn merge_thin_colors(label: &mut [i32], rgba: &[u8], w: usize, h: usize, pal: &[[f64; 3]]) {
    let n = w * h;
    let mut area = vec![0f64; pal.len()];
    let mut edge = vec![0f64; pal.len()];
    for y in 0..h { for x in 0..w {
        let i = y * w + x; let l = label[i];
        if l < 0 { continue; }
        area[l as usize] += 1.0;
        if x + 1 < w && label[i + 1] != l { edge[l as usize] += 1.0; if label[i + 1] >= 0 { edge[label[i + 1] as usize] += 1.0; } }
        if y + 1 < h && label[i + w] != l { edge[l as usize] += 1.0; if label[i + w] >= 0 { edge[label[i + w] as usize] += 1.0; } }
    } }
    let thin: Vec<bool> = (0..pal.len()).map(|k| area[k] > 0.0 && edge[k] > 0.0 && 2.0 * area[k] / edge[k] < 1.6).collect();
    if !thin.iter().any(|&t| t) { return; }
    let src = label.to_vec();
    for i in 0..n {
        let l = src[i];
        if l < 0 || !thin[l as usize] { continue; }
        let (x, y) = (i % w, i / w);
        let p = px3(rgba, i);
        let (mut best, mut bd) = (l, f64::MAX);
        for dy in -2i64..=2 { for dx in -2i64..=2 {
            let (xx, yy) = (x as i64 + dx, y as i64 + dy);
            if xx < 0 || yy < 0 || xx >= w as i64 || yy >= h as i64 { continue; }
            let m = src[yy as usize * w + xx as usize];
            if m < 0 || thin[m as usize] { continue; }
            let d = d2(&p, &pal[m as usize]);
            if d < bd { bd = d; best = m; }
        } }
        label[i] = best;
    }
}

pub struct Layer { pub color: [f64; 3], pub subs: Vec<Vec<Node>> }

pub struct ColorOpts { pub colors: usize, pub speckle: f64, pub stack: bool, pub remove_bg: bool, pub edge_bg: bool, pub ignore: Option<[f64; 3]> }

/// Multiple scans by color: palette, labels, stacked coverage fields, fitted outlines (bottom layer first).
pub fn trace_colors(rgba: &[u8], w: usize, h: usize, o: &ColorOpts, fit: &Fit) -> Vec<Layer> {
    let n = w * h;
    let flat = flat_mask(rgba, w, h);
    let pal = palette(rgba, w, h, o.colors.clamp(2, 64), &flat);
    if pal.is_empty() { return Vec::new(); }
    let nearest = |p: &[f64; 3], among: &mut dyn Iterator<Item = usize>| -> i32 {
        let (mut bi, mut bd) = (-1i32, f64::MAX);
        for k in among { let d = d2(p, &pal[k]); if d < bd { bd = d; bi = k as i32; } }
        bi
    };
    // Flat pixels first; edge pixels choose among the colors found next to them.
    let mut label = vec![-1i32; n];
    for i in 0..n { if flat[i] { label[i] = nearest(&px3(rgba, i), &mut (0..pal.len())); } }
    let base = label.clone();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if flat[i] || rgba[i * 4 + 3] < 128 { continue; }
            let mut cand: Vec<usize> = Vec::new();
            for dy in -2i64..=2 { for dx in -2i64..=2 {
                let (xx, yy) = (x as i64 + dx, y as i64 + dy);
                if xx < 0 || yy < 0 || xx >= w as i64 || yy >= h as i64 { continue; }
                let l = base[yy as usize * w + xx as usize];
                if l >= 0 && !cand.contains(&(l as usize)) { cand.push(l as usize); }
            } }
            let p = px3(rgba, i);
            label[i] = if cand.is_empty() { nearest(&p, &mut (0..pal.len())) } else { nearest(&p, &mut cand.into_iter()) };
        }
    }
    merge_thin_colors(&mut label, rgba, w, h, &pal);
    let min_area = o.speckle.max(0.0).round() as usize;
    merge_specks(&mut label, w, h, min_area);
    // The background: the palette color nearest the Ignore color (if close), or the lightest.
    let orig = label.clone();
    if o.remove_bg {
        let bg = match o.ignore {
            Some(ic) => { let (mut bi, mut bd) = (-1i32, f64::MAX); for (k, c) in pal.iter().enumerate() { let d = d2(c, &ic); if d < bd { bd = d; bi = k as i32; } } if bd > 60.0 * 60.0 * 3.0 { -1 } else { bi } }
            None => (0..pal.len()).max_by(|&a, &b| { let (pa, pb) = (&pal[a], &pal[b]); (pa[0] + pa[1] + pa[2]).partial_cmp(&(pb[0] + pb[1] + pb[2])).unwrap() }).map(|k| k as i32).unwrap_or(-1),
        };
        if bg >= 0 {
            if o.edge_bg {
                let mut st: Vec<usize> = Vec::new();
                let seed = |i: usize, label: &mut [i32], st: &mut Vec<usize>| { if label[i] == bg { label[i] = -1; st.push(i); } };
                for x in 0..w { seed(x, &mut label, &mut st); seed((h - 1) * w + x, &mut label, &mut st); }
                for y in 0..h { seed(y * w, &mut label, &mut st); seed(y * w + w - 1, &mut label, &mut st); }
                while let Some(i) = st.pop() {
                    let (x, y) = (i % w, i / w);
                    if x > 0 { seed(i - 1, &mut label, &mut st); } if x + 1 < w { seed(i + 1, &mut label, &mut st); }
                    if y > 0 { seed(i - w, &mut label, &mut st); } if y + 1 < h { seed(i + w, &mut label, &mut st); }
                }
            } else { for l in label.iter_mut() { if *l == bg { *l = -1; } } }
        }
    }
    // Sampled colors: the mean of each label's flat pixels (exact for flat art: white stays #ffffff).
    let mut acc = vec![[0.0f64; 4]; pal.len()];
    for i in 0..n { let l = label[i]; if l >= 0 && flat[i] { let a = &mut acc[l as usize]; for c in 0..3 { a[c] += rgba[i * 4 + c] as f64; } a[3] += 1.0; } }
    let colors: Vec<[f64; 3]> = (0..pal.len()).map(|k| if acc[k][3] > 0.0 { [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]] } else { pal[k] }).collect();
    // Paint order: most pixels at the bottom.
    let mut area = vec![0usize; pal.len()];
    for &l in &label { if l >= 0 { area[l as usize] += 1; } }
    let mut order: Vec<usize> = (0..pal.len()).filter(|&k| area[k] > 0).collect();
    order.sort_by(|&a, &b| area[b].cmp(&area[a]));
    let mut rank = vec![usize::MAX; pal.len()];
    for (r, &k) in order.iter().enumerate() { rank[k] = r; }

    // Coverage field of "rank ≥ r": 1 / 0 away from the outline; on it, how much of the pixel the inside covers,
    // from where its color sits between the two colors meeting there (or its alpha against transparency). Kept on
    // the correct side of ½ so every layer's outline agrees with the labels.
    // Stacked: a layer reaches under the colors painted above it that touch it (so their shared borders have solid
    // paint below), not under unrelated shapes elsewhere. Cut-out: the full "rank ≥ r" union, so consecutive
    // layers nest and their difference is exactly one color.
    let fit_layer = |r: usize| -> Vec<Vec<Node>> {
        let above = |i: usize| label[i] >= 0 && rank[label[i] as usize] > r;
        let own = |i: usize| label[i] >= 0 && rank[label[i] as usize] == r;
        let mut grow = vec![false; n];
        if o.stack {
            let mut st: Vec<usize> = Vec::new();
            for i in 0..n {
                if !own(i) { continue; }
                let (x, y) = (i % w, i / w);
                let mut seed = |j: usize| { if above(j) && !grow[j] { grow[j] = true; st.push(j); } };
                if x > 0 { seed(i - 1); } if x + 1 < w { seed(i + 1); } if y > 0 { seed(i - w); } if y + 1 < h { seed(i + w); }
            }
            while let Some(i) = st.pop() {
                let (x, y) = (i % w, i / w);
                let mut go = |j: usize| { if above(j) && !grow[j] { grow[j] = true; st.push(j); } };
                if x > 0 { go(i - 1); } if x + 1 < w { go(i + 1); } if y > 0 { go(i - w); } if y + 1 < h { go(i + w); }
            }
        } else { for i in 0..n { grow[i] = above(i); } }
        let inside = |i: usize| own(i) || grow[i];
        let mut f = vec![0f32; n];
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                let me = inside(i);
                let mut t_best: Option<f64> = None;
                for (dx, dy) in [(-1i64, 0i64), (1, 0), (0, -1), (0, 1)] {
                    let (xx, yy) = (x as i64 + dx, y as i64 + dy);
                    if xx < 0 || yy < 0 || xx >= w as i64 || yy >= h as i64 { continue; }
                    let j = yy as usize * w + xx as usize;
                    if inside(j) == me { continue; }
                    let (ii, oo) = if me { (i, j) } else { (j, i) }; // the inside and the outside pixel
                    let p = px3(rgba, i);
                    let ap = rgba[i * 4 + 3] as f64 / 255.0;
                    let ci = colors[label[ii] as usize];
                    let t = if orig[oo] < 0 {
                        // Against transparency: alpha is the coverage.
                        if me { ap } else { ap }
                    } else {
                        let co = colors[orig[oo] as usize];
                        let dd = [ci[0] - co[0], ci[1] - co[1], ci[2] - co[2]];
                        let l2 = dd[0] * dd[0] + dd[1] * dd[1] + dd[2] * dd[2];
                        if l2 < 100.0 { if me { 1.0 } else { 0.0 } } else { ((p[0] - co[0]) * dd[0] + (p[1] - co[1]) * dd[1] + (p[2] - co[2]) * dd[2]) / l2 }
                    };
                    t_best = Some(match t_best { None => t, Some(b) => if me { b.min(t) } else { b.max(t) } });
                }
                f[i] = match t_best {
                    None => if me { 1.0 } else { 0.0 },
                    Some(t) => if me { t.clamp(0.52, 1.0) as f32 } else { t.clamp(0.0, 0.48) as f32 },
                };
            }
        }
        trace_field_impl(&f, w, h, 0.5, fit)
    };
    let fields: Vec<Vec<Vec<Node>>> = each(order.len(), fit_layer);
    let mut out = Vec::new();
    for (r, &k) in order.iter().enumerate() {
        let mut subs = fields[r].clone();
        if !o.stack { if let Some(up) = fields.get(r + 1) { subs.extend(up.iter().cloned()); } }
        if !subs.is_empty() { out.push(Layer { color: colors[k], subs }); }
    }
    out
}

// ───────────────────────── WASM entry points ─────────────────────────

fn write_subs(out: &mut Vec<f64>, subs: &[Vec<Node>]) {
    out.push(subs.len() as f64);
    for s in subs {
        out.push(1.0);
        out.push(s.len() as f64);
        for a in s { out.extend_from_slice(&[a.x, a.y, a.ix, a.iy, a.ox, a.oy]); }
    }
}

/// Fitted outlines of `field > iso` (sub-path format). `field` is sampled at pixel centers.
#[wasm_bindgen]
pub fn trace_field(field: &[f32], w: u32, h: u32, iso: f32, corner_deg: f64, smooth: f64, speckle: f64) -> Vec<f64> {
    let subs = trace_field_impl(field, w as usize, h as usize, iso, &Fit { corner_deg, smooth, speckle });
    let mut out = Vec::new();
    write_subs(&mut out, &subs);
    out
}

/// Trace an RGBA picture into colored layers (layer format, bottom first).
/// `params`: `[mode, threshold, edge, scans, invert, speckle, cornerDeg, smooth, stack, removeBg, edgeBg, ignoreR, ignoreG, ignoreB, blur]`
/// with mode 0 alpha, 1 brightness, 2 edges, 3 colors, 4 brightness steps, 5 grays; ignore = -1 for the lightest.
#[wasm_bindgen]
pub fn trace_bitmap(rgba: &[u8], w: u32, h: u32, params: &[f64]) -> Vec<f64> {
    let (w, h) = (w as usize, h as usize);
    let g = |i: usize, d: f64| params.get(i).copied().unwrap_or(d);
    let layers = trace_bitmap_impl(rgba, w, h, &TraceParams {
        mode: g(0, 1.0) as u32, threshold: g(1, 0.5), edge: g(2, 0.25), scans: g(3, 8.0).round().max(2.0) as usize,
        invert: g(4, 0.0) != 0.0, speckle: g(5, 4.0), corner_deg: g(6, 60.0), smooth: g(7, 0.5), stack: g(8, 1.0) != 0.0,
        remove_bg: g(9, 0.0) != 0.0, edge_bg: g(10, 0.0) != 0.0,
        ignore: if g(11, -1.0) >= 0.0 { Some([g(11, 0.0), g(12, 0.0), g(13, 0.0)]) } else { None }, blur: g(14, 0.0),
    });
    let mut out = vec![layers.len() as f64];
    for l in &layers { out.extend_from_slice(&l.color); write_subs(&mut out, &l.subs); }
    out
}

pub struct TraceParams {
    pub mode: u32, pub threshold: f64, pub edge: f64, pub scans: usize, pub invert: bool, pub speckle: f64,
    pub corner_deg: f64, pub smooth: f64, pub stack: bool, pub remove_bg: bool, pub edge_bg: bool,
    pub ignore: Option<[f64; 3]>, pub blur: f64,
}

pub fn trace_bitmap_impl(rgba0: &[u8], w: usize, h: usize, p: &TraceParams) -> Vec<Layer> {
    let n = w * h;
    if n == 0 || rgba0.len() < n * 4 { return Vec::new(); }
    let blurred;
    let rgba: &[u8] = if p.blur >= 0.5 { blurred = blur_premultiplied(rgba0, w, h, p.blur); &blurred } else { rgba0 };
    let fit = Fit { corner_deg: p.corner_deg, smooth: p.smooth, speckle: p.speckle };
    let single = |field: Vec<f32>, iso: f32| -> Vec<Layer> {
        let subs = trace_field_impl(&field, w, h, iso, &fit);
        if subs.is_empty() { return Vec::new(); }
        vec![Layer { color: sampled_color(rgba, &field, w, h, iso), subs }]
    };
    let th = p.threshold.clamp(0.001, 0.999) as f32;
    match p.mode {
        0 => {
            // Alpha channel: coverage itself (inverted: the transparent part).
            let f: Vec<f32> = (0..n).map(|i| { let a = rgba[i * 4 + 3] as f32 / 255.0; if p.invert { 1.0 - a } else { a } }).collect();
            if p.invert {
                // The holes have no color of their own: use the picture's.
                let subs = trace_field_impl(&f, w, h, th, &fit);
                if subs.is_empty() { return Vec::new(); }
                let all: Vec<f32> = (0..n).map(|i| rgba[i * 4 + 3] as f32 / 255.0).collect();
                return vec![Layer { color: sampled_color(rgba, &all, w, h, 0.5), subs }];
            }
            single(f, th)
        }
        1 => {
            let d = darkness(rgba, n);
            if p.invert {
                // The light parts of the picture (transparent pixels are not "light paper": they stay out).
                let f: Vec<f32> = (0..n).map(|i| if rgba[i * 4 + 3] < 128 { 0.0 } else { 1.0 - d[i] }).collect();
                single(f, 1.0 - th)
            } else { single(d, 1.0 - th) }
        }
        2 => {
            let l = darkness(rgba, n);
            let mut f = vec![0f32; n];
            for y in 1..h.saturating_sub(1) {
                for x in 1..w - 1 {
                    let at = |dx: i64, dy: i64| l[((y as i64 + dy) as usize) * w + (x as i64 + dx) as usize];
                    let gx = at(1, -1) + 2.0 * at(1, 0) + at(1, 1) - at(-1, -1) - 2.0 * at(-1, 0) - at(-1, 1);
                    let gy = at(-1, 1) + 2.0 * at(0, 1) + at(1, 1) - at(-1, -1) - 2.0 * at(0, -1) - at(1, -1);
                    let m = (gx.hypot(gy) / 4.0).min(1.0);
                    f[y * w + x] = if p.invert { 1.0 - m } else { m };
                }
            }
            let iso = p.edge.clamp(0.01, 0.99) as f32;
            let subs = trace_field_impl(&f, w, h, iso, &fit);
            if subs.is_empty() { return Vec::new(); }
            // Edges are drawn in the picture's darkest tone.
            let dark: Vec<f32> = l.iter().zip(&f).map(|(&d, &e)| if e > iso { d } else { 0.0 }).collect();
            let mx = dark.iter().cloned().fold(0.0f32, f32::max);
            vec![Layer { color: sampled_color(rgba, &dark, w, h, mx * 0.6), subs }]
        }
        3 => trace_colors(rgba, w, h, &ColorOpts { colors: p.scans, speckle: p.speckle, stack: p.stack, remove_bg: p.remove_bg, edge_bg: p.edge_bg, ignore: p.ignore }, &fit),
        _ => {
            // Brightness steps (sampled band colors) / grays: nested darkness levels, one field.
            let d = darkness(rgba, n);
            let k = p.scans.clamp(2, 64);
            let alpha: Vec<f32> = (0..n).map(|i| rgba[i * 4 + 3] as f32 / 255.0).collect();
            let from = if p.remove_bg { 1 } else { 0 };
            let levels: Vec<(f32, Vec<Vec<Node>>)> = each(k - from, |i| {
                let j = i + from;
                if j == 0 { return (0.0, trace_field_impl(&alpha, w, h, 0.5, &fit)); }
                let iso = ((j as f32 - 0.5) / (k - 1) as f32).clamp(0.001, 0.999);
                (iso, trace_field_impl(&d, w, h, iso, &fit))
            });
            let mut out = Vec::new();
            for (li, (iso, subs)) in levels.iter().enumerate() {
                let mut subs = subs.clone();
                if !p.stack { if let Some(up) = levels.get(li + 1) { subs.extend(up.1.iter().cloned()); } }
                if subs.is_empty() { continue; }
                let j = if p.remove_bg { li + 1 } else { li };
                let color = if p.mode == 5 {
                    let v = 255.0 * (1.0 - j as f64 / (k - 1) as f64);
                    [v, v, v]
                } else {
                    // The band's own mean color.
                    let hi = ((j as f32 + 0.5) / (k - 1) as f32).min(1.01);
                    let band: Vec<f32> = (0..n).map(|i| { let v = if j == 0 { alpha[i] } else { d[i] }; if (j == 0 || v > *iso) && (j == 0 && d[i] < hi || j > 0 && v <= hi) { 1.0 } else { 0.0 } }).collect();
                    let c = sampled_color(rgba, &band, w, h, 0.5);
                    c
                };
                out.push(Layer { color, subs });
            }
            out
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn img(w: usize, h: usize, f: impl Fn(usize, usize) -> [u8; 4]) -> Vec<u8> {
        let mut v = vec![0u8; w * h * 4];
        for y in 0..h { for x in 0..w { v[(y * w + x) * 4..(y * w + x) * 4 + 4].copy_from_slice(&f(x, y)); } }
        v
    }
    fn params(mode: f64) -> Vec<f64> { vec![mode, 0.5, 0.25, 4.0, 0.0, 4.0, 60.0, 0.5, 1.0, 0.0, 0.0, -1.0, -1.0, -1.0, 0.0] }
    fn decode(buf: &[f64]) -> Vec<([u8; 3], Vec<usize>)> {
        let mut i = 1; let mut out = Vec::new();
        for _ in 0..buf[0] as usize {
            let c = [buf[i] as u8, buf[i + 1] as u8, buf[i + 2] as u8]; i += 3;
            let ns = buf[i] as usize; i += 1;
            let mut counts = Vec::new();
            for _ in 0..ns { i += 1; let k = buf[i] as usize; i += 1; counts.push(k); i += k * 6; }
            out.push((c, counts));
        }
        out
    }

    #[test]
    fn square_is_four_sharp_corners() {
        let f: Vec<f32> = (0..40 * 40).map(|i| { let (x, y) = (i % 40, i / 40); if (10..30).contains(&x) && (10..30).contains(&y) { 1.0 } else { 0.0 } }).collect();
        let subs = trace_field_impl(&f, 40, 40, 0.5, &Fit { corner_deg: 60.0, smooth: 0.5, speckle: 1.0 });
        assert_eq!(subs.len(), 1);
        assert_eq!(subs[0].len(), 4, "{:?}", subs[0]);
        for a in &subs[0] { assert!((a.x - 10.0).abs() < 0.3 || (a.x - 30.0).abs() < 0.3, "{:?}", a); }
    }

    #[test]
    fn antialiased_disc_is_a_few_curves() {
        // Coverage of a disc radius 30 (supersampled).
        let (w, h) = (80usize, 80usize);
        let f: Vec<f32> = (0..w * h).map(|i| {
            let (x, y) = ((i % w) as f64, (i / w) as f64);
            let mut c = 0;
            for sy in 0..4 { for sx in 0..4 { let (px, py) = (x + (sx as f64 + 0.5) / 4.0, y + (sy as f64 + 0.5) / 4.0); if (px - 40.0).hypot(py - 40.0) < 30.0 { c += 1; } } }
            c as f32 / 16.0
        }).collect();
        let subs = trace_field_impl(&f, w, h, 0.5, &Fit { corner_deg: 60.0, smooth: 0.5, speckle: 1.0 });
        assert_eq!(subs.len(), 1);
        assert!(subs[0].len() >= 2 && subs[0].len() <= 8, "{} nodes", subs[0].len());
        for a in &subs[0] { let r = (a.x - 40.0).hypot(a.y - 40.0); assert!((r - 30.0).abs() < 0.6, "r {}", r); }
    }

    #[test]
    fn white_on_transparent_traces_white() {
        let px = img(40, 40, |x, y| if (8..32).contains(&x) && (8..32).contains(&y) { [255, 255, 255, 255] } else { [0, 0, 0, 0] });
        let l = decode(&trace_bitmap(&px, 40, 40, &params(0.0)));
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].0, [255, 255, 255]);
        assert_eq!(l[0].1, vec![4]);
        // Brightness on the same picture: white on (white-composited) transparency is nothing to trace, never black.
        assert!(decode(&trace_bitmap(&px, 40, 40, &params(1.0))).is_empty());
    }

    #[test]
    fn black_on_transparent_traces_black() {
        let px = img(40, 40, |x, y| if (8..32).contains(&x) && (8..32).contains(&y) { [0, 0, 0, 255] } else { [0, 0, 0, 0] });
        for mode in [0.0, 1.0] {
            let l = decode(&trace_bitmap(&px, 40, 40, &params(mode)));
            assert_eq!(l.len(), 1);
            assert_eq!(l[0].0, [0, 0, 0]);
        }
    }

    #[test]
    fn colors_stack_without_gaps() {
        // Red left half, blue right half, white frame.
        let px = img(60, 40, |x, y| if !(5..55).contains(&x) || !(5..35).contains(&y) { [255, 255, 255, 255] } else if x < 30 { [220, 30, 30, 255] } else { [30, 30, 220, 255] });
        let mut pr = params(3.0); pr[3] = 3.0; pr[9] = 1.0;
        let l = decode(&trace_bitmap(&px, 60, 40, &pr));
        assert_eq!(l.len(), 2, "{:?}", l);
        let cols: Vec<[u8; 3]> = l.iter().map(|x| x.0).collect();
        assert!(cols.contains(&[220, 30, 30]) && cols.contains(&[30, 30, 220]));
        // The bottom layer is one rectangle covering both halves (4 nodes); the top one its own half.
        assert_eq!(l[0].1, vec![4]);
        assert_eq!(l[1].1, vec![4]);
    }

    #[test]
    fn transparent_hole_stays_open_in_colors() {
        // A white ring on transparency: the hole must not be filled.
        let px = img(40, 40, |x, y| { let d = ((x as f64 - 20.0).powi(2) + (y as f64 - 20.0).powi(2)).sqrt(); if d < 15.0 && d > 7.0 { [255, 255, 255, 255] } else { [0, 0, 0, 0] } });
        let mut pr = params(3.0); pr[3] = 4.0;
        let l = decode(&trace_bitmap(&px, 40, 40, &pr));
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].0, [255, 255, 255]);
        assert_eq!(l[0].1.len(), 2);
    }
}
