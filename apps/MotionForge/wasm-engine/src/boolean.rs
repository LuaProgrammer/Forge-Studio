//! Path booleans for the shape builder, on i_overlay.
//!
//! Wire format (shared with `src/engine/boolean.ts`), a flat `f64` array:
//! `[shape_count, ring_count, n, x, y, x, y, …, n, …, ring_count, …]`.
//! A shape is an outline followed by its holes; rings are closed implicitly. Filling is even-odd.

use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::float::single::SingleFloatOverlay;
use wasm_bindgen::prelude::*;

type Ring = Vec<[f64; 2]>;
type Shape = Vec<Ring>;

fn decode(buf: &[f64]) -> Vec<Shape> {
    let mut i = 0usize;
    let mut take = || {
        let v = buf.get(i).copied();
        i += 1;
        v
    };
    let mut shapes = Vec::new();
    let Some(count) = take() else { return shapes };
    for _ in 0..count.max(0.0) as usize {
        let Some(rings) = take() else { break };
        let mut shape = Shape::new();
        for _ in 0..rings.max(0.0) as usize {
            let Some(n) = take() else { break };
            let mut ring = Ring::new();
            for _ in 0..n.max(0.0) as usize {
                let (Some(x), Some(y)) = (take(), take()) else { break };
                if x.is_finite() && y.is_finite() {
                    ring.push([x, y]);
                }
            }
            if ring.len() >= 3 {
                shape.push(ring);
            }
        }
        if !shape.is_empty() {
            shapes.push(shape);
        }
    }
    shapes
}

fn encode(shapes: &[Shape]) -> Vec<f64> {
    let mut out = vec![shapes.len() as f64];
    for shape in shapes {
        out.push(shape.len() as f64);
        for ring in shape {
            out.push(ring.len() as f64);
            for p in ring {
                out.extend_from_slice(p);
            }
        }
    }
    out
}

fn run(a: &[Shape], b: &[Shape], op: u8) -> Vec<Shape> {
    let rule = match op {
        0 => OverlayRule::Union,
        1 => OverlayRule::Intersect,
        2 => OverlayRule::Difference,
        _ => OverlayRule::Xor,
    };
    let a: Vec<Shape> = a.to_vec();
    let b: Vec<Shape> = b.to_vec();
    a.overlay(&b, rule, FillRule::EvenOdd)
}

/// `op`: 0 union, 1 intersect, 2 difference (a − b), 3 exclude (xor).
#[wasm_bindgen]
pub fn path_boolean(a: &[f64], b: &[f64], op: u8) -> Vec<f64> {
    encode(&run(&decode(a), &decode(b), op))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(x: f64, y: f64, s: f64) -> Vec<f64> {
        vec![1.0, 1.0, 4.0, x, y, x + s, y, x + s, y + s, x, y + s]
    }

    fn area(buf: &[f64]) -> f64 {
        decode(buf)
            .iter()
            .map(|shape| {
                shape
                    .iter()
                    .enumerate()
                    .map(|(i, r)| {
                        let twice: f64 = (0..r.len()).map(|k| {
                            let (p, q) = (r[k], r[(k + 1) % r.len()]);
                            p[0] * q[1] - q[0] * p[1]
                        }).sum();
                        if i == 0 { twice.abs() / 2.0 } else { -twice.abs() / 2.0 }
                    })
                    .sum::<f64>()
            })
            .sum()
    }

    #[test]
    fn booleans_have_expected_area() {
        let (a, b) = (square(0.0, 0.0, 10.0), square(5.0, 5.0, 10.0));
        assert!((area(&path_boolean(&a, &b, 0)) - 175.0).abs() < 0.01);
        assert!((area(&path_boolean(&a, &b, 1)) - 25.0).abs() < 0.01);
        assert!((area(&path_boolean(&a, &b, 2)) - 75.0).abs() < 0.01);
        assert!((area(&path_boolean(&a, &b, 3)) - 150.0).abs() < 0.01);
    }

    #[test]
    fn a_hole_stays_a_hole() {
        let ring = path_boolean(&square(0.0, 0.0, 10.0), &square(2.0, 2.0, 4.0), 2);
        let shapes = decode(&ring);
        assert_eq!(shapes.len(), 1);
        assert_eq!(shapes[0].len(), 2);
        assert!((area(&ring) - 84.0).abs() < 0.01);
    }
}
