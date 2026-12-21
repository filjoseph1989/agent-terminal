//! The PATH from the user's login shell. Apps opened from Finder or `open` get a minimal
//! PATH, so tools we run directly (git) might otherwise be a different version than in
//! the terminal. PTYs don't need this: they run a login shell themselves.

use std::process::Command;
use std::sync::OnceLock;
use std::thread;

static LOGIN_PATH: OnceLock<String> = OnceLock::new();

/// Looks up the login shell's PATH on a background thread, so startup isn't delayed.
pub fn resolve_in_background() {
    let _ = thread::Builder::new().name("login-path".into()).spawn(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let output = Command::new(shell)
            .args(["-lc", r#"printf %s "$PATH""#])
            .output();
        if let Ok(output) = output {
            let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if output.status.success() && !path.is_empty() {
                let _ = LOGIN_PATH.set(path);
            }
        }
    });
}

/// The login shell's PATH, once known.
pub fn get() -> Option<&'static str> {
    LOGIN_PATH.get().map(String::as_str)
}
