use std::collections::HashSet;
use reqwest::StatusCode;
use serde_json::{json, Value};
use crate::domain::chat::AiProviderId;

const MAX_GROUNDED_SOURCES: usize = 5;

/// Providers with an official first-party server-side web search tool.
pub fn supports_native_web_search(provider: AiProviderId) -> bool {
    matches!(
        provider,
        AiProviderId::Openai
            | AiProviderId::Anthropic
            | AiProviderId::Gemini
            | AiProviderId::Openrouter
    )
}

/// Official OpenRouter server-side web search tool (model-invoked, 0..N calls per turn).
pub fn openrouter_web_search_tool() -> Value {
    json!({ "type": "openrouter:web_search" })
}

/// Official Anthropic server-side web search tool for `/v1/messages`.
pub fn anthropic_web_search_tool() -> Value {
    json!({
        "type": "web_search_20250305",
        "name": "web_search",
        "max_uses": 5,
    })
}

/// Official Google Gemini `v1beta` REST grounding tool (`googleSearch`).
pub fn gemini_google_search_tool() -> Value {
    json!({ "googleSearch": {} })
}

/// Official OpenAI Responses API (`/v1/responses`) built-in web search tool.
pub fn openai_responses_web_search_tool() -> Value {
    json!({ "type": "web_search" })
}

/// Filters client-side web tools for a chat turn:
/// - Providers with native web search omit the local scraping `search_web` tool
///   while retaining `fetch_webpage` for direct user-pasted URLs.
/// - Other providers (DeepSeek, Groq, Ollama, Custom) keep both local web tools.
pub fn filter_chat_web_tools(
    provider: AiProviderId,
    enable_web_search: bool,
    web_tools: Vec<Value>,
) -> Vec<Value> {
    if !enable_web_search {
        return Vec::new();
    }
    if supports_native_web_search(provider) {
        return web_tools
            .into_iter()
            .filter(|t| t.get("name").and_then(Value::as_str) != Some("search_web"))
            .collect();
    }
    web_tools
}

/// Returns true when an OpenAI-compatible `delta.tool_calls` chunk represents a
/// provider-executed server tool (such as `openrouter:web_search`) rather than a client function.
pub fn is_server_side_openai_tool(item: &Value) -> bool {
    if let Some(kind) = item.get("type").and_then(Value::as_str) {
        if !kind.is_empty() && kind != "function" {
            return true;
        }
    }
    if let Some(name) = item.pointer("/function/name").and_then(Value::as_str) {
        if name.starts_with("openrouter:") {
            return true;
        }
    }
    false
}

/// Detects HTTP 400 errors from older Gemini models that disallow combining
/// `googleSearch` with custom `functionDeclarations` in the same request.
pub fn gemini_multi_tool_rejected(status: StatusCode, body: &str) -> bool {
    if status != StatusCode::BAD_REQUEST {
        return false;
    }
    let lower = body.to_ascii_lowercase();
    lower.contains("tool use with function calling")
        || lower.contains("multiple tools")
        || ((lower.contains("google_search") || lower.contains("googlesearch"))
            && (lower.contains("function")
                || lower.contains("unsupported")
                || lower.contains("cannot be used")))
}

fn sanitize_label(title: Option<&str>, url: &str) -> String {
    let cleaned: String = title
        .unwrap_or("")
        .chars()
        .map(|c| match c {
            '[' | ']' | '(' | ')' | '\r' | '\n' | '\t' => ' ',
            _ => c,
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if !cleaned.is_empty() {
        return cleaned.chars().take(48).collect();
    }
    url.strip_prefix("https://")
        .and_then(|rest| rest.split('/').next())
        .map(|host| host.strip_prefix("www.").unwrap_or(host))
        .filter(|h| !h.is_empty())
        .unwrap_or("source")
        .to_string()
}

fn encode_markdown_url(url: &str) -> String {
    url.replace('(', "%28").replace(')', "%29")
}

/// Collects unique HTTPS grounding citations emitted by native provider web search
/// and formats a concise markdown Sources footer when the prose did not already link them.
#[derive(Default)]
pub struct SourceCollector {
    seen: HashSet<String>,
    items: Vec<(String, String)>,
}

impl SourceCollector {
    pub fn push(&mut self, title: Option<&str>, raw_url: &str) {
        if self.items.len() >= MAX_GROUNDED_SOURCES {
            return;
        }
        let url = raw_url.trim();
        if !url.starts_with("https://") || url.chars().any(char::is_whitespace) {
            return;
        }
        if !self.seen.insert(url.to_string()) {
            return;
        }
        let label = sanitize_label(title, url);
        self.items.push((label, encode_markdown_url(url)));
    }

    pub fn collect_openrouter_annotations(&mut self, v: &Value) {
        for ptr in ["/choices/0/delta/annotations", "/choices/0/message/annotations"] {
            let Some(arr) = v.pointer(ptr).and_then(Value::as_array) else { continue };
            for ann in arr {
                let target = ann.get("url_citation").unwrap_or(ann);
                if let Some(url) = target.get("url").and_then(Value::as_str) {
                    self.push(target.get("title").and_then(Value::as_str), url);
                }
            }
        }
    }

    pub fn collect_gemini_grounding(&mut self, v: &Value) {
        let Some(chunks) = v
            .pointer("/candidates/0/groundingMetadata/groundingChunks")
            .and_then(Value::as_array)
        else {
            return;
        };
        for chunk in chunks {
            let Some(web) = chunk.get("web") else { continue };
            if let Some(url) = web.get("uri").and_then(Value::as_str) {
                self.push(web.get("title").and_then(Value::as_str), url);
            }
        }
    }

    pub fn format_footer_if_unlinked(&self, full_text: &str) -> Option<String> {
        if self.items.is_empty() {
            return None;
        }
        let trimmed = full_text.trim();
        if trimmed.is_empty() || trimmed.ends_with("-->") || full_text.contains("](http") {
            return None;
        }
        let fence_count = full_text
            .lines()
            .filter(|line| line.trim_start().starts_with("```"))
            .count();
        if fence_count % 2 == 1 || full_text.to_ascii_lowercase().contains("sources:") {
            return None;
        }
        let links: Vec<String> = self
            .items
            .iter()
            .map(|(label, url)| format!("[{label}]({url})"))
            .collect();
        Some(format!("\n\nSources: {}", links.join(" · ")))
    }
}
