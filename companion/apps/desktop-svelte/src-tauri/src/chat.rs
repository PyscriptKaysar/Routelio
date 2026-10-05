use std::collections::HashSet;

use chrono::{Duration, Utc};
use reqwest::Client;
use rusqlite::Connection as SqliteConnection;
use serde::{Deserialize, Serialize};

use crate::llm_settings::LlmSettings;

#[derive(Debug, Deserialize)]
#[serde(tag = "type", content = "content")]
enum ContentItem {
    OCR {
        text: String,
        timestamp: String,
        app_name: String,
        window_name: String,
        browser_url: Option<String>,
    },
    Audio {
        transcription: String,
        timestamp: String,
        device_name: String,
    },
    UI {
        text: String,
        timestamp: String,
        app_name: String,
        window_name: String,
    },
}

#[derive(Debug, Deserialize)]
struct SearchResponse {
    data: Vec<ContentItem>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ChatWithContextRequest {
    pub question: String,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    pub content_type: Option<String>,
    pub limit: Option<u32>,
    pub time_range_minutes: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ChatSource {
    pub timestamp: String,
    pub app: Option<String>,
    pub snippet: String,
    pub kind: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ChatWithContextResponse {
    pub answer: String,
    pub sources: Vec<ChatSource>,
    pub context_preview: Option<String>,
    pub retrieval: Option<String>,
}

#[derive(Debug)]
struct ContextEntry {
    timestamp: String,
    app: Option<String>,
    text: String,
    kind: String,
}

#[derive(Debug, Serialize)]
struct OpenAiMessage {
    role: String,
    content: String,
}

#[derive(Debug, Serialize)]
struct OpenAiRequest {
    model: String,
    messages: Vec<OpenAiMessage>,
    temperature: f32,
}

#[derive(Debug, Deserialize)]
struct OpenAiResponse {
    choices: Vec<OpenAiChoice>,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoice {
    message: OpenAiMessageResponse,
}

#[derive(Debug, Deserialize)]
struct OpenAiMessageResponse {
    content: String,
}

pub async fn chat_with_context(
    settings: &LlmSettings,
    data_dir: &std::path::Path,
    request: ChatWithContextRequest,
) -> Result<ChatWithContextResponse, String> {
    if settings.api_key.trim().is_empty() && settings.base_url.contains("api.openai.com") {
        return Err("API key missing. Set it in the LLM Test view.".to_string());
    }

    let client = Client::new();
    let mut entries = Vec::new();
    let retrieval_used: String;

    // Direct SQLite retrieval - no HTTP API
    let search_data = fetch_search_data(data_dir, &request)?;
    entries = build_entries(search_data.data);
    retrieval_used = "sqlite_direct".to_string();
    // # Reason: enforce a minimum context size so short limits do not starve the prompt.
    let max_context_chars = settings.max_context_chars.max(2000);
    let (context, sources) = build_context(&entries, max_context_chars);

    if context.trim().is_empty() {
        return Ok(ChatWithContextResponse {
            answer: "I could not find any relevant context in recent capture data.".to_string(),
            sources: Vec::new(),
            context_preview: None,
            retrieval: Some(retrieval_used),
        });
    }

    // # Reason: keep preview readable in the UI while still showing what the LLM saw.
    let preview = truncate_text(&context, 2000);
    let answer = call_llm(&client, &settings, &request.question, &context).await?;

    Ok(ChatWithContextResponse {
        answer,
        sources,
        context_preview: Some(preview),
        retrieval: Some(retrieval_used),
    })
}

fn fetch_search_data(
    data_dir: &std::path::Path,
    request: &ChatWithContextRequest,
) -> Result<SearchResponse, String> {
    let (start_time, end_time) = resolve_time_range(request);
    let limit = request.limit.unwrap_or(50);

    let mut response = query_sqlite(
        data_dir,
        request.question.trim(),
        limit,
        start_time.as_deref(),
        end_time.as_deref(),
    )?;

    // # Reason: broad questions may not match keyword search; fallback to recent context.
    if response.data.is_empty() {
        response = query_sqlite(
            data_dir,
            "",
            limit,
            start_time.as_deref(),
            end_time.as_deref(),
        )?;
    }

    Ok(response)
}

fn query_sqlite(
    data_dir: &std::path::Path,
    query: &str,
    limit: u32,
    start_time: Option<&str>,
    end_time: Option<&str>,
) -> Result<SearchResponse, String> {
    let sqlite_path = data_dir.join("routelio.db");
    
    if !sqlite_path.exists() {
        return Ok(SearchResponse { data: Vec::new() });
    }

    let conn = SqliteConnection::open(&sqlite_path)
        .map_err(|e| format!("Failed to open database: {}", e))?;

    let mut sql = String::from(
        "SELECT o.text, f.timestamp, COALESCE(fc.focused_app, f.app_name) as app_name, \
         COALESCE(fc.focused_title, f.window_name) as window_name \
         FROM ocr_text o \
         JOIN frames f ON o.frame_id = f.id \
         LEFT JOIN frame_context fc ON fc.frame_id = f.id \
         WHERE 1=1"
    );
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(start) = start_time {
        sql.push_str(" AND f.timestamp >= ?");
        params.push(Box::new(start.to_string()));
    }
    if let Some(end) = end_time {
        sql.push_str(" AND f.timestamp <= ?");
        params.push(Box::new(end.to_string()));
    }
    if !query.is_empty() {
        sql.push_str(" AND (o.text LIKE ? OR fc.focused_app LIKE ? OR fc.focused_title LIKE ?)");
        let pattern = format!("%{}%", query);
        params.push(Box::new(pattern.clone()));
        params.push(Box::new(pattern.clone()));
        params.push(Box::new(pattern));
    }

    sql.push_str(" ORDER BY f.timestamp DESC LIMIT ?");
    params.push(Box::new(limit as i64));

    let param_refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| &**b as &dyn rusqlite::ToSql).collect();

    let mut stmt = conn.prepare(&sql)
        .map_err(|e| format!("SQL prepare failed: {}", e))?;
    
    let rows = stmt.query_map(param_refs.as_slice(), |row| {
        Ok(ContentItem::OCR {
            text: row.get(0)?,
            timestamp: row.get(1)?,
            app_name: row.get(2)?,
            window_name: row.get(3)?,
            browser_url: None,
        })
    })
    .map_err(|e| format!("SQL query failed: {}", e))?;

    let mut data = Vec::new();
    for row in rows {
        if let Ok(item) = row {
            data.push(item);
        }
    }

    Ok(SearchResponse { data })
}

fn resolve_time_range(request: &ChatWithContextRequest) -> (Option<String>, Option<String>) {
    if request.start_time.is_some() || request.end_time.is_some() {
        return (request.start_time.clone(), request.end_time.clone());
    }

    let minutes = request.time_range_minutes.unwrap_or(120).max(5);
    let end = Utc::now();
    let start = end - Duration::minutes(minutes);
    (Some(start.to_rfc3339()), Some(end.to_rfc3339()))
}

fn build_entries(items: Vec<ContentItem>) -> Vec<ContextEntry> {
    let mut entries = Vec::new();
    for item in items {
        match item {
            ContentItem::OCR {
                text,
                timestamp,
                app_name,
                ..
            } => {
                if text.trim().is_empty() {
                    continue;
                }
                entries.push(ContextEntry {
                    timestamp,
                    app: Some(app_name),
                    text,
                    kind: "ocr".to_string(),
                });
            }
            ContentItem::Audio {
                transcription,
                timestamp,
                device_name,
            } => {
                if transcription.trim().is_empty() {
                    continue;
                }
                entries.push(ContextEntry {
                    timestamp,
                    app: Some(device_name),
                    text: transcription,
                    kind: "audio".to_string(),
                });
            }
            ContentItem::UI {
                text,
                timestamp,
                app_name,
                ..
            } => {
                if text.trim().is_empty() {
                    continue;
                }
                entries.push(ContextEntry {
                    timestamp,
                    app: Some(app_name),
                    text,
                    kind: "ui".to_string(),
                });
            }
        }
    }
    entries
}

fn build_context(entries: &[ContextEntry], max_chars: usize) -> (String, Vec<ChatSource>) {
    let mut deduped = Vec::new();
    let mut seen = HashSet::new();

    for entry in entries {
        let key = format!(
            "{}|{}",
            normalize_text(&entry.text),
            timestamp_bucket(&entry.timestamp)
        );
        if seen.insert(key) {
            deduped.push(entry);
        }
    }

    let mut context = String::new();
    let mut sources = Vec::new();

    for entry in deduped {
        let remaining = max_chars.saturating_sub(context.len());
        if remaining <= 1 {
            break;
        }

        let app_label = entry.app.clone().unwrap_or_else(|| "Unknown".to_string());
        let base_prefix = format!("[{}] ({}) ", entry.timestamp, app_label);
        let trimmed_text = entry.text.trim();

        if base_prefix.len() + 1 >= remaining {
            // # Reason: avoid exceeding max_chars when only prefix fits.
            break;
        }

        let max_text_len = remaining.saturating_sub(base_prefix.len() + 1);
        let shortened = truncate_text(trimmed_text, max_text_len);

        context.push_str(&base_prefix);
        context.push_str(&shortened);
        context.push('\n');

        if sources.len() < 6 {
            sources.push(ChatSource {
                timestamp: entry.timestamp.clone(),
                app: entry.app.clone(),
                snippet: truncate_text(&entry.text, 140),
                kind: entry.kind.clone(),
            });
        }
    }

    (context, sources)
}

fn normalize_text(text: &str) -> String {
    text.trim().to_lowercase().replace(['\n', '\r'], " ")
}

fn timestamp_bucket(timestamp: &str) -> String {
    timestamp.chars().take(16).collect()
}

fn truncate_text(text: &str, max_len: usize) -> String {
    if text.len() <= max_len {
        return text.to_string();
    }
    if max_len <= 3 {
        return text.chars().take(max_len).collect();
    }
    let clipped_len = max_len.saturating_sub(3);
    let mut truncated = String::new();
    for ch in text.chars().take(clipped_len) {
        truncated.push(ch);
    }
    truncated.push_str("...");
    truncated
}

async fn call_llm(
    client: &Client,
    settings: &LlmSettings,
    question: &str,
    context: &str,
) -> Result<String, String> {
    let url = format!("{}/chat/completions", settings.base_url.trim_end_matches('/'));
    let mut request = client.post(url).json(&OpenAiRequest {
        model: settings.model.clone(),
        temperature: settings.temperature,
        messages: vec![
            OpenAiMessage {
                role: "system".to_string(),
                content: "You are a personal work memory assistant. Use only the provided context. If the answer is not in context, say you do not see it. Keep answers brief and include short source citations.".to_string(),
            },
            OpenAiMessage {
                role: "user".to_string(),
                content: format!("Question: {}\n\nContext:\n{}", question.trim(), context),
            },
        ],
    });

    if !settings.api_key.trim().is_empty() {
        request = request.bearer_auth(settings.api_key.trim());
    }

    let response = request
        .send()
        .await
        .map_err(|err| format!("LLM request failed: {err}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response
            .text()
            .await
            .unwrap_or_else(|_| "unable to read response body".to_string());
        return Err(format!("LLM error ({status}): {body}"));
    }

    let parsed = response
        .json::<OpenAiResponse>()
        .await
        .map_err(|err| format!("failed to parse LLM response: {err}"))?;

    parsed
        .choices
        .first()
        .map(|choice| choice.message.content.clone())
        .ok_or_else(|| "LLM returned no choices".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_dedupes_and_truncates() {
        let entries = vec![
            ContextEntry {
                timestamp: "2026-01-28T10:00:00Z".to_string(),
                app: Some("Chrome".to_string()),
                text: "Hello world from chrome".to_string(),
                kind: "ocr".to_string(),
            },
            ContextEntry {
                timestamp: "2026-01-28T10:00:30Z".to_string(),
                app: Some("Chrome".to_string()),
                text: "Hello world from chrome".to_string(),
                kind: "ocr".to_string(),
            },
            ContextEntry {
                timestamp: "2026-01-28T10:01:00Z".to_string(),
                app: Some("Mic".to_string()),
                text: "Audio transcript here".to_string(),
                kind: "audio".to_string(),
            },
        ];

        let (context, sources) = build_context(&entries, 200);
        assert!(context.contains("Hello world from chrome"));
        assert!(context.contains("Audio transcript here"));
        assert_eq!(sources.len(), 2);
    }

    #[test]
    fn truncates_long_text() {
        let long_text = "a".repeat(300);
        let entries = vec![ContextEntry {
            timestamp: "2026-01-28T10:00:00Z".to_string(),
            app: Some("App".to_string()),
            text: long_text.clone(),
            kind: "ocr".to_string(),
        }];

        let (context, sources) = build_context(&entries, 200);
        assert!(context.len() <= 200);
        assert!(sources[0].snippet.ends_with("..."));
    }
}
