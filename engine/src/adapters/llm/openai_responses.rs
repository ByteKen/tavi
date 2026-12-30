use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::AtomicBool;
use serde_json::{json, Value};
use crate::adapters::llm::http::{
    build_http_client, consume_sse_data, format_provider_http_error, read_capped_error_body, LlmStreamChunk,
};
use crate::adapters::llm::native_search::SourceCollector;
pub(crate) use crate::adapters::llm::openai_responses_payload::build_openai_responses_body;
use crate::domain::chat::{AiChatConfig, LlmMessage, LlmToolCall, LlmTurnOutput};
use crate::domain::market::ApiError;

#[derive(Default)]
struct PartialResponsesCall {
    call_id: String,
    name: String,
    args_buf: String,
}

#[derive(Default)]
pub(crate) struct ResponsesStreamState {
    pub(crate) full_text: String,
    partials: BTreeMap<u64, PartialResponsesCall>,
    item_to_idx: HashMap<String, u64>,
    notified_searches: HashSet<String>,
    pub(crate) sources: SourceCollector,
    pub(crate) finish_reason: Option<String>,
    pub(crate) completed_seen: bool,
}

impl ResponsesStreamState {
    fn resolve_idx(&self, v: &Value, item: Option<&Value>) -> Option<u64> {
        v.get("output_index").and_then(Value::as_u64).or_else(|| {
            v.get("item_id")
                .or_else(|| item.and_then(|i| i.get("id")))
                .and_then(Value::as_str)
                .and_then(|id| self.item_to_idx.get(id).copied())
        })
    }

    fn upsert_fn_item(&mut self, idx: u64, item: &Value) {
        if let Some(id) = item.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            self.item_to_idx.insert(id.to_string(), idx);
        }
        let entry = self.partials.entry(idx).or_default();
        if let Some(cid) = item.get("call_id").or_else(|| item.get("id")).and_then(Value::as_str).filter(|s| !s.is_empty()) {
            entry.call_id = cid.to_string();
        }
        if let Some(name) = item.get("name").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            entry.name = name.to_string();
        }
        if let Some(args) = item.get("arguments").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            entry.args_buf = args.to_string();
        }
    }

    pub(crate) fn apply_event<F: FnMut(LlmStreamChunk<'_>)>(&mut self, v: &Value, on_delta: &mut F) -> Result<(), ApiError> {
        let kind = v.get("type").or_else(|| v.get("object")).and_then(Value::as_str).unwrap_or("");
        match kind {
            "response.output_text.delta" => {
                if let Some(txt) = v.get("delta").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    self.full_text.push_str(txt);
                    on_delta(LlmStreamChunk::Text(txt));
                }
            }
            "response.reasoning_summary_text.delta" | "response.reasoning_text.delta" => {
                if let Some(think) = v.get("delta").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    on_delta(LlmStreamChunk::Thinking(think));
                }
            }
            "response.web_search_call.in_progress" | "response.web_search_call.searching" => {
                let key = v.get("item_id").and_then(Value::as_str).unwrap_or("ws").to_string();
                if self.notified_searches.insert(key) {
                    on_delta(LlmStreamChunk::Thinking("Searching the web...\n"));
                }
            }
            "response.output_item.added" | "response.output_item.done" => {
                let Some(item) = v.get("item") else { return Ok(()); };
                match item.get("type").and_then(Value::as_str) {
                    Some("function_call") => {
                        let idx = self.resolve_idx(v, Some(item)).unwrap_or(self.partials.len() as u64);
                        self.upsert_fn_item(idx, item);
                    }
                    Some("web_search_call") => {
                        let key = item.get("id").and_then(Value::as_str).unwrap_or("ws").to_string();
                        if self.notified_searches.insert(key) {
                            on_delta(LlmStreamChunk::Thinking("Searching the web...\n"));
                        }
                    }
                    _ => {}
                }
            }
            "response.function_call_arguments.delta" => {
                if let (Some(idx), Some(delta)) = (self.resolve_idx(v, None), v.get("delta").and_then(Value::as_str)) {
                    self.partials.entry(idx).or_default().args_buf.push_str(delta);
                }
            }
            "response.function_call_arguments.done" => {
                if let (Some(idx), Some(args)) = (self.resolve_idx(v, None), v.get("arguments").and_then(Value::as_str).filter(|s| !s.is_empty())) {
                    self.partials.entry(idx).or_default().args_buf = args.to_string();
                }
            }
            "response.output_text.annotation.added" => {
                if let Some(ann) = v.get("annotation") {
                    if ann.get("type").and_then(Value::as_str) == Some("url_citation") {
                        if let Some(url) = ann.get("url").and_then(Value::as_str) {
                            self.sources.push(ann.get("title").and_then(Value::as_str), url);
                        }
                    }
                }
            }
            "response.completed" => {
                self.completed_seen = true;
                self.finish_reason = match v.pointer("/response/status").and_then(Value::as_str) {
                    Some("incomplete") => v
                        .pointer("/response/incomplete_details/reason")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .or_else(|| Some("max_output_tokens".into())),
                    Some("completed") | None => Some("stop".into()),
                    Some(other) => Some(other.to_string()),
                };
                if self.partials.is_empty() {
                    if let Some(outputs) = v.pointer("/response/output").and_then(Value::as_array) {
                        for (i, item) in outputs.iter().enumerate() {
                            if item.get("type").and_then(Value::as_str) == Some("function_call") {
                                self.upsert_fn_item(i as u64, item);
                            }
                        }
                    }
                }
            }
            "response.incomplete" => {
                self.completed_seen = true;
                self.finish_reason = v
                    .pointer("/response/incomplete_details/reason")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or_else(|| Some("max_output_tokens".into()));
            }
            "response.failed" => {
                let msg = v.pointer("/response/error/message").and_then(Value::as_str).unwrap_or("OpenAI response failed");
                return Err(ApiError::new("AI_STREAM_ERROR", msg.to_string()));
            }
            "error" => {
                let msg = v.pointer("/error/message").or_else(|| v.get("message")).and_then(Value::as_str).unwrap_or("OpenAI stream error");
                return Err(ApiError::new("AI_STREAM_ERROR", msg.to_string()));
            }
            _ => {}
        }
        Ok(())
    }

    pub(crate) fn into_tool_calls(self) -> (String, Vec<LlmToolCall>, Option<String>, SourceCollector) {
        let calls = self
            .partials
            .into_iter()
            .filter(|(_, p)| !p.name.is_empty())
            .map(|(idx, p)| LlmToolCall {
                id: if p.call_id.is_empty() { format!("call_{idx}") } else { p.call_id },
                name: p.name,
                arguments: serde_json::from_str::<Value>(&p.args_buf).unwrap_or_else(|_| json!({})),
            })
            .collect();
        (self.full_text, calls, self.finish_reason, self.sources)
    }
}

pub async fn stream_openai_responses_turn<F>(
    cfg: &AiChatConfig, base_url: &str, api_key: &str, system_prompt: &str,
    messages: &[LlmMessage], mcp_tools: Option<&Value>, use_native_web_search: bool,
    cancelled: &AtomicBool, mut on_delta: F,
) -> Result<LlmTurnOutput, ApiError>
where
    F: FnMut(LlmStreamChunk<'_>),
{
    let client = build_http_client()?;
    let url = format!("{}/responses", base_url.trim_end_matches('/'));
    let body = build_openai_responses_body(cfg, system_prompt, messages, mcp_tools, use_native_web_search);
    let mut req = client.post(&url).header("Content-Type", "application/json");
    if !api_key.is_empty() { req = req.bearer_auth(api_key); }
    let resp = req.json(&body).send().await
        .map_err(|e| ApiError::new("AI_NETWORK", format!("Could not reach {}: {e}", cfg.provider.as_str())))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = read_capped_error_body(resp).await;
        return Err(format_provider_http_error(cfg.provider.as_str(), status, &text));
    }

    let mut state = ResponsesStreamState::default();
    let done_seen = consume_sse_data(resp, cancelled, |data| {
        let Ok(v) = serde_json::from_str::<Value>(data) else { return Ok(()); };
        state.apply_event(&v, &mut on_delta)
    })
    .await?;

    if !done_seen && !state.completed_seen && state.finish_reason.is_none() {
        if state.full_text.is_empty() && state.partials.is_empty() {
            return Err(ApiError::new("AI_STREAM_READ", "Stream closed before receiving a response (proxy or tunnel timeout)."));
        }
        if !state.partials.is_empty() {
            return Err(ApiError::new("AI_STREAM_READ", "Stream dropped mid-tool-call (proxy or tunnel timeout)."));
        }
        state.finish_reason = Some("stream_eof".into());
    }

    let (mut full_text, tool_calls, finish_reason, sources) = state.into_tool_calls();
    if tool_calls.is_empty() {
        if let Some(footer) = sources.format_footer_if_unlinked(&full_text) {
            full_text.push_str(&footer);
            on_delta(LlmStreamChunk::Text(&footer));
        }
    }
    Ok(LlmTurnOutput { text: full_text, tool_calls, finish_reason })
}
