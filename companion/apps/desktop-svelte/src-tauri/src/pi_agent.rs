/**
 * Pi Agent service integration
 *
 * Reason: Spawns Node.js subprocess and communicates via HTTP instead of
 * stdin/stdout JSON-RPC. HTTP solves the Windows pipe issues (stdin closing
 * immediately) and enables SSE streaming. Matches the RapidOCR sidecar
 * pattern already used in this codebase.
 */

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[derive(Clone, Serialize)]
pub struct AgentStatus {
    pub state: String,
    pub last_update: u64,
    pub port: Option<u16>,
    pub error: Option<String>,
}

pub struct AgentRuntime {
    pub status: AgentStatus,
    pub child: Option<Child>,
    /// HTTP port the Node.js agent server is listening on.
    pub port: Option<u16>,
}

pub struct AgentState(pub Arc<Mutex<AgentRuntime>>);

impl Clone for AgentState {
    fn clone(&self) -> Self {
        AgentState(Arc::clone(&self.0))
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn find_repo_root() -> Option<PathBuf> {
    let start_dir = std::env::current_dir().ok()?;
    let mut current: Option<&Path> = Some(start_dir.as_path());
    while let Some(dir) = current {
        let package_json = dir.join("companion/services/pi-agent-service/package.json");
        if package_json.is_file() {
            return Some(dir.to_path_buf());
        }
        current = dir.parent();
    }
    None
}

fn find_node_exe() -> Option<PathBuf> {
    if let Ok(output) = Command::new("node").arg("--version").output() {
        if output.status.success() {
            return Some(PathBuf::from("node"));
        }
    }
    None
}

fn agent_log_path() -> Option<PathBuf> {
    let root = find_repo_root()?;
    let log_dir = root.join("_db/logs");
    std::fs::create_dir_all(&log_dir).ok()?;
    Some(log_dir.join(format!("pi-agent-{}.log", now_ms())))
}

fn refresh_agent_status(runtime: &mut AgentRuntime) {
    if let Some(child) = runtime.child.as_mut() {
        match child.try_wait() {
            Ok(Some(code)) => {
                runtime.child = None;
                runtime.port = None;
                runtime.status.state = "idle".to_string();
                runtime.status.port = None;
                runtime.status.last_update = now_ms();
                if !code.success() {
                    runtime.status.error = Some(format!("pi-agent exited: {code}"));
                }
            }
            Ok(None) => {
                runtime.status.state = "running".to_string();
            }
            Err(err) => {
                runtime.status.state = "error".to_string();
                runtime.status.last_update = now_ms();
                runtime.status.error = Some(format!("pi-agent status error: {err}"));
            }
        }
    }
}

#[tauri::command]
pub fn agent_status(state: tauri::State<'_, AgentState>) -> AgentStatus {
    let mut runtime = state.0.lock().expect("agent status lock");
    refresh_agent_status(&mut runtime);
    runtime.status.clone()
}

// Reason: `async` moves this off the main thread. It waits (up to 10s) for
// the Node service to announce its port, and now that the app starts the
// agent on launch, doing that on the main thread froze the window while it
// was still drawing its first frame.
#[tauri::command(async)]
pub fn agent_start(state: tauri::State<'_, AgentState>, app: tauri::AppHandle) -> AgentStatus {
    let mut runtime = state.0.lock().expect("agent status lock");
    refresh_agent_status(&mut runtime);

    if runtime.child.is_some() {
        return runtime.status.clone();
    }

    let Some(root) = find_repo_root() else {
        runtime.status.state = "error".to_string();
        runtime.status.last_update = now_ms();
        runtime.status.error = Some("Could not find repo root (looking for companion/services/pi-agent-service/)".to_string());
        return runtime.status.clone();
    };

    let Some(_node_exe) = find_node_exe() else {
        runtime.status.state = "error".to_string();
        runtime.status.last_update = now_ms();
        runtime.status.error = Some("Node.js not found in PATH. Please install Node.js 20+".to_string());
        return runtime.status.clone();
    };

    let service_dir = root.join("companion/services/pi-agent-service");
    let node_modules = service_dir.join("node_modules");

    if !node_modules.is_dir() {
        runtime.status.state = "error".to_string();
        runtime.status.last_update = now_ms();
        runtime.status.error = Some(
            "pi-agent-service dependencies not installed. Run 'npm install' in companion/services/pi-agent-service/"
                .to_string(),
        );
        return runtime.status.clone();
    }

    // Reason: Windows doesn't directly execute .cmd files via Command::new
    // Use node_modules/.bin/tsx.cmd directly, or fallback to node --import tsx/esm
    let tsx_path = service_dir.join("node_modules/.bin/tsx.cmd");

    let mut cmd = if tsx_path.exists() {
        let mut c = Command::new(&tsx_path);
        c.arg("src/index.ts");
        c
    } else {
        let mut c = Command::new("node");
        c.arg("--import").arg("tsx/esm").arg("src/index.ts");
        c
    };

    cmd.current_dir(&service_dir);

    // Reason: Load .env from service directory if it exists.
    // dotenv in Node.js also loads it, but passing via env ensures it works
    // even if dotenv fails to find the file (e.g., wrong cwd).
    let env_file = service_dir.join(".env");
    if env_file.is_file() {
        if let Ok(content) = std::fs::read_to_string(&env_file) {
            for line in content.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                if let Some((key, value)) = line.split_once('=') {
                    cmd.env(key.trim(), value.trim());
                }
            }
        }
    }

    // Reason: Also check Tauri app config dir for .env (production location)
    if let Ok(config_dir) = app.path().app_config_dir() {
        let env_path = config_dir.join(".env");
        if env_path.is_file() {
            if let Ok(content) = std::fs::read_to_string(&env_path) {
                for line in content.lines() {
                    let line = line.trim();
                    if line.is_empty() || line.starts_with('#') {
                        continue;
                    }
                    if let Some((key, value)) = line.split_once('=') {
                        cmd.env(key.trim(), value.trim());
                    }
                }
            }
        }
    }

    // Reason: stdout is piped so we can read the port announcement (first line).
    // stderr goes to a log file for debugging.
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());

    if let Some(log_path) = agent_log_path() {
        if let Ok(stderr_log) = std::fs::File::create(&log_path) {
            cmd.stderr(Stdio::from(stderr_log));
        } else {
            cmd.stderr(Stdio::inherit());
        }
    } else {
        cmd.stderr(Stdio::inherit());
    }

    match cmd.spawn() {
        Ok(mut child) => {
            // Reason: Read the first line of stdout to get {"port": N}.
            // The Node.js server writes this as its first output.
            let stdout = child.stdout.take();
            let mut port: Option<u16> = None;

            if let Some(stdout_handle) = stdout {
                let mut reader = BufReader::new(stdout_handle);
                let mut first_line = String::new();

                // Reason: 10 second timeout for the port announcement.
                // If Node.js fails to start (bad config, missing key), it will
                // exit and we detect that via try_wait below.
                let start = std::time::Instant::now();
                loop {
                    if start.elapsed() > std::time::Duration::from_secs(10) {
                        break;
                    }

                    match child.try_wait() {
                        Ok(Some(code)) => {
                            // Process exited before announcing port
                            runtime.status.state = "error".to_string();
                            runtime.status.last_update = now_ms();
                            runtime.status.error = Some(format!(
                                "pi-agent exited during startup ({}). Check logs in _db/logs/",
                                code
                            ));
                            return runtime.status.clone();
                        }
                        Ok(None) => {} // still running
                        Err(_) => break,
                    }

                    match reader.read_line(&mut first_line) {
                        Ok(0) => {
                            // EOF — process closed stdout
                            std::thread::sleep(std::time::Duration::from_millis(50));
                            continue;
                        }
                        Ok(_) => {
                            // Parse {"port": N} from the first line
                            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&first_line)
                            {
                                port = val.get("port").and_then(|p| p.as_u64()).map(|p| p as u16);
                            }
                            break;
                        }
                        Err(_) => {
                            std::thread::sleep(std::time::Duration::from_millis(50));
                        }
                    }
                }
            }

            if let Some(p) = port {
                runtime.child = Some(child);
                runtime.port = Some(p);
                runtime.status.state = "running".to_string();
                runtime.status.port = Some(p);
                runtime.status.last_update = now_ms();
                runtime.status.error = None;
            } else {
                // Failed to get port — kill and report error
                let _ = child.kill();
                runtime.status.state = "error".to_string();
                runtime.status.last_update = now_ms();
                runtime.status.error = Some(
                    "pi-agent started but didn't announce port. Check logs in _db/logs/"
                        .to_string(),
                );
            }

            runtime.status.clone()
        }
        Err(err) => {
            runtime.status.state = "error".to_string();
            runtime.status.last_update = now_ms();
            runtime.status.error = Some(format!("Failed to spawn pi-agent: {err}"));
            runtime.status.clone()
        }
    }
}

#[tauri::command]
pub fn agent_stop(state: tauri::State<'_, AgentState>) -> AgentStatus {
    let mut runtime = state.0.lock().expect("agent status lock");
    if let Some(mut child) = runtime.child.take() {
        graceful_shutdown(runtime.port, &mut child);
    }
    runtime.port = None;
    runtime.status.state = "idle".to_string();
    runtime.status.port = None;
    runtime.status.last_update = now_ms();
    runtime.status.error = None;
    runtime.status.clone()
}

#[derive(Deserialize)]
struct AgentChatSseEvent {
    message: Option<serde_json::Value>,
    #[serde(rename = "conversationId")]
    conversation_id: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub async fn agent_chat(
    state: tauri::State<'_, AgentState>,
    message: String,
    conversation_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let port = {
        let mut runtime = state.0.lock().expect("agent status lock");
        refresh_agent_status(&mut runtime);

        if runtime.status.state != "running" {
            return Err("Pi Agent is not running. Start the agent first.".to_string());
        }

        runtime.port.ok_or("Agent port not available")?
    };

    let url = format!("http://127.0.0.1:{port}/chat");
    let client = reqwest::Client::new();

    // Reason: POST to the agent HTTP server. It returns SSE events.
    // We read events until we get "done" or "error".
    let response = client
        .post(&url)
        .json(&serde_json::json!({
            "message": message,
            "conversationId": conversation_id.unwrap_or_else(|| "default".to_string())
        }))
        .timeout(std::time::Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| format!("Failed to reach pi-agent: {e}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!("Agent returned {status}: {body}"));
    }

    // Reason: Parse SSE stream. Each line is either "event: ...", "data: ...",
    // or empty (event boundary). We collect until we see event "done" or "error".
    let body = response.text().await.map_err(|e| format!("Failed to read response: {e}"))?;

    let mut last_data = String::new();
    let mut last_event = String::new();

    for line in body.lines() {
        if let Some(event_type) = line.strip_prefix("event: ") {
            last_event = event_type.trim().to_string();
        } else if let Some(data) = line.strip_prefix("data: ") {
            last_data = data.trim().to_string();
        } else if line.is_empty() && !last_data.is_empty() {
            // Event boundary
            if last_event == "done" {
                let parsed: AgentChatSseEvent = serde_json::from_str(&last_data)
                    .map_err(|e| format!("Failed to parse done event: {e}"))?;

                return parsed
                    .message
                    .ok_or_else(|| "No message in response".to_string());
            } else if last_event == "error" {
                let parsed: AgentChatSseEvent = serde_json::from_str(&last_data)
                    .map_err(|e| format!("Failed to parse error event: {e}"))?;

                return Err(parsed.error.unwrap_or_else(|| "Unknown agent error".to_string()));
            }
            // agent_event — skip for now, could forward as Tauri events later
            last_data.clear();
            last_event.clear();
        }
    }

    // Reason: If we reach here, the stream ended without a "done" event.
    // Try to parse whatever we have as the final data.
    if !last_data.is_empty() && last_event == "done" {
        let parsed: AgentChatSseEvent = serde_json::from_str(&last_data)
            .map_err(|e| format!("Failed to parse final event: {e}"))?;
        return parsed
            .message
            .ok_or_else(|| "No message in response".to_string());
    }

    Err("Agent stream ended without a response".to_string())
}

/// Send a graceful shutdown request to the agent HTTP server before killing.
/// Reason: child.kill() alone doesn't reliably release port 3040 on Windows.
/// The HTTP endpoint triggers process.exit() inside Node, which closes the
/// server and stops the embedding worker cleanly.
pub fn graceful_shutdown(port: Option<u16>, child: &mut Child) {
    if let Some(p) = port {
        // Reason: Use a blocking HTTP client with a short timeout.
        // We're in a synchronous context (Mutex lock held), so we can't await.
        // 2 second timeout — if the server is already dead, we fall through quickly.
        let client = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(2))
            .build();
        if let Ok(client) = client {
            let url = format!("http://127.0.0.1:{}/shutdown", p);
            let _ = client.post(&url).send();
            // Reason: Give the Node process 500ms to exit cleanly after responding.
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    }
    // Fallback: force-kill if shutdown request didn't work
    let _ = child.kill();
    let _ = child.wait();
}

pub fn init_agent_state() -> AgentState {
    AgentState(Arc::new(Mutex::new(AgentRuntime {
        status: AgentStatus {
            state: "idle".to_string(),
            last_update: now_ms(),
            port: None,
            error: None,
        },
        child: None,
        port: None,
    })))
}
