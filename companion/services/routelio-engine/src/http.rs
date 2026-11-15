//! Live capture-on-demand HTTP endpoint.
//!
//! # Reason
//! The engine captures only the *foreground* window every 2s. But the user has
//! to focus Routelio in order to ask it anything — so the window they're asking
//! about is never the foreground one. For content that changes on its own (a
//! terminal, a chat, an inbox) the stored tree is out of date, and the agent
//! reports it as if it were current.
//!
//! This endpoint lets the agent request a genuinely fresh tree for a named
//! window. HTTP rather than a request row in SQLite because a DB-polled request
//! would wait up to 2s for the next engine tick plus the agent's own polling —
//! too slow for a question that means "right now".

use axum::{http::StatusCode, routing::post, Json, Router};
use serde::{Deserialize, Serialize};
use tracing::{debug, info, warn};

#[derive(Deserialize)]
pub struct CaptureRequest {
    /// Window title to match (case-insensitive substring).
    pub window: String,
    /// Optional depth cap; defaults to the same 500 the capture loop uses.
    #[serde(default, rename = "maxDepth")]
    pub max_depth: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureResponse {
    pub window_name: Option<String>,
    pub app_name: Option<String>,
    pub tree: crate::uia::UINode,
    pub captured_at: String,
    /// Milliseconds the capture took — useful for spotting slow windows.
    pub took_ms: u64,
}

#[derive(Serialize)]
pub struct ErrorResponse {
    pub error: String,
}

#[cfg(target_os = "windows")]
async fn capture_handler(
    Json(req): Json<CaptureRequest>,
) -> Result<Json<CaptureResponse>, (StatusCode, Json<ErrorResponse>)> {
    let started = std::time::Instant::now();
    let window = req.window.clone();
    let max_depth = req.max_depth;

    debug!("Live capture requested for '{}'", window);

    // Reason: UIA calls are blocking COM work. Run them off the async runtime
    // so a slow window can't stall the whole engine.
    let result = tokio::task::spawn_blocking(move || {
        crate::uia::capture_window_tree_by_name(&window, max_depth)
    })
    .await;

    match result {
        Ok(Ok(capture)) => {
            let took_ms = started.elapsed().as_millis() as u64;
            info!(
                "Live capture '{}' -> {:?} in {}ms",
                req.window, capture.window_name, took_ms
            );
            Ok(Json(CaptureResponse {
                window_name: capture.window_name,
                app_name: capture.app_name,
                tree: capture.tree,
                captured_at: chrono::Utc::now().to_rfc3339(),
                took_ms,
            }))
        }
        Ok(Err(e)) => {
            warn!("Live capture '{}' failed: {:?}", req.window, e);
            Err((
                StatusCode::NOT_FOUND,
                Json(ErrorResponse {
                    error: format!("{e:?}"),
                }),
            ))
        }
        Err(e) => {
            warn!("Live capture task panicked: {}", e);
            Err((
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: format!("capture task failed: {e}"),
                }),
            ))
        }
    }
}

#[cfg(not(target_os = "windows"))]
async fn capture_handler(
    Json(_req): Json<CaptureRequest>,
) -> Result<Json<CaptureResponse>, (StatusCode, Json<ErrorResponse>)> {
    Err((
        StatusCode::NOT_IMPLEMENTED,
        Json(ErrorResponse {
            error: "live capture is Windows-only".to_string(),
        }),
    ))
}

async fn health_handler() -> &'static str {
    "ok"
}

/// Start the live-capture HTTP server.
///
/// Port comes from `ROUTELIO_ENGINE_PORT`, default 3041 (the Node agent uses
/// 3040). Binds loopback only — this is local IPC, never exposed.
pub async fn serve() -> anyhow::Result<()> {
    let port: u16 = std::env::var("ROUTELIO_ENGINE_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3041);

    let app = Router::new()
        .route("/capture", post(capture_handler))
        .route("/health", axum::routing::get(health_handler));

    // Reason: the action routes (/snapshot, /act, /keys, …) share this server
    // so the agent has one engine address for both seeing and acting.
    #[cfg(target_os = "windows")]
    let app = app.merge(crate::hands::routes::router(crate::hands::Hands::start()));

    let addr = format!("127.0.0.1:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    info!("Live capture endpoint listening on http://{}", addr);

    axum::serve(listener, app).await?;
    Ok(())
}
