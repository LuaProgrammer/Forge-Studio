//! The fonts installed on this computer: every face's family and style from its `name` table, read on every core.
use rayon::prelude::*;
use serde_json::{json, Value};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

fn folders() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let mut v = vec![PathBuf::from(std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into())).join("Fonts")];
        if let Some(l) = dirs::data_local_dir() { v.push(l.join("Microsoft").join("Windows").join("Fonts")); }
        v
    }
    #[cfg(not(windows))]
    { let mut v = vec![PathBuf::from("/usr/share/fonts"), PathBuf::from("/usr/local/share/fonts")]; if let Some(d) = dirs::data_dir() { v.push(d.join("fonts")); } v }
}
fn files(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() { if depth > 0 { files(&p, depth - 1, out); } }
        else if p.extension().is_some_and(|x| matches!(x.to_string_lossy().to_lowercase().as_str(), "ttf" | "otf" | "ttc")) { out.push(p); }
    }
}
fn u16_(d: &[u8], o: usize) -> usize { d.get(o..o + 2).map_or(0, |b| u16::from_be_bytes([b[0], b[1]]) as usize) }
fn u32_(d: &[u8], o: usize) -> usize { d.get(o..o + 4).map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize) }
fn part(f: &mut File, pos: usize, n: usize) -> Vec<u8> { let mut b = Vec::new(); if f.seek(SeekFrom::Start(pos as u64)).is_ok() { let _ = f.take(n as u64).read_to_end(&mut b); } b }

/// Family (name 16, else 1) and style (17, else 2).
pub fn names(t: &[u8]) -> Option<(String, String)> {
    let (count, base) = (u16_(t, 2), u16_(t, 4));
    let mut got: [Option<String>; 4] = Default::default();
    for j in 0..count {
        let r = 6 + j * 12;
        let (pid, lang, id, len, off) = (u16_(t, r), u16_(t, r + 4), u16_(t, r + 6), u16_(t, r + 8), u16_(t, r + 10));
        let Some(slot) = [1, 2, 16, 17].iter().position(|x| *x == id) else { continue };
        let Some(raw) = t.get(base + off..base + off + len) else { continue };
        if pid == 3 || pid == 0 {
            if pid == 3 && lang != 0x409 && lang != 0 && got[slot].is_some() { continue; }
            got[slot] = Some(String::from_utf16_lossy(&raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()));
        } else if pid == 1 && got[slot].is_none() { got[slot] = Some(raw.iter().map(|b| *b as char).collect()); }
    }
    let [f1, s2, f16, s17] = got;
    let fam = f16.filter(|s| !s.trim().is_empty()).or(f1)?.trim().to_string();
    if fam.is_empty() { return None; }
    Some((fam, s17.filter(|s| !s.trim().is_empty()).or(s2).unwrap_or_else(|| "Regular".into()).trim().to_string()))
}
fn faces(p: &Path) -> Vec<Value> {
    let Ok(mut f) = File::open(p) else { return vec![] };
    let head = part(&mut f, 0, 4096);
    let collection = head.starts_with(b"ttcf");
    let offs: Vec<usize> = if collection { (0..u32_(&head, 8).min(64)).map(|i| u32_(&head, 12 + i * 4)).collect() } else { vec![0] };
    offs.iter().enumerate().filter_map(|(i, off)| {
        let d = if *off > 0 { part(&mut f, *off, 4096) } else { head.clone() };
        let table = |tag: &[u8]| (0..u16_(&d, 4)).map(|k| 12 + k * 16).find(|r| d.get(*r..*r + 4) == Some(tag));
        let r = table(b"name")?;
        let (fam, style) = names(&part(&mut f, u32_(&d, r + 8), u32_(&d, r + 12).min(1 << 18)))?;
        Some(json!({ "family": fam, "style": style, "path": p.to_string_lossy(), "index": i, "collection": collection, "variable": table(b"fvar").is_some() }))
    }).collect()
}
pub fn scan() -> Vec<Value> {
    let mut all = vec![];
    for d in folders() { files(&d, 4, &mut all); }
    all.sort();
    all.par_iter().flat_map_iter(|p| faces(p)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A font file holding only a name table, its directory starting at `base`.
    fn font(recs: &[(u16, &str)], base: usize) -> Vec<u8> {
        let (mut head, mut text) = (vec![0u8; 6], vec![]);
        head[2..4].copy_from_slice(&(recs.len() as u16).to_be_bytes());
        head[4..6].copy_from_slice(&((6 + 12 * recs.len()) as u16).to_be_bytes());
        for (id, s) in recs {
            let t: Vec<u8> = s.encode_utf16().flat_map(|c| c.to_be_bytes()).collect();
            for v in [3, 1, 0x409, *id, t.len() as u16, text.len() as u16] { head.extend(v.to_be_bytes()); }
            text.extend(t);
        }
        head.extend(text);
        let mut dir = vec![0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
        dir.extend(b"name\0\0\0\0"); dir.extend(((base + 28) as u32).to_be_bytes()); dir.extend((head.len() as u32).to_be_bytes());
        dir.extend(head);
        dir
    }
    #[test]
    fn reads_single_fonts_and_collections() {
        let d = std::env::temp_dir().join(format!("forge-fonts-{}", std::process::id()));
        std::fs::create_dir_all(d.join("sub")).unwrap();
        std::fs::write(d.join("toy.ttf"), font(&[(1, "Toy Sans"), (2, "Bold Italic")], 0)).unwrap();
        let first = font(&[(1, "Pair One"), (2, "Regular")], 20);
        let mut ttc = b"ttcf\0\0\0\0\0\0\0\x02".to_vec();
        ttc.extend(20u32.to_be_bytes()); ttc.extend(((20 + first.len()) as u32).to_be_bytes());
        let second = font(&[(1, "Pair"), (2, "Light"), (16, "Pair Two")], 20 + first.len());
        ttc.extend(first); ttc.extend(second);
        std::fs::write(d.join("sub/both.TTC"), ttc).unwrap();
        std::fs::write(d.join("broken.otf"), b"no").unwrap();
        std::fs::write(d.join("readme.txt"), b"not a font").unwrap();
        let mut all = vec![];
        files(&d, 2, &mut all);
        let mut got: Vec<String> = all.iter().flat_map(|p| faces(p)).map(|f| format!("{} | {} | {}", f["family"].as_str().unwrap(), f["style"].as_str().unwrap(), f["index"])).collect();
        got.sort();
        assert_eq!(got, ["Pair One | Regular | 0", "Pair Two | Light | 1", "Toy Sans | Bold Italic | 0"]);
        assert!(names(&[0; 6]).is_none());
        let _ = std::fs::remove_dir_all(d);
    }
}
