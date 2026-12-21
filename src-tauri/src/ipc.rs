//! Event names and payloads shared with the webview. Keep in sync with `src/ipc.ts`.

use serde::Serialize;

pub type PtyId = u32;

/// Emitted to the owning window when a PTY's process exits.
pub const PTY_EXIT_EVENT: &str = "pty-exit";

#[derive(Clone, Serialize)]
pub struct PtyExit {
    pub id: PtyId,
    /// `None` when the exit status couldn't be read.
    pub code: Option<u32>,
}

/// Emitted to a window when the file open in its editor panel, or its git state, changes.
pub const FILE_CHANGED_EVENT: &str = "file-changed";

#[derive(Clone, Serialize)]
pub struct FileChanged {
    pub path: String,
}

/// Emitted to a window when `claude` in one of its PTYs runs a hook. Payload: `hook::HookMessage`.
pub const AGENT_HOOK_EVENT: &str = "agent-hook";
