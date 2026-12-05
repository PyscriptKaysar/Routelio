//! A picture of one window: for what the accessibility tree can't show.
//!
//! # Reason
//! The tree says what a control *is* and what text it holds, not how it
//! looks. Built for plans/06 to judge formatting — but a vision model called
//! plain text bold about 1 time in 4, so formatting is read from TextPattern
//! instead (`format.rs`). Kept for what no tree can show: colour, layout,
//! images, and windows whose tree is empty. Not used by the agent yet.
//!
//! Uses xcap, which captures with `PrintWindow(PW_RENDERFULLCONTENT)`, so a
//! window behind others is captured as itself, not as what covers it.

use std::io::Cursor;
use std::time::Duration;

use image::{imageops::FilterType, DynamicImage, ImageFormat};

use super::{input, window};

/// Longest side of the returned image, in pixels.
///
/// # Reason
/// Enough to tell bold and italic apart at normal font sizes; the model
/// gains little from more, and a 4K window would be ~4× the tokens.
pub const MAX_SIDE: u32 = 1280;

pub struct Shot {
    pub png: Vec<u8>,
    pub title: String,
    pub width: u32,
    pub height: u32,
    /// True when the window was minimised and had to be brought back.
    pub restored: bool,
}

pub enum ShotError {
    /// No such window, or the name fits several. Same sentences as `/snapshot`.
    NotFound { ambiguous: bool, message: String },
    Failed(String),
}

/// Scale (w, h) down so the longer side is at most `max`, keeping the aspect
/// ratio. Never scales up.
pub fn fit_within(w: u32, h: u32, max: u32) -> (u32, u32) {
    let long = w.max(h);
    if long == 0 || long <= max {
        return (w, h);
    }
    let scale = max as f64 / long as f64;
    let sw = ((w as f64 * scale).round() as u32).clamp(1, max);
    let sh = ((h as f64 * scale).round() as u32).clamp(1, max);
    (sw, sh)
}

/// Capture the window a phrase names, scaled to `MAX_SIDE`, as PNG.
/// Blocking (GDI + image encoding): call from `spawn_blocking`.
pub fn capture(needle: &str) -> Result<Shot, ShotError> {
    let (hwnd, title) = match window::find(needle) {
        window::Found::Window(h, t) => (h, t),
        window::Found::Problem { ambiguous, message } => {
            return Err(ShotError::NotFound { ambiguous, message })
        }
    };

    // Reason: a minimised window draws nothing. Bring it back without focus,
    // as /snapshot does, and give it a moment to paint.
    let restored = input::restore_if_minimised(hwnd);
    if restored {
        std::thread::sleep(Duration::from_millis(300));
    }

    let windows = xcap::Window::all().map_err(|e| ShotError::Failed(format!("could not list windows: {e}")))?;
    // Reason: xcap's window id is the HWND truncated to u32; HWNDs fit in 32
    // bits on Windows, so this matches the window `find` chose.
    let target = windows
        .into_iter()
        .find(|w| w.id().ok() == Some(hwnd as u32))
        .ok_or_else(|| ShotError::Failed(format!("\"{title}\" is open but could not be captured")))?;

    let raw = target
        .capture_image()
        .map_err(|e| ShotError::Failed(format!("capturing \"{title}\" failed: {e}")))?;

    let (w, h) = (raw.width(), raw.height());
    if w == 0 || h == 0 {
        return Err(ShotError::Failed(format!("\"{title}\" has no visible area")));
    }
    let (sw, sh) = fit_within(w, h, MAX_SIDE);
    let mut img = DynamicImage::ImageRgba8(raw);
    if (sw, sh) != (w, h) {
        // Reason: CatmullRom keeps text edges sharper than Triangle when
        // shrinking, and bold vs regular is a matter of stroke width.
        img = img.resize_exact(sw, sh, FilterType::CatmullRom);
    }

    let mut png = Vec::new();
    img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
        .map_err(|e| ShotError::Failed(format!("encoding the screenshot failed: {e}")))?;

    Ok(Shot { png, title, width: sw, height: sh, restored })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_images_are_left_alone() {
        assert_eq!(fit_within(800, 600, 1280), (800, 600));
        assert_eq!(fit_within(1280, 720, 1280), (1280, 720));
    }

    #[test]
    fn the_longer_side_is_capped_keeping_shape() {
        assert_eq!(fit_within(2560, 1440, 1280), (1280, 720));
        assert_eq!(fit_within(1000, 3000, 1280), (427, 1280));
    }

    #[test]
    fn degenerate_sizes_never_reach_zero() {
        assert_eq!(fit_within(0, 0, 1280), (0, 0));
        assert_eq!(fit_within(10_000, 1, 1280), (1280, 1));
    }
}
