use xcap::{Monitor, Window};
use anyhow::Result;
use tracing::{info, warn};

use crate::db::{Database, VisibleWindowContext};

const VISIBLE_WINDOW_LIMIT: usize = 12;

pub fn collect_window_context(
    monitor_id: u32,
) -> (Option<String>, Option<String>, String) {
    let mut focused_app = None;
    let mut focused_title = None;
    let mut visible_windows = Vec::new();

    let windows = match Window::all() {
        Ok(windows) => windows,
        Err(err) => {
            warn!("Failed to enumerate windows: {}", err);
            return (None, None, "[]".to_string());
        }
    };

    for window in windows {
        let window_monitor_id = match window.current_monitor().and_then(|m| m.id()) {
            Ok(id) => id,
            Err(_) => continue,
        };

        if window_monitor_id != monitor_id {
            continue;
        }

        if window.is_minimized().unwrap_or(false) {
            continue;
        }

        let app_name = window.app_name().unwrap_or_default();
        let title = window.title().unwrap_or_default();

        // Reason: Skip windows with empty titles (background helper windows).
        if title.is_empty() {
            continue;
        }

        let z = window.z().unwrap_or_default();
        let x = window.x().unwrap_or_default();
        let y = window.y().unwrap_or_default();
        let width = window.width().unwrap_or_default();
        let height = window.height().unwrap_or_default();
        let is_focused = window.is_focused().unwrap_or(false);

        if is_focused {
            focused_app = Some(app_name.clone());
            focused_title = Some(title.clone());
        }

        visible_windows.push(VisibleWindowContext {
            app_name,
            title,
            z,
            x,
            y,
            width,
            height,
        });
    }

    visible_windows.sort_by(|left, right| right.z.cmp(&left.z));
    visible_windows.truncate(VISIBLE_WINDOW_LIMIT);

    let visible_windows_json = serde_json::to_string(&visible_windows)
        .unwrap_or_else(|_| "[]".to_string());

    (focused_app, focused_title, visible_windows_json)
}

/// Record the visible windows on the primary monitor (no screenshot).
pub async fn capture_window_context_only(db: &Database) -> Result<Option<i64>> {
    let monitors = Monitor::all()?;
    let primary = monitors
        .into_iter()
        .find(|m| m.is_primary().unwrap_or(false));

    let monitor = match primary {
        Some(m) => m,
        None => {
            warn!("No primary monitor found");
            return Ok(None);
        }
    };

    let monitor_name = monitor.name().unwrap_or_else(|_| "Unknown".to_string());
    let monitor_id = monitor.id().unwrap_or_default();
    let (focused_app, focused_title, visible_windows_json) = collect_window_context(monitor_id);

    let frame_id = db.insert_frame(&monitor_name, "Desktop", true).await?;
    db.insert_frame_context(
        frame_id,
        focused_app.as_deref(),
        focused_title.as_deref(),
        &visible_windows_json,
    )
    .await?;

    info!("Window context saved: frame_id={}, focused={:?}", frame_id, focused_app);
    Ok(Some(frame_id))
}
