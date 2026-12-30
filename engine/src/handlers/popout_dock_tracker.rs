use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
#[cfg(not(target_os = "windows"))]
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[derive(Debug, Clone)]
struct ActivePopoutDrag {
    symbol: String,
    timeframe: String,
    start_x: i32,
    start_y: i32,
    moved_enough: bool,
    last_zone: Option<&'static str>,
    #[cfg(not(target_os = "windows"))]
    last_moved_at: Instant,
}

static DRAG_STATE: OnceLock<Mutex<HashMap<String, ActivePopoutDrag>>> = OnceLock::new();

fn registry() -> &'static Mutex<HashMap<String, ActivePopoutDrag>> {
    DRAG_STATE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(target_os = "linux")]
pub fn is_linux_wayland() -> bool {
    let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty());
    let forced_x11 = std::env::var("GDK_BACKEND").ok().is_some_and(|v| v.eq_ignore_ascii_case("x11"));
    wayland && !forced_x11
}

#[cfg(not(target_os = "linux"))]
pub fn is_linux_wayland() -> bool { false }

/// Classifies a desktop screen coordinate against the `main` window's top header/tab dock strip.
/// Leaves the chart body below 100% free for floating pop-out windows on tight/single-monitor screens.
pub fn classify_dock_zone(
    cx: i32, cy: i32, main_x: i32, main_y: i32, main_w: i32, main_h: i32, tab_strip_height: i32,
) -> Option<&'static str> {
    if main_w <= 0 || main_h <= 0 || tab_strip_height <= 0 { return None; }
    let strip_h = tab_strip_height.min(main_h);
    if cx < main_x || cx > main_x + main_w || cy < main_y || cy > main_y + strip_h { return None; }
    Some("auto")
}

fn emit_hover(app: &AppHandle, popout_label: &str, symbol: &str, timeframe: &str, zone: Option<&str>) {
    let payload = serde_json::json!({ "winId": popout_label, "symbol": symbol, "timeframe": timeframe, "zone": zone });
    let _ = app.emit_to("main", "tavi://popout-drag-hover", payload.clone());
    let _ = app.emit_to(popout_label, "tavi://popout-drag-hover", payload);
}

pub fn execute_dock(app: &AppHandle, window: &WebviewWindow, symbol: &str, timeframe: &str, zone: &str) {
    let label = window.label().to_string();
    clear_drag_state(app, &label);
    let _ = app.emit_to("main", "tavi://popout-dock", serde_json::json!({ "winId": label, "symbol": symbol, "timeframe": timeframe, "zone": zone }));
    if let Some(main) = app.get_webview_window("main") { let _ = main.unminimize(); let _ = main.show(); let _ = main.set_focus(); }
    let _ = window.close();
}

pub fn clear_drag_state(app: &AppHandle, label: &str) {
    if let Some(prev) = registry().lock().ok().and_then(|mut m| m.remove(label)) {
        if prev.last_zone.is_some() { emit_hover(app, label, &prev.symbol, &prev.timeframe, None); }
    }
}

fn main_window_dock_zone(app: &AppHandle, cx: i32, cy: i32) -> Option<&'static str> {
    let main = app.get_webview_window("main")?;
    if !main.is_visible().unwrap_or(false) || main.is_minimized().unwrap_or(false) { return None; }
    let pos = main.outer_position().ok()?;
    let size = main.outer_size().ok()?;
    let scale = main.scale_factor().unwrap_or(1.0);
    classify_dock_zone(cx, cy, pos.x, pos.y, size.width as i32, size.height as i32, (72.0 * scale).round() as i32)
}

#[cfg(target_os = "windows")]
mod win_input {
    #[repr(C)]
    struct Point { x: i32, y: i32 }
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(vkey: i32) -> i16;
        fn GetCursorPos(lp_point: *mut Point) -> i32;
        fn GetSystemMetrics(index: i32) -> i32;
    }
    pub fn cursor_pos() -> Option<(i32, i32)> {
        let mut pt = Point { x: 0, y: 0 };
        // SAFETY: Valid mutable pointer to stack-allocated Win32 POINT struct.
        if unsafe { GetCursorPos(&mut pt as *mut Point) } != 0 { Some((pt.x, pt.y)) } else { None }
    }
    pub fn is_primary_button_down() -> bool {
        // SAFETY: Pure read-only Win32 queries (SM_SWAPBUTTON=23, VK_LBUTTON=0x01, VK_RBUTTON=0x02).
        unsafe {
            let vkey = if GetSystemMetrics(23) != 0 { 0x02 } else { 0x01 };
            (GetAsyncKeyState(vkey) as u16 & 0x8000) != 0
        }
    }
}

#[cfg(target_os = "macos")]
mod mac_input {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceButtonState(state_id: i32, button: u32) -> bool;
    }
    pub fn is_left_button_down() -> bool {
        // SAFETY: Pure read-only CoreGraphics query (kCGEventSourceStateCombinedSessionState=0, kCGMouseButtonLeft=0).
        unsafe { CGEventSourceButtonState(0, 0) }
    }
}

pub fn start_drag_tracking(app: AppHandle, window: WebviewWindow, symbol: String, timeframe: String) {
    if is_linux_wayland() {
        let _ = (&app, &window, &symbol, &timeframe);
        return;
    }
    let label = window.label().to_string();
    #[cfg(target_os = "windows")]
    let (start_x, start_y) = win_input::cursor_pos().unwrap_or((0, 0));
    #[cfg(not(target_os = "windows"))]
    let (start_x, start_y) = window.outer_position().map(|p| (p.x, p.y)).unwrap_or((0, 0));

    if let Ok(mut map) = registry().lock() {
        map.insert(label.clone(), ActivePopoutDrag {
            symbol: symbol.clone(), timeframe: timeframe.clone(), start_x, start_y, moved_enough: false, last_zone: None,
            #[cfg(not(target_os = "windows"))]
            last_moved_at: Instant::now(),
        });
    }

    #[cfg(target_os = "windows")]
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(35));
        interval.tick().await; // skip immediate 0ms tick
        for _ in 0..3600 {
            interval.tick().await;
            let Some((cx, cy)) = win_input::cursor_pos() else { break; };
            let still_down = win_input::is_primary_button_down();
            let zone = main_window_dock_zone(&app, cx, cy);

            let (active, emit_change, dock_payload) = {
                let Ok(mut map) = registry().lock() else { break; };
                let Some(entry) = map.get_mut(&label) else { break; };
                if (cx - entry.start_x).abs() + (cy - entry.start_y).abs() >= 18 { entry.moved_enough = true; }
                let effective_zone = if entry.moved_enough { zone } else { None };
                let changed = effective_zone != entry.last_zone;
                entry.last_zone = effective_zone;
                if !still_down {
                    let done = map.remove(&label);
                    let dock = done.and_then(|d| if d.moved_enough { d.last_zone.map(|z| (d.symbol, d.timeframe, z)) } else { None });
                    (false, changed || effective_zone.is_some(), dock)
                } else {
                    (true, changed, None)
                }
            };
            if emit_change {
                let z = if active { registry().lock().ok().and_then(|m| m.get(&label).and_then(|e| e.last_zone)) } else { None };
                emit_hover(&app, &label, &symbol, &timeframe, z);
            }
            if !active {
                if let Some((sym, tf, z)) = dock_payload {
                    // Let Win32 finish unwinding WM_EXITSIZEMOVE before closing the pop-out HWND.
                    tokio::time::sleep(Duration::from_millis(25)).await;
                    execute_dock(&app, &window, &sym, &tf, z);
                }
                break;
            }
        }
    });

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(35));
        interval.tick().await; // skip immediate 0ms tick
        let mut saw_button_down = false;
        let started = Instant::now();
        for _ in 0..3600 {
            interval.tick().await;
            let snap = registry().lock().ok().and_then(|m| m.get(&label).map(|e| (e.moved_enough, e.last_moved_at)));
            let Some((moved, last_moved)) = snap else { break; };
            #[cfg(target_os = "macos")]
            let btn_down = mac_input::is_left_button_down();
            #[cfg(target_os = "linux")]
            let btn_down = false;
            if btn_down { saw_button_down = true; continue; }
            // Normal click-drag: button was held and released. Three-Finger Drag / Linux X11 WM grab: finalize after settle.
            let settled = if saw_button_down { true }
                else if moved { last_moved.elapsed() >= Duration::from_millis(320) }
                else { started.elapsed() >= Duration::from_millis(900) };
            if settled {
                tokio::time::sleep(Duration::from_millis(25)).await;
                finish_drag_tracking(&app, &window);
                break;
            }
        }
    });
}

/// Cross-platform window-move hook for macOS and Linux X11 (`WindowEvent::Moved`).
pub fn on_popout_moved(window: &tauri::Window, pos: tauri::PhysicalPosition<i32>) {
    let label = window.label();
    if !label.starts_with("chart-popout-") || is_linux_wayland() { return; }
    #[cfg(target_os = "windows")]
    { let _ = pos; return; }
    #[cfg(not(target_os = "windows"))]
    {
        let app = window.app_handle();
        let size_w = window.outer_size().map(|s| s.width as i32).unwrap_or(800);
        let scale = window.scale_factor().unwrap_or(1.0);
        let zone = main_window_dock_zone(app, pos.x + size_w / 2, pos.y + (19.0 * scale).round() as i32);

        let update = {
            let Ok(mut map) = registry().lock() else { return; };
            let Some(entry) = map.get_mut(label) else { return; };
            entry.last_moved_at = Instant::now();
            if (pos.x - entry.start_x).abs() + (pos.y - entry.start_y).abs() >= 18 { entry.moved_enough = true; }
            let effective = if entry.moved_enough { zone } else { None };
            if effective != entry.last_zone {
                entry.last_zone = effective;
                Some((entry.symbol.clone(), entry.timeframe.clone(), effective))
            } else { None }
        };
        if let Some((sym, tf, z)) = update { emit_hover(app, label, &sym, &tf, z); }
    }
}

pub fn finish_drag_tracking(app: &AppHandle, window: &WebviewWindow) {
    let label = window.label().to_string();
    let entry = registry().lock().ok().and_then(|mut m| m.remove(&label));
    if let Some(d) = entry {
        if d.last_zone.is_some() { emit_hover(app, &label, &d.symbol, &d.timeframe, None); }
        if let Some(zone) = d.last_zone.filter(|_| d.moved_enough) { execute_dock(app, window, &d.symbol, &d.timeframe, zone); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_top_dock_strip_only_and_leaves_chart_body_free_floating() {
        assert_eq!(classify_dock_zone(400, 140, 100, 100, 1400, 900, 72), Some("auto"));
        assert_eq!(classify_dock_zone(400, 172, 100, 100, 1400, 900, 72), Some("auto"));
        assert_eq!(classify_dock_zone(400, 173, 100, 100, 1400, 900, 72), None);
        assert_eq!(classify_dock_zone(400, 320, 100, 100, 1400, 900, 72), None);
        assert_eq!(classify_dock_zone(50, 140, 100, 100, 1400, 900, 72), None);
        assert_eq!(classify_dock_zone(1600, 140, 100, 100, 1400, 900, 72), None);
    }
}
