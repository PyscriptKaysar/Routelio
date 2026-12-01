//! HTTP surface for the hands. Loopback only, same server as live capture.
//!
//! | route            | what                                                    |
//! |------------------|---------------------------------------------------------|
//! | `POST /snapshot` | live tree of a named window, every node carrying a ref   |
//! | `POST /act`      | act on a ref; returns a verified outcome + what changed  |
//! | `POST /do`       | a sequence of actions on one window, by name or ref      |
//! | `POST /keys`     | key combo or text to a window (borrows the foreground)   |
//! | `POST /release`  | return a foreground still on loan                        |
//! | `POST /screenshot` | PNG of a named window (base64), even behind others     |
//! | `GET  /desktop`  | foreground window, cursor, user idle time                |
//! | `GET  /windows`  | every open window, right now, front to back              |

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use super::act::{ActRequest, ActResult, ActionKind, KeyInput, Status};
use super::resolve;
use super::sequence::{SequenceResult, StepRequest};
use super::{diff, input, Hands};

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

type Failure = (StatusCode, Json<ErrorBody>);

fn failure(code: StatusCode, error: impl Into<String>) -> Failure {
    (code, Json(ErrorBody { error: error.into() }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotRequest {
    window: String,
    #[serde(default)]
    max_depth: Option<usize>,
}

/// Same shape as `/capture`'s response (plus `hwnd`), so the agent parses
/// both with one code path. The difference is that nodes here carry `id`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotResponse {
    window_name: String,
    app_name: Option<String>,
    hwnd: isize,
    tree: crate::uia::UINode,
    captured_at: String,
    took_ms: u64,
    /// True when the window was minimised and had to be brought back to be read.
    restored: bool,
}

async fn snapshot(
    State(hands): State<Hands>,
    Json(req): Json<SnapshotRequest>,
) -> Result<Json<SnapshotResponse>, Failure> {
    match hands.snapshot(req.window, req.max_depth).await {
        Ok(s) => Ok(Json(SnapshotResponse {
            window_name: s.title,
            app_name: s.app,
            hwnd: s.hwnd,
            tree: s.tree,
            captured_at: chrono::Utc::now().to_rfc3339(),
            took_ms: s.took_ms,
            restored: s.restored,
        })),
        // Reason: 409 vs 404 lets the agent tell "that name fits several
        // windows" from "no such window" without parsing the sentence.
        Err(e) if e.ambiguous => Err(failure(StatusCode::CONFLICT, e.message)),
        Err(e) => Err(failure(StatusCode::NOT_FOUND, e.message)),
    }
}

#[derive(Deserialize)]
struct ActBody {
    r#ref: String,
    action: ActionKind,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    replace: bool,
}

async fn act(State(hands): State<Hands>, Json(body): Json<ActBody>) -> Result<Json<ActResult>, Failure> {
    let Some(r) = diff::parse_ref(&body.r#ref) else {
        // Reason: a malformed ref is the model's mistake, not a server
        // error — answer in the same shape as any other refusal so the tool
        // can show it without a special case.
        return Ok(Json(ActResult::stopped(
            Status::Refused,
            format!("\"{}\" is not a ref. Refs look like e12 and come from a live read of the window.", body.r#ref),
            None,
            None,
        )));
    };
    let req = ActRequest { r, kind: body.action, text: body.text, replace: body.replace };
    hands.act(req).await.map(Json).map_err(|e| failure(StatusCode::INTERNAL_SERVER_ERROR, e))
}

fn default_action() -> ActionKind {
    ActionKind::Click
}

#[derive(Deserialize)]
struct DoStep {
    /// An element's name as it appears in the tree, or a ref written `#e12`.
    /// For an `enter` step, the field to fill — optional.
    #[serde(default)]
    target: Option<String>,
    /// A value to enter as one step — see `hands/enter.rs`.
    #[serde(default)]
    enter: Option<String>,
    #[serde(default = "default_action")]
    action: ActionKind,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    replace: bool,
}

#[derive(Deserialize)]
struct DoBody {
    window: String,
    steps: Vec<DoStep>,
}

async fn do_sequence(State(hands): State<Hands>, Json(body): Json<DoBody>) -> Result<Json<SequenceResult>, Failure> {
    let steps = body
        .steps
        .into_iter()
        .map(|s| StepRequest {
            target: s.target.as_deref().map(resolve::parse_target),
            role: s.role,
            kind: s.action,
            text: s.text,
            replace: s.replace,
            enter: s.enter,
        })
        .collect();
    hands.sequence(body.window, steps).await.map(Json).map_err(|e| failure(StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Deserialize)]
struct KeysBody {
    window: String,
    #[serde(default)]
    keys: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

async fn keys(State(hands): State<Hands>, Json(body): Json<KeysBody>) -> Result<Json<ActResult>, Failure> {
    let what = match (body.keys, body.text) {
        (Some(k), _) if !k.trim().is_empty() => KeyInput::Combo(k),
        (_, Some(t)) if !t.is_empty() => KeyInput::Text(t),
        _ => return Err(failure(StatusCode::BAD_REQUEST, "send either `keys` or `text`")),
    };
    hands.keys(body.window, what).await.map(Json).map_err(|e| failure(StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Serialize)]
struct ReleaseResponse {
    released: bool,
}

async fn release(State(hands): State<Hands>) -> Result<Json<ReleaseResponse>, Failure> {
    hands
        .release()
        .await
        .map(|released| Json(ReleaseResponse { released }))
        .map_err(|e| failure(StatusCode::INTERNAL_SERVER_ERROR, e))
}

#[derive(Deserialize)]
struct ScreenshotRequest {
    window: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScreenshotResponse {
    window_name: String,
    /// Base64 PNG, at most `screenshot::MAX_SIDE` px on its longer side.
    png: String,
    width: u32,
    height: u32,
    restored: bool,
    took_ms: u64,
}

/// A picture of one window (plans/06). Needs no UIA, so it doesn't queue
/// behind the hands' worker. GDI work runs off the async runtime.
async fn screenshot(Json(req): Json<ScreenshotRequest>) -> Result<Json<ScreenshotResponse>, Failure> {
    use base64::Engine as _;
    use super::screenshot::{capture, ShotError};

    let started = std::time::Instant::now();
    let shot = tokio::task::spawn_blocking(move || capture(&req.window))
        .await
        .map_err(|e| failure(StatusCode::INTERNAL_SERVER_ERROR, format!("screenshot task failed: {e}")))?;
    match shot {
        Ok(s) => Ok(Json(ScreenshotResponse {
            window_name: s.title,
            png: base64::engine::general_purpose::STANDARD.encode(&s.png),
            width: s.width,
            height: s.height,
            restored: s.restored,
            took_ms: started.elapsed().as_millis() as u64,
        })),
        Err(ShotError::NotFound { ambiguous: true, message }) => Err(failure(StatusCode::CONFLICT, message)),
        Err(ShotError::NotFound { ambiguous: false, message }) => Err(failure(StatusCode::NOT_FOUND, message)),
        Err(ShotError::Failed(message)) => Err(failure(StatusCode::INTERNAL_SERVER_ERROR, message)),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopResponse {
    foreground_hwnd: isize,
    foreground_title: String,
    cursor: (i32, i32),
    /// Milliseconds since the user last touched keyboard or mouse.
    /// `null` when the last input was Routelio's own.
    user_idle_ms: Option<u64>,
}

/// Where the user's attention is. Lets a caller prove an action ran in the
/// background: read this before and after, and nothing should have moved.
async fn desktop() -> Json<DesktopResponse> {
    let fg = input::foreground();
    let idle = input::user_idle_ms();
    Json(DesktopResponse {
        foreground_hwnd: fg,
        foreground_title: input::window_title(fg),
        cursor: input::cursor(),
        user_idle_ms: (idle != u64::MAX).then_some(idle),
    })
}

#[derive(Serialize)]
struct OpenWindow {
    title: String,
    /// Process name without extension ("Notepad", "chrome").
    app: String,
    foreground: bool,
}

#[derive(Serialize)]
struct WindowsResponse {
    windows: Vec<OpenWindow>,
}

/// Every visible titled window, front to back.
///
/// # Reason
/// The stored window list (`frame_context`) is written every 2s and keeps at
/// most 12 windows. On a busy desktop a window the user just opened simply
/// wasn't in it, and the agent answered "I can't see that window" without
/// ever trying. This is the same enumeration `/snapshot` resolves names
/// against, so what the agent is told is open is exactly what it can act on.
async fn windows() -> Json<WindowsResponse> {
    let fg = input::foreground();
    let windows = input::visible_windows()
        .into_iter()
        .map(|(h, title)| OpenWindow {
            title,
            app: crate::uia::process_name_of(input::hwnd(h)).unwrap_or_default(),
            foreground: h == fg,
        })
        .collect();
    Json(WindowsResponse { windows })
}

pub fn router(hands: Hands) -> Router {
    Router::new()
        .route("/snapshot", post(snapshot))
        .route("/act", post(act))
        .route("/do", post(do_sequence))
        .route("/keys", post(keys))
        .route("/release", post(release))
        .route("/screenshot", post(screenshot))
        .route("/desktop", get(desktop))
        .route("/windows", get(windows))
        .with_state(hands)
}
