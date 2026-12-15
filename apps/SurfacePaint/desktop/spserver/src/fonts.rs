//! Fonts installed on this computer, for text decals: the system font folders, family and style read from each
//! file's name table (a port of server/fonts.py).
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const FONT_EXT: &[&str] = &["ttf", "otf", "ttc"];

pub fn font_dirs() -> Vec<PathBuf> {
    let mut d: Vec<PathBuf> = vec![];
    if cfg!(windows) {
        d.push(PathBuf::from(std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into())).join("Fonts"));
        if let Ok(la) = std::env::var("LOCALAPPDATA") { d.push(PathBuf::from(la).join("Microsoft").join("Windows").join("Fonts")); }
    } else if cfg!(target_os = "macos") {
        d.push("/System/Library/Fonts".into()); d.push("/Library/Fonts".into());
        if let Some(h) = dirs::home_dir() { d.push(h.join("Library").join("Fonts")); }
    } else {
        d.push("/usr/share/fonts".into()); d.push("/usr/local/share/fonts".into());
        if let Some(h) = dirs::home_dir() { d.push(h.join(".fonts")); d.push(h.join(".local").join("share").join("fonts")); }
    }
    d.into_iter().filter(|x| x.is_dir()).collect()
}

fn u16be(b: &[u8], o: usize) -> Option<u16> { b.get(o..o + 2).map(|s| u16::from_be_bytes([s[0], s[1]])) }
fn u32be(b: &[u8], o: usize) -> Option<u32> { b.get(o..o + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]])) }

/// Name IDs 1, 2, 16, 17 from the font starting at `off`.
fn names(data: &[u8], off: usize) -> Option<std::collections::HashMap<u16, String>> {
    let mut out = std::collections::HashMap::new();
    let num = u16be(data, off + 4)? as usize;
    for i in 0..num {
        let rec = off + 12 + i * 16;
        if data.get(rec..rec + 4)? != b"name" { continue; }
        let toff = u32be(data, rec + 8)? as usize;
        let count = u16be(data, toff + 2)? as usize; let soff = u16be(data, toff + 4)? as usize;
        for j in 0..count {
            let r = toff + 6 + j * 12;
            let (pid, _eid, lid, nid, ln, so) = (u16be(data, r)?, u16be(data, r + 2)?, u16be(data, r + 4)?, u16be(data, r + 6)?, u16be(data, r + 8)? as usize, u16be(data, r + 10)? as usize);
            if ![1, 2, 16, 17].contains(&nid) { continue; }
            let st = toff + soff + so; let Some(raw) = data.get(st..st + ln) else { continue };
            if pid == 3 || pid == 0 {
                if pid == 3 && lid != 0x409 && lid != 0 && out.contains_key(&nid) { continue; }
                let u: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                if let Ok(s) = String::from_utf16(&u) { out.insert(nid, s); }
            } else if pid == 1 && !out.contains_key(&nid) {
                out.insert(nid, raw.iter().map(|&b| b as char).collect());
            }
        }
        break;
    }
    Some(out)
}

fn read_names(p: &Path) -> Option<(String, String)> {
    use std::io::Read;
    let mut f = std::fs::File::open(p).ok()?; let mut data = vec![]; f.by_ref().take(4 * 1024 * 1024).read_to_end(&mut data).ok()?;
    let off = if data.get(0..4) == Some(b"ttcf") { if u32be(&data, 8)? == 0 { return None; } u32be(&data, 12)? as usize } else { 0 };
    let nm = names(&data, off)?;
    let fam = nm.get(&16).or_else(|| nm.get(&1))?.trim().to_string();
    let style = nm.get(&17).or_else(|| nm.get(&2)).cloned().unwrap_or_else(|| "Regular".into()).trim().to_string();
    if fam.is_empty() { None } else { Some((fam, style)) }
}

static CACHE: Mutex<Option<(Vec<PathBuf>, Vec<Value>)>> = Mutex::new(None);

pub fn list_fonts() -> Vec<Value> {
    let dirs = font_dirs();
    if let Some((k, v)) = CACHE.lock().as_ref() { if *k == dirs { return v.clone(); } }
    let mut out: Vec<(String, String, String)> = vec![];
    for d in &dirs {
        for e in walkdir::WalkDir::new(d).into_iter().flatten() {
            let p = e.path();
            if !e.file_type().is_file() || !FONT_EXT.contains(&crate::library::ext_of(p).as_str()) { continue; }
            if let Some((f, s)) = read_names(p) { out.push((f, s, p.to_string_lossy().to_string())); }
        }
    }
    out.sort_by(|a, b| (a.0.to_lowercase(), a.1 != "Regular", a.1.clone()).cmp(&(b.0.to_lowercase(), b.1 != "Regular", b.1.clone())));
    let v: Vec<Value> = out.into_iter().map(|(f, s, p)| json!({"family": f, "style": s, "path": p})).collect();
    *CACHE.lock() = Some((dirs, v.clone()));
    v
}

pub fn is_font_file(p: &Path) -> bool {
    let Ok(rp) = p.canonicalize() else { return false };
    if !FONT_EXT.contains(&crate::library::ext_of(&rp).as_str()) || !rp.is_file() { return false; }
    let rs = rp.to_string_lossy().to_lowercase();
    font_dirs().iter().any(|d| d.canonicalize().map(|c| rs.starts_with(&c.to_string_lossy().to_lowercase())).unwrap_or(false))
}
