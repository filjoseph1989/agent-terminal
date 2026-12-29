//! Pseudo-terminals: spawns the user's login shell and streams its output to the webview.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

use crate::cwd::Dirs;
use crate::ipc::{PTY_EXIT_EVENT, PtyExit, PtyId};
use crate::shell_integration;

const READ_BUFFER_SIZE: usize = 64 * 1024;

type CmdResult<T> = Result<T, String>;

fn to_message(err: impl std::fmt::Display) -> String {
    err.to_string()
}

/// Locks a mutex, recovering the data if another thread panicked while holding it.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One running PTY. Each part has its own lock so a slow write never blocks resize or kill.
struct Session {
    window: String,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

impl Session {
    fn kill(&self) {
        // The process may already be gone; nothing useful to do with the error.
        let _ = lock(&self.killer).kill();
    }
}

#[derive(Default)]
pub struct PtyManager {
    next_id: AtomicU32,
    sessions: Mutex<HashMap<PtyId, Arc<Session>>>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl PtyManager {
    fn get(&self, id: PtyId) -> CmdResult<Arc<Session>> {
        lock(&self.sessions)
            .get(&id)
            .cloned()
            .ok_or_else(|| format!("no PTY with id {id}"))
    }

    fn remove(&self, id: PtyId) -> Option<Arc<Session>> {
        lock(&self.sessions).remove(&id)
    }

    /// Kills every PTY owned by a window. Call when the window closes.
    pub fn kill_window(&self, window: &str) {
        let doomed: Vec<_> = {
            let mut sessions = lock(&self.sessions);
            let ids: Vec<_> = sessions
                .iter()
                .filter(|(_, s)| s.window == window)
                .map(|(id, _)| *id)
                .collect();
            ids.iter().filter_map(|id| sessions.remove(id)).collect()
        };
        doomed.iter().for_each(|s| s.kill());
    }

    /// Kills every PTY. Call when the app exits.
    pub fn kill_all(&self) {
        let doomed: Vec<_> = lock(&self.sessions).drain().map(|(_, s)| s).collect();
        doomed.iter().for_each(|s| s.kill());
    }

    /// Reserves an id, so it can be passed to the process before it starts.
    pub fn allocate_id(&self) -> PtyId {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    /// The window that owns a PTY, if it's still running.
    pub fn window_of(&self, id: PtyId) -> Option<String> {
        lock(&self.sessions).get(&id).map(|s| s.window.clone())
    }

    /// Runs `cmd` in a new PTY under `id`. Output is sent as raw bytes on `on_data`;
    /// exit is reported with [`PTY_EXIT_EVENT`].
    pub fn start(
        &self,
        window: &WebviewWindow,
        id: PtyId,
        mut cmd: CommandBuilder,
        (cols, rows): (u16, u16),
        on_data: Channel,
    ) -> CmdResult<PtyId> {
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(to_message)?;

        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "AgentTerminal");

        let mut child = pair.slave.spawn_command(cmd).map_err(to_message)?;
        // Close our copy of the slave side so the reader sees EOF when the process exits.
        drop(pair.slave);

        let reader = pair.master.try_clone_reader().map_err(to_message)?;
        let writer = pair.master.take_writer().map_err(to_message)?;
        let label = window.label().to_string();

        lock(&self.sessions).insert(
            id,
            Arc::new(Session {
                window: label.clone(),
                master: Mutex::new(pair.master),
                writer: Mutex::new(writer),
                killer: Mutex::new(child.clone_killer()),
            }),
        );

        let app = window.app_handle().clone();
        std::thread::Builder::new()
            .name(format!("pty-{id}"))
            .spawn(move || {
                pump_output(reader, &on_data);
                let code = child.wait().ok().map(|status| status.exit_code());
                finish(&app, &label, id, code);
            })
            .map_err(to_message)?;

        Ok(id)
    }
}

/// Starts the user's login shell in `cwd`, or the window's folder when `cwd` is absent
/// or no longer a folder (a split pane starts where the pane it came from is).
#[tauri::command]
pub fn pty_spawn(
    window: WebviewWindow,
    manager: State<'_, PtyManager>,
    dirs: State<'_, Dirs>,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
    on_data: Channel,
) -> CmdResult<PtyId> {
    let mut cmd = CommandBuilder::new_default_prog();
    let start = cwd
        .map(std::path::PathBuf::from)
        .filter(|dir| dir.is_dir())
        .unwrap_or_else(|| dirs.launch(window.label()));
    cmd.cwd(start);
    install_shell_integration(&window, &mut cmd);
    manager.start(&window, manager.allocate_id(), cmd, (cols, rows), on_data)
}

/// Without the integration the terminal still works; the app falls back to raw mode.
fn install_shell_integration(window: &WebviewWindow, cmd: &mut CommandBuilder) {
    let result = window
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())
        .and_then(|dir| shell_integration::apply(cmd, &dir).map_err(|e| e.to_string()));
    if let Err(err) = result {
        eprintln!("agent-terminal: shell integration not installed: {err}");
    }
}

/// Forwards PTY output to the webview until the process exits or the window goes away.
fn pump_output(mut reader: Box<dyn Read + Send>, on_data: &Channel) {
    let mut buf = vec![0; READ_BUFFER_SIZE];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if on_data
                    .send(InvokeResponseBody::Raw(buf[..n].to_vec()))
                    .is_err()
                {
                    break;
                }
            }
        }
    }
}

fn finish(app: &AppHandle, window: &str, id: PtyId, code: Option<u32>) {
    app.state::<PtyManager>().remove(id);
    // The window may already be closed.
    let _ = app.emit_to(window, PTY_EXIT_EVENT, PtyExit { id, code });
}

/// Writes keystrokes or pasted text to the PTY. Async so a full PTY buffer can't freeze the UI.
#[tauri::command]
pub async fn pty_write(manager: State<'_, PtyManager>, id: PtyId, data: String) -> CmdResult<()> {
    let session = manager.get(id)?;
    let mut writer = lock(&session.writer);
    writer.write_all(data.as_bytes()).map_err(to_message)?;
    writer.flush().map_err(to_message)
}

#[tauri::command]
pub fn pty_resize(
    manager: State<'_, PtyManager>,
    id: PtyId,
    cols: u16,
    rows: u16,
) -> CmdResult<()> {
    let session = manager.get(id)?;
    lock(&session.master)
        .resize(size(cols, rows))
        .map_err(to_message)
}

#[tauri::command]
pub fn pty_kill(manager: State<'_, PtyManager>, id: PtyId) {
    if let Some(session) = manager.remove(id) {
        session.kill();
    }
}
