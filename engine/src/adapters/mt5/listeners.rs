use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot, Semaphore};
use crate::adapters::mt5::bridge::Mt5BridgeServer;
use crate::domain::bridge_protocol::{decode_inbound_frame, EaInboundMsg, DEFAULT_TCP_ADDR};
#[cfg(windows)]
use crate::domain::bridge_protocol::DEFAULT_PIPE_NAME;

const MAX_BRIDGE_FRAME_BYTES: usize = 4 * 1024 * 1024;
const AUTH_HELLO_TIMEOUT: Duration = Duration::from_secs(3);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);
const WAKE_JUMP_THRESHOLD: Duration = Duration::from_secs(4);
const STALE_SILENCE_LIMIT: Duration = Duration::from_secs(15);
const MAX_CONCURRENT_BRIDGE_PEERS: usize = 16;

async fn read_bounded_line<R: AsyncRead + Unpin>(reader: &mut BufReader<R>, out: &mut Vec<u8>) -> std::io::Result<bool> {
    out.clear();
    loop {
        let avail = reader.fill_buf().await?;
        if avail.is_empty() { return Ok(!out.is_empty()); }
        if let Some(pos) = avail.iter().position(|&b| b == b'\n') {
            if out.len().saturating_add(pos + 1) > MAX_BRIDGE_FRAME_BYTES {
                return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "bridge frame exceeds 4 MiB"));
            }
            out.extend_from_slice(&avail[..pos]);
            reader.consume(pos + 1);
            if out.last() == Some(&b'\r') { out.pop(); }
            return Ok(true);
        }
        let n = avail.len();
        if out.len().saturating_add(n) > MAX_BRIDGE_FRAME_BYTES {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "bridge frame exceeds 4 MiB"));
        }
        out.extend_from_slice(avail);
        reader.consume(n);
    }
}

/// Requires every connecting peer (both Named Pipe and Local TCP) to present a valid `Hello`
/// frame carrying this launch's CSPRNG `auth_token` BEFORE attaching or evicting any live session.
pub async fn serve_authenticated_stream<S>(bridge: Arc<Mt5BridgeServer>, transport: &str, stream: S)
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (reader, mut writer) = tokio::io::split(stream);
    let mut buf_reader = BufReader::new(reader);
    let mut first_buf = Vec::with_capacity(512);
    let Ok(Ok(true)) = tokio::time::timeout(AUTH_HELLO_TIMEOUT, read_bounded_line(&mut buf_reader, &mut first_buf)).await else { return; };
    let Ok(line) = std::str::from_utf8(&first_buf) else { return; };
    let Ok(hello @ EaInboundMsg::Hello { .. }) = decode_inbound_frame(line) else { return; };
    let token = match &hello { EaInboundMsg::Hello { auth_token, .. } => auth_token.as_deref(), _ => None };
    if !bridge.verify_auth_token(token) {
        bridge.emit("tavi://bridge-log", serde_json::json!({ "level": "WARN", "message": format!("Rejected unauthenticated MT5 {transport} peer (reinstall TaviBridge EA v1.51).") }));
        return;
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let (session_id, cancel) = bridge.attach_session(transport, tx);
    bridge.handle_inbound(hello);
    let (write_done_tx, mut write_done_rx) = oneshot::channel::<()>();
    let write_task = tokio::spawn(async move {
        while let Some(out) = rx.recv().await {
            let sent = tokio::time::timeout(WRITE_TIMEOUT, async { writer.write_all(out.as_bytes()).await?; writer.flush().await }).await;
            if !matches!(sent, Ok(Ok(()))) { break; }
        }
        let _ = write_done_tx.send(());
    });

    let mut line_buf = Vec::with_capacity(4096);
    loop {
        tokio::select! {
            _ = cancel.notified() => break,
            _ = &mut write_done_rx => break,
            res = read_bounded_line(&mut buf_reader, &mut line_buf) => match res {
                Ok(true) => if let Ok(s) = std::str::from_utf8(&line_buf) {
                    if !s.trim().is_empty() {
                        if let Ok(msg) = decode_inbound_frame(s) { bridge.handle_inbound(msg); }
                    }
                },
                _ => break,
            }
        }
    }

    write_task.abort();
    // Dropping buf_reader + write_task closes both halves immediately so the EA observes EOF.
    drop(buf_reader);
    bridge.detach_session(Some(session_id));
}

#[cfg(windows)]
fn create_bridge_pipe(first: bool) -> std::io::Result<tokio::net::windows::named_pipe::NamedPipeServer> {
    use tokio::net::windows::named_pipe::{PipeMode, ServerOptions};
    use crate::adapters::platform::win_pipe_acl::current_user_pipe_security_attributes;
    let mut opts = ServerOptions::new();
    opts.first_pipe_instance(first).reject_remote_clients(true).pipe_mode(PipeMode::Byte)
        .access_inbound(true).access_outbound(true).in_buffer_size(262_144).out_buffer_size(65_536);
    let mut sec = current_user_pipe_security_attributes()?;
    // SAFETY: `sec` holds a valid Win32 SECURITY_ATTRIBUTES with owner-only DACL for the duration of the syscall.
    unsafe { opts.create_with_security_attributes_raw(DEFAULT_PIPE_NAME, sec.as_mut_ptr()) }
}

pub fn spawn_bridge_listeners(bridge: Arc<Mt5BridgeServer>) {
    let tcp_bridge = Arc::clone(&bridge);
    let tcp_sem = Arc::new(Semaphore::new(MAX_CONCURRENT_BRIDGE_PEERS));
    tauri::async_runtime::spawn(async move {
        let mut listener = None;
        let mut last_err = None;
        for delay_ms in [0_u64, 300, 800, 1500, 3000] {
            if delay_ms > 0 { tokio::time::sleep(Duration::from_millis(delay_ms)).await; }
            match TcpListener::bind(DEFAULT_TCP_ADDR).await {
                Ok(l) => { listener = Some(l); break; }
                Err(e) => last_err = Some(e),
            }
        }
        let Some(listener) = listener else {
            let err = last_err.map(|e| e.to_string()).unwrap_or_else(|| "port in use".into());
            tcp_bridge.emit("tavi://bridge-log", serde_json::json!({
                "level": "WARN", "message": format!("TCP listener {DEFAULT_TCP_ADDR} failed after retries: {err}"),
            }));
            return;
        };
        loop {
            if let Ok((stream, _)) = listener.accept().await {
                let Ok(permit) = Arc::clone(&tcp_sem).try_acquire_owned() else { drop(stream); continue; };
                let _ = stream.set_nodelay(true);
                let b = Arc::clone(&tcp_bridge);
                tokio::spawn(async move {
                    let _permit = permit;
                    serve_authenticated_stream(b, "LOCAL_TCP", stream).await;
                });
            }
        }
    });

    #[cfg(windows)]
    {
        let pipe_bridge = Arc::clone(&bridge);
        let pipe_sem = Arc::new(Semaphore::new(MAX_CONCURRENT_BRIDGE_PEERS));
        tauri::async_runtime::spawn(async move {
            let mut server = None;
            let mut last_err = None;
            for delay_ms in [0_u64, 150, 300, 600, 1200, 2000] {
                if delay_ms > 0 { tokio::time::sleep(Duration::from_millis(delay_ms)).await; }
                match create_bridge_pipe(true) {
                    Ok(s) => { server = Some(s); break; }
                    Err(e) => last_err = Some(e),
                }
            }
            let Some(mut server) = server else {
                let err = last_err.map(|e| e.to_string()).unwrap_or_else(|| "pipe busy".into());
                pipe_bridge.emit("tavi://bridge-log", serde_json::json!({
                    "level": "WARN", "message": format!("Named Pipe {DEFAULT_PIPE_NAME} bind warning: {err}"),
                }));
                return;
            };
            loop {
                if server.connect().await.is_err() {
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    continue;
                }
                let connected = server;
                server = match create_bridge_pipe(false) {
                    Ok(next) => next,
                    Err(_) => break,
                };
                let Ok(permit) = Arc::clone(&pipe_sem).try_acquire_owned() else { drop(connected); continue; };
                let b = Arc::clone(&pipe_bridge);
                tokio::spawn(async move {
                    let _permit = permit;
                    serve_authenticated_stream(b, "NAMED_PIPE", connected).await;
                });
            }
        });
    }

    let wd_bridge = Arc::clone(&bridge);
    tauri::async_runtime::spawn(async move {
        let mut secs: u64 = 0;
        let mut prev_tick = Instant::now();
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            let wall_gap = prev_tick.elapsed();
            prev_tick = Instant::now();
            secs += 1;
            wd_bridge.roll_tick_counter();
            if !wd_bridge.is_connected() { continue; }
            if wall_gap > WAKE_JUMP_THRESHOLD {
                wd_bridge.touch_rx();
                let _ = wd_bridge.send_ping();
                wd_bridge.emit("tavi://bridge-log", serde_json::json!({
                    "level": "INFO",
                    "message": format!("System resume detected ({}s pause) — verifying live MT5 bridge session…", wall_gap.as_secs()),
                }));
                continue;
            }
            if !wd_bridge.detach_if_stale(STALE_SILENCE_LIMIT) && secs % 2 == 0 {
                let _ = wd_bridge.send_ping();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn rejects_unauthenticated_peer_and_accepts_matching_token() {
        let bridge = Arc::new(Mt5BridgeServer::with_auth_token("tok-secret-123".into()));

        // 1. Rogue peer without token is rejected immediately without attaching
        let (mut bad_client, bad_server) = tokio::io::duplex(4096);
        let srv1 = tokio::spawn(serve_authenticated_stream(Arc::clone(&bridge), "LOCAL_TCP", bad_server));
        bad_client.write_all(br#"{"type":"hello","protocol":"tavi.bridge.v1","ea_version":"1.51","transport":"LOCAL_TCP","login":"1","server":"Bad"}
"#).await.unwrap();
        srv1.await.unwrap();
        assert!(!bridge.is_connected());

        // 2. Valid peer attaches and receives Welcome echoing auth_token
        let (mut good_client, good_server) = tokio::io::duplex(4096);
        let srv2 = tokio::spawn(serve_authenticated_stream(Arc::clone(&bridge), "NAMED_PIPE", good_server));
        good_client.write_all(br#"{"type":"hello","protocol":"tavi.bridge.v1","ea_version":"1.51","transport":"NAMED_PIPE","login":"42","server":"Good","auth_token":"tok-secret-123"}
"#).await.unwrap();
        let mut reader = BufReader::new(&mut good_client);
        let mut welcome = String::new();
        reader.read_line(&mut welcome).await.unwrap();
        assert!(welcome.contains(r#""type":"welcome""#) && welcome.contains(r#""auth_token":"tok-secret-123""#));
        assert!(bridge.is_connected());

        // 3. Second rogue peer cannot evict the live authenticated session
        let (mut rogue_client, rogue_server) = tokio::io::duplex(4096);
        let srv3 = tokio::spawn(serve_authenticated_stream(Arc::clone(&bridge), "LOCAL_TCP", rogue_server));
        rogue_client.write_all(br#"{"type":"hello","protocol":"tavi.bridge.v1","ea_version":"1.51","transport":"LOCAL_TCP","login":"99","server":"Evil","auth_token":"wrong"}
"#).await.unwrap();
        srv3.await.unwrap();
        assert!(bridge.is_connected());
        assert_eq!(bridge.stats().login, "42");

        drop(good_client);
        srv2.await.unwrap();
    }
}
