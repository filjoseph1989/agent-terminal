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
