use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};
use reqwest::Client;
use crate::adapters::ws::codec::base64_encode;

const MAX_LOGO_BYTES: usize = 256 * 1024;
const MIN_LOGO_BYTES: usize = 64;
const DISK_TTL: Duration = Duration::from_secs(30 * 86_400);

static MEM_CACHE: OnceLock<Mutex<HashMap<&'static str, String>>> = OnceLock::new();

/// Maps a requested brand key onto a strict `&'static str` allowlist (eliminating path traversal & SSRF).
pub fn normalize_brand_key(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        // Market Data & Broker Providers
        "mt5" => Some("mt5"),
        "binance" => Some("binance"),
        "coinbase" => Some("coinbase"),
        "okx" => Some("okx"),
        "oanda" => Some("oanda"),
        "alpaca" => Some("alpaca"),
        "twelvedata" => Some("twelvedata"),
        // AI Model & Provider Brands
        "claude" => Some("claude"),
        "gemini" => Some("gemini"),
        "chatgpt" => Some("chatgpt"),
        "deepseek" => Some("deepseek"),
        "llama" => Some("llama"),
        "grok" => Some("grok"),
        "mistral" => Some("mistral"),
        "qwen" => Some("qwen"),
        "openrouter" => Some("openrouter"),
        "groq" => Some("groq"),
        "ollama" => Some("ollama"),
        _ => None,
    }
}

/// Strictly allowlisted official SVG/favicon endpoints for every supported provider and AI brand.
pub fn logo_candidate_urls(key: &'static str) -> &'static [&'static str] {
    match key {
        // Market Data & Broker Providers
        "mt5" => &[
            "https://www.google.com/s2/favicons?domain=metatrader5.com&sz=128",
            "https://www.metatrader5.com/favicon.ico",
            "https://icons.duckduckgo.com/ip3/metatrader5.com.ico",
        ],
        "binance" => &[
            "https://www.google.com/s2/favicons?domain=binance.com&sz=128",
            "https://icons.duckduckgo.com/ip3/binance.com.ico",
        ],
        "coinbase" => &[
            "https://www.google.com/s2/favicons?domain=coinbase.com&sz=128",
            "https://icons.duckduckgo.com/ip3/coinbase.com.ico",
        ],
        "okx" => &[
            "https://www.google.com/s2/favicons?domain=okx.com&sz=128",
            "https://icons.duckduckgo.com/ip3/okx.com.ico",
        ],
        "oanda" => &[
            "https://www.google.com/s2/favicons?domain=oanda.com&sz=128",
            "https://icons.duckduckgo.com/ip3/oanda.com.ico",
        ],
        "alpaca" => &[
            "https://www.google.com/s2/favicons?domain=alpaca.markets&sz=128",
            "https://icons.duckduckgo.com/ip3/alpaca.markets.ico",
        ],
        "twelvedata" => &[
            "https://www.google.com/s2/favicons?domain=twelvedata.com&sz=128",
            "https://icons.duckduckgo.com/ip3/twelvedata.com.ico",
        ],
        // AI Brands (crisp LobeHub SVGs primary, Google favicon fallback)
        "claude" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/claude-color.svg",
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/claude.svg",
            "https://www.google.com/s2/favicons?domain=claude.ai&sz=128",
        ],
        "gemini" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/gemini-color.svg",
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/gemini.svg",
            "https://www.google.com/s2/favicons?domain=gemini.google.com&sz=128",
        ],
        "chatgpt" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/openai.svg",
            "https://www.google.com/s2/favicons?domain=openai.com&sz=128",
        ],
        "deepseek" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/deepseek-color.svg",
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/deepseek.svg",
            "https://www.google.com/s2/favicons?domain=deepseek.com&sz=128",
        ],
        "llama" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/meta-color.svg",
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/meta.svg",
            "https://www.google.com/s2/favicons?domain=meta.com&sz=128",
        ],
        "grok" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/grok.svg",
            "https://www.google.com/s2/favicons?domain=x.ai&sz=128",
        ],
        "mistral" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/mistral-color.svg",
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/mistral.svg",
            "https://www.google.com/s2/favicons?domain=mistral.ai&sz=128",
        ],
        "qwen" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/qwen-color.svg",
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/qwen.svg",
            "https://www.google.com/s2/favicons?domain=qwen.ai&sz=128",
        ],
        "openrouter" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/openrouter.svg",
            "https://www.google.com/s2/favicons?domain=openrouter.ai&sz=128",
        ],
        "groq" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/groq.svg",
            "https://www.google.com/s2/favicons?domain=groq.com&sz=128",
        ],
        "ollama" => &[
            "https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@latest/icons/ollama.svg",
            "https://www.google.com/s2/favicons?domain=ollama.com&sz=128",
        ],
        _ => &[],
    }
}

/// Validates image magic bytes and rejects HTML/script payloads before caching.
pub fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < MIN_LOGO_BYTES || bytes.len() > MAX_LOGO_BYTES { return None; }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) { return Some("image/png"); }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) { return Some("image/jpeg"); }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" { return Some("image/webp"); }
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) { return Some("image/x-icon"); }
    if bytes.starts_with(b"GIF8") { return Some("image/gif"); }
    if let Ok(text) = std::str::from_utf8(bytes) {
        let head = text.trim_start();
        if (head.starts_with("<svg") || head.starts_with("<?xml"))
            && head.contains("<svg")
            && !head.to_ascii_lowercase().contains("<script")
        {
            return Some("image/svg+xml");
        }
    }
    None
}

fn cache_file_path(app_dir: &Path, key: &'static str) -> PathBuf {
    app_dir.join("brand_logos").join(format!("{key}.uri"))
}

pub fn read_disk_cached_logo(app_dir: &Path, key: &'static str) -> Option<String> {
    let path = cache_file_path(app_dir, key);
    let meta = fs::metadata(&path).ok()?;
    let modified = meta.modified().ok()?;
    if SystemTime::now().duration_since(modified).ok()? > DISK_TTL { return None; }
    let raw = fs::read_to_string(&path).ok()?;
    let trimmed = raw.trim();
    if trimmed.starts_with("data:image/") && trimmed.contains(";base64,") { Some(trimmed.to_string()) } else { None }
}

pub fn write_disk_cached_logo(app_dir: &Path, key: &'static str, data_uri: &str) {
    let path = cache_file_path(app_dir, key);
    if let Some(parent) = path.parent() { let _ = fs::create_dir_all(parent); }
    let _ = fs::write(&path, data_uri);
}

/// Fetches an allowlisted market-data or AI brand logo once over HTTPS and caches it in memory & on disk.
pub async fn get_or_fetch_brand_logo(client: &Client, app_dir: &Path, raw_brand: &str) -> Option<String> {
    let key = normalize_brand_key(raw_brand)?;
    let mem = MEM_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = mem.lock() {
        if let Some(uri) = guard.get(key) { return Some(uri.clone()); }
    }
    let dir_read = app_dir.to_path_buf();
    if let Ok(Some(uri)) = tokio::task::spawn_blocking(move || read_disk_cached_logo(&dir_read, key)).await {
        if let Ok(mut guard) = mem.lock() { guard.insert(key, uri.clone()); }
        return Some(uri);
    }

    for &url in logo_candidate_urls(key) {
        let Ok(resp) = client.get(url).timeout(Duration::from_secs(6)).send().await else { continue };
        if !resp.status().is_success() { continue; }
        let Ok(bytes) = resp.bytes().await else { continue };
        let Some(mime) = detect_image_mime(&bytes) else { continue };
        let data_uri = format!("data:{mime};base64,{}", base64_encode(&bytes));
        if let Ok(mut guard) = mem.lock() { guard.insert(key, data_uri.clone()); }
        let (dir_write, uri_write) = (app_dir.to_path_buf(), data_uri.clone());
        let _ = tokio::task::spawn_blocking(move || write_disk_cached_logo(&dir_write, key, &uri_write)).await;
        return Some(data_uri);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_brand_allowlist_magic_bytes_and_disk_cache() {
        assert_eq!(normalize_brand_key("MT5"), Some("mt5"));
        assert_eq!(normalize_brand_key("claude"), Some("claude"));
        assert_eq!(normalize_brand_key("../etc/passwd"), None);
        assert_eq!(normalize_brand_key("https://evil.com"), None);

        let mut fake_png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        fake_png.resize(256, 0x42);
        assert_eq!(detect_image_mime(&fake_png), Some("image/png"));

        let svg = b"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10'/></svg>";
        assert_eq!(detect_image_mime(svg), Some("image/svg+xml"));

        let evil_svg = b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script><circle cx='12' cy='12' r='10'/></svg>";
        assert_eq!(detect_image_mime(evil_svg), None);

        let dir = std::env::temp_dir().join(format!("tavi_brand_logo_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let uri = format!("data:image/svg+xml;base64,{}", base64_encode(svg));
        write_disk_cached_logo(&dir, "claude", &uri);
        assert_eq!(read_disk_cached_logo(&dir, "claude").as_deref(), Some(uri.as_str()));
        let _ = fs::remove_dir_all(&dir);
    }
}
