use std::sync::atomic::{AtomicU64, Ordering};
use serde::Deserialize;
use tauri::window::Color;
use tauri::{AppHandle, Emitter, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use crate::domain::market::ApiError;
use crate::handlers::popout_dock_tracker::{execute_dock, finish_drag_tracking, is_linux_wayland, start_drag_tracking};

static POPOUT_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PopoutWindowInput {
    pub symbol: String,
    pub timeframe: String,
    #[serde(default)]
    pub sync_symbol: bool,
    #[serde(default)]
    pub sync_crosshair: Option<bool>,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
}

fn sanitize_token(raw: &str, fallback: &str, max_len: usize) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | '#' | '+'))
        .take(max_len)
        .collect();
    if clean.is_empty() { fallback.to_string() } else { clean }
}

/// Computes a safe spawn position from drop coordinates; returns `None` (center) on Wayland or `(0, 0)`
/// and clamps primary-monitor top-bezel drops so the frameless titlebar never spawns offscreen.
pub fn resolve_popout_position(x: Option<f64>, y: Option<f64>, width: f64, is_wayland: bool) -> Option<(f64, f64)> {
    if is_wayland { return None; }
    let (cx, cy) = (x?, y?);
    if !cx.is_finite() || !cy.is_finite() || (cx == 0.0 && cy == 0.0) { return None; }
    let left = (cx - width * 0.5).round();
    let top = if (0.0..28.0).contains(&cy) { 0.0 } else { (cy - 24.0).round() };
    Some((left, top))
}

/// Builds the initialization script injected before page load so pop-outs always boot
/// from `WebviewUrl::App("index.html")` identically to `main` (immune to query path-encoding).
pub fn build_popout_init_script(label: &str, input: &PopoutWindowInput) -> (String, String, String) {
    let sym = sanitize_token(&input.symbol, "XAUUSD", 24);
    let tf = sanitize_token(&input.timeframe, "15m", 8);
    let payload = serde_json::json!({
        "winId": label,
        "symbol": sym,
        "timeframe": tf,
        "syncSymbol": input.sync_symbol,
        "syncCrosshair": input.sync_crosshair.unwrap_or(true),
    });
    let script = format!("window.__TAVI_POPOUT__ = {payload};");
    (script, sym, tf)
}

/// IMPORTANT: Must be `async fn` so Tauri runs it off the main UI thread — calling
/// `WebviewWindowBuilder::build()` synchronously on Windows deadlocks WebView2 initialization.
#[tauri::command]
pub async fn open_chart_popout_window(app: AppHandle, input: PopoutWindowInput) -> Result<String, ApiError> {
    let seq = POPOUT_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("chart-popout-{seq}");
    let (init_script, sym, tf) = build_popout_init_script(&label, &input);

    let width = input.width.filter(|v| v.is_finite()).unwrap_or(980.0).clamp(520.0, 1920.0);
    let height = input.height.filter(|v| v.is_finite()).unwrap_or(640.0).clamp(360.0, 1280.0);

    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(format!("Tavi · {sym} {tf}"))
        .inner_size(width, height)
        .min_inner_size(460.0, 320.0)
        .resizable(true)
        .decorations(false)
        .shadow(true)
        .disable_drag_drop_handler()
        .background_color(Color(24, 24, 24, 255))
        .initialization_script(&init_script);

    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone()).map_err(|e| ApiError::new("WINDOW_ICON_ERR", e.to_string()))?;
    }

    if let Some((left, top)) = resolve_popout_position(input.x, input.y, width, is_linux_wayland()) {
        builder = builder.position(left, top);
    } else {
        builder = builder.center();
    }

    let win = builder
        .build()
        .map_err(|e| ApiError::new("POPOUT_WINDOW_ERR", format!("Failed to open chart window: {e}")))?;
    let _ = win.show();
    let _ = win.set_focus();
    Ok(label)
}

#[tauri::command]
pub async fn set_popout_always_on_top(window: WebviewWindow, pinned: bool) -> Result<bool, ApiError> {
    window
        .set_always_on_top(pinned)
        .map_err(|e| ApiError::new("PIN_WINDOW_ERR", format!("Failed to set always-on-top: {e}")))?;
    Ok(pinned)
}

/// Atomically re-docks a pop-out chart into `main` (smart split snap or tab) and closes the pop-out window.
#[tauri::command]
pub async fn dock_popout_window(
    app: AppHandle, window: WebviewWindow, symbol: String, timeframe: String, zone: Option<String>,
) -> Result<(), ApiError> {
    let sym = sanitize_token(&symbol, "XAUUSD", 24);
    let tf = sanitize_token(&timeframe, "15m", 8);
    let target = match zone.as_deref() { Some("tab") => "tab", Some("chart") => "chart", _ => "auto" };
    execute_dock(&app, &window, &sym, &tf, target);
    Ok(())
}

/// Relays cross-window sync events (`crosshair`, `drawings`, `theme`, `symbol`, `popout-symbol`) via
/// native Rust IPC so sync works identically on Windows WebView2, macOS WKWebView, and Linux WebKitGTK.
#[tauri::command]
pub fn relay_window_sync(app: AppHandle, payload: serde_json::Value) -> Result<(), ApiError> {
    let _ = app.emit("tavi://window-sync", payload);
    Ok(())
}

#[tauri::command]
pub async fn begin_popout_drag(app: AppHandle, window: WebviewWindow, symbol: String, timeframe: String) -> Result<(), ApiError> {
    start_drag_tracking(app, window.clone(), sanitize_token(&symbol, "XAUUSD", 24), sanitize_token(&timeframe, "15m", 8));
    window
        .start_dragging()
        .map_err(|e| ApiError::new("DRAG_WINDOW_ERR", format!("Failed to start window drag: {e}")))?;
    Ok(())
}

#[tauri::command]
pub async fn end_popout_drag(app: AppHandle, window: WebviewWindow) -> Result<(), ApiError> {
    finish_drag_tracking(&app, &window);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_sanitized_popout_init_script_and_clamps_spawn_positions() {
        let (script, sym, tf) = build_popout_init_script(
            "chart-popout-1",
            &PopoutWindowInput {
                symbol: "BTC/USD#1 &<script>".into(), timeframe: "4H".into(),
                sync_symbol: false, sync_crosshair: Some(true), x: None, y: None, width: None, height: None,
            },
        );
        assert_eq!(sym, "BTC/USD#1script");
        assert_eq!(tf, "4H");
        assert!(script.starts_with("window.__TAVI_POPOUT__ = ") && script.contains("\"symbol\":\"BTC/USD#1script\""));

        assert_eq!(resolve_popout_position(Some(0.0), Some(0.0), 980.0, false), None);
        assert_eq!(resolve_popout_position(Some(500.0), Some(300.0), 980.0, true), None);
        assert_eq!(resolve_popout_position(Some(600.0), Some(10.0), 980.0, false), Some((110.0, 0.0)));
        assert_eq!(resolve_popout_position(Some(600.0), Some(-400.0), 980.0, false), Some((110.0, -424.0)));
    }
}
