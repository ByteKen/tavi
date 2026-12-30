use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

const DEFAULT_ADDR: &str = "127.0.0.1:47419";
const HELLO_PREFIX: &str = "TAVI-HELLO:";
const IO_TIMEOUT: Duration = Duration::from_millis(1200);
const PEER_IO_TIMEOUT: Duration = Duration::from_millis(300);
const PEER_DRAIN_TIMEOUT: Duration = Duration::from_millis(100);
const ACCEPT_POLL_INTERVAL: Duration = Duration::from_millis(15);
const REBIND_BACKOFF_MS: &[u64] = &[20, 40, 80, 120];
const MAX_CMD_BYTES: u64 = 64;

type ShowCallback = Box<dyn Fn() + Send + Sync>;

pub enum SingleInstanceOutcome {
    Primary(SingleInstanceHandle),
    /// Existing running Tavi instance was confirmed and signaled; caller should exit immediately.
    SecondaryNotified,
    /// Port was occupied by an unrelated process; allow startup without false exit.
    Unavailable,
}

#[derive(Clone)]
pub struct SingleInstanceHandle {
    stopped: Arc<AtomicBool>,
    pending_show: Arc<AtomicBool>,
    on_show: Arc<Mutex<Option<ShowCallback>>>,
    worker: Arc<Mutex<Option<JoinHandle<()>>>>,
}

impl SingleInstanceHandle {
    /// Attaches the UI show handler after Tauri `setup` starts, replaying any `SHOW`
    /// signal buffered during cold startup so rapid double-launches never get dropped.
    pub fn attach_show_handler<F>(&self, cb: F)
    where
        F: Fn() + Send + Sync + 'static,
    {
        if let Ok(mut slot) = self.on_show.lock() {
            *slot = Some(Box::new(cb));
        }
        if self.pending_show.swap(false, Ordering::SeqCst) {
            if let Ok(slot) = self.on_show.lock() {
                if let Some(f) = slot.as_ref() {
                    f();
                }
            }
        }
    }

    /// Stops the single-instance acceptor, joins its thread, and frees `127.0.0.1:47419`
    /// synchronously so an in-app updater restart never races the exiting process.
    pub fn release(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        if let Ok(mut slot) = self.worker.lock() {
            if let Some(join) = slot.take() {
                let _ = join.join();
            }
        }
    }
}

#[derive(Default)]
pub struct SingleInstanceState(pub Mutex<Option<SingleInstanceHandle>>);

impl SingleInstanceState {
    pub fn release(&self) {
        if let Ok(mut slot) = self.0.lock() {
            if let Some(handle) = slot.take() {
                handle.release();
            }
        }
    }
}

/// Acquires the single-instance lock for Tavi and starts accepting immediately (buffering early
/// `SHOW` wakeups until Tauri `setup` attaches the UI callback).
pub fn acquire_single_instance(start_hidden: bool) -> SingleInstanceOutcome {
    let addr: SocketAddr = DEFAULT_ADDR.parse().expect("valid loopback address");
    acquire_on(addr, start_hidden)
}

fn spawn_primary(listener: TcpListener) -> SingleInstanceOutcome {
    let _ = listener.set_nonblocking(true);
    let stopped = Arc::new(AtomicBool::new(false));
    let pending_show = Arc::new(AtomicBool::new(false));
    let on_show: Arc<Mutex<Option<ShowCallback>>> = Arc::new(Mutex::new(None));
    let (stop_bg, pend_bg, cb_bg) = (Arc::clone(&stopped), Arc::clone(&pending_show), Arc::clone(&on_show));
    let join = std::thread::spawn(move || {
        while !stop_bg.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    if stop_bg.load(Ordering::SeqCst) { break; }
                    // macOS/BSD inherit O_NONBLOCK from the listener; restore blocking I/O for timeouts.
                    let _ = stream.set_nonblocking(false);
                    handle_peer(stream, &cb_bg, &pend_bg);
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => std::thread::sleep(ACCEPT_POLL_INTERVAL),
                Err(_) => {
                    if stop_bg.load(Ordering::SeqCst) { break; }
                    std::thread::sleep(ACCEPT_POLL_INTERVAL);
                }
            }
        }
    });
    SingleInstanceOutcome::Primary(SingleInstanceHandle {
        stopped, pending_show, on_show, worker: Arc::new(Mutex::new(Some(join))),
    })
}

fn acquire_on(addr: SocketAddr, start_hidden: bool) -> SingleInstanceOutcome {
    match TcpListener::bind(addr) {
        Ok(listener) => spawn_primary(listener),
        Err(err) => {
            if notify_existing(addr, !start_hidden) {
                return SingleInstanceOutcome::SecondaryNotified;
            }
            if err.kind() == ErrorKind::AddrInUse {
                for &delay_ms in REBIND_BACKOFF_MS {
                    std::thread::sleep(Duration::from_millis(delay_ms));
                    if let Ok(listener) = TcpListener::bind(addr) {
                        return spawn_primary(listener);
                    }
                }
            }
            SingleInstanceOutcome::Unavailable
        }
    }
}

fn handle_peer(mut stream: TcpStream, on_show: &Mutex<Option<ShowCallback>>, pending_show: &AtomicBool) {
    let _ = stream.set_read_timeout(Some(PEER_IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(PEER_IO_TIMEOUT));
    let hello = format!("{}{}\n", HELLO_PREFIX, std::process::id());
    if stream.write_all(hello.as_bytes()).is_err() {
        return;
    }
    let _ = stream.flush();

    let mut line = String::new();
    let mut reader = BufReader::new((&stream).take(MAX_CMD_BYTES));
    if reader.read_line(&mut line).is_err() {
        return;
    }
    let cmd = line.trim();
    if cmd == "SHOW" {
        let handled = on_show.lock().ok().and_then(|slot| {
            slot.as_ref().map(|f| { f(); })
        }).is_some();
        if !handled {
            pending_show.store(true, Ordering::SeqCst);
        }
    }
    if cmd == "SHOW" || cmd == "PING" {
        let _ = stream.write_all(b"OK\n");
        let _ = stream.flush();
        // Let the client initiate active close so TIME_WAIT stays on its ephemeral port (macOS XNU).
        let _ = stream.set_read_timeout(Some(PEER_DRAIN_TIMEOUT));
        let mut eof = [0u8; 1];
        let _ = stream.read(&mut eof);
    }
}

fn notify_existing(addr: SocketAddr, request_show: bool) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, IO_TIMEOUT) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut hello = String::new();
    let Ok(_) = BufReader::new(&stream).read_line(&mut hello) else {
        return false;
    };
    let Some(pid_str) = hello.trim().strip_prefix(HELLO_PREFIX) else {
        return false;
    };
    if let Ok(pid) = pid_str.parse::<u32>() {
        allow_foreground_for_pid(pid);
    }

    let cmd = if request_show { b"SHOW\n" } else { b"PING\n" };
    if stream.write_all(cmd).is_err() {
        return false;
    }
    let _ = stream.flush();

    let mut ack = String::new();
    BufReader::new(&stream).read_line(&mut ack).is_ok() && ack.trim() == "OK"
}

#[cfg(windows)]
fn allow_foreground_for_pid(pid: u32) {
    use windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;
    unsafe {
        let _ = AllowSetForegroundWindow(pid);
    }
}

#[cfg(not(windows))]
fn allow_foreground_for_pid(_pid: u32) {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn secondary_launch_notifies_primary_buffers_early_show_and_joins_on_release() {
        let probe = TcpListener::bind("127.0.0.1:0").expect("ephemeral port");
        let addr = probe.local_addr().unwrap();
        drop(probe);

        let handle = match acquire_on(addr, false) {
            SingleInstanceOutcome::Primary(h) => h,
            _ => panic!("expected primary instance"),
        };

        // Early secondary launch before attach_show_handler buffers SHOW cleanly without timing out
        assert!(matches!(acquire_on(addr, false), SingleInstanceOutcome::SecondaryNotified));

        let shown = Arc::new(AtomicUsize::new(0));
        let shown_bg = Arc::clone(&shown);
        handle.attach_show_handler(move || { shown_bg.fetch_add(1, Ordering::SeqCst); });
        assert_eq!(shown.load(Ordering::SeqCst), 1);

        // Foreground second launch wakes primary
        assert!(matches!(acquire_on(addr, false), SingleInstanceOutcome::SecondaryNotified));
        assert_eq!(shown.load(Ordering::SeqCst), 2);

        // Background second launch confirms primary without popping the window
        assert!(matches!(acquire_on(addr, true), SingleInstanceOutcome::SecondaryNotified));
        assert_eq!(shown.load(Ordering::SeqCst), 2);

        // Releasing joins the acceptor thread so the port is cleanly re-acquirable across all OSes
        handle.release();
        let reacquired = match acquire_on(addr, false) {
            SingleInstanceOutcome::Primary(h) => h,
            _ => panic!("expected primary instance after release"),
        };
        reacquired.release();
    }
}
