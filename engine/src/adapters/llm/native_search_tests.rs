use reqwest::StatusCode;
use serde_json::{json, Value};
use crate::adapters::llm::anthropic::build_anthropic_request_body;
use crate::adapters::llm::gemini::build_gemini_request_body;
use crate::adapters::llm::http::LlmStreamChunk;
use crate::adapters::llm::native_search::{
    filter_chat_web_tools, gemini_multi_tool_rejected, is_server_side_openai_tool,
    supports_native_web_search, SourceCollector,
};
use crate::adapters::llm::openai::build_openai_request_body;
use crate::adapters::llm::openai_responses::{build_openai_responses_body, ResponsesStreamState};
use crate::adapters::llm::web_research::web_tool_definitions;
use crate::domain::chat::{AiChatConfig, AiProviderId, LlmMessage, LlmToolCall, ReasoningEffort};

fn sample_mcp_tools() -> Value {
    json!([{
        "name": "get_market_context",
        "description": "Read-only market context",
        "inputSchema": { "type": "object", "properties": { "symbol": { "type": "string" } } }
    }])
}

fn cfg_for(provider: AiProviderId, model: &str) -> AiChatConfig {
    AiChatConfig {
        provider,
        model: model.into(),
        reasoning_effort: ReasoningEffort::Auto,
        ..AiChatConfig::default()
    }
}

#[test]
fn native_web_search_support_and_local_tool_filtering() {
    for p in [AiProviderId::Openai, AiProviderId::Anthropic, AiProviderId::Gemini, AiProviderId::Openrouter] {
        assert!(supports_native_web_search(p), "{p:?} should support native search");
        let filtered = filter_chat_web_tools(p, true, web_tool_definitions());
        let names: Vec<_> = filtered.iter().filter_map(|v| v.get("name").and_then(Value::as_str)).collect();
        assert_eq!(names, vec!["fetch_webpage"]);
    }
    for p in [AiProviderId::Deepseek, AiProviderId::Groq, AiProviderId::Ollama, AiProviderId::Custom] {
        assert!(!supports_native_web_search(p), "{p:?} should keep local fallback");
        let kept = filter_chat_web_tools(p, true, web_tool_definitions());
        let names: Vec<_> = kept.iter().filter_map(|v| v.get("name").and_then(Value::as_str)).collect();
        assert_eq!(names, vec!["search_web", "fetch_webpage"]);
    }
    assert!(filter_chat_web_tools(AiProviderId::Openai, false, web_tool_definitions()).is_empty());
}

#[test]
fn openrouter_anthropic_and_gemini_bodies_attach_official_native_search_tools() {
    let tools = sample_mcp_tools();
    let msgs = vec![LlmMessage::User { text: "Latest FOMC gold news".into(), image_base64: None }];

    let or_body = build_openai_request_body(&cfg_for(AiProviderId::Openrouter, "anthropic/claude-sonnet-5.5"), "sys", &msgs, Some(&tools), true);
    let or_tools = or_body["tools"].as_array().expect("openrouter tools");
    assert_eq!(or_tools.len(), 2);
    assert_eq!(or_tools[1]["type"], "openrouter:web_search");

    let or_off = build_openai_request_body(&cfg_for(AiProviderId::Openrouter, "anthropic/claude-sonnet-5.5"), "sys", &msgs, None, false);
    assert!(or_off.get("tools").is_none());

    let ds_body = build_openai_request_body(&cfg_for(AiProviderId::Deepseek, "deepseek-flash"), "sys", &msgs, Some(&tools), true);
    assert_eq!(ds_body["tools"].as_array().unwrap().len(), 1);

    let ant_body = build_anthropic_request_body(&cfg_for(AiProviderId::Anthropic, "claude-sonnet-5-5"), "sys", &msgs, Some(&tools), true);
    let ant_tools = ant_body["tools"].as_array().expect("anthropic tools");
    assert_eq!(ant_tools.len(), 2);
    assert_eq!(ant_tools[1]["type"], "web_search_20250305");
    assert_eq!(ant_tools[1]["name"], "web_search");
    assert_eq!(ant_tools[1]["max_uses"], 5);

    let (gem_body, has_fn) = build_gemini_request_body(&cfg_for(AiProviderId::Gemini, "gemini-4-neon"), "sys", &msgs, Some(&tools), true);
    assert!(has_fn);
    let gem_tools = gem_body["tools"].as_array().expect("gemini tools");
    assert_eq!(gem_tools.len(), 2);
    assert!(gem_tools[0].get("functionDeclarations").is_some());
    assert_eq!(gem_tools[1], json!({ "googleSearch": {} }));

    assert!(gemini_multi_tool_rejected(StatusCode::BAD_REQUEST, "Tool use with function calling is unsupported"));
    assert!(!gemini_multi_tool_rejected(StatusCode::UNAUTHORIZED, "Tool use with function calling is unsupported"));
}

#[test]
fn openai_responses_body_maps_multiturn_input_images_and_web_search() {
    let mut cfg = cfg_for(AiProviderId::Openai, "gpt-6.2-sol");
    cfg.reasoning_effort = ReasoningEffort::Medium;
    let tools = sample_mcp_tools();
    let msgs = vec![
        LlmMessage::User { text: "Check GOLD".into(), image_base64: Some("AAA".into()) },
        LlmMessage::Assistant {
            text: String::new(),
            tool_calls: vec![LlmToolCall { id: "call_1".into(), name: "get_market_context".into(), arguments: json!({ "symbol": "GOLD" }) }],
        },
        LlmMessage::ToolResult {
            call_id: "call_1".into(),
            name: "get_market_context".into(),
            text: "{\"price\":3600}".into(),
            image_base64: Some("BBB".into()),
        },
    ];
    let body = build_openai_responses_body(&cfg, "System prompt", &msgs, Some(&tools), true);
    assert_eq!(body["instructions"], "System prompt");
    assert_eq!(body["store"], false);
    assert_eq!(body["reasoning"], json!({ "effort": "medium", "summary": "auto" }));
    assert!(body.get("temperature").is_none());

    let rt = body["tools"].as_array().expect("responses tools");
    assert_eq!(rt.len(), 2);
    assert_eq!(rt[0]["type"], "function");
    assert_eq!(rt[0]["name"], "get_market_context");
    assert_eq!(rt[1], json!({ "type": "web_search" }));

    let input = body["input"].as_array().expect("responses input");
    assert_eq!(input.len(), 4);
    assert_eq!(input[0]["content"][1]["type"], "input_image");
    assert_eq!(input[1]["type"], "function_call");
    assert_eq!(input[1]["call_id"], "call_1");
    assert_eq!(input[2]["type"], "function_call_output");
    assert_eq!(input[2]["call_id"], "call_1");
    assert_eq!(input[3]["role"], "user");
    assert_eq!(input[3]["content"][1]["image_url"], "data:image/png;base64,BBB");
}

#[test]
fn openai_responses_stream_state_handles_text_search_tools_and_errors() {
    let mut state = ResponsesStreamState::default();
    let mut text_chunks = String::new();
    let mut think_chunks = String::new();
    let mut sink = |c: LlmStreamChunk<'_>| match c {
        LlmStreamChunk::Text(t) => text_chunks.push_str(t),
        LlmStreamChunk::Thinking(t) => think_chunks.push_str(t),
    };

    state.apply_event(&json!({ "type": "response.web_search_call.searching", "item_id": "ws_1" }), &mut sink).unwrap();
    state.apply_event(&json!({ "type": "response.web_search_call.in_progress", "item_id": "ws_1" }), &mut sink).unwrap();
    state.apply_event(&json!({ "type": "response.reasoning_summary_text.delta", "delta": "Checking macro." }), &mut sink).unwrap();
    state.apply_event(&json!({ "type": "response.output_text.delta", "delta": "Gold rallied." }), &mut sink).unwrap();
    state.apply_event(&json!({
        "type": "response.output_text.annotation.added",
        "annotation": { "type": "url_citation", "title": "Reuters", "url": "https://reuters.com/gold" }
    }), &mut sink).unwrap();
    state.apply_event(&json!({
        "type": "response.output_item.added", "output_index": 1,
        "item": { "id": "fc_1", "type": "function_call", "call_id": "call_99", "name": "get_market_context" }
    }), &mut sink).unwrap();
    state.apply_event(&json!({ "type": "response.function_call_arguments.delta", "item_id": "fc_1", "delta": "{\"symbol\":" }), &mut sink).unwrap();
    state.apply_event(&json!({ "type": "response.function_call_arguments.delta", "item_id": "fc_1", "delta": "\"GOLD\"}" }), &mut sink).unwrap();
    state.apply_event(&json!({ "type": "response.completed", "response": { "status": "completed" } }), &mut sink).unwrap();

    assert_eq!(think_chunks, "Searching the web...\nChecking macro.");
    assert_eq!(text_chunks, "Gold rallied.");
    let (full, calls, reason, sources) = state.into_tool_calls();
    assert_eq!(full, "Gold rallied.");
    assert_eq!(reason.as_deref(), Some("stop"));
    assert_eq!(sources.format_footer_if_unlinked(&full).as_deref(), Some("\n\nSources: [Reuters](https://reuters.com/gold)"));
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].id, "call_99");
    assert_eq!(calls[0].name, "get_market_context");
    assert_eq!(calls[0].arguments["symbol"], "GOLD");

    let mut err_state = ResponsesStreamState::default();
    let err = err_state.apply_event(&json!({ "type": "response.failed", "response": { "error": { "message": "Quota hit" } } }), &mut |_| {});
    assert_eq!(err.unwrap_err().message, "Quota hit");
}

#[test]
fn server_tool_detection_and_source_collector_guardrails() {
    assert!(is_server_side_openai_tool(&json!({ "index": 0, "type": "openrouter:web_search" })));
    assert!(is_server_side_openai_tool(&json!({ "index": 0, "function": { "name": "openrouter:web_search" } })));
    assert!(!is_server_side_openai_tool(&json!({ "index": 0, "type": "function", "function": { "name": "get_market_context" } })));

    let mut sc = SourceCollector::default();
    sc.push(Some("Reuters [Gold]"), "https://www.reuters.com/markets/gold(1)");
    sc.push(Some("Duplicate"), "https://www.reuters.com/markets/gold(1)");
    sc.push(Some("Unsafe"), "http://example.com");
    sc.push(Some("XSS"), "javascript:alert(1)");
    sc.collect_gemini_grounding(&json!({
        "candidates": [{ "groundingMetadata": { "groundingChunks": [
            { "web": { "title": "bloomberg.com", "uri": "https://bloomberg.com/news/gold" } }
        ]}}]
    }));

    let footer = sc.format_footer_if_unlinked("Gold moved higher today.").expect("footer");
    assert_eq!(footer, "\n\nSources: [Reuters Gold](https://www.reuters.com/markets/gold%281%29) · [bloomberg.com](https://bloomberg.com/news/gold)");
    assert!(sc.format_footer_if_unlinked("Already linked [Reuters](https://reuters.com).").is_none());
    assert!(sc.format_footer_if_unlinked("Done.\n\n<!--followups:[\"Check 4H\"]-->").is_none());
    assert!(sc.format_footer_if_unlinked("```pine\nplot(close)").is_none());
}
