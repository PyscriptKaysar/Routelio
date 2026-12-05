//! The engine's HTTP server (loopback, port 3041): the hands' routes —
//! `/snapshot`, `/do`, `/keys`, … (see `hands/routes.rs`) — plus `/health`.
//!
//! # Reason
//! HTTP rather than request rows in SQLite because a DB-polled request would
//! wait up to 2s for the next engine tick plus the agent's own polling — too
//! slow for a question that means "right now".
//!
//! (The first live read, `POST /capture` from plans/02, was replaced on
//! 15 Nov 2026 by the hands' `/snapshot`, which also gives every element a
//! ref to act on. Removed 5 Dec 2026 once nothing called it.)

use axum::Router;
use tracing::info;

async fn health_handler() -> &'static str {
    "ok"
}

/// Start the engine's HTTP server.
///
/// Port comes from `ROUTELIO_ENGINE_PORT`, default 3041 (the Node agent uses
/// 3040). Binds loopback only — this is local IPC, never exposed.
pub async fn serve() -> anyhow::Result<()> {
    let port: u16 = std::env::var("ROUTELIO_ENGINE_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3041);

    let app = Router::new().route("/health", axum::routing::get(health_handler));

    // Reason: the hands' routes (/snapshot, /do, /keys, …) share this server
    // so the agent has one engine address for both seeing and acting.
    #[cfg(target_os = "windows")]
    let app = app.merge(crate::hands::routes::router(crate::hands::Hands::start()));

    let addr = format!("127.0.0.1:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    info!("Engine HTTP server listening on http://{}", addr);

    axum::serve(listener, app).await?;
    Ok(())
}
