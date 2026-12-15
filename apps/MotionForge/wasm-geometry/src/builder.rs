//! The Shape Builder's piece map, beyond `planar_regions` (extra.rs):
//! * `split_components` — a ring soup as its connected pieces (each outline with its own holes).
//! * `enclosed_regions` — the areas a set of shapes encloses (Illustrator's regions between paths), with gaps up to
//!   a size closed first (a morphological close of the union: grow by half the gap, shrink back), each one piece.
//! Both answer in the "list of ring sets" wire format: `[count, ringset, ringset, …]` (see lib.rs for a ring set).

use crate::{decode_rings, encode_rings, multipolygon_to_rings, normalize_rings, offset_multipolygon, RULE_EVENODD};
use geo::algorithm::bool_ops::BooleanOps;
use geo::{Area, MultiPolygon, Polygon};
use wasm_bindgen::prelude::*;

/// Read `[count, ringset, ringset, …]`.
pub fn read_ring_sets(buf: &[f64]) -> Vec<MultiPolygon<f64>> {
    let mut out = Vec::new();
    if buf.is_empty() {
        return out;
    }
    let count = buf[0].max(0.0) as usize;
    let mut i = 1;
    for _ in 0..count {
        if i >= buf.len() {
            break;
        }
        let rc = buf[i].max(0.0) as usize;
        let mut j = i + 1;
        for _ in 0..rc {
            if j >= buf.len() {
                break;
            }
            let n = buf[j].max(0.0) as usize;
            j += 1 + n * 2;
        }
        out.push(normalize_rings(&decode_rings(&buf[i..j.min(buf.len())]), RULE_EVENODD));
        i = j;
    }
    out
}

/// Write polygons as `[count, ringset, …]`, one ring set per polygon (its outline, then its holes).
fn write_polygons<'a>(polys: impl Iterator<Item = &'a Polygon<f64>>, min_area: f64) -> Vec<f64> {
    let mut out = vec![0.0];
    let mut count = 0;
    for p in polys {
        if p.unsigned_area() <= min_area {
            continue;
        }
        let rings = multipolygon_to_rings(&MultiPolygon::new(vec![p.clone()]));
        if rings.is_empty() {
            continue;
        }
        out.extend(encode_rings(&rings));
        count += 1;
    }
    out[0] = count as f64;
    out
}

/// A ring soup (even-odd) as its connected pieces.
#[wasm_bindgen]
pub fn split_components(buf: &[f64]) -> Vec<f64> {
    let mp = normalize_rings(&decode_rings(buf), RULE_EVENODD);
    write_polygons(mp.0.iter(), 0.0)
}

/// The areas the shapes (`[count, ringset, …]`) enclose, gaps up to `gap` closed, each a piece bigger than `min_area`.
#[wasm_bindgen]
pub fn enclosed_regions(buf: &[f64], gap: f64, segments: u32, min_area: f64) -> Vec<f64> {
    let mut union = MultiPolygon::<f64>::new(vec![]);
    for s in read_ring_sets(buf) {
        if !s.0.is_empty() {
            union = union.union(&s);
        }
    }
    let g = gap.max(0.0);
    let closed = if g > 0.0 { offset_multipolygon(&offset_multipolygon(&union, g / 2.0, segments), -g / 2.0, segments) } else { union.clone() };
    // The holes of the (closed) union, less the shapes themselves (islands inside a hole, and what closing added).
    let holes: Vec<Polygon<f64>> = closed.0.iter().flat_map(|p| p.interiors().iter().map(|h| Polygon::new(h.clone(), vec![]))).collect();
    let areas = MultiPolygon::new(holes).difference(&union);
    write_polygons(areas.0.iter(), min_area)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encode_rings;
    use geo::Coord;

    fn sq(x: f64, y: f64, w: f64, h: f64) -> Vec<Coord<f64>> {
        vec![Coord { x, y }, Coord { x: x + w, y }, Coord { x: x + w, y: y + h }, Coord { x, y: y + h }]
    }
    fn sets(shapes: &[Vec<Vec<Coord<f64>>>]) -> Vec<f64> {
        let mut b = vec![shapes.len() as f64];
        for s in shapes {
            b.extend(encode_rings(s));
        }
        b
    }

    #[test]
    fn components_keep_their_holes() {
        let buf = encode_rings(&[sq(0.0, 0.0, 10.0, 10.0), sq(2.0, 2.0, 2.0, 2.0), sq(20.0, 0.0, 5.0, 5.0)]);
        let out = split_components(&buf);
        assert_eq!(out[0], 2.0);
    }

    #[test]
    fn a_frame_encloses_its_middle_and_gaps_close() {
        // Four bars around a square, with 6 px gaps at the corners.
        let bars = [vec![sq(0.0, 0.0, 94.0, 10.0)], vec![sq(100.0, 0.0, 10.0, 94.0)], vec![sq(16.0, 100.0, 94.0, 10.0)], vec![sq(0.0, 16.0, 10.0, 94.0)]];
        assert_eq!(enclosed_regions(&sets(&bars), 0.0, 24, 0.5)[0], 0.0);
        let out = enclosed_regions(&sets(&bars), 12.0, 24, 0.5);
        assert_eq!(out[0], 1.0);
        // Closed bars: the middle without any gap closing.
        let closed = [vec![sq(0.0, 0.0, 110.0, 10.0)], vec![sq(100.0, 0.0, 10.0, 110.0)], vec![sq(0.0, 100.0, 110.0, 10.0)], vec![sq(0.0, 0.0, 10.0, 110.0)]];
        assert_eq!(enclosed_regions(&sets(&closed), 0.0, 24, 0.5)[0], 1.0);
    }
}
