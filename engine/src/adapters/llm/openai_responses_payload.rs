use serde_json::{json, Value};
use crate::adapters::llm::native_search::openai_responses_web_search_tool;
use crate::domain::chat::{AiChatConfig, LlmMessage};

fn build_responses_tools(mcp_tools: Option<&Value>, use_native_web_search: bool) -> Vec<Value> {
    let mut defs: Vec<Value> = mcp_tools
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|t| {
                    json!({
                        "type": "function",
                        "name": t.get("name").cloned().unwrap_or(Value::Null),
                        "description": t.get("description").cloned().unwrap_or(Value::Null),
                        "parameters": t.get("inputSchema").cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    if use_native_web_search {
        defs.push(openai_responses_web_search_tool());
    }
    defs
}

fn flush_tool_images(out: &mut Vec<Value>, images: &mut Vec<String>) {
    let mut parts = vec![json!({
        "type": "input_text",
        "text": "Chart PNG snapshot returned by capture_chart_snapshot tool:"
    })];
    for img in images.drain(..) {
        parts.push(json!({
            "type": "input_image",
            "image_url": format!("data:image/png;base64,{img}")
        }));
    }
    out.push(json!({ "role": "user", "content": parts }));
}

fn build_responses_input(messages: &[LlmMessage]) -> Vec<Value> {
    let mut out = Vec::new();
    let mut pending_images: Vec<String> = Vec::new();

    for msg in messages {
        if !matches!(msg, LlmMessage::ToolResult { .. }) && !pending_images.is_empty() {
            flush_tool_images(&mut out, &mut pending_images);
        }
        match msg {
            LlmMessage::User { text, image_base64 } => {
                if let Some(img) = image_base64.as_deref() {
                    out.push(json!({
                        "role": "user",
                        "content": [
                            { "type": "input_text", "text": text },
                            { "type": "input_image", "image_url": format!("data:image/png;base64,{img}") }
                        ]
                    }));
                } else {
                    out.push(json!({ "role": "user", "content": text }));
                }
            }
            LlmMessage::Assistant { text, tool_calls } => {
                if !text.is_empty() {
                    out.push(json!({ "role": "assistant", "content": text }));
                }
                for tc in tool_calls {
                    out.push(json!({
                        "type": "function_call",
                        "call_id": tc.id,
                        "name": tc.name,
                        "arguments": serde_json::to_string(&tc.arguments).unwrap_or_else(|_| "{}".into()),
                    }));
                }
            }
            LlmMessage::ToolResult { call_id, text, image_base64, .. } => {
                out.push(json!({
                    "type": "function_call_output",
                    "call_id": call_id,
                    "output": text,
                }));
                if let Some(img) = image_base64 {
                    pending_images.push(img.clone());
                }
            }
        }
    }
    if !pending_images.is_empty() {
        flush_tool_images(&mut out, &mut pending_images);
    }
    out
}

pub(crate) fn build_openai_responses_body(
    cfg: &AiChatConfig,
    system_prompt: &str,
    messages: &[LlmMessage],
    mcp_tools: Option<&Value>,
    use_native_web_search: bool,
) -> Value {
    let model_lower = cfg.model.to_ascii_lowercase();
    let is_o_series = model_lower.starts_with("o1") || model_lower.starts_with("o3") || model_lower.starts_with("o4");
    let effort = cfg.reasoning_effort.as_api_str();
    let max_tok = cfg.reasoning_effort.effective_max_tokens(cfg.max_tokens);

    let mut body = json!({
        "model": cfg.model,
        "instructions": system_prompt,
        "input": build_responses_input(messages),
        "stream": true,
        "store": false,
    });
    if let Some(tok) = max_tok {
        body["max_output_tokens"] = json!(tok);
    }
    if !is_o_series && !model_lower.contains("reasoner") && effort.is_none() {
        body["temperature"] = json!(cfg.temperature);
    }
    if let Some(level) = effort {
        body["reasoning"] = json!({ "effort": level, "summary": "auto" });
    }
    let defs = build_responses_tools(mcp_tools, use_native_web_search);
    if !defs.is_empty() {
        body["tools"] = Value::Array(defs);
        body["tool_choice"] = json!("auto");
    }
    body
}
