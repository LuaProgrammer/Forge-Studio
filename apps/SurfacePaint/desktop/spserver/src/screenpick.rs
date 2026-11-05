//! The colour picker's eyedropper on Windows: any pixel on any screen, also outside SurfacePaint's window.
//! `color_at_cursor` reads the pixel under the mouse (for the live preview); `pick` waits for one click anywhere,
//! swallows it (so it does not also click whatever is under it) and returns that pixel. Right-click or Escape cancels.

#[cfg(windows)]
mod imp {
    use std::sync::atomic::{AtomicU32, AtomicI32, Ordering};
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, POINT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetCursorPos, GetMessageW, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT,
        WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP,
    };

    fn pixel(x: i32, y: i32) -> Option<(u8, u8, u8)> {
        unsafe {
            let dc = GetDC(std::ptr::null_mut()); if dc.is_null() { return None; }
            let c = GetPixel(dc, x, y); ReleaseDC(std::ptr::null_mut(), dc);
            if c == 0xFFFF_FFFF { return None; }
            Some(((c & 0xff) as u8, ((c >> 8) & 0xff) as u8, ((c >> 16) & 0xff) as u8))
        }
    }
    pub fn color_at_cursor() -> Option<(u8, u8, u8, i32, i32)> {
        let mut p = POINT { x: 0, y: 0 };
        unsafe { if GetCursorPos(&mut p) == 0 { return None; } }
        pixel(p.x, p.y).map(|(r, g, b)| (r, g, b, p.x, p.y))
    }

    // the hooks run on the picking thread; they hand the result back through these
    static THREAD: AtomicU32 = AtomicU32::new(0);
    static RESULT: AtomicI32 = AtomicI32::new(-1);   // -1 waiting, -2 cancelled, else 0xRRGGBB
    static SWALLOW_UP: AtomicU32 = AtomicU32::new(0);

    fn finish(v: i32) { RESULT.store(v, Ordering::SeqCst); unsafe { PostThreadMessageW(THREAD.load(Ordering::SeqCst), WM_QUIT, 0, 0); } }

    unsafe extern "system" fn mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
        if code >= 0 {
            let m = w as u32; let info = &*(l as *const MSLLHOOKSTRUCT);
            if m == WM_LBUTTONDOWN {
                let v = pixel(info.pt.x, info.pt.y).map(|(r, g, b)| ((r as i32) << 16) | ((g as i32) << 8) | b as i32).unwrap_or(-2);
                SWALLOW_UP.store(WM_LBUTTONUP, Ordering::SeqCst); finish(v); return 1;
            }
            if m == WM_RBUTTONDOWN { SWALLOW_UP.store(WM_RBUTTONUP, Ordering::SeqCst); finish(-2); return 1; }
            if m == SWALLOW_UP.load(Ordering::SeqCst) && m != 0 { SWALLOW_UP.store(0, Ordering::SeqCst); return 1; }
        }
        CallNextHookEx(std::ptr::null_mut(), code, w, l)
    }
    unsafe extern "system" fn keys(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
        if code >= 0 && w as u32 == WM_KEYDOWN {
            let k = &*(l as *const KBDLLHOOKSTRUCT);
            if k.vkCode == 0x1B { finish(-2); return 1; }   // Escape
        }
        CallNextHookEx(std::ptr::null_mut(), code, w, l)
    }

    /// Wait for a click anywhere (up to a minute). None: cancelled or timed out.
    pub fn pick() -> Option<(u8, u8, u8)> {
        RESULT.store(-1, Ordering::SeqCst); SWALLOW_UP.store(0, Ordering::SeqCst);
        unsafe {
            THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
            let hm = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), std::ptr::null_mut(), 0);
            let hk = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keys), std::ptr::null_mut(), 0);
            if hm.is_null() { if !hk.is_null() { UnhookWindowsHookEx(hk); } return None; }
            // a minute at most: a timer thread ends the wait
            let tid = THREAD.load(Ordering::SeqCst);
            std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_secs(60)); if RESULT.load(Ordering::SeqCst) == -1 { RESULT.store(-2, Ordering::SeqCst); PostThreadMessageW(tid, WM_QUIT, 0, 0); } });
            let mut msg: MSG = std::mem::zeroed();
            while RESULT.load(Ordering::SeqCst) == -1 && GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
            // let the release of the click be swallowed too, then unhook
            let until = std::time::Instant::now() + std::time::Duration::from_millis(400);
            while SWALLOW_UP.load(Ordering::SeqCst) != 0 && std::time::Instant::now() < until {
                use windows_sys::Win32::UI::WindowsAndMessaging::{PeekMessageW, PM_REMOVE};
                while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {}
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            UnhookWindowsHookEx(hm); if !hk.is_null() { UnhookWindowsHookEx(hk); }
        }
        let v = RESULT.load(Ordering::SeqCst);
        if v < 0 { None } else { Some(((v >> 16) as u8, (v >> 8) as u8, v as u8)) }
    }
    pub const SUPPORTED: bool = true;
}

#[cfg(not(windows))]
mod imp {
    pub fn color_at_cursor() -> Option<(u8, u8, u8, i32, i32)> { None }
    pub fn pick() -> Option<(u8, u8, u8)> { None }
    pub const SUPPORTED: bool = false;
}

pub use imp::{color_at_cursor, pick, SUPPORTED};
