//! Bridge from Claude Code hooks to the app.
//!
//! `claude` runs our own executable with `--hook` for each configured hook event. That
//! process forwards the event's JSON over a Unix socket and exits at once with no output
//! (some events add hook stdout to Claude's context, so we must never print anything).
//! The app's [`HookServer`] receives it and passes it to the window that owns the PTY.

use std::env;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::time::Duration;
use std::{fs, process, thread};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::ipc::{AGENT_HOOK_EVENT, PtyId};
use crate::pty::PtyManager;

/// First argument that makes the executable act as a hook instead of the app.
pub const HOOK_FLAG: &str = "--hook";
pub const SOCKET_ENV: &str = "AGENT_TERMINAL_SOCK";
pub const PTY_ENV: &str = "AGENT_TERMINAL_PTY";

/// Generous: `Write` hooks carry the whole new file in `tool_input`.
const MAX_EVENT_BYTES: u64 = 16 * 1024 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(2);
const SOCKET_PREFIX: &str = "agent-terminal-";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookMessage {
    pub pty_id: PtyId,
    /// The hook input exactly as Claude Code sent it.
    pub event: serde_json::Value,
}

/// Hook mode: forward stdin to the app. Always exits quietly with status 0, so a missing
/// or closed app never affects Claude.
pub fn forward_stdin() {
    let _ = try_forward();
}

fn try_forward() -> io::Result<()> {
    let socket = env::var_os(SOCKET_ENV).ok_or(io::ErrorKind::NotFound)?;
    let pty_id = env::var(PTY_ENV)
        .ok()
        .and_then(|id| id.parse().ok())
        .ok_or(io::ErrorKind::InvalidInput)?;

    let mut input = String::new();
    io::stdin()
        .take(MAX_EVENT_BYTES)
        .read_to_string(&mut input)?;
    let event = serde_json::from_str(&input)?;

    let mut stream = UnixStream::connect(socket)?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    serde_json::to_writer(&mut stream, &HookMessage { pty_id, event })?;
    stream.write_all(b"\n")
}

/// Listens for hook messages. Managed as Tauri state; [`HookServer::shutdown`] removes the socket.
pub struct HookServer {
    pub socket: PathBuf,
}

impl HookServer {
    pub fn start(app: AppHandle) -> io::Result<Self> {
        // One socket per app process, in the per-user temp folder (short enough for the
        // 104-byte socket path limit on macOS).
        let dir = env::temp_dir();
        remove_stale_sockets(&dir);
        let socket = dir.join(format!("{SOCKET_PREFIX}{}.sock", process::id()));
        let _ = fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket)?;
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600))?;

        thread::Builder::new()
            .name("hook-server".into())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    handle(&app, stream);
                }
            })?;
        Ok(Self { socket })
    }

    pub fn shutdown(&self) {
        let _ = fs::remove_file(&self.socket);
    }
}

/// Removes sockets left by app processes that crashed or were killed (nothing answers on them).
fn remove_stale_sockets(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let is_ours = name
            .to_str()
            .is_some_and(|n| n.starts_with(SOCKET_PREFIX) && n.ends_with(".sock"));
        if is_ours && UnixStream::connect(entry.path()).is_err() {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn handle(app: &AppHandle, stream: UnixStream) {
    if stream.set_read_timeout(Some(IO_TIMEOUT)).is_err() {
        return;
    }
    let reader = BufReader::new(stream.take(MAX_EVENT_BYTES + 1024));
    for line in reader.lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<HookMessage>(&line) else {
            eprintln!("agent-terminal: ignoring malformed hook message");
            continue;
        };
        if let Some(window) = app.state::<PtyManager>().window_of(message.pty_id) {
            let _ = app.emit_to(&window, AGENT_HOOK_EVENT, message);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_only_dead_sockets_of_ours() {
        let dir = env::temp_dir()
            .canonicalize()
            .unwrap()
            .join("agent-terminal-hook-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let live = dir.join(format!("{SOCKET_PREFIX}1.sock"));
        let _listener = UnixListener::bind(&live).unwrap();
        let dead = dir.join(format!("{SOCKET_PREFIX}2.sock"));
        drop(UnixListener::bind(&dead).unwrap());
        let other = dir.join("someone-else.sock");
        drop(UnixListener::bind(&other).unwrap());

        remove_stale_sockets(&dir);
        assert!(live.exists());
        assert!(!dead.exists());
        assert!(other.exists());
    }
}
