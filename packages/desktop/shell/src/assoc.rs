//! File types in Windows, for this user only (HKEY_CURRENT_USER, no administrator rights). A double-clicked file starts
//! the program with it; when the program is already open, that copy gets the file (the window's single-instance rule).
use crate::Shell;

#[cfg(not(windows))]
pub fn register(_: &Shell) -> bool { false }
#[cfg(not(windows))]
pub fn redraw_icons(_: &Shell) -> bool { false }
#[cfg(not(windows))]
pub fn refresh(_: &Shell) {}

#[cfg(windows)]
pub use imp::{redraw_icons, refresh, register};
#[cfg(windows)]
mod imp {
    use super::Shell;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::System::Registry::*;
    use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    fn w(s: &str) -> Vec<u16> { s.encode_utf16().chain(Some(0)).collect() }
    fn set(key: &str, name: Option<&str>, val: &str) -> bool {
        let (k, v, n) = (w(key), w(val), name.map(w));
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, k.as_ptr(), n.as_ref().map_or(null(), |n| n.as_ptr()), REG_SZ, v.as_ptr() as *const _, (v.len() * 2) as u32) == 0 }
    }
    fn get(key: &str) -> Option<String> {
        let k = w(key);
        let mut buf = vec![0u16; 4096];
        let mut n = (buf.len() * 2) as u32;
        let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, k.as_ptr(), null(), RRF_RT_REG_SZ, null_mut(), buf.as_mut_ptr() as *mut _, &mut n) };
        (r == 0).then(|| String::from_utf16_lossy(&buf[..(n as usize / 2).saturating_sub(1)]))
    }
    fn exe() -> String { std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default() }
    fn command() -> String { format!("\"{}\" \"%1\"", exe()) }
    fn changed() { unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null()); } }

    pub fn register(sh: &Shell) -> bool {
        let (app, id, cmd) = (&sh.app, sh.app.id, command());
        let ico = sh.data.join("project-file.ico");
        let has = std::fs::write(&ico, app.project_icon).is_ok() || ico.exists();
        let file = std::env::current_exe().ok().and_then(|p| p.file_name().map(|f| f.to_string_lossy().into_owned())).unwrap_or_default();
        let caps = format!("Software\\{id}\\Capabilities");
        let mut ok = true;
        for t in app.types {
            let base = format!("Software\\Classes\\{}", t.prog);
            ok &= set(&base, None, t.desc);
            ok &= set(&format!("{base}\\DefaultIcon"), None, &if t.own && has { ico.to_string_lossy().into_owned() } else { format!("\"{}\",0", exe()) });
            ok &= set(&format!("{base}\\shell\\open\\command"), None, &cmd);
            ok &= set(&format!("{base}\\shell\\open"), Some("FriendlyAppName"), &app.name);
            ok &= set(&format!("Software\\Classes\\.{}\\OpenWithProgids", t.ext), Some(t.prog), "");
            ok &= set(&format!("{caps}\\FileAssociations"), Some(&format!(".{}", t.ext)), t.prog);
            ok &= set(&format!("Software\\Classes\\Applications\\{file}\\SupportedTypes"), Some(&format!(".{}", t.ext)), "");
            // Nothing else claims the app's own format.
            if t.own { ok &= set(&format!("Software\\Classes\\.{}", t.ext), None, t.prog); }
        }
        ok &= set(&caps, Some("ApplicationName"), &app.name);
        ok &= set(&caps, Some("ApplicationDescription"), app.description);
        ok &= set("Software\\RegisteredApplications", Some(id), &caps);
        ok &= set(&format!("Software\\Classes\\Applications\\{file}\\shell\\open\\command"), None, &cmd);
        changed();
        ok
    }
    /// At every start: types registered before (by the old helper program, or while the program was in another folder)
    /// are pointed at this one, and the old helper goes. Nothing is registered that the user hadn't asked for.
    pub fn refresh(sh: &Shell) {
        let stale = sh.app.types.iter().filter_map(|t| get(&format!("Software\\Classes\\{}\\shell\\open\\command", t.prog))).any(|c| c != command());
        if stale && !register(sh) { return; }
        for f in sh.app.retired { let _ = std::fs::remove_file(sh.data.join(f)); }
    }
    /// Put the project icon back and have Explorer forget its icon pictures.
    pub fn redraw_icons(sh: &Shell) -> bool {
        use std::os::windows::process::CommandExt;
        if sh.app.types.iter().any(|t| t.own && get(&format!("Software\\Classes\\{}\\DefaultIcon", t.prog)).is_some()) { register(sh); }
        for a in ["-ClearIconCache", "-show"] { let _ = std::process::Command::new("ie4uinit.exe").arg(a).creation_flags(0x0800_0000).status(); }
        changed();
        true
    }
}
