//! What the hub does. Each app is a folder `apps/<name>` under one folder (the one ForgeStudio.exe is in, or one the user
//! chose), holding its program and a `forge.json` (its version and the list of files that came with it). A copy of the
//! Git repository has the same layout, and is updated with `git pull` instead.
//!
//! Downloads come only from this repository's releases, and only when their SHA-256 is the one in the release's manifest.
//! An update replaces the files that came with the app and removes those the new version no longer has. Anything else in
//! the folder (SurfacePaint keeps projects, imported assets and settings there) is never touched.
use forge_shell::Query;
use parking_lot::Mutex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

const REPO: &str = "https://github.com/LuaProgrammer/Forge-Studio";
const FEED: &str = "https://raw.githubusercontent.com/LuaProgrammer/Forge-Studio/main/latest.json";
const APPS: [&str; 3] = ["VectorForge", "MotionForge", "SurfacePaint"];
const SELF: &str = "ForgeStudio";
const TYPES: [&str; 4] = ["vforge", "svg", "mfproj", "sfp"];

type Res<T> = Result<T, String>;
fn txt(e: impl std::fmt::Display) -> String { e.to_string() }

/// How an install is going, by app; the page asks for it while one runs.
static GOING: Mutex<Option<HashMap<String, Value>>> = Mutex::new(None);
fn going(id: &str, v: Value) { GOING.lock().get_or_insert_default().insert(id.into(), v); }
fn is_going(id: &str) -> bool { GOING.lock().as_ref().is_some_and(|m| m.get(id).is_some_and(|v| v["done"] != true)) }

pub fn job(q: &Query, _: Vec<u8>) -> Res<Vec<u8>> {
    let arg = |k: &str| q.get(k).cloned().unwrap_or_default();
    let root = root(&arg("root"));
    let v = match arg("do").as_str() {
        "state" => state(&root),
        "recents" => recents(&root),
        "feed" => serde_json::from_str(&text_at(&feed_url())?).map_err(|_| "The list of versions could not be read")?,
        "install" => install(root, arg("id"), arg("tag"))?,
        "progress" => Value::Object(GOING.lock().clone().unwrap_or_default().into_iter().collect()),
        "start" => start(&root, &arg("id"), &arg("file"))?,
        "pull" => pull(&root)?,
        "restart" => restart()?,
        _ => return Err("No such thing to do".into()),
    };
    Ok(v.to_string().into_bytes())
}

// ───────────── where things are ─────────────
fn here() -> PathBuf {
    if let Some(p) = std::env::var_os("FORGE_ROOT") { return p.into(); }
    std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default()
}
fn root(chosen: &str) -> PathBuf { let p = PathBuf::from(chosen); if p.is_absolute() { p } else { here() } }
fn known(id: &str) -> Res<&'static str> { APPS.iter().find(|a| **a == id).copied().ok_or_else(|| "No such app".into()) }
fn dir_of(root: &Path, id: &str) -> PathBuf { let direct = root.join(id); if direct.join(format!("{id}.exe")).is_file() { direct } else { root.join("apps").join(id) } }
fn read_json(p: &Path) -> Option<Value> { fs::read(p).ok().and_then(|b| serde_json::from_slice(&b).ok()) }
/// The version of the app in a folder: from its download, or from its source in a copy of the repository.
fn version_in(dir: &Path) -> String {
    ["forge.json", "app/package.json", "package.json"].iter().find_map(|f| read_json(&dir.join(f))?["version"].as_str().map(String::from)).unwrap_or_default()
}
/// Windows won't let a program's file be written while it runs.
fn is_running(exe: &Path) -> bool { matches!(fs::OpenOptions::new().write(true).open(exe), Err(e) if matches!(e.raw_os_error(), Some(32 | 33))) }

fn state(root: &Path) -> Value {
    let apps: Vec<Value> = APPS.iter().map(|id| {
        let dir = dir_of(root, id);
        let exe = dir.join(format!("{id}.exe"));
        let has = exe.is_file();
        json!({ "id": id, "dir": dir.to_string_lossy(), "installed": has, "version": if has { version_in(&dir) } else { String::new() }, "running": has && is_running(&exe) })
    }).collect();
    json!({ "root": root.to_string_lossy(), "own": here().to_string_lossy(), "git": root.join(".git").exists(), "apps": apps })
}

// ───────────── recent projects ─────────────
/// The files each app opened or saved lately, newest first, as each app keeps them.
fn recents(root: &Path) -> Value {
    let mut out: Vec<Value> = vec![];
    for (id, key) in [("VectorForge", "vf.recents"), ("MotionForge", "mf.recents")] {
        let Some(s) = dirs::config_dir().and_then(|d| read_json(&d.join(id).join("data/settings.json"))) else { continue };
        let list: Vec<Value> = s[key].as_str().and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
        for r in list {
            let Some(p) = r["path"].as_str().filter(|p| Path::new(p).is_file()) else { continue };
            out.push(json!({ "app": id, "name": r["name"], "path": p, "time": r["edited"].as_f64().unwrap_or(0.0), "thumb": r["thumb"] }));
        }
    }
    let home = dir_of(root, "SurfacePaint");
    let sp = read_json(&home.join("settings.json")).unwrap_or_default();
    for p in sp["recentProjects"].as_array().into_iter().flatten().filter_map(|v| v.as_str()) {
        let path = Path::new(p);
        let Ok(m) = fs::metadata(path) else { continue };
        let time = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0.0, |d| d.as_millis() as f64);
        out.push(json!({ "app": "SurfacePaint", "name": path.file_stem().unwrap_or_default().to_string_lossy(), "path": p, "time": time, "thumb": picture_of(&home, p).unwrap_or_default() }));
    }
    out.sort_by(|a, b| b["time"].as_f64().partial_cmp(&a["time"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    out.truncate(24);
    Value::Array(out)
}
/// The picture SurfacePaint took of a project when it was saved (io/recents.ts), as a data URL.
fn picture_of(sp: &Path, project: &str) -> Option<String> {
    let b = fs::read(sp.join("Library/.cache/thumbs").join(format!("{}.png", path_key(project)))).ok()?;
    Some(format!("data:image/png;base64,{}", base64(&b)))
}
/// SurfacePaint's name for a project's picture (`pathKey`).
fn path_key(path: &str) -> String {
    let (mut a, mut b) = (0x811c9dc5u32, 0x01000193u32 ^ 0x5bd1e995);
    for c in path.replace('/', "\\").to_lowercase().encode_utf16().map(u32::from) {
        a = (a ^ c).wrapping_mul(0x01000193);
        b = (b ^ c).wrapping_mul(0x5bd1e995) ^ (b >> 15);
    }
    format!("f{a:08x}{b:08x}")
}
fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(b.len() * 4 / 3 + 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 { s.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }); }
    }
    s
}

// ───────────── starting ─────────────
fn start(root: &Path, id: &str, file: &str) -> Res<Value> {
    let id = known(id)?;
    let dir = dir_of(root, id);
    let exe = dir.join(format!("{id}.exe"));
    if !exe.is_file() { return Err(format!("{id} isn't installed here")); }
    let mut c = Command::new(&exe);
    c.current_dir(&dir);
    if !file.is_empty() {
        let p = Path::new(file);
        if !p.is_file() || !p.extension().is_some_and(|e| TYPES.contains(&e.to_string_lossy().to_lowercase().as_str())) { return Err("That file isn't there any more".into()); }
        c.arg(p);
    }
    c.spawn().map_err(|e| format!("{id} could not start: {e}"))?;
    Ok(json!({ "ok": true }))
}
/// The hub again, in its new version (this copy ends once the page asks for it).
fn restart() -> Res<Value> { Command::new(std::env::current_exe().map_err(txt)?).env("FORGE_WAIT", "1").spawn().map_err(txt)?; Ok(json!({ "ok": true })) }

// ───────────── the web ─────────────
/// Another place for versions and downloads: only for tests.
fn base() -> Option<String> { std::env::var("FORGE_FEED").ok() }
fn feed_url() -> String { base().map_or(FEED.into(), |b| format!("{b}/latest.json")) }
fn release(tag: &str, file: &str) -> Res<String> {
    let plain = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c)) && !s.contains("..");
    if !plain(tag) || !plain(file) { return Err("Not a version".into()); }
    Ok(base().map_or_else(|| format!("{REPO}/releases/download/{tag}/{file}"), |b| format!("{b}/{tag}/{file}")))
}
fn get(url: &str) -> Res<ureq::http::Response<ureq::Body>> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_connect(Some(Duration::from_secs(15))).timeout_recv_response(Some(Duration::from_secs(30))).user_agent("ForgeStudio").build().into();
    agent.get(url).call().map_err(|e| match e {
        ureq::Error::StatusCode(404) => "That version isn't there to download (yet)".into(),
        ureq::Error::StatusCode(c) => format!("GitHub answered with an error ({c})"),
        _ => "GitHub could not be reached. Is this computer online?".to_string(),
    })
}
fn text_at(url: &str) -> Res<String> { get(url)?.body_mut().read_to_string().map_err(txt) }

// ───────────── installing and updating ─────────────
fn install(root: PathBuf, id: String, tag: String) -> Res<Value> {
    if id != SELF { known(&id)?; }
    if is_going(&id) { return Err("Already on it".into()); }
    if id != SELF && root.join(".git").exists() { return Err("This folder is a copy of the Git repository: it is updated with git pull".into()); }
    going(&id, json!({ "stage": "Starting", "part": 0 }));
    std::thread::spawn(move || {
        let end = match bring(&root, &id, &tag) { Ok(v) => json!({ "done": true, "version": v }), Err(e) => json!({ "done": true, "error": e }) };
        going(&id, end);
    });
    Ok(json!({ "ok": true }))
}
fn bring(root: &Path, id: &str, tag: &str) -> Res<String> {
    let feed: Value = serde_json::from_str(&text_at(&if tag.is_empty() { feed_url() } else { release(tag, "latest.json")? })?).map_err(txt)?;
    let a = &feed["apps"][id];
    let tag = a["tag"].as_str().or(feed["tag"].as_str()).unwrap_or(tag);
    let (Some(file), Some(sum), Some(version)) = (a["file"].as_str(), a["sha256"].as_str(), a["version"].as_str()) else { return Err(format!("{id} isn't in that version")) };
    let dest = if id == SELF { here() } else { dir_of(root, id) };
    let exe = dest.join(format!("{id}.exe"));
    if id != SELF && is_running(&exe) { return Err(format!("Close {id} first, then try again")); }

    // The download, to memory's side: a temporary file, checked before anything is opened.
    let tmp = std::env::temp_dir().join(format!("forge-studio-{}-{id}.zip", std::process::id()));
    let got = (|| -> Res<()> {
        let mut r = get(&release(tag, file)?)?;
        let total = a["size"].as_u64().unwrap_or(0);
        let (mut f, mut h, mut n, mut buf) = (fs::File::create(&tmp).map_err(txt)?, Sha256::new(), 0u64, vec![0u8; 1 << 16]);
        let mut body = r.body_mut().with_config().limit(1 << 32).reader();
        loop {
            let k = body.read(&mut buf).map_err(|_| "The download stopped. Try again")?;
            if k == 0 { break; }
            f.write_all(&buf[..k]).map_err(txt)?;
            h.update(&buf[..k]);
            n += k as u64;
            going(id, json!({ "stage": "Downloading", "part": if total > 0 { n as f64 / total as f64 } else { 0.0 }, "bytes": n, "total": total }));
        }
        if h.finalize().iter().map(|b| format!("{b:02x}")).collect::<String>() != sum.to_lowercase() { return Err("The download arrived damaged. Try again".into()); }
        Ok(())
    })();
    let done = got.and_then(|_| { going(id, json!({ "stage": "Installing", "part": 1 })); unpack(&tmp, id, &dest, id == SELF) });
    let _ = fs::remove_file(&tmp);
    done.map(|_| version.to_string())
}
/// Put the files of a download (`<id>/…`) into the app's folder.
fn unpack(zip: &Path, id: &str, dest: &Path, own: bool) -> Res<()> {
    let mut z = zip::ZipArchive::new(fs::File::open(zip).map_err(txt)?).map_err(txt)?;
    let stage = dest.with_file_name(format!(".{id}-new"));
    let _ = fs::remove_dir_all(&stage);
    let work = (|| -> Res<()> {
        let mut files: Vec<PathBuf> = vec![];
        for i in 0..z.len() {
            let mut e = z.by_index(i).map_err(txt)?;
            if e.is_dir() { continue; }
            // Only paths inside the app's own folder.
            let p = e.enclosed_name().and_then(|p| p.strip_prefix(id).map(Path::to_path_buf).ok()).ok_or("The download holds something that doesn't belong")?;
            let out = stage.join(&p);
            fs::create_dir_all(out.parent().unwrap()).map_err(txt)?;
            std::io::copy(&mut e, &mut fs::File::create(&out).map_err(|e| format!("Can't write in {}: {e}", dest.display()))?).map_err(txt)?;
            files.push(p);
        }
        let exe = PathBuf::from(format!("{id}.exe"));
        if !files.contains(&exe) { return Err("The download has no program in it".into()); }
        let before: HashSet<PathBuf> = list_in(dest);
        fs::create_dir_all(dest).map_err(txt)?;
        // The program first: when Windows won't let go of it, nothing else has changed yet.
        files.sort_by_key(|f| *f != exe);
        for f in &files {
            let to = dest.join(f);
            if let Some(d) = to.parent() { fs::create_dir_all(d).map_err(txt)?; }
            // This program itself is running: its old files step aside and go at the next start.
            if own && to.exists() { let old = to.with_extension(format!("{}.old", f.extension().unwrap_or_default().to_string_lossy())); let _ = fs::remove_file(&old); let _ = fs::rename(&to, &old); }
            fs::rename(stage.join(f), &to).map_err(|e| if matches!(e.raw_os_error(), Some(5 | 32 | 33)) { format!("{} is in use. Close {id} and try again", f.display()) } else { format!("{}: {e}", f.display()) })?;
        }
        let now: HashSet<PathBuf> = files.into_iter().collect();
        for gone in before.difference(&now) { let _ = fs::remove_file(dest.join(gone)); }
        Ok(())
    })();
    let _ = fs::remove_dir_all(&stage);
    work
}
/// The files that came with the version in a folder (its forge.json says which).
fn list_in(dest: &Path) -> HashSet<PathBuf> {
    let j = read_json(&dest.join("forge.json")).unwrap_or_default();
    j["files"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).map(PathBuf::from)
        .filter(|p| p.components().all(|c| matches!(c, std::path::Component::Normal(_)))).collect()
}

/// A copy of the repository: bring it up to date with Git.
fn pull(root: &Path) -> Res<Value> {
    if !root.join(".git").exists() { return Err("This folder isn't a copy of the repository".into()); }
    for id in APPS { if is_running(&dir_of(root, id).join(format!("{id}.exe"))) { return Err(format!("Close {id} first, then try again")); } }
    let mut c = Command::new("git");
    c.arg("-C").arg(root).args(["pull", "--ff-only"]).env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    // This program's own files may be among the new ones, and Windows won't replace them while it runs: they step aside.
    let own: Vec<(PathBuf, PathBuf)> = ["ForgeStudio.exe", "WebView2Loader.dll"].iter().map(|f| (root.join(f), root.join(format!("{f}.old")))).filter(|(a, _)| a.is_file()).collect();
    for (a, old) in &own { let _ = fs::remove_file(old); let _ = fs::rename(a, old); }
    let o = c.output();
    for (a, old) in &own { if !a.exists() { let _ = fs::rename(old, a); } }
    let o = o.map_err(|_| "Git isn't installed, or Windows can't find it. Use Pull in GitHub Desktop, or the program you cloned it with")?;
    if o.status.success() { return Ok(json!({ "ok": true, "text": String::from_utf8_lossy(&o.stdout).trim() })); }
    Err(format!("Git could not update the folder:\n{}", String::from_utf8_lossy(&o.stderr).trim()))
}

// ───────────── at every start ─────────────
/// Files an update of the hub itself left behind go, and links the apps use to ask for an update ("forgestudio://…") lead here.
pub fn at_start() {
    for f in ["ForgeStudio.exe.old", "WebView2Loader.dll.old"] { let _ = fs::remove_file(here().join(f)); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let Ok(exe) = std::env::current_exe() else { return };
        let cmd = format!("\"{}\" \"%1\"", exe.display());
        let reg = |a: &[&str]| Command::new("reg").args(a).creation_flags(0x0800_0000).output().ok();
        let key = r"HKCU\Software\Classes\forgestudio";
        let shell = format!(r"{key}\shell\open\command");
        if reg(&["query", &shell, "/ve"]).is_some_and(|o| String::from_utf8_lossy(&o.stdout).contains(&cmd)) { return; }
        reg(&["add", key, "/ve", "/d", "URL:Forge Studio", "/f"]);
        reg(&["add", key, "/v", "URL Protocol", "/d", "", "/f"]);
        reg(&["add", &shell, "/ve", "/d", &cmd, "/f"]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pack(at: &Path, files: &[(&str, &str)]) {
        let mut z = zip::ZipWriter::new(fs::File::create(at).unwrap());
        for (n, t) in files { z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(t.as_bytes()).unwrap(); }
        z.finish().unwrap();
    }
    #[test]
    fn an_update_keeps_what_is_yours() {
        let t = std::env::temp_dir().join(format!("hub-test-{}", std::process::id()));
        let (d, z) = (t.join("apps/SurfacePaint"), t.join("a.zip"));
        let _ = fs::remove_dir_all(&t);
        fs::create_dir_all(d.join("Projects")).unwrap();
        pack(&z, &[("SurfacePaint/SurfacePaint.exe", "1"), ("SurfacePaint/app/old.js", "1"), ("SurfacePaint/forge.json", r#"{"version":"1","files":["SurfacePaint.exe","app/old.js","forge.json","../../outside.txt"]}"#)]);
        unpack(&z, "SurfacePaint", &d, false).unwrap();
        assert_eq!(version_in(&d), "1");
        fs::write(d.join("Projects/mine.sfp"), "mine").unwrap();
        fs::write(d.join("settings.json"), "mine").unwrap();
        fs::write(t.join("outside.txt"), "stays").unwrap();
        pack(&z, &[("SurfacePaint/SurfacePaint.exe", "2"), ("SurfacePaint/app/new.js", "2"), ("SurfacePaint/forge.json", r#"{"version":"2","files":["SurfacePaint.exe","app/new.js","forge.json"]}"#)]);
        unpack(&z, "SurfacePaint", &d, false).unwrap();
        let read = |p: &str| fs::read_to_string(d.join(p)).unwrap_or_default();
        assert_eq!((read("SurfacePaint.exe"), read("app/new.js"), read("Projects/mine.sfp"), read("settings.json")), ("2".into(), "2".into(), "mine".into(), "mine".into()));
        assert!(!d.join("app/old.js").exists() && t.join("outside.txt").exists() && !t.join("apps/.SurfacePaint-new").exists());
        // Nothing may be written outside the app's folder.
        pack(&z, &[("SurfacePaint/SurfacePaint.exe", "3"), ("SurfacePaint/../../evil.txt", "3")]);
        assert!(unpack(&z, "SurfacePaint", &d, false).is_err() && read("SurfacePaint.exe") == "2");
        let _ = fs::remove_dir_all(&t);
    }
    #[test]
    fn only_plain_names_make_a_download() { assert!(release("v1.0-2", "A-1.zip").is_ok() && release("../x", "A").is_err() && release("v1", "a/b").is_err()); }
    #[test]
    fn pictures_are_found_by_their_key() { assert_eq!(path_key("D:/SurfacePaint/Projects/Head.sfp"), "fc4c171854d731e7e"); }
    #[test]
    fn base64_is_right() { assert_eq!((base64(b"M"), base64(b"Ma"), base64(b"Man")), ("TQ==".into(), "TWE=".into(), "TWFu".into())); }
}
