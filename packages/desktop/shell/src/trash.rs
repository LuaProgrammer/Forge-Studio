//! Moving a file to the recycle bin instead of deleting it (a project the person deletes in an app).
use std::path::Path;

/// The file goes to the Recycle Bin (Windows), or the user's Trash folder (elsewhere). A file that isn't there is not an error.
pub fn to_trash(p: &Path) -> Result<(), String> {
    if !p.exists() { return Ok(()); }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW};
        // SHFileOperation wants a full path with backslashes, ended by two zeros.
        let full = dunce::canonicalize(p).map_err(|e| e.to_string())?;
        let mut from: Vec<u16> = full.as_os_str().encode_wide().collect();
        from.push(0); from.push(0);
        let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
        op.wFunc = FO_DELETE as _;
        op.pFrom = from.as_ptr();
        op.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as _;
        let r = unsafe { SHFileOperationW(&mut op) };
        if r != 0 || op.fAnyOperationsAborted != 0 { return Err(format!("The recycle bin took no file (code {r})")); }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        // The freedesktop Trash: files/<name> with an .trashinfo beside it in info/.
        let base = dirs::data_dir().ok_or("No trash folder")?.join("Trash");
        let (files, info) = (base.join("files"), base.join("info"));
        std::fs::create_dir_all(&files).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&info).map_err(|e| e.to_string())?;
        let name = p.file_name().ok_or("No file name")?.to_string_lossy().to_string();
        let mut to = files.join(&name);
        let mut n = 1;
        while to.exists() { to = files.join(format!("{n}-{name}")); n += 1; }
        let tn = to.file_name().unwrap().to_string_lossy().to_string();
        let abs = dunce::canonicalize(p).map_err(|e| e.to_string())?;
        std::fs::write(info.join(format!("{tn}.trashinfo")), format!("[Trash Info]\nPath={}\nDeletionDate=1970-01-01T00:00:00\n", abs.display())).map_err(|e| e.to_string())?;
        std::fs::rename(p, &to).or_else(|_| std::fs::copy(p, &to).and_then(|_| std::fs::remove_file(p))).map_err(|e| e.to_string())
    }
}
