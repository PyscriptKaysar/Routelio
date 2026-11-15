use std::fs::OpenOptions;
use std::io::Write;
use std::net::{SocketAddr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::Utc;
use serde::Serialize;
use tauri::{Manager, RunEvent};

mod llm_settings;
mod chat;
mod pi_agent;

#[derive(Clone, Serialize)]
struct EngineStatus {
    state: String,
    last_update: u64,
    error: Option<String>,
}

struct EngineRuntime {
    status: EngineStatus,
    child: Option<Child>,
}

struct EngineState(Mutex<EngineRuntime>);

#[derive(Clone, Serialize)]
struct MemorySyncStatus {
    running: bool,
    last_sync_at: Option<String>,
    last_frame_id: i64,
    last_rows_synced: u32,
    rows_scanned: u32,
    rows_kept: u32,
    rows_dropped_noise: u32,
    rows_dropped_duplicate: u32,
    vector_index_state: String,
    engine_binary_path: Option<String>,
    engine_binary_mtime: Option<String>,
    schema_state: String,
    last_error: Option<String>,
}

struct MemorySyncRuntime {
    status: MemorySyncStatus,
    stop_signal: Option<Arc<AtomicBool>>,
}

#[derive(Clone)]
struct MemorySyncState(Arc<Mutex<MemorySyncRuntime>>);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn find_engine_exe() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("ROUTELIO_ENGINE_EXE") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Some(path);
        }
    }

    let start_dir = std::env::current_dir().ok()?;
    let mut current: Option<&Path> = Some(start_dir.as_path());
    while let Some(dir) = current {
        let debug = dir.join("companion/services/routelio-engine/target/debug/routelio-engine.exe");
        if debug.is_file() {
            return Some(debug);
        }
        let release = dir.join("companion/services/routelio-engine/target/release/routelio-engine.exe");
        if release.is_file() {
            return Some(release);
        }
        current = dir.parent();
    }
    None
}

fn find_repo_root() -> Option<PathBuf> {
    let start_dir = std::env::current_dir().ok()?;
    let mut current: Option<&Path> = Some(start_dir.as_path());
    while let Some(dir) = current {
        let new_debug = dir.join("companion/services/routelio-engine/target/debug/routelio-engine.exe");
        let new_release = dir.join("companion/services/routelio-engine/target/release/routelio-engine.exe");
        if new_debug.is_file() || new_release.is_file() {
            return Some(dir.to_path_buf());
        }
        current = dir.parent();
    }
    None
}

fn binary_mtime(path: &Path) -> Option<String> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(chrono::DateTime::<Utc>::from(modified).to_rfc3339())
}

fn default_data_dir() -> Option<PathBuf> {
    if let Some(root) = find_repo_root() {
        return Some(root.join("_db"));
    }
    std::env::current_dir().ok().map(|dir| dir.join("_db"))
}

fn resolve_data_dir() -> Result<PathBuf, String> {
    if let Ok(explicit) = std::env::var("ROUTELIO_ENGINE_DATA_DIR") {
        return Ok(PathBuf::from(explicit));
    }
    default_data_dir().ok_or_else(|| "failed to resolve data dir".to_string())
}

fn engine_log_path(engine_path: &Path) -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("ROUTELIO_ENGINE_LOG_DIR") {
        let log_dir = PathBuf::from(dir);
        if std::fs::create_dir_all(&log_dir).is_ok() {
            return Some(log_dir.join(format!("engine-{}.log", now_ms())));
        }
    }

    if let Some(data_dir) = default_data_dir() {
        let log_dir = data_dir.join("logs");
        if std::fs::create_dir_all(&log_dir).is_ok() {
            return Some(log_dir.join(format!("engine-{}.log", now_ms())));
        }
    }

    let engine_root = engine_path.parent()?.parent()?.parent()?;
    let log_dir = engine_root.join("logs");
    if std::fs::create_dir_all(&log_dir).is_ok() {
        return Some(log_dir.join(format!("engine-{}.log", now_ms())));
    }

    None
}

fn memory_sync_log_path() -> Option<PathBuf> {
    let data_dir = resolve_data_dir().ok().or_else(default_data_dir)?;
    let log_dir = data_dir.join("logs");
    std::fs::create_dir_all(&log_dir).ok()?;
    Some(log_dir.join("memory-sync.log"))
}

fn memory_retrieval_log_path() -> Option<PathBuf> {
    let data_dir = resolve_data_dir().ok().or_else(default_data_dir)?;
    let log_dir = data_dir.join("logs");
    std::fs::create_dir_all(&log_dir).ok()?;
    Some(log_dir.join("memory-retrieval.log"))
}

fn uia_log_path() -> Option<PathBuf> {
    let data_dir = resolve_data_dir().ok().or_else(default_data_dir)?;
    let log_dir = data_dir.join("logs");
    std::fs::create_dir_all(&log_dir).ok()?;
    Some(log_dir.join("uia.log"))
}

fn log_uia(message: &str) {
    let Some(path) = uia_log_path() else {
        return;
    };
    let timestamp = Utc::now().to_rfc3339();
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{timestamp} {message}");
    }
}

fn log_memory_sync(message: &str) {
    let Some(path) = memory_sync_log_path() else {
        return;
    };
    let timestamp = Utc::now().to_rfc3339();
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{timestamp} {message}");
    }
}

fn attach_engine_logs(cmd: &mut Command, engine_path: &Path) {
    if let Some(log_path) = engine_log_path(engine_path) {
        if let Ok(stdout) = OpenOptions::new().create(true).append(true).open(&log_path) {
            if let Ok(stderr) = OpenOptions::new().create(true).append(true).open(&log_path) {
                cmd.stdout(Stdio::from(stdout)).stderr(Stdio::from(stderr));
                return;
            }
        }
    }

    cmd.stdout(Stdio::inherit()).stderr(Stdio::inherit());
}

fn port_in_use(port: &str) -> bool {
    let Ok(port_num) = port.parse::<u16>() else {
        return true;
    };
    let addr: SocketAddr = ([127, 0, 0, 1], port_num).into();
    TcpListener::bind(addr).is_err()
}

fn refresh_status(runtime: &mut EngineRuntime) {
    if let Some(child) = runtime.child.as_mut() {
        match child.try_wait() {
            Ok(Some(code)) => {
                runtime.child = None;
                runtime.status.state = "idle".to_string();
                runtime.status.last_update = now_ms();
                if !code.success() {
                    runtime.status.error = Some(format!("engine exited: {code}"));
                }
            }
            Ok(None) => {
                runtime.status.state = "running".to_string();
            }
            Err(err) => {
                runtime.status.state = "error".to_string();
                runtime.status.last_update = now_ms();
                runtime.status.error = Some(format!("engine status error: {err}"));
            }
        }
    }
}

fn llm_settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    // # Reason: keep API keys in per-user app config, not in the repo.
    let base = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("failed to resolve app config dir: {err}"))?;
    Ok(llm_settings::default_settings_path(&base))
}

fn get_sqlite_stats(data_dir: &std::path::Path) -> MemorySyncStatus {
    use rusqlite::Connection as SqliteConnection;
    
    let sqlite_path = data_dir.join("routelio.db");
    let mut status = MemorySyncStatus {
        running: false,
        last_sync_at: None,
        last_frame_id: 0,
        last_rows_synced: 0,
        rows_scanned: 0,
        rows_kept: 0,
        rows_dropped_noise: 0,
        rows_dropped_duplicate: 0,
        vector_index_state: "n/a_sqlite_direct".to_string(),
        engine_binary_path: find_engine_exe().map(|p| p.to_string_lossy().to_string()),
        engine_binary_mtime: find_engine_exe().and_then(|p| binary_mtime(&p)),
        schema_state: "sqlite".to_string(),
        last_error: None,
    };

    if !sqlite_path.exists() {
        status.schema_state = "no_database".to_string();
        return status;
    }

    if let Ok(conn) = SqliteConnection::open(sqlite_path) {
        // Get last frame ID
        if let Ok(last_id) = conn.query_row(
            "SELECT MAX(id) FROM frames",
            [],
            |row| row.get::<_, i64>(0),
        ) {
            status.last_frame_id = last_id;
        }

        // Get total OCR entries
        if let Ok(count) = conn.query_row(
            "SELECT COUNT(*) FROM ocr_text",
            [],
            |row| row.get::<_, i64>(0),
        ) {
            status.rows_kept = count as u32;
        }

        status.last_sync_at = Some(Utc::now().to_rfc3339());
        status.schema_state = "sqlite_ready".to_string();
    } else {
        status.schema_state = "sqlite_error".to_string();
    }

    status
}

fn start_memory_sync_loop(_app: tauri::AppHandle, sync_state: &MemorySyncState) {
    let stop_signal = Arc::new(AtomicBool::new(false));
    {
        let mut runtime = sync_state.0.lock().expect("memory sync lock");
        if let Some(previous) = runtime.stop_signal.take() {
            previous.store(true, Ordering::Relaxed);
        }
        runtime.stop_signal = Some(stop_signal.clone());
        runtime.status.running = true;
        runtime.status.last_error = None;
    }
    log_memory_sync("sqlite-stats-monitor started");

    let state_ref = sync_state.0.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            if stop_signal.load(Ordering::Relaxed) {
                break;
            }

            // Just update SQLite stats, no heavy processing
            if let Ok(data_dir) = resolve_data_dir() {
                let stats = get_sqlite_stats(&data_dir);
                let mut runtime = state_ref.lock().expect("memory sync lock");
                runtime.status = stats;
                runtime.status.running = true;
            }

            tokio::time::sleep(Duration::from_secs(5)).await;
        }

        let mut runtime = state_ref.lock().expect("memory sync lock");
        runtime.status.running = false;
        if let Some(current_signal) = &runtime.stop_signal {
            if Arc::ptr_eq(current_signal, &stop_signal) {
                runtime.stop_signal = None;
            }
        }
        log_memory_sync("sqlite-stats-monitor stopped");
    });
}

fn stop_memory_sync_loop(sync_state: &MemorySyncState) {
    let mut runtime = sync_state.0.lock().expect("memory sync lock");
    if let Some(signal) = runtime.stop_signal.take() {
        signal.store(true, Ordering::Relaxed);
    }
    runtime.status.running = false;
    log_memory_sync("sqlite-stats-monitor stop requested");
}

#[tauri::command]
fn engine_status(state: tauri::State<'_, EngineState>) -> EngineStatus {
    let mut runtime = state.0.lock().expect("engine status lock");
    refresh_status(&mut runtime);
    runtime.status.clone()
}

#[tauri::command]
fn get_memory_sync_status(state: tauri::State<'_, MemorySyncState>) -> MemorySyncStatus {
    let runtime = state.0.lock().expect("memory sync lock");
    runtime.status.clone()
}

#[tauri::command]
fn get_memory_retrieval_debug(last_n: u32) -> Result<Vec<String>, String> {
    let Some(path) = memory_retrieval_log_path() else {
        return Ok(Vec::new());
    };
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(path).map_err(|err| format!("failed to read retrieval log: {err}"))?;
    let take_n = last_n.clamp(1, 200) as usize;
    let lines: Vec<String> = raw
        .lines()
        .rev()
        .take(take_n)
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    Ok(lines)
}

#[tauri::command]
fn engine_start(
    state: tauri::State<'_, EngineState>,
    sync_state: tauri::State<'_, MemorySyncState>,
    app: tauri::AppHandle,
) -> EngineStatus {
    let mut runtime = state.0.lock().expect("engine status lock");
    refresh_status(&mut runtime);
    if runtime.child.is_some() {
        return runtime.status.clone();
    }

    let Some(engine_path) = find_engine_exe() else {
        runtime.status.state = "error".to_string();
        runtime.status.last_update = now_ms();
        runtime.status.error = Some(
            "routelio-engine binary not found. Build companion/services/routelio-engine first."
                .to_string(),
        );
        return runtime.status.clone();
    };

    let port = std::env::var("ROUTELIO_ENGINE_PORT").unwrap_or_else(|_| "3030".to_string());
    let data_dir = std::env::var("ROUTELIO_ENGINE_DATA_DIR").ok().or_else(|| {
        default_data_dir().and_then(|dir| {
            if std::fs::create_dir_all(&dir).is_ok() {
                Some(dir.to_string_lossy().to_string())
            } else {
                None
            }
        })
    });
    let vad_engine = std::env::var("ROUTELIO_ENGINE_VAD_ENGINE").unwrap_or_else(|_| "webrtc".to_string());
    let vad_sensitivity =
        std::env::var("ROUTELIO_ENGINE_VAD_SENSITIVITY").unwrap_or_else(|_| "low".to_string());
    let ocr_custom_url =
        std::env::var("ROUTELIO_OCR_CUSTOM_URL").unwrap_or_else(|_| "http://127.0.0.1:8000/ocr/raw".to_string());
    let ocr_custom_timeout_ms =
        std::env::var("ROUTELIO_OCR_CUSTOM_TIMEOUT_MS").unwrap_or_else(|_| "8000".to_string());
    let disable_audio = std::env::var("ROUTELIO_ENGINE_DISABLE_AUDIO")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    if port_in_use(&port) {
        runtime.status.state = "error".to_string();
        runtime.status.last_update = now_ms();
        runtime.status.error = Some(format!(
            "port {port} is already in use; stop the other engine or set ROUTELIO_ENGINE_PORT"
        ));
        return runtime.status.clone();
    }

    let mut cmd = Command::new(&engine_path);
    cmd.arg("--port").arg(port);
    cmd.arg("--vad-engine").arg(vad_engine);
    cmd.arg("--vad-sensitivity").arg(vad_sensitivity);
    if let Some(dir) = data_dir {
        cmd.arg("--data-dir").arg(dir);
    }
    if disable_audio {
        cmd.arg("--disable-audio");
    }
    cmd.arg("--ocr-engine").arg("custom");
    // # Reason: lock OCR to RapidOCR server to avoid noisy Windows OCR output.
    let timeout_ms = ocr_custom_timeout_ms
        .parse::<u64>()
        .unwrap_or(8000);
    let config = serde_json::json!({
        "api_url": ocr_custom_url,
        "api_key": "",
        "timeout_ms": timeout_ms
    });
    cmd.env("SCREENPIPE_CUSTOM_OCR_CONFIG", config.to_string());
    cmd.env("OCR_API_URL", &ocr_custom_url);

    if let Ok(level) = std::env::var("ROUTELIO_ENGINE_LOG_LEVEL") {
        cmd.env("RUST_LOG", level);
    }

    attach_engine_logs(&mut cmd, &engine_path);

    match cmd.spawn() {
        Ok(child) => {
            runtime.child = Some(child);
            runtime.status.state = "running".to_string();
            runtime.status.last_update = now_ms();
            runtime.status.error = None;
            {
                let mut sync_runtime = sync_state.0.lock().expect("memory sync lock");
                sync_runtime.status.engine_binary_path = Some(engine_path.to_string_lossy().to_string());
                sync_runtime.status.engine_binary_mtime = binary_mtime(&engine_path);
            }
            log_memory_sync(&format!(
                "engine started binary={} mtime={}",
                engine_path.to_string_lossy(),
                binary_mtime(&engine_path).unwrap_or_else(|| "unknown".to_string())
            ));
            start_memory_sync_loop(app, &sync_state);
        }
        Err(err) => {
            runtime.status.state = "error".to_string();
            runtime.status.last_update = now_ms();
            runtime.status.error = Some(format!("failed to start engine: {err}"));
        }
    }

    runtime.status.clone()
}

#[tauri::command]
fn engine_stop(
    state: tauri::State<'_, EngineState>,
    sync_state: tauri::State<'_, MemorySyncState>,
) -> EngineStatus {
    let mut runtime = state.0.lock().expect("engine status lock");
    if let Some(mut child) = runtime.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    stop_memory_sync_loop(&sync_state);
    runtime.status.state = "idle".to_string();
    runtime.status.last_update = now_ms();
    runtime.status.error = None;
    runtime.status.clone()
}

#[tauri::command]
async fn chat_with_context(
    app: tauri::AppHandle,
    request: chat::ChatWithContextRequest,
) -> Result<chat::ChatWithContextResponse, String> {
    let settings_path = llm_settings_path(&app)?;
    let settings = llm_settings::load_settings(&settings_path)?;
    let data_dir = resolve_data_dir()?;
    chat::chat_with_context(&settings, &data_dir, request).await
}

#[tauri::command]
fn get_llm_settings(app: tauri::AppHandle) -> Result<llm_settings::LlmSettings, String> {
    let path = llm_settings_path(&app)?;
    llm_settings::load_settings(&path)
}

#[tauri::command]
fn set_llm_settings(
    app: tauri::AppHandle,
    settings: llm_settings::LlmSettings,
) -> Result<llm_settings::LlmSettings, String> {
    let path = llm_settings_path(&app)?;
    llm_settings::save_settings(&path, &settings)?;
    Ok(settings)
}



#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_status = EngineRuntime {
        status: EngineStatus {
            state: "idle".to_string(),
            last_update: now_ms(),
            error: None,
        },
        child: None,
    };
    let initial_sync_status = MemorySyncRuntime {
        status: MemorySyncStatus {
            running: false,
            last_sync_at: None,
            last_frame_id: 0,
            last_rows_synced: 0,
            rows_scanned: 0,
            rows_kept: 0,
            rows_dropped_noise: 0,
            rows_dropped_duplicate: 0,
            vector_index_state: "not_ready".to_string(),
            engine_binary_path: None,
            engine_binary_mtime: None,
            schema_state: "unknown".to_string(),
            last_error: None,
        },
        stop_signal: None,
    };

    let agent_state = pi_agent::init_agent_state();
    // Reason: Clone the Arc before moving into Tauri's managed state,
    // so we can access it in the RunEvent::Exit handler below.
    let agent_state_for_cleanup = agent_state.0.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(EngineState(Mutex::new(initial_status)))
        .manage(MemorySyncState(Arc::new(Mutex::new(initial_sync_status))))
        .manage(agent_state)
        .invoke_handler(tauri::generate_handler![
            engine_status,
            get_memory_sync_status,
            get_memory_retrieval_debug,
            engine_start,
            engine_stop,
            chat_with_context,
            get_llm_settings,
            set_llm_settings,
            pi_agent::agent_status,
            pi_agent::agent_start,
            pi_agent::agent_stop,
            pi_agent::agent_chat,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // Reason: Gracefully shut down the pi-agent Node.js subprocess when the app exits.
    // Sends POST /shutdown to release port 3040, then force-kills as fallback.
    app.run(move |app_handle, event| {
        if let RunEvent::Exit = event {
            // Reason: the engine is started automatically now, so it must be
            // stopped automatically too — otherwise closing the window leaves
            // a process recording the screen with no app attached to it.
            if let Some(engine) = app_handle.try_state::<EngineState>() {
                if let Ok(mut runtime) = engine.0.lock() {
                    if let Some(mut child) = runtime.child.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }

            let mut runtime = agent_state_for_cleanup.lock().expect("agent cleanup lock");
            if let Some(mut child) = runtime.child.take() {
                pi_agent::graceful_shutdown(runtime.port, &mut child);
            }
            runtime.port = None;
            runtime.status.state = "idle".to_string();
            runtime.status.port = None;
        }
    });
}
