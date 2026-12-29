//! The settings file, `~/.config/agent-terminal/settings.json`. The page reads, checks
//! and applies it (settings.ts); this only makes sure it exists.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use tauri::State;

use crate::cwd::Dirs;

fn settings_path(home: &Path) -> PathBuf {
    home.join(".config")
        .join("agent-terminal")
        .join("settings.json")
}

/// Writes `defaults` to the settings file unless it already exists; returns its path.
fn ensure(home: &Path, defaults: &str) -> io::Result<PathBuf> {
    let path = settings_path(home);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    // `create_new` never overwrites, even if another window creates it at the same time.
    match OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(mut file) => file.write_all(defaults.as_bytes())?,
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
        Err(err) => return Err(err),
    }
    Ok(path)
}

/// The settings file's path, creating it with `defaults` the first time.
#[tauri::command]
pub fn ensure_settings(defaults: String, dirs: State<'_, Dirs>) -> Result<String, String> {
    ensure(&dirs.home, &defaults)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|err| format!("Could not create the settings file: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_the_file_once_and_never_overwrites_it() {
        let home = std::env::temp_dir().join("agent-terminal-settings-test");
        let _ = fs::remove_dir_all(&home);
        let path = ensure(&home, "{}\n").unwrap();
        assert_eq!(path, home.join(".config/agent-terminal/settings.json"));
        fs::write(&path, "{ \"theme\": \"light\" }").unwrap();
        ensure(&home, "{}\n").unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "{ \"theme\": \"light\" }"
        );
    }
}
