//! The settings file, `~/.config/agent-terminal/settings.json`. The page reads, checks
//! and applies it (settings.ts); this only makes sure it exists.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use tauri::State;

use crate::cwd::Dirs;

/// The theme the settings file asks for, so a new window's first frame matches the page.
#[derive(Debug, PartialEq, Eq)]
pub enum ThemeSetting {
    Dark,
    Light,
    System,
}

/// Reads `theme` from the settings file; dark (the default) if it's missing or odd.
pub fn theme(home: &Path) -> ThemeSetting {
    let text = fs::read_to_string(settings_path(home)).unwrap_or_default();
    parse_theme(&text)
}

fn parse_theme(text: &str) -> ThemeSetting {
    let value: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    match value.get("theme").and_then(serde_json::Value::as_str) {
        Some("light") => ThemeSetting::Light,
        Some("system") => ThemeSetting::System,
        _ => ThemeSetting::Dark,
    }
}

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
    fn reads_the_theme_or_falls_back_to_dark() {
        assert_eq!(parse_theme(r#"{ "theme": "light" }"#), ThemeSetting::Light);
        assert_eq!(
            parse_theme(r#"{ "theme": "system" }"#),
            ThemeSetting::System
        );
        assert_eq!(parse_theme(r#"{ "theme": "blue" }"#), ThemeSetting::Dark);
        assert_eq!(parse_theme("not json"), ThemeSetting::Dark);
        assert_eq!(parse_theme(""), ThemeSetting::Dark);
    }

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
