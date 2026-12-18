//! PNG and JPEG files of any size from rows of straight-alpha RGBA sent a strip at a time. The PNG is compressed on every
//! core and goes to disk as it is made, so neither side ever holds the whole picture.
use flate2::{Compress, Compression, FlushCompress};
use parking_lot::Mutex;
use rayon::prelude::*;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::sync::Arc;

/// Unpacked bytes per piece of work.
const PIECE: usize = 1 << 20;

enum Kind { Png { out: BufWriter<File>, above: Vec<u8>, adler: u32 }, Jpeg { rgb: Vec<u8>, quality: u8 } }
struct Session { w: usize, h: usize, done: usize, kind: Kind }
pub struct Sessions { dir: PathBuf, next: Mutex<u64>, open: Mutex<HashMap<u64, Arc<Mutex<Session>>>> }

fn chunk(out: &mut impl Write, kind: &[u8; 4], data: &[u8]) -> std::io::Result<()> {
    let mut c = crc32fast::Hasher::new();
    c.update(kind); c.update(data);
    out.write_all(&(data.len() as u32).to_be_bytes())?; out.write_all(kind)?; out.write_all(data)?; out.write_all(&c.finalize().to_be_bytes())
}
const MOD: u64 = 65521;
fn adler(d: &[u8]) -> u32 {
    let (mut a, mut b) = (1u32, 0u32);
    for c in d.chunks(5552) { for x in c { a += *x as u32; b += a; } a %= MOD as u32; b %= MOD as u32; }
    (b << 16) | a
}
/// The checksum of two pieces one after the other.
fn adler_join(x: u32, y: u32, len: usize) -> u32 {
    let (a1, b1, a2, b2, n) = ((x & 0xffff) as u64, (x >> 16) as u64, (y & 0xffff) as u64, (y >> 16) as u64, len as u64 % MOD);
    let a = (a1 + a2 + MOD - 1) % MOD;
    let b = (b1 + b2 + n * ((a1 + MOD - 1) % MOD)) % MOD;
    ((b as u32) << 16) | a as u32
}
/// One row with whichever PNG filter leaves the smallest numbers (how libpng chooses).
fn filter_row(row: &[u8], up: &[u8], out: &mut Vec<u8>, tries: &mut [Vec<u8>; 5]) {
    let n = row.len();
    for t in tries.iter_mut() { t.resize(n, 0); }
    let [t0, t1, t2, t3, t4] = tries;
    t0.copy_from_slice(row);
    for i in 0..n {
        let (x, b) = (row[i], up[i]);
        let (a, c) = if i >= 4 { (row[i - 4], up[i - 4]) } else { (0, 0) };
        t1[i] = x.wrapping_sub(a);
        t2[i] = x.wrapping_sub(b);
        t3[i] = x.wrapping_sub(((a as u16 + b as u16) / 2) as u8);
        let (ai, bi, ci) = (a as i16, b as i16, c as i16);
        let (pa, pb, pc) = ((bi - ci).abs(), (ai - ci).abs(), (ai + bi - 2 * ci).abs());
        t4[i] = x.wrapping_sub(if pa <= pb && pa <= pc { a } else if pb <= pc { b } else { c });
    }
    let cost = |t: &[u8]| t.iter().map(|v| (*v as i8).unsigned_abs() as u64).sum::<u64>();
    let best = (0..5).min_by_key(|k| cost(&tries[*k])).unwrap();
    out.push(best as u8);
    out.extend_from_slice(&tries[best]);
}
/// A piece of the one compressed stream, ended on a byte so the next can follow.
fn pack(raw: &[u8], last: bool) -> Vec<u8> {
    let mut c = Compress::new(Compression::new(6), false);
    let mut out = Vec::with_capacity(raw.len() / 2 + 1024);
    let flush = if last { FlushCompress::Finish } else { FlushCompress::Sync };
    loop {
        let at = c.total_in() as usize;
        let before = out.len();
        let st = c.compress_vec(&raw[at..], &mut out, flush).expect("deflate");
        if last { if st == flate2::Status::StreamEnd { break; } } else if c.total_in() as usize == raw.len() && out.len() < out.capacity() { break; }
        if out.len() == out.capacity() || out.len() == before { out.reserve(out.capacity().max(4096)); }
    }
    out
}

impl Sessions {
    pub fn new(dir: PathBuf) -> Self {
        // What an earlier run left behind.
        let _ = std::fs::remove_dir_all(&dir);
        Sessions { dir, next: Mutex::new(1), open: Mutex::new(HashMap::new()) }
    }
    pub fn file(&self, id: u64) -> PathBuf { self.dir.join(format!("picture-{id}")) }
    pub fn start(&self, kind: &str, w: usize, h: usize, quality: u8) -> Result<u64, String> {
        let max = match kind { "png" => i32::MAX as usize, "jpeg" => 65535, _ => return Err(format!("Not a picture type: {kind}")) };
        if w == 0 || h == 0 || w > max || h > max { return Err(format!("{} files hold at most {max} px a side", kind.to_uppercase())); }
        let id = { let mut n = self.next.lock(); *n += 1; *n };
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let kind = if kind == "png" {
            let mut out = BufWriter::with_capacity(1 << 20, File::create(self.file(id)).map_err(|e| e.to_string())?);
            let mut head = Vec::from((w as u32).to_be_bytes()); head.extend((h as u32).to_be_bytes()); head.extend([8, 6, 0, 0, 0]);
            (|| { out.write_all(b"\x89PNG\r\n\x1a\n")?; chunk(&mut out, b"IHDR", &head)?; chunk(&mut out, b"IDAT", &[0x78, 0x9c]) })().map_err(|e: std::io::Error| e.to_string())?;
            Kind::Png { out, above: vec![0; w * 4], adler: 1 }
        } else { Kind::Jpeg { rgb: Vec::new(), quality: quality.clamp(1, 100) } };
        self.open.lock().insert(id, Arc::new(Mutex::new(Session { w, h, done: 0, kind })));
        Ok(id)
    }
    fn get(&self, id: u64) -> Result<Arc<Mutex<Session>>, String> { self.open.lock().get(&id).cloned().ok_or_else(|| "That picture was closed".into()) }
    /// The next rows, top to bottom.
    pub fn rows(&self, id: u64, px: &[u8]) -> Result<(), String> {
        let s = self.get(id)?;
        let mut s = s.lock();
        let stride = s.w * 4;
        let n = px.len() / stride;
        if n == 0 || px.len() % stride != 0 || s.done + n > s.h { return Err("The rows don't fit the picture".into()); }
        let last = s.done + n == s.h;
        match &mut s.kind {
            Kind::Png { out, above, adler: sum } => {
                let per = (PIECE / (stride + 1)).max(1);
                let first: &[u8] = above;
                let pieces: Vec<(Vec<u8>, u32, usize)> = (0..n.div_ceil(per)).into_par_iter().map(|k| {
                    let (a, b) = (k * per, ((k + 1) * per).min(n));
                    let mut raw = Vec::with_capacity((b - a) * (stride + 1));
                    let mut tries: [Vec<u8>; 5] = Default::default();
                    for y in a..b { filter_row(&px[y * stride..(y + 1) * stride], if y == 0 { first } else { &px[(y - 1) * stride..y * stride] }, &mut raw, &mut tries); }
                    (pack(&raw, last && b == n), adler(&raw), raw.len())
                }).collect();
                for (z, a, len) in pieces { chunk(out, b"IDAT", &z).map_err(|e| e.to_string())?; *sum = adler_join(*sum, a, len); }
                above.copy_from_slice(&px[(n - 1) * stride..]);
            }
            Kind::Jpeg { rgb, .. } => {
                rgb.try_reserve(n * stride / 4 * 3).map_err(|_| "Not enough memory for a JPG this large: export it as PNG".to_string())?;
                // On white where it is see-through.
                for p in px.chunks_exact(4) { let a = p[3] as u32; for c in &p[..3] { rgb.push(((*c as u32 * a + 255 * (255 - a) + 127) / 255) as u8); } }
            }
        }
        s.done += n;
        Ok(())
    }
    /// Close the file; its size.
    pub fn finish(&self, id: u64) -> Result<u64, String> {
        let s = self.get(id)?;
        self.open.lock().remove(&id);
        let mut s = s.lock();
        if s.done != s.h { return Err(format!("{} of {} rows arrived", s.done, s.h)); }
        let (w, h) = (s.w, s.h);
        match &mut s.kind {
            Kind::Png { out, adler, .. } => (|| { chunk(out, b"IDAT", &adler.to_be_bytes())?; chunk(out, b"IEND", &[])?; out.flush() })().map_err(|e: std::io::Error| e.to_string())?,
            Kind::Jpeg { rgb, quality } => {
                let out = BufWriter::new(File::create(self.file(id)).map_err(|e| e.to_string())?);
                jpeg_encoder::Encoder::new(out, *quality).encode(rgb, w as u16, h as u16, jpeg_encoder::ColorType::Rgb).map_err(|e| e.to_string())?;
            }
        }
        std::fs::metadata(self.file(id)).map(|m| m.len()).map_err(|e| e.to_string())
    }
    pub fn drop_one(&self, id: u64) { self.open.lock().remove(&id); let _ = std::fs::remove_file(self.file(id)); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    fn decode(b: &[u8]) -> (usize, usize, Vec<u8>) {
        let be = |o: usize| u32::from_be_bytes(b[o..o + 4].try_into().unwrap()) as usize;
        let (w, h, mut z, mut at) = (be(16), be(20), vec![], 8);
        while at < b.len() { let n = be(at); if &b[at + 4..at + 8] == b"IDAT" { z.extend_from_slice(&b[at + 8..at + 8 + n]); } assert_eq!(crc32fast::hash(&b[at + 4..at + 8 + n]) as usize, be(at + 8 + n)); at += 12 + n; }
        let mut raw = vec![];
        flate2::read::ZlibDecoder::new(&z[..]).read_to_end(&mut raw).unwrap(); // also checks the checksum
        let s = w * 4; let mut px = vec![0u8; s * h];
        for y in 0..h {
            let f = raw[y * (s + 1)];
            for i in 0..s {
                let v = raw[y * (s + 1) + 1 + i];
                let a = if i >= 4 { px[y * s + i - 4] } else { 0 } as i32; let u = if y > 0 { px[(y - 1) * s + i] } else { 0 } as i32; let c = if y > 0 && i >= 4 { px[(y - 1) * s + i - 4] } else { 0 } as i32;
                let p = a + u - c; let (pa, pb, pc) = ((p - a).abs(), (p - u).abs(), (p - c).abs());
                let add = match f { 0 => 0, 1 => a, 2 => u, 3 => (a + u) / 2, _ => if pa <= pb && pa <= pc { a } else if pb <= pc { u } else { c } };
                px[y * s + i] = v.wrapping_add(add as u8);
            }
        }
        (w, h, px)
    }
    #[test]
    fn png_comes_back_the_same() {
        let d = std::env::temp_dir().join(format!("forge-png-{}", std::process::id()));
        let s = Sessions::new(d.clone());
        for (w, h, strip) in [(1usize, 1usize, 1usize), (700, 900, 333), (3000, 5, 5), (40000, 40, 7)] {
            let mut r = 1u32;
            // Half noise, half smooth, with hidden color under clear pixels.
            let px: Vec<u8> = (0..w * h * 4).map(|i| { r ^= r << 13; r ^= r >> 17; r ^= r << 5; if i / 4 % w < w / 2 { r as u8 } else if i % 4 == 3 { 0 } else { (i / w / 4) as u8 } }).collect();
            let id = s.start("png", w, h, 0).unwrap();
            for c in px.chunks(strip * w * 4) { s.rows(id, c).unwrap(); }
            assert!(s.finish(id).unwrap() > 0);
            let (dw, dh, back) = decode(&std::fs::read(s.file(id)).unwrap());
            assert!((dw, dh) == (w, h) && back == px, "{w} x {h}");
            s.drop_one(id);
            assert!(!s.file(id).exists());
        }
        assert!(s.start("jpeg", 70000, 10, 90).is_err());
        let _ = std::fs::remove_dir_all(d);
    }
}
