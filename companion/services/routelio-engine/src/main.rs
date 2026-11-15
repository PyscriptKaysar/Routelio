use std::time::Duration;

use clap::Parser;
use tokio::time;
use tracing::{debug, error, info, warn};

mod capture;
mod db;
mod frame_diff;
#[cfg(target_os = "windows")]
mod hands;
mod http;
mod ocr;
mod uia;  // Filtered version (Phase 1)

#[derive(Parser, Debug)]
#[command(name = "routelio-engine")]
#[command(about = "Routelio minimal capture engine", long_about = None)]
struct Cli {
    /// Database directory path
    #[arg(long, default_value = "./_db/routelio.db")]
    data_dir: String,

    /// HTTP server port (unused for now, accepted for compatibility)
    #[arg(long, default_value = "3030")]
    port: String,

    /// OCR engine type (unused, accepted for compatibility)
    #[arg(long)]
    ocr_engine: Option<String>,

    /// VAD engine (unused, accepted for compatibility)
    #[arg(long)]
    vad_engine: Option<String>,

    /// VAD sensitivity (unused, accepted for compatibility)
    #[arg(long)]
    vad_sensitivity: Option<String>,

    /// Disable audio (unused, accepted for compatibility)
    #[arg(long)]
    disable_audio: bool,

    /// Check database contents
    #[arg(long)]
    check_db: bool,

    /// Enable frame diff gate before OCR
    #[arg(long, action = clap::ArgAction::Set, default_value_t = true)]
    frame_diff_enabled: bool,

    /// Minimum frame-diff score to trigger OCR (higher = stricter)
    #[arg(long, default_value_t = 0.003)]
    frame_diff_threshold: f64,

    /// Force OCR after N skipped frames (0 disables force interval)
    #[arg(long, default_value_t = 8)]
    force_ocr_every_frames: u32,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args = Cli::parse();

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::from_default_env()
                .add_directive(tracing::Level::INFO.into()),
        )
        .init();

    // Reason: without this the process is DPI-unaware and Windows hands it
    // scaled coordinates, so a mouse click computed from UIA bounds lands in
    // the wrong place at 125%/150% display scaling (smoke-test issue #9).
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::UI::HiDpi::{
            SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        };
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }

    if args.check_db {
        let db_path = if args.data_dir.ends_with(".db") {
            args.data_dir.clone()
        } else {
            std::path::Path::new(&args.data_dir)
                .join("routelio.db")
                .to_string_lossy()
                .to_string()
        };
        return check_database(&db_path).await;
    }

    info!("Routelio Engine starting...");

    let db_path = if args.data_dir.ends_with(".db") {
        args.data_dir.clone()
    } else {
        std::path::Path::new(&args.data_dir)
            .join("routelio.db")
            .to_string_lossy()
            .to_string()
    };

    info!("Database path: {}", db_path);
    let db = db::Database::new(&db_path).await?;
    info!("Database initialized");

    // Create data folder for saving OCR'd frame images
    let data_folder = std::path::Path::new(&db_path)
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("data");
    std::fs::create_dir_all(&data_folder)?;
    let data_folder_path = data_folder.to_string_lossy().to_string();
    info!("Data folder: {}", data_folder_path);

    let ocr_api_url =
        std::env::var("OCR_API_URL").unwrap_or_else(|_| "http://localhost:8000/ocr/raw".to_string());

    info!("OCR API: {}", ocr_api_url);
    let ocr_client = ocr::OcrClient::new(ocr_api_url);

    let frame_diff_config = frame_diff::FrameDiffConfig {
        enabled: args.frame_diff_enabled,
        threshold: args.frame_diff_threshold,
        force_ocr_every_frames: args.force_ocr_every_frames,
    };
    info!(
        "Frame diff gate: enabled={}, threshold={}, force_every={}",
        frame_diff_config.enabled,
        frame_diff_config.threshold,
        frame_diff_config.force_ocr_every_frames
    );
    let mut _frame_diff_gate = frame_diff::FrameDiffGate::new(frame_diff_config);
    let mut uia_diff_gate = uia::UIADiffGate::new();

    // Reason: serves live capture-on-demand so the agent can get a genuinely
    // current tree for a window that isn't in the foreground. Runs alongside
    // the capture loop; a bind failure must not take the engine down, since
    // the 2s loop is still useful without it.
    tokio::spawn(async {
        if let Err(e) = http::serve().await {
            warn!("Live capture endpoint unavailable: {}", e);
        }
    });

    info!("Starting capture loop (OCR disabled, UIA + window context enabled)...");
    let capture_interval = Duration::from_secs(2);
    let mut total_uia_captures: u64 = 0;
    let mut total_uia_errors: u64 = 0;
    let mut total_window_captures: u64 = 0;
    let mut total_window_errors: u64 = 0;

    // OCR is disabled for testing UIA
    // let (ocr_tx, mut ocr_rx) = tokio::sync::mpsc::channel::<(i64, image::DynamicImage)>(100);
    // ... OCR worker disabled ...

    loop {
        // ===== WINDOW CONTEXT CAPTURE =====
        // Reason: Runs independently of OCR/screenshots. Uses xcap::Window::all()
        // to enumerate visible windows and saves to frame_context table.
        match capture::capture_window_context_only(&db).await {
            Ok(Some(_frame_id)) => {
                total_window_captures = total_window_captures.saturating_add(1);
            }
            Ok(None) => {
                debug!("Window context capture: no primary monitor");
            }
            Err(e) => {
                total_window_errors = total_window_errors.saturating_add(1);
                warn!("Window context capture error: {}", e);
            }
        }

        // ===== UIA CAPTURE =====
        info!("Capturing UIA tree...");
        match uia_diff_gate.capture(Some(500)) {
            Ok(result) => {
                total_uia_captures = total_uia_captures.saturating_add(1);
                
                // Skip DB save for cache hits
                if uia_diff_gate.was_last_cached() {
                    info!("UIA capture {} (cached - skipped DB save)", total_uia_captures);
                } else {
                    let tree_json = serde_json::to_string(&result.tree)
                        .unwrap_or_else(|e| format!("{{\"error\": \"{}\"}}", e));
                    
                    info!(
                        "UIA capture {}: window={:?}, app={:?}, tree_size={}",
                        total_uia_captures,
                        result.window_name,
                        result.app_name,
                        tree_json.len()
                    );
                    
                    // Save to database
                    match db.insert_uia_tree(
                        result.window_name.as_deref(),
                        result.app_name.as_deref(),
                        &tree_json,
                    ).await {
                        Ok(id) => info!("Saved UIA tree to database with id={}", id),
                        Err(e) => error!("Failed to save UIA tree: {}", e),
                    }
                }
            }
            Err(e) => {
                total_uia_errors = total_uia_errors.saturating_add(1);
                warn!("UIA capture error: {}", e);
            }
        }
        
        // Log stats periodically
        if total_uia_captures % 10 == 0 && total_uia_captures > 0 {
            info!(
                "Stats: uia_captures={}, uia_errors={}, window_captures={}, window_errors={}",
                total_uia_captures, total_uia_errors,
                total_window_captures, total_window_errors
            );
        }

        time::sleep(capture_interval).await;
    }
}

async fn check_database(db_path: &str) -> anyhow::Result<()> {
    println!("\nChecking database: {}\n", db_path);

    let db = db::Database::new(db_path).await?;
    let frames = db.get_recent_frames(10).await?;

    if frames.is_empty() {
        println!("No frames found in database!");
    } else {
        println!("=== Recent Frames ===\n");
        for frame in &frames {
            println!("Frame {}:", frame.id);
            println!("  Time: {}", frame.timestamp.format("%Y-%m-%d %H:%M:%S"));
            println!("  App: {}", frame.app_name.as_deref().unwrap_or("N/A"));
            println!("  Window: {}", frame.window_name.as_deref().unwrap_or("N/A"));
            println!("  Focused: {}", frame.focused);
            println!();
        }
        println!("Total frames shown: {}", frames.len());
    }

    Ok(())
}
