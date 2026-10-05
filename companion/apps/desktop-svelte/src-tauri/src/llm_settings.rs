use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct LlmSettings {
    pub provider: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub embedding_model: String,
    pub temperature: f32,
    pub max_context_chars: usize,
}

impl Default for LlmSettings {
    fn default() -> Self {
        Self {
            provider: "openai".to_string(),
            base_url: "https://api.openai.com/v1".to_string(),
            api_key: "".to_string(),
            model: "gpt-4o-mini".to_string(),
            embedding_model: "text-embedding-3-small".to_string(),
            temperature: 0.2,
            max_context_chars: 12000,
        }
    }
}

pub fn load_settings(path: &Path) -> Result<LlmSettings, String> {
    if !path.exists() {
        return Ok(LlmSettings::default());
    }

    let raw = fs::read_to_string(path)
        .map_err(|err| format!("failed to read llm settings: {err}"))?;
    serde_json::from_str(&raw).map_err(|err| format!("failed to parse llm settings: {err}"))
}

pub fn save_settings(path: &Path, settings: &LlmSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create config dir: {err}"))?;
    }
    let raw = serde_json::to_string_pretty(settings)
        .map_err(|err| format!("failed to serialize llm settings: {err}"))?;
    fs::write(path, raw).map_err(|err| format!("failed to write llm settings: {err}"))
}

pub fn default_settings_path(base_dir: &Path) -> PathBuf {
    base_dir.join("llm-settings.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        std::env::temp_dir().join(format!("routelio-{name}-{stamp}"))
    }

    #[test]
    fn loads_default_when_missing() {
        let dir = temp_dir("missing");
        let path = dir.join("llm-settings.json");
        let loaded = load_settings(&path).expect("load default");
        assert_eq!(loaded, LlmSettings::default());
    }

    #[test]
    fn round_trip_settings() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("llm-settings.json");
        let settings = LlmSettings {
            provider: "custom".to_string(),
            base_url: "http://localhost:11434/v1".to_string(),
            api_key: "test-key".to_string(),
            model: "llama3.2".to_string(),
            embedding_model: "text-embedding-3-large".to_string(),
            temperature: 0.1,
            max_context_chars: 4200,
        };

        save_settings(&path, &settings).expect("save settings");
        let loaded = load_settings(&path).expect("load settings");
        assert_eq!(loaded, settings);

        let _ = std::fs::remove_dir_all(dir);
    }
}
