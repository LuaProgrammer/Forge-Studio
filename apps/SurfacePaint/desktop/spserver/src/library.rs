//! Scans the SurfacePaint Library folder and builds the asset index the app shows in its shelf.
//! Kept in step with server/library.py: same ids, names, thumbnail keys and JSON shape.
//!
//! Folder layout (inside Library/):
//!   Presets/         assets that ship with SurfacePaint. Read-only: the app never writes here.
//!   Custom Imports/  your own assets: everything you save from the app lands here, and you can drop files in.
//! Both hold the same kinds of folder: Materials, Smart Materials, Smart Masks, Generators, Filters, Alphas, Decals,
//! HDRIs, Brushes, Export Presets. Materials are PBR sets (Poly Haven, ambientCG, cgbookcase…); zips are unpacked on scan.
use serde_json::{json, Map, Value};
use sha1::{Digest, Sha1};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use regex::Regex;

pub const IMG_OK: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp"];
const IMG_UNSUPPORTED: &[&str] = &["exr", "tif", "tiff", "tga", "psd", "dds"];
const HDR_OK: &[&str] = &["hdr", "exr"];
const RES_PREF: &[&str] = &["2k", "1k", "4k", "8k"];

fn map_tokens() -> &'static HashMap<&'static str, &'static str> {
    static M: OnceLock<HashMap<&str, &str>> = OnceLock::new();
    M.get_or_init(|| {
        let groups: &[(&str, &[&str])] = &[
            ("color", &["diff", "diffuse", "albedo", "basecolor", "color", "colour", "col", "alb", "basecolour"]),
            ("normal", &["normal", "nor", "nrm", "norm", "normalgl", "normalopengl"]),
            ("normal_dx", &["normaldx", "normaldirectx"]),
            ("rough", &["rough", "roughness", "rgh"]),
            ("gloss", &["gloss", "glossiness", "smoothness"]),
            ("metal", &["metal", "metalness", "metallic", "met", "mtl"]),
            ("height", &["disp", "displacement", "height", "hgt", "bump", "dsp"]),
            ("ao", &["ao", "ambientocclusion", "occlusion", "occ"]),
            ("emissive", &["emission", "emissive", "emit"]),
            ("opacity", &["opacity", "alpha", "transparency"]),
            ("arm", &["arm"]),
        ];
        let mut m = HashMap::new();
        for (k, ts) in groups { for t in *ts { m.insert(*t, *k); } }
        m
    })
}
const IGNORE_TOKENS: &[&str] = &["jpg", "jpeg", "png", "webp", "gl", "dx", "opengl", "directx", "map", "tex", "texture", "base", "spec", "specular", "preview", "sphere", "thumb"];

fn re(p: &str) -> Regex { Regex::new(p).unwrap() }
fn split_re() -> &'static Regex { static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| re(r"[_\-\s.]+")) }
fn res_re() -> &'static Regex { static R: OnceLock<Regex> = OnceLock::new(); R.get_or_init(|| re(r"^(\d+)k$")) }

pub fn ext_of(p: &Path) -> String { p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default() }
fn stem_of(p: &Path) -> String { p.file_stem().map(|e| e.to_string_lossy().to_string()).unwrap_or_default() }
fn name_of(p: &Path) -> String { p.file_name().map(|e| e.to_string_lossy().to_string()).unwrap_or_default() }

fn tokens(stem: &str) -> Vec<String> { split_re().split(&stem.to_lowercase()).filter(|t| !t.is_empty()).map(String::from).collect() }

/// (map_type, resolution token, base key) for an image file stem.
pub fn classify(stem: &str) -> Option<(String, Option<String>, String)> {
    let toks = tokens(stem);
    let mut map_type: Option<&str> = None; let mut map_idx = 0usize;
    for (i, t) in toks.iter().enumerate() { if let Some(m) = map_tokens().get(t.as_str()) { map_type = Some(m); map_idx = i; } }
    let mut mt = map_type?.to_string();
    let nxt = toks.get(map_idx + 1).map(|s| s.as_str()).unwrap_or("");
    if mt == "normal" && (nxt == "dx" || nxt == "directx") { mt = "normal_dx".into(); }
    let mut res = None; let mut base = vec![];
    for (i, t) in toks.iter().enumerate() {
        if i == map_idx { continue; }
        if res_re().is_match(t) { res = Some(t.clone()); continue; }
        if IGNORE_TOKENS.contains(&t.as_str()) { continue; }
        base.push(t.clone());
    }
    Some((mt, res, base.join("_")))
}

fn guess_source(names: &[String]) -> &'static str {
    let low = names.iter().map(|n| n.to_lowercase()).collect::<Vec<_>>().join(" ");
    static AC: OnceLock<Regex> = OnceLock::new();
    if AC.get_or_init(|| re(r"_\d+k-(jpg|png)_")).is_match(&low) { return "ambientCG"; }
    if low.contains("_diff_") || low.contains("_arm_") || low.contains("_nor_gl_") || low.starts_with("starter") {
        return if low.starts_with("starter") { "Starter" } else { "Poly Haven" };
    }
    if low.contains("basecolor") { return "cgbookcase"; }
    "Local"
}

/// "Bricks101_1K-JPG" → "Bricks 101"; "rusty_metal" → "Rusty Metal".
pub fn pretty(name: &str) -> String {
    static TAIL: OnceLock<Regex> = OnceLock::new();
    let mut s = TAIL.get_or_init(|| re(r"(?i)[_\-\s]\d+k([_\-\s](jpg|png|jpeg|webp))?$")).replace(name, "").to_string();
    // a space between a lower-case letter and a capital, and between a letter and a digit (Python used look-arounds)
    let cs: Vec<char> = s.chars().collect(); let mut out = String::new();
    for (i, c) in cs.iter().enumerate() {
        if i > 0 {
            let p = cs[i - 1];
            if (p.is_ascii_lowercase() && c.is_ascii_uppercase()) || (p.is_ascii_alphabetic() && c.is_ascii_digit()) { out.push(' '); }
        }
        out.push(*c);
    }
    s = out;
    static US: OnceLock<Regex> = OnceLock::new(); static WS: OnceLock<Regex> = OnceLock::new();
    s = US.get_or_init(|| re(r"[_\-]+")).replace_all(&s, " ").trim().to_string();
    s = WS.get_or_init(|| re(r"\s+")).replace_all(&s, " ").to_string();
    if !s.is_empty() && s == s.to_lowercase() { s = title_case(&s); }
    if s.is_empty() { "Untitled".into() } else { s }
}
/// Python's str.title(): upper-case after any non-letter, lower-case otherwise.
fn title_case(s: &str) -> String {
    let mut out = String::new(); let mut prev_alpha = false;
    for c in s.chars() {
        if c.is_alphabetic() { if prev_alpha { out.extend(c.to_lowercase()); } else { out.extend(c.to_uppercase()); } prev_alpha = true; }
        else { out.push(c); prev_alpha = false; }
    }
    out
}

fn res_rank(res: &Option<String>) -> usize { res.as_ref().and_then(|r| RES_PREF.iter().position(|x| x == r)).unwrap_or(RES_PREF.len()) }

pub fn rel(p: &Path, root: &Path) -> String {
    p.strip_prefix(root).unwrap_or(p).components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/")
}

pub fn mtime(p: &Path) -> f64 {
    fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

fn safe_extract(zpath: &Path) -> Result<bool, String> {
    let target = zpath.with_extension("");
    if target.exists() { return Ok(false); }
    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let f = fs::File::open(zpath).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(f).map_err(|e| e.to_string())?;
    for i in 0..z.len() {
        let mut ent = z.by_index(i).map_err(|e| e.to_string())?;
        if ent.is_dir() { continue; }
        let nm = PathBuf::from(ent.name().replace('\\', "/"));
        let ext = ext_of(&nm);
        if !(IMG_OK.contains(&ext.as_str()) || IMG_UNSUPPORTED.contains(&ext.as_str()) || HDR_OK.contains(&ext.as_str())) { continue; }
        let Some(fname) = nm.file_name() else { continue };
        let dest = target.join(fname);
        let mut out = fs::File::create(&dest).map_err(|e| e.to_string())?;
        std::io::copy(&mut ent, &mut out).map_err(|e| e.to_string())?;
    }
    Ok(true)
}

pub fn thumb_key(asset_id: &str, mtime: f64) -> String {
    let mut h = Sha1::new(); h.update(format!("{}|{}", asset_id, mtime as i64).as_bytes());
    hex::encode(h.finalize())[..20].to_string()
}

/// The kinds of asset folder inside Presets/ and Custom Imports/.
pub const KINDS: &[&str] = &["Materials", "Smart Materials", "Smart Masks", "Generators", "Filters", "Alphas", "Decals", "HDRIs", "Brushes", "Export Presets"];
/// Where everything the app saves goes.
pub const CUSTOM: &str = "Custom Imports";
/// (folder, origin, shelf group): your own assets are listed first.
const ORIGINS: &[(&str, &str, &str)] = &[(CUSTOM, "custom", "Custom"), ("Presets", "preset", "Presets")];

/// The Presets and Custom Imports folders for one kind of asset, with their origin and shelf group.
fn kind_dirs(root: &Path, kind: &str) -> Vec<(PathBuf, &'static str, &'static str)> {
    ORIGINS.iter().map(|(f, o, g)| (root.join(f).join(kind), *o, *g)).collect()
}

/// Paths saved before the Library was split into Presets and Custom Imports (old projects, favourites) → where
/// that file may be now. The first candidate that exists wins.
pub fn legacy_candidates(rel: &str) -> Vec<String> {
    let (top, rest) = rel.split_once('/').unwrap_or((rel, ""));
    let kinds: &[&str] = match top {
        "Materials to utilize as presets" => &["Presets/Materials", "Custom Imports/Materials"],
        "Materials" => &["Custom Imports/Materials", "Presets/Materials"],
        "Custom" => &["Custom Imports/Smart Materials", "Presets/Smart Materials"],
        "Brushes" | "Export Presets" => return vec![format!("{CUSTOM}/{top}/{rest}"), format!("Presets/{top}/{rest}")],
        t if KINDS.contains(&t) => return vec![format!("Presets/{t}/{rest}"), format!("{CUSTOM}/{t}/{rest}")],
        _ => return vec![],
    };
    kinds.iter().map(|k| format!("{k}/{rest}")).collect()
}

fn sorted_files(base: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = walkdir::WalkDir::new(base).into_iter().flatten().filter(|e| e.file_type().is_file()).map(|e| e.into_path()).collect();
    v.sort(); v
}
fn has_cache(p: &Path) -> bool { p.components().any(|c| c.as_os_str() == ".cache") }

fn read_json(p: &Path) -> Result<Value, String> {
    let t = fs::read_to_string(p).map_err(|e| e.to_string())?;
    serde_json::from_str(&t).map_err(|e| e.to_string())
}

fn smart_materials(root: &Path) -> Vec<Value> {
    let mut out = vec![];
    for (base, origin, group) in kind_dirs(root, "Smart Materials") {
        if !base.is_dir() { continue; }
        for p in sorted_files(&base) {
            if ext_of(&p) != "json" || has_cache(&p) { continue; }
            match read_json(&p) {
                Err(e) => out.push(json!({"id": format!("smart:{}", rel(&p, root)), "name": stem_of(&p), "error": e, "path": rel(&p, root), "origin": origin, "group": group})),
                Ok(doc) => {
                    if doc.get("kind").and_then(|k| k.as_str()) != Some("smart-material") { continue; }
                    let name = doc.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(|| stem_of(&p).replace(".smart", ""));
                    out.push(json!({
                        "id": format!("smart:{}", rel(&p, root)), "name": name,
                        "description": doc.get("description").cloned().unwrap_or(json!("")),
                        "group": group, "origin": origin,
                        "path": rel(&p, root), "mtime": mtime(&p), "doc": doc,
                    }));
                }
            }
        }
    }
    out
}

/// kind → (folder in the Library, id prefix): small JSON presets saved from the app.
pub fn preset_kind(kind: &str) -> Option<(&'static str, &'static str)> {
    match kind {
        "smart-mask" => Some(("Smart Masks", "smask")), "brush" => Some(("Brushes", "brush")), "export-preset" => Some(("Export Presets", "xpre")),
        "generator" => Some(("Generators", "gen")), "filter" => Some(("Filters", "filt")),
        _ => None,
    }
}

fn presets(root: &Path, kind: &str) -> Vec<Value> {
    let (folder, prefix) = preset_kind(kind).unwrap();
    let mut out = vec![];
    for (base, origin, group) in kind_dirs(root, folder) {
        if !base.is_dir() { continue; }
        for p in sorted_files(&base) {
            if ext_of(&p) != "json" { continue; }
            let Ok(doc) = read_json(&p) else { continue };
            if doc.get("kind").and_then(|k| k.as_str()) != Some(kind) { continue; }
            let name = doc.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from).unwrap_or_else(|| stem_of(&p).split('.').next().unwrap_or("").to_string());
            // "Dirt.generator.json" may have a thumbnail beside it: "Dirt.generator.png"
            let thumb = p.with_extension("png");
            out.push(json!({"id": format!("{}:{}", prefix, rel(&p, root)), "name": name, "description": doc.get("description").cloned().unwrap_or(json!("")),
                "path": rel(&p, root), "mtime": mtime(&p), "doc": doc, "origin": origin, "group": group,
                "preview": if thumb.is_file() { json!(rel(&thumb, root)) } else { Value::Null }}));
        }
    }
    out
}

struct Cand { rank: usize, png: usize, p: PathBuf, res: Option<String> }

pub fn scan(root: &Path) -> Value {
    for (o, _, _) in ORIGINS { for k in KINDS { let _ = fs::create_dir_all(root.join(o).join(k)); } }
    let thumbs = root.join(".cache").join("thumbs"); let _ = fs::create_dir_all(&thumbs);
    let have: HashSet<String> = fs::read_dir(&thumbs).map(|r| r.flatten().map(|e| e.path()).filter(|p| ext_of(p) == "png").map(|p| stem_of(&p)).collect()).unwrap_or_default();
    let mut warnings: Vec<String> = vec![];

    // unpack zip downloads
    for (mr, _, _) in kind_dirs(root, "Materials") {
        for z in sorted_files(&mr).into_iter().filter(|p| ext_of(p) == "zip") {
            match safe_extract(&z) { Ok(true) => warnings.push(format!("Unpacked {}", name_of(&z))), Ok(false) => {}, Err(e) => warnings.push(format!("Could not unpack {}: {}", name_of(&z), e)) }
        }
    }

    let mut materials: Vec<Value> = vec![];
    for (mroot, origin, group) in kind_dirs(root, "Materials") {
        if !mroot.is_dir() { continue; }
        for ent in walkdir::WalkDir::new(&mroot).into_iter().flatten().filter(|e| e.file_type().is_dir()) {
            let folder = ent.path().to_path_buf();
            if has_cache(&folder) { continue; }
            let mut files: Vec<PathBuf> = fs::read_dir(&folder).map(|r| r.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect()).unwrap_or_default();
            files.sort();
            let mut groups: BTreeMap<String, (HashMap<String, Cand>, Vec<String>)> = BTreeMap::new();
            let mut order: Vec<String> = vec![];
            let mut unsupported: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for p in files {
                let ext = ext_of(&p);
                if !IMG_OK.contains(&ext.as_str()) && !IMG_UNSUPPORTED.contains(&ext.as_str()) { continue; }
                let Some((mt, res, base)) = classify(&stem_of(&p)) else { continue };
                if IMG_UNSUPPORTED.contains(&ext.as_str()) { unsupported.entry(base).or_default().push(name_of(&p)); continue; }
                if !groups.contains_key(&base) { order.push(base.clone()); }
                let g = groups.entry(base).or_insert_with(|| (HashMap::new(), vec![]));
                g.1.push(name_of(&p));
                let cand = Cand { rank: res_rank(&res), png: if ext == "png" { 0 } else { 1 }, p: p.clone(), res };
                let better = match g.0.get(&mt) { None => true, Some(c) => (cand.rank, cand.png) < (c.rank, c.png) };
                if better { g.0.insert(mt, cand); }
            }
            let ng = groups.len();
            for base in &order {
                let (fm, names) = &groups[base];
                if !["color", "normal", "normal_dx", "height", "arm"].iter().any(|k| fm.contains_key(*k)) { continue; }
                let mut maps = Map::new(); let mut normal_format = "gl";
                let mut keys: Vec<&String> = fm.keys().collect(); keys.sort();
                for k in keys {
                    let c = &fm[k]; let mut key = k.as_str();
                    if key == "normal_dx" { if fm.contains_key("normal") { continue; } key = "normal"; normal_format = "dx"; }
                    maps.insert(key.to_string(), json!(rel(&c.p, root)));
                }
                let res = fm.values().find_map(|c| c.res.clone());
                let name = if ng == 1 { pretty(&if folder != mroot { name_of(&folder) } else { base.clone() }) } else { pretty(base) };
                let asset_id = format!("mat:{}#{}", rel(&folder, root), base);
                let mt = fm.values().map(|c| mtime(&c.p)).fold(0.0, f64::max);
                let tk = thumb_key(&asset_id, mt);
                let mut entry = json!({
                    "id": asset_id, "name": name,
                    "group": group, "origin": origin,
                    "source": guess_source(names), "folder": rel(&folder, root), "maps": maps, "normalFormat": normal_format,
                    "res": res, "mtime": mt, "thumbKey": tk, "thumb": have.contains(&tk),
                });
                if let Some(u) = unsupported.get(base) { entry["unsupported"] = json!(u); }
                materials.push(entry);
            }
            for (base, fl) in &unsupported {
                if !groups.contains_key(base) {
                    let mut exts: Vec<String> = fl.iter().map(|x| format!(".{}", ext_of(Path::new(x)))).collect::<HashSet<_>>().into_iter().collect(); exts.sort();
                    warnings.push(format!("{}: only {} maps found. Browsers cannot read those; download the PNG or JPG version.", name_of(&folder), exts.join(", ")));
                }
            }
        }
    }

    let images = |sub: &str, kind: &str| -> Vec<Value> {
        let mut out = vec![];
        for (base, origin, group) in kind_dirs(root, sub) {
            let files: Vec<PathBuf> = sorted_files(&base).into_iter().filter(|p| IMG_OK.contains(&ext_of(p).as_str()) && !has_cache(p)).collect();
            // decals: the maps of one picture (Sign007_Color, _Opacity, _NormalGL, _Roughness… in one folder) are one
            // decal with its channel maps; its picture is the colour map (else the opacity map)
            let mut sets: BTreeMap<(PathBuf, String), BTreeMap<String, PathBuf>> = BTreeMap::new();
            if kind == "decal" {
                for p in &files {
                    if let Some((mt, _res, b)) = classify(&stem_of(p)) {
                        let dir = p.parent().map(|d| d.to_path_buf()).unwrap_or_default();
                        let e = sets.entry((dir, b)).or_default();
                        if !e.contains_key(&mt) { e.insert(mt, p.clone()); }
                    }
                }
                sets.retain(|_, m| m.len() >= 2 && (m.contains_key("color") || m.contains_key("opacity")));
            }
            let in_set = |p: &PathBuf| sets.values().any(|m| m.values().any(|q| q == p));
            for ((dir, b), m) in &sets {
                let pic = m.get("color").or_else(|| m.get("opacity")).unwrap();
                let aid = format!("{}:{}", kind, rel(pic, root)); let mt = m.values().map(|q| mtime(q)).fold(0.0, f64::max); let tk = thumb_key(&aid, mt);
                let mut maps = Map::new();
                for (k, q) in m { let key = if k == "normal_dx" { "normal" } else { k.as_str() }; if !maps.contains_key(key) { maps.insert(key.to_string(), json!(rel(q, root))); } }
                // a folder holding just this one set is named after the folder (what you downloaded), else after the files
                let alone = sets.keys().filter(|(d2, _)| d2 == dir).count() == 1 && dir != &base;
                let nm = if b.is_empty() || alone { name_of(dir) } else { b.clone() };
                out.push(json!({"id": aid, "name": pretty(&nm), "path": rel(pic, root), "mtime": mt, "thumbKey": tk, "thumb": have.contains(&tk), "origin": origin, "group": group,
                    "maps": maps, "normalFormat": if m.contains_key("normal_dx") && !m.contains_key("normal") { "dx" } else { "gl" }}));
            }
            for p in files.iter().filter(|p| !in_set(p)) {
                let aid = format!("{}:{}", kind, rel(p, root)); let m = mtime(p); let tk = thumb_key(&aid, m);
                out.push(json!({"id": aid, "name": pretty(&stem_of(p)), "path": rel(p, root), "mtime": m, "thumbKey": tk, "thumb": have.contains(&tk), "origin": origin, "group": group}));
            }
        }
        out
    };

    let mut hdris = vec![];
    static HK: OnceLock<Regex> = OnceLock::new();
    for (base, origin, group) in kind_dirs(root, "HDRIs") { for p in sorted_files(&base) {
        if !HDR_OK.contains(&ext_of(&p).as_str()) { continue; }
        let prev = ["jpg", "png", "webp"].iter().map(|e| p.with_extension(e)).find(|q| q.exists()).map(|q| rel(&q, root));
        let aid = format!("hdri:{}", rel(&p, root)); let m = mtime(&p); let tk = thumb_key(&aid, m);
        let name = HK.get_or_init(|| re(r"(?i)[_\-\s]*\d+k$")).replace(&stem_of(&p), "").to_string();
        hdris.push(json!({"id": aid, "name": pretty(&name), "path": rel(&p, root), "preview": prev, "size": fs::metadata(&p).map(|m| m.len()).unwrap_or(0), "mtime": m, "thumbKey": tk, "thumb": have.contains(&tk), "origin": origin, "group": group}));
    } }

    // your own first, then by name
    materials.sort_by_key(|m| (m["origin"].as_str() != Some("custom"), m["name"].as_str().unwrap_or("").to_lowercase()));
    json!({
        "materials": materials, "alphas": images("Alphas", "alpha"), "decals": images("Decals", "decal"), "hdris": hdris,
        "smart": smart_materials(root), "smartmasks": presets(root, "smart-mask"), "brushes": presets(root, "brush"),
        "exportPresets": presets(root, "export-preset"), "generators": presets(root, "generator"), "filters": presets(root, "filter"),
        "warnings": warnings,
    })
}
