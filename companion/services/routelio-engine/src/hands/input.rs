//! The foreground tier: real keyboard and mouse input, used only when a
//! control can't be operated through a UIA pattern.
//!
//! # Reason
//! Pattern actions need no focus and no cursor, so they can run behind the
//! window the user is working in. Raw keystrokes can't — Windows delivers them
//! to whatever is in front. So this tier *borrows* the foreground: it takes
//! focus, acts, and hands focus and the cursor back. The loan is always
//! reported, never silent.
//!
//! (An earlier version first waited for the user to stop typing and refused
//! if they didn't. The founder tried it and didn't want it: it refused when
//! it shouldn't have, and a keypress that was asked for should just happen.)

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, POINT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetLastInputInfo, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT,
    KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, LASTINPUTINFO,
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEINPUT, MOUSE_EVENT_FLAGS, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetAncestor, GetCursorPos, GetForegroundWindow, GetWindowTextLengthW,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    SetCursorPos, SetForegroundWindow, ShowWindow, GA_ROOTOWNER, SW_RESTORE, SW_SHOWNOACTIVATE,
};
use windows::core::BOOL;

use super::keys::KeyCombo;

/// Tick count of our own most recent injected input.
///
/// # Reason
/// `GetLastInputInfo` can't tell the user's keystrokes from ours. Without
/// this, every foreground action would look like "the user is typing" to the
/// next one and each step would wait out the politeness delay.
static LAST_INJECTED_TICK: AtomicU32 = AtomicU32::new(0);

pub fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut std::ffi::c_void)
}

pub fn raw(h: HWND) -> isize {
    h.0 as isize
}

pub fn foreground() -> isize {
    raw(unsafe { GetForegroundWindow() })
}

pub fn is_window(h: isize) -> bool {
    h != 0 && unsafe { IsWindow(Some(hwnd(h))) }.as_bool()
}

pub fn window_title(h: isize) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd(h));
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd(h), &mut buf);
        String::from_utf16_lossy(&buf[..copied.max(0) as usize])
    }
}

pub fn root_owner(h: isize) -> isize {
    raw(unsafe { GetAncestor(hwnd(h), GA_ROOTOWNER) })
}

pub fn window_pid(h: isize) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd(h), Some(&mut pid)) };
    pid
}

pub fn cursor() -> (i32, i32) {
    let mut p = POINT::default();
    let _ = unsafe { GetCursorPos(&mut p) };
    (p.x, p.y)
}

/// Is this window hidden by the compositor even though it claims to be visible?
///
/// # Reason
/// When a Store app (Calculator, Settings) is minimised, Windows suspends it
/// and leaves a second, *cloaked* top-level window with the same title.
/// `IsWindowVisible` says yes to it. Matched by name, it was picked instead of
/// the real window, and walking it climbed to the entire desktop — 784
/// elements, taskbar included, returned as "Calculator". Every ref the agent
/// held then failed, and so did bringing "the window" to the front.
fn is_cloaked(h: HWND) -> bool {
    let mut cloaked: u32 = 0;
    let ok = unsafe {
        DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut _, std::mem::size_of::<u32>() as u32)
    };
    ok.is_ok() && cloaked != 0
}

pub fn is_minimised(h: isize) -> bool {
    unsafe { IsIconic(hwnd(h)) }.as_bool()
}

/// Un-minimise a window WITHOUT giving it the foreground. Returns true if it
/// had been minimised.
///
/// # Reason
/// A minimised window has no usable accessibility tree (a Store app is
/// suspended outright), so nothing in it can be read or operated. It has to
/// come back on screen — but it doesn't have to take the user's focus.
pub fn restore_if_minimised(h: isize) -> bool {
    if !is_minimised(h) {
        return false;
    }
    unsafe {
        let _ = ShowWindow(hwnd(h), SW_SHOWNOACTIVATE);
    }
    true
}

/// Every real, titled top-level window, front to back: `(hwnd, title)`.
pub fn visible_windows() -> Vec<(isize, String)> {
    unsafe extern "system" fn each(h: HWND, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam.0 as *mut Vec<(isize, String)>);
        if IsWindowVisible(h).as_bool() && !is_cloaked(h) {
            let title = window_title(raw(h));
            if !title.is_empty() {
                out.push((raw(h), title));
            }
        }
        BOOL(1)
    }
    let mut out: Vec<(isize, String)> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut out as *mut _ as isize));
    }
    out
}

/// Milliseconds since the *user* last touched the keyboard or mouse.
/// Our own injected input doesn't count.
pub fn user_idle_ms() -> u64 {
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        return u64::MAX;
    }
    let ours = LAST_INJECTED_TICK.load(Ordering::Relaxed);
    // Reason: if the most recent input happened no later than ~60ms after our
    // last injection, it *was* our injection. Treat the user as idle.
    // (Signed so "the last input was before ours" also counts.)
    if ours != 0 && (info.dwTime.wrapping_sub(ours) as i32) < 60 {
        return u64::MAX;
    }
    unsafe { GetTickCount() }.wrapping_sub(info.dwTime) as u64
}

fn mark_injected() {
    LAST_INJECTED_TICK.store(unsafe { GetTickCount() }.max(1), Ordering::Relaxed);
}

fn key_input(vk: u16, up: bool) -> INPUT {
    // Reason: arrows, Home/End, PgUp/PgDn, Ins/Del and Win are "extended"
    // keys. Without the flag Windows treats them as their numpad twins, and
    // Shift+arrow selections break when NumLock is on.
    let extended = matches!(vk, 0x21..=0x28 | 0x2D | 0x2E | 0x5B);
    let mut flags = KEYBD_EVENT_FLAGS(0);
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    if extended {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn unicode_input(unit: u16, up: bool) -> INPUT {
    let mut flags = KEYEVENTF_UNICODE;
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(0),
                wScan: unit,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn send(inputs: &[INPUT]) -> Result<(), String> {
    if inputs.is_empty() {
        return Ok(());
    }
    let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    mark_injected();
    if sent as usize == inputs.len() {
        Ok(())
    } else {
        Err(format!("Windows accepted {sent} of {} input events (input may be blocked by an elevated window)", inputs.len()))
    }
}

pub fn send_combo(combo: &KeyCombo) -> Result<(), String> {
    let mut inputs: Vec<INPUT> = combo.modifiers.iter().map(|m| key_input(*m, false)).collect();
    inputs.push(key_input(combo.key, false));
    inputs.push(key_input(combo.key, true));
    inputs.extend(combo.modifiers.iter().rev().map(|m| key_input(*m, true)));
    send(&inputs)
}

/// Gap between typed characters.
const CHAR_GAP: Duration = Duration::from_millis(20);

/// Type text as Unicode characters (layout-independent). Newlines become Enter.
///
/// # Reason
/// One character per `SendInput`, with a short gap. Sent in bursts, a busy
/// app (Notepad redrawing spell-check marks) turned " added text" into
/// " dddd tttt": a Unicode key press carries its character in per-thread
/// state that the next press overwrites before the app reads it. ~6 ms a
/// character is still faster than any person types.
pub fn send_text(text: &str) -> Result<(), String> {
    for ch in text.chars() {
        let mut events: Vec<INPUT> = Vec::new();
        match ch {
            '\r' => continue,
            '\n' => {
                events.push(key_input(0x0D, false));
                events.push(key_input(0x0D, true));
            }
            _ => {
                let mut units = [0u16; 2];
                for unit in ch.encode_utf16(&mut units) {
                    events.push(unicode_input(*unit, false));
                    events.push(unicode_input(*unit, true));
                }
            }
        }
        send(&events)?;
        std::thread::sleep(CHAR_GAP);
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MouseClick {
    Left,
    Double,
    Right,
}

pub fn mouse_click(x: i32, y: i32, kind: MouseClick) -> Result<(), String> {
    unsafe { SetCursorPos(x, y) }.map_err(|e| format!("could not move the cursor: {e}"))?;
    std::thread::sleep(Duration::from_millis(30));
    let event = |flags: MOUSE_EVENT_FLAGS| INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 },
        },
    };
    let (down, up) = match kind {
        MouseClick::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    };
    send(&[event(down), event(up)])?;
    if kind == MouseClick::Double {
        std::thread::sleep(Duration::from_millis(60));
        send(&[event(down), event(up)])?;
    }
    Ok(())
}

fn is_front(target: isize) -> bool {
    let fg = foreground();
    fg == target || (fg != 0 && root_owner(fg) == target)
}

/// Bring a window to the foreground. Windows refuses this from a background
/// process unless it "earned" it, so there are two escalations.
pub fn bring_to_front(target: isize) -> bool {
    if is_front(target) {
        return true;
    }
    let h = hwnd(target);
    unsafe {
        if IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        let _ = SetForegroundWindow(h);
    }
    if wait_front(target, 250) {
        return true;
    }

    // Reason: a process that just generated input is allowed to change the
    // foreground window. A lone Alt tap is the conventional, side-effect-free
    // way to earn that.
    let _ = send(&[key_input(0x12, false), key_input(0x12, true)]);
    unsafe {
        let _ = SetForegroundWindow(h);
    }
    if wait_front(target, 250) {
        return true;
    }

    // Reason: last resort — share an input queue with the current foreground
    // thread, which makes us eligible to hand focus over.
    unsafe {
        let fg = GetForegroundWindow();
        let fg_thread = GetWindowThreadProcessId(fg, None);
        let me = GetCurrentThreadId();
        if fg_thread != 0 && fg_thread != me {
            let _ = AttachThreadInput(me, fg_thread, true);
            let _ = SetForegroundWindow(h);
            let _ = AttachThreadInput(me, fg_thread, false);
        }
    }
    wait_front(target, 400)
}

fn wait_front(target: isize, ms: u64) -> bool {
    let deadline = Instant::now() + Duration::from_millis(ms);
    loop {
        if is_front(target) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// A borrowed foreground: remembers what the user had in front and where
/// their cursor was, so both can be put back.
#[derive(Debug, Clone, Copy)]
pub struct FocusLoan {
    pub previous: isize,
    pub cursor: (i32, i32),
}

impl FocusLoan {
    /// Take the foreground for `target`. Returns `Ok(None)` when the target
    /// was already in front — nothing was borrowed, so nothing to return.
    pub fn take(target: isize) -> Result<Option<FocusLoan>, String> {
        if is_front(target) {
            return Ok(None);
        }
        let loan = FocusLoan { previous: foreground(), cursor: cursor() };
        if bring_to_front(target) {
            Ok(Some(loan))
        } else {
            Err("Windows would not let Routelio bring that window to the front".to_string())
        }
    }

    pub fn give_back(self) {
        let _ = unsafe { SetCursorPos(self.cursor.0, self.cursor.1) };
        if self.previous != 0 && is_window(self.previous) {
            bring_to_front(self.previous);
        }
    }
}
