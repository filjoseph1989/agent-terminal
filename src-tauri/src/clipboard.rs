//! Copying text to the macOS clipboard. The webview's clipboard API needs a click in the
//! page itself, which a native menu choice isn't, so this goes through `pbcopy`.

use std::io::Write;
use std::process::{Command, Stdio};

/// `pbcopy` reads its input in the locale's encoding; apps started from Finder have none.
const UTF8_LOCALE: &str = "en_US.UTF-8";

fn copy(text: &str) -> std::io::Result<()> {
    let mut child = Command::new("/usr/bin/pbcopy")
        .env("LANG", UTF8_LOCALE)
        .stdin(Stdio::piped())
        .spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(text.as_bytes())?;
    }
    let status = child.wait()?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("pbcopy failed: {status}")))
    }
}

/// Puts `text` on the clipboard.
#[tauri::command]
pub async fn copy_text(text: String) -> Result<(), String> {
    copy(&text).map_err(|err| format!("Couldn't copy: {err}"))
}
