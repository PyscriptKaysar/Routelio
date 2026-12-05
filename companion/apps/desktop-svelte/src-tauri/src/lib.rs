use std::fs::OpenOptions;
use std::net::{SocketAddr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{Manager, RunEvent};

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

fn default_data_dir() -> Option<PathBuf> {
    if let Some(root) = find_repo_root() {
        return Some(root.join("_db"));
    }
    std::env::current_dir().ok().map(|dir| dir.join("_db"))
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

#[tauri::command]
fn engine_status(state: tauri::State<'_, EngineState>) -> EngineStatus {
    let mut runtime = state.0.lock().expect("engine status lock");
    refresh_status(&mut runtime);
    runtime.status.clone()
}

#[tauri::command]
fn engine_start(state: tauri::State<'_, EngineState>) -> EngineStatus {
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
    if let Some(dir) = data_dir {
        cmd.arg("--data-dir").arg(dir);
    }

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
fn engine_stop(state: tauri::State<'_, EngineState>) -> EngineStatus {
    let mut runtime = state.0.lock().expect("engine status lock");
    if let Some(mut child) = runtime.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    runtime.status.state = "idle".to_string();
    runtime.status.last_update = now_ms();
    runtime.status.error = None;
    runtime.status.clone()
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

    let agent_state = pi_agent::init_agent_state();
    // Reason: Clone the Arc before moving into Tauri's managed state,
    // so we can access it in the RunEvent::Exit handler below.
    let agent_state_for_cleanup = agent_state.0.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(EngineState(Mutex::new(initial_status)))
        .manage(agent_state)
        .invoke_handler(tauri::generate_handler![
            engine_status,
            engine_start,
            engine_stop,
            pi_agent::agent_status,
            pi_agent::agent_start,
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
