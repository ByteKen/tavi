use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::http::{Method, Request, Response};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;
use crate::adapters::mcp::http::{extract_http_header, is_allowed_host, is_allowed_origin};
use crate::adapters::platform::crypto_util::{ct_eq, random_hex_token};
use crate::adapters::voice::whisper_model_store::{
    is_allowed_model_rel_path, whisper_store_root, MAX_MODEL_FILE_BYTES,
};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const STREAM_CHUNK_BYTES: usize = 64 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_CONCURRENT_MODEL_CONNS: usize = 16;

pub fn sanitize_model_rel_path(uri_path: &str) -> Option<String> {
    let clean = uri_path.split('?').next().unwrap_or(uri_path).trim_start_matches('/');
    if clean.is_empty() || clean.contains('\\') || clean.contains('\0') { return None; }
    let mut parts = Vec::new();
    for seg in clean.split('/') {
        if seg.is_empty() || seg == "." || seg == ".."
            || !seg.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        { return None; }
        parts.push(seg);
    }
    Some(parts.join("/"))
}

fn resolve_allowed_model_file(app_dir: &Path, rel_posix: &str) -> Option<(PathBuf, u64)> {
    if !is_allowed_model_rel_path(rel_posix) { return None; }
    let root = whisper_store_root(app_dir);
    let mut full = root.clone();
    for seg in rel_posix.split('/') { full.push(seg); }
    let sym_meta = fs::symlink_metadata(&full).ok()?;
    if sym_meta.file_type().is_symlink() || !sym_meta.is_file() || sym_meta.len() > MAX_MODEL_FILE_BYTES {
        return None;
    }
    let canon_root = fs::canonicalize(&root).ok()?;
    let canon_full = fs::canonicalize(&full).ok()?;
    canon_full.starts_with(&canon_root).then_some((canon_full, sym_meta.len()))
}

fn content_type_for(path: &Path) -> &'static str {
    if path.extension().and_then(|e| e.to_str()) == Some("json") { "application/json" } else { "application/octet-stream" }
}

fn build_cors_response(status: u16, ct: &str, origin: Option<&str>, len: Option<u64>, body: Vec<u8>) -> Response<Vec<u8>> {
    let mut b = Response::builder()
        .status(status)
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        .header("Access-Control-Allow-Headers", "content-type, range")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header("Vary", "Origin")
        .header("Content-Type", ct)
        .header("Cache-Control", "no-store");
    if let Some(orig) = origin.map(str::trim).filter(|s| !s.is_empty()) { b = b.header("Access-Control-Allow-Origin", orig); }
    if let Some(n) = len { b = b.header("Content-Length", n.to_string()); }
    b.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn serve_whisper_model_request(app_dir: &Path, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = req.headers().get("origin").and_then(|v| v.to_str().ok());
    if !is_allowed_origin(origin) { return build_cors_response(403, "text/plain", None, None, Vec::new()); }
    if req.method() == Method::OPTIONS { return build_cors_response(204, "text/plain", origin, None, Vec::new()); }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return build_cors_response(405, "text/plain", origin, None, Vec::new());
    }
    let Some(rel) = sanitize_model_rel_path(req.uri().path()) else {
        return build_cors_response(400, "text/plain", origin, None, Vec::new());
    };
    let Some((full, len)) = resolve_allowed_model_file(app_dir, &rel) else {
        return build_cors_response(404, "text/plain", origin, None, Vec::new());
    };
    let body = if req.method() == Method::HEAD { Vec::new() } else {
        match fs::read(&full) { Ok(b) => b, Err(_) => return build_cors_response(500, "text/plain", origin, None, Vec::new()) }
    };
    build_cors_response(200, content_type_for(&full), origin, Some(len), body)
}

pub fn parse_byte_range(header: &str, total: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (start_s, end_s) = spec.split_once('-')?;
    if total == 0 { return None; }
    if start_s.is_empty() {
        let suffix: u64 = end_s.trim().parse().ok()?;
        (suffix > 0).then(|| (total.saturating_sub(suffix), total - 1))
    } else {
        let start: u64 = start_s.trim().parse().ok()?;
        if start >= total { return None; }
        let end = if end_s.trim().is_empty() { total - 1 } else { end_s.trim().parse::<u64>().ok()?.min(total - 1) };
        (start <= end).then_some((start, end))
    }
}

fn format_http_headers(status: &str, ct: &str, len: u64, origin: Option<&str>, content_range: Option<String>) -> String {
    let cors = match origin.map(str::trim).filter(|s| !s.is_empty()) {
        Some(orig) => format!("Access-Control-Allow-Origin: {orig}\r\nVary: Origin\r\n"),
        None => "Vary: Origin\r\n".into(),
    };
    let cr = content_range.map(|v| format!("Content-Range: {v}\r\n")).unwrap_or_default();
    format!(
        "HTTP/1.1 {status}\r\n{cors}Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
         Access-Control-Allow-Headers: content-type, range\r\nCross-Origin-Resource-Policy: cross-origin\r\n\
         Accept-Ranges: bytes\r\nCache-Control: no-store\r\nContent-Type: {ct}\r\nContent-Length: {len}\r\n{cr}Connection: close\r\n\r\n"
    )
}

async fn write_timed(stream: &mut TcpStream, bytes: &[u8]) -> bool {
    matches!(tokio::time::timeout(IO_TIMEOUT, stream.write_all(bytes)).await, Ok(Ok(())))
}

async fn write_empty_status(stream: &mut TcpStream, status: &str, origin: Option<&str>, content_range: Option<String>) {
    let _ = write_timed(stream, format_http_headers(status, "text/plain", 0, origin, content_range).as_bytes()).await;
}

async fn handle_http_conn(mut stream: TcpStream, app_dir: PathBuf, token: String) {
    let (mut buf, mut tmp, mut header_complete) = (Vec::with_capacity(1024), [0u8; 1024], false);
    loop {
        match tokio::time::timeout(Duration::from_secs(5), stream.read(&mut tmp)).await {
            Ok(Ok(0)) | Err(_) | Ok(Err(_)) => return,
            Ok(Ok(n)) => {
                buf.extend_from_slice(&tmp[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") { header_complete = true; break; }
                if buf.len() >= MAX_HEADER_BYTES { break; }
            }
        }
    }
    if !header_complete { write_empty_status(&mut stream, "431 Request Header Fields Too Large", None, None).await; return; }
    let req_text = String::from_utf8_lossy(&buf);
    let Some(first_line) = req_text.lines().next() else { return; };
    let mut parts = first_line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        write_empty_status(&mut stream, "400 Bad Request", None, None).await; return;
    };
    let (host, origin) = (extract_http_header(&req_text, "host"), extract_http_header(&req_text, "origin"));
    if !is_allowed_host(host) || !is_allowed_origin(origin) { write_empty_status(&mut stream, "403 Forbidden", None, None).await; return; }
    if method == "OPTIONS" { write_empty_status(&mut stream, "204 No Content", origin, None).await; return; }
    if method != "GET" && method != "HEAD" { write_empty_status(&mut stream, "405 Method Not Allowed", origin, None).await; return; }
    let trimmed = target.split('?').next().unwrap_or(target).trim_start_matches('/');
    let Some((req_tok, rel_raw)) = trimmed.split_once('/') else { write_empty_status(&mut stream, "403 Forbidden", origin, None).await; return; };
    if !ct_eq(req_tok.as_bytes(), token.as_bytes()) { write_empty_status(&mut stream, "403 Forbidden", origin, None).await; return; }
    let Some(rel) = sanitize_model_rel_path(rel_raw) else { write_empty_status(&mut stream, "400 Bad Request", origin, None).await; return; };
    let Some((full, total)) = resolve_allowed_model_file(&app_dir, &rel) else { write_empty_status(&mut stream, "404 Not Found", origin, None).await; return; };
    let (status, start, len, content_range) = if let Some(rh) = extract_http_header(&req_text, "range") {
        match parse_byte_range(rh, total) {
            Some((s, e)) => ("206 Partial Content", s, e - s + 1, Some(format!("bytes {s}-{e}/{total}"))),
            None => { write_empty_status(&mut stream, "416 Range Not Satisfiable", origin, Some(format!("bytes */{total}"))).await; return; }
        }
    } else { ("200 OK", 0, total, None) };
    let hdr = format_http_headers(status, content_type_for(&full), len, origin, content_range);
    if !write_timed(&mut stream, hdr.as_bytes()).await || method == "HEAD" || len == 0 { return; }
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(4);
    tokio::task::spawn_blocking(move || {
        let Ok(mut file) = File::open(&full) else { return; };
        if start > 0 && file.seek(SeekFrom::Start(start)).is_err() { return; }
        let mut remaining = len;
        while remaining > 0 {
            let mut chunk = vec![0u8; (remaining as usize).min(STREAM_CHUNK_BYTES)];
            match file.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => { chunk.truncate(n); remaining = remaining.saturating_sub(n as u64); if tx.blocking_send(chunk).is_err() { break; } }
            }
        }
    });
    while let Some(chunk) = rx.recv().await { if !write_timed(&mut stream, &chunk).await { break; } }
}

/// Binds an ephemeral loopback listener (`127.0.0.1:0`) with a 256-bit OS CSPRNG token
/// for streaming allowlisted ONNX voice model files cleanly under WKWebView/WebKitGTK/WebView2.
pub fn spawn_whisper_model_server(app_dir: PathBuf) -> Option<String> {
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").ok()?;
    std_listener.set_nonblocking(true).ok()?;
    let port = std_listener.local_addr().ok()?.port();
    let token = random_hex_token(32);
    let base_url = format!("http://127.0.0.1:{port}/{token}/");
    tauri::async_runtime::spawn(async move {
        let Ok(listener) = TcpListener::from_std(std_listener) else { return; };
        serve_whisper_http_loop(listener, app_dir, token).await;
    });
    Some(base_url)
}

pub async fn serve_whisper_http_loop(listener: TcpListener, app_dir: PathBuf, token: String) {
    let sem = Arc::new(Semaphore::new(MAX_CONCURRENT_MODEL_CONNS));
    while let Ok((stream, _)) = listener.accept().await {
        let Ok(permit) = Arc::clone(&sem).try_acquire_owned() else { drop(stream); continue; };
        let (dir, tok) = (app_dir.clone(), token.clone());
        tokio::spawn(async move { let _p = permit; handle_http_conn(stream, dir, tok).await });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_only_allowlisted_files_without_wildcard_cors() {
        let base = std::env::temp_dir().join(format!("tavi_whisper_http_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let model_dir = whisper_store_root(&base).join("onnx-community/moonshine-base-ONNX");
        fs::create_dir_all(&model_dir).unwrap();
        fs::write(model_dir.join("config.json"), b"{}").unwrap();
        fs::write(model_dir.join("secret.json"), b"nope").unwrap();

        let ok_req = Request::builder().method(Method::GET).uri("/onnx-community/moonshine-base-ONNX/config.json")
            .header("origin", "http://tauri.localhost").body(Vec::new()).unwrap();
        let ok_res = serve_whisper_model_request(&base, &ok_req);
        assert_eq!(ok_res.status().as_u16(), 200);
        assert_eq!(ok_res.headers().get("access-control-allow-origin").unwrap(), "http://tauri.localhost");

        let blocked = Request::builder().method(Method::GET).uri("/onnx-community/moonshine-base-ONNX/secret.json").body(Vec::new()).unwrap();
        assert_eq!(serve_whisper_model_request(&base, &blocked).status().as_u16(), 404);
        let evil = Request::builder().method(Method::GET).uri("/onnx-community/moonshine-base-ONNX/config.json")
            .header("origin", "https://evil.example").body(Vec::new()).unwrap();
        assert_eq!(serve_whisper_model_request(&base, &evil).status().as_u16(), 403);
        let _ = fs::remove_dir_all(&base);
    }
}
