//! The app's own storage, as plain files in the data folder: the settings (what a browser keeps in localStorage, without
//! its 5 MB limit) and the documents it keeps (open tabs, recent files, libraries), without a browser's quota.
use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;

pub struct Store { root: PathBuf, settings: Mutex<Map<String, Value>>, had: bool }

/// A name as Windows takes it: characters it refuses are written as %XX, and read back by `unescape`.
fn escape(name: &str) -> String {
    let mut s = String::new();
    for c in name.chars() { if c < ' ' || "<>:\"/\\|?*%".contains(c) { s.push_str(&format!("%{:02X}", c as u32)); } else { s.push(c); } }
    // Windows drops dots and spaces at the end, and a few names are devices.
    if let Some(c) = s.chars().last() { if c == '.' || c == ' ' { s.pop(); s.push_str(&format!("%{:02X}", c as u32)); } }
    let stem = s.split('.').next().unwrap_or("").to_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || ((stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4) { let c = s.remove(0); s = format!("%{:02X}{s}", c as u32); }
    s
}
fn unescape(name: &str) -> String { percent_encoding::percent_decode_str(name).decode_utf8_lossy().into_owned() }

impl Store {
    pub fn new(root: PathBuf) -> Self {
        let _ = fs::create_dir_all(root.join("files"));
        let read = |n: &str| fs::read(root.join(n)).ok().and_then(|b| serde_json::from_slice::<Map<String, Value>>(&b).ok());
        let got = read("settings.json").or_else(|| read("settings.backup.json"));
        Store { had: got.is_some(), settings: Mutex::new(got.unwrap_or_default()), root }
    }
    pub fn settings(&self) -> Value { Value::Object(self.settings.lock().clone()) }
    pub fn has_settings(&self) -> bool { self.had || !self.settings.lock().is_empty() }
    /// Has the browser's storage been brought over?
    pub fn migrated(&self) -> bool { self.root.join("migrated").exists() }
    pub fn set_migrated(&self) -> std::io::Result<()> { fs::write(self.root.join("migrated"), b"1") }
    /// `{set: {key: text}, del: [key], clear: bool}`
    pub fn merge(&self, b: &Value) -> Result<(), String> {
        let mut s = self.settings.lock();
        if b["clear"] == true { s.clear(); }
        if let Some(d) = b["del"].as_array() { for k in d.iter().filter_map(|k| k.as_str()) { s.shift_remove(k); } }
        if let Some(o) = b["set"].as_object() { for (k, v) in o { if v.is_string() { s.insert(k.clone(), v.clone()); } } }
        let (file, tmp) = (self.root.join("settings.json"), self.root.join("settings.part"));
        fs::write(&tmp, Value::Object(s.clone()).to_string()).map_err(|e| e.to_string())?;
        // The last good one stays beside it.
        if file.exists() { let _ = fs::copy(&file, self.root.join("settings.backup.json")); }
        fs::rename(&tmp, &file).map_err(|e| e.to_string())
    }
    pub fn path(&self, dir: &str, name: &str) -> Result<PathBuf, String> {
        if name.is_empty() || name.chars().all(|c| c == '.') || dir.chars().any(|c| !c.is_ascii_alphanumeric() && c != '-' && c != '_') { return Err("Not a name".into()); }
        let d = self.root.join("files");
        Ok(if dir.is_empty() { d } else { d.join(dir) }.join(escape(name)))
    }
    pub fn list(&self, dir: &str) -> Vec<Value> {
        let Ok(p) = self.path(dir, "x") else { return vec![] };
        fs::read_dir(p.parent().unwrap()).map(|d| d.flatten().filter_map(|e| {
            let (m, n) = (e.metadata().ok()?, e.file_name().to_string_lossy().into_owned());
            if !m.is_file() || n.ends_with(".part") { return None; }
            let t = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
            Some(json!({ "name": unescape(&n), "size": m.len(), "modified": t }))
        }).collect()).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_survive_windows() {
        for n in ["My: \"art\"/v2?.vforge", "con.vforge", "COM1", "100%.json", "ends with dot.", "日本語 ☂.mfproj", "a%41b"] {
            let e = escape(n);
            assert!(!e.chars().any(|c| "<>:\"/\\|?*".contains(c)) && !e.ends_with('.') && !e.ends_with(' '), "{e}");
            assert!(!matches!(e.split('.').next().unwrap().to_uppercase().as_str(), "CON" | "COM1"), "{e}");
            assert_eq!(unescape(&e), n);
        }
    }
    #[test]
    fn settings_stay_and_paths_stay_inside() {
        let d = std::env::temp_dir().join(format!("forge-store-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let s = Store::new(d.clone());
        assert!(!s.has_settings());
        // Far past a browser's 5 MB.
        s.merge(&json!({ "set": { "a": "1", "b": "x".repeat(12_000_000) } })).unwrap();
        s.merge(&json!({ "del": ["a"], "set": { "c": "3" } })).unwrap();
        let t = Store::new(d.clone());
        assert!(t.has_settings() && t.settings()["b"].as_str().unwrap().len() == 12_000_000 && t.settings().get("a").is_none() && t.settings()["c"] == "3");
        // A settings file cut short falls back to the one before.
        fs::write(d.join("settings.json"), b"{\"a\":").unwrap();
        assert_eq!(Store::new(d.clone()).settings()["a"], "1");
        assert!(Store::new(d.clone()).has_settings());
        assert!(s.path("..", "x").is_err() && s.path("", "..").is_err());
        assert!(s.path("", "../../x").unwrap().starts_with(d.join("files")));
        let _ = fs::remove_dir_all(&d);
    }
}
