use xcap::{Monitor, Window};
use image::DynamicImage;
use anyhow::Result;
use tracing::{info, warn};

use crate::db::{Database, VisibleWindowContext};
use crate::ocr::OcrClient;

const VISIBLE_WINDOW_LIMIT: usize = 12;

/// Captured desktop screen with metadata
pub struct CapturedScreen {
    pub image: DynamicImage,
    pub monitor_name: String,
    pub focused_app: Option<String>,
    pub focused_title: Option<String>,
    pub visible_windows_json: String,
}

/// Capture the primary monitor's full desktop
pub async fn capture_desktop() -> Result<Option<CapturedScreen>> {
    // Get all monitors
    let monitors = Monitor::all()?;
    
    // Find primary monitor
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
    
    // Capture full desktop
    match monitor.capture_image() {
        Ok(buffer) => {
            let image = DynamicImage::ImageRgba8(
                image::ImageBuffer::from_raw(
                    buffer.width(),
                    buffer.height(),
                    buffer.into_raw(),
                )
                .unwrap(),
            );
            
            // Resize capture to 1920x1080
            let resized_image = resize_capture(&image);
            
            Ok(Some(CapturedScreen {
                image: resized_image,
                monitor_name,
                focused_app,
                focused_title,
                visible_windows_json,
            }))
        }
        Err(e) => {
            warn!("Failed to capture desktop: {}", e);
            Ok(None)
        }
    }
}

/// Resize image to max 1280x720 while maintaining aspect ratio
/// Uses Triangle filter for fast resizing with sharp text
fn resize_capture(image: &DynamicImage) -> DynamicImage {
    const MAX_WIDTH: u32 = 1280;
    const MAX_HEIGHT: u32 = 720;
    
    let (width, height) = (image.width(), image.height());
    
    // Skip resize if already at or below target resolution
    if width <= MAX_WIDTH && height <= MAX_HEIGHT {
        return image.clone();
    }
    
    // Calculate new dimensions maintaining aspect ratio
    let width_ratio = MAX_WIDTH as f32 / width as f32;
    let height_ratio = MAX_HEIGHT as f32 / height as f32;
    let ratio = width_ratio.min(height_ratio);
    
    let new_width = (width as f32 * ratio) as u32;
    let new_height = (height as f32 * ratio) as u32;
    
    info!("Resizing capture from {}x{} to {}x{} for OCR", width, height, new_width, new_height);
    
    // Triangle filter: good balance of speed and quality for text
    image.resize(new_width, new_height, image::imageops::FilterType::Triangle)
}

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

/// Capture only window context (no screenshots, no OCR).
/// Reason: Decoupled from capture_desktop so window enumeration can run
/// independently while OCR is disabled. Zero memory/CPU overhead from screenshots.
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

/// Save frame metadata to database
pub async fn save_frame_metadata(db: &Database, screen: &CapturedScreen) -> Result<i64> {
    // For desktop capture, app_name is the monitor, window_name is "Desktop"
    let frame_id = db.insert_frame(
        &screen.monitor_name,
        "Desktop",
        true, // Desktop is always "focused"
    ).await?;

    info!("Saved frame {} for {}", frame_id, screen.monitor_name);
    db.insert_frame_context(
        frame_id,
        screen.focused_app.as_deref(),
        screen.focused_title.as_deref(),
        &screen.visible_windows_json,
    )
    .await?;
    Ok(frame_id)
}

/// Process OCR for a captured screen (called from OCR worker thread)
pub async fn process_ocr(db: &Database, ocr: &OcrClient, frame_id: i64, image: &DynamicImage, data_folder: &str) -> Result<()> {
    let start_time = std::time::Instant::now();
    match ocr.perform_ocr(image).await {
        Ok(ocr_result) => {
            let db_start = std::time::Instant::now();
            db.insert_ocr(frame_id, &ocr_result.text, &ocr_result.structured_json).await?;
            let db_duration = db_start.elapsed().as_secs_f64();

            // Save grayscale image to disk for inspection (same format sent to OCR)
            let image_path = std::path::Path::new(data_folder).join(format!("frame_{}.png", frame_id));
            let gray_image = image.to_luma8();
            let gray_dynamic = image::DynamicImage::ImageLuma8(gray_image);
            if let Err(e) = gray_dynamic.save(&image_path) {
                warn!("Failed to save frame {} image: {}", frame_id, e);
            }

            let total_duration = start_time.elapsed().as_secs_f64();
            let model_duration = ocr_result.server_elapse;
            let http_duration = ocr_result.http_seconds;
            let parse_duration = ocr_result.parse_seconds;
            let overhead = (total_duration - model_duration - http_duration - parse_duration - db_duration).max(0.0);

            info!(
                "OCR timing frame={} total={:.3}s model={:.3}s http={:.3}s parse={:.3}s db={:.3}s overhead={:.3}s",
                frame_id,
                total_duration,
                model_duration,
                http_duration,
                parse_duration,
                db_duration,
                overhead
            );
        }
        Err(e) => {
            // Log but don't fail - frame metadata already saved
            warn!("OCR failed for frame {}: {}", frame_id, e);
        }
    }

    Ok(())
}
