use std::time::Duration;

use clap::Parser;
use tokio::time;
use tracing::{debug, error, info, warn};

mod capture;
mod db;
#[cfg(target_os = "windows")]
mod hands;
mod http;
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

    /// Check database contents
    #[arg(long)]
    check_db: bool,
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
    // the wrong place at 125%/150% display scaling.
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

    info!("Starting capture loop (UIA tree + window context)...");
    let capture_interval = Duration::from_secs(2);
    let mut total_uia_captures: u64 = 0;
    let mut total_uia_errors: u64 = 0;
    let mut total_window_captures: u64 = 0;
    let mut total_window_errors: u64 = 0;

    loop {
        // ===== WINDOW CONTEXT CAPTURE =====
        // Uses xcap::Window::all() to enumerate visible windows and saves
        // them to the frame_context table.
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
