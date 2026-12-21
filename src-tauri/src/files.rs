//! Reading files for the editor panel.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::cwd::{self, Dirs};
use tauri::WebviewWindow;

/// Larger files are refused: the whole file is sent to the webview in one message.
const MAX_BYTES: u64 = 50 * 1024 * 1024;
/// Above this, syntax highlighting is turned off to keep scrolling smooth.
const PLAIN_TEXT_ABOVE: u64 = 5 * 1024 * 1024;
/// How much of the start of a file is checked for NUL bytes to spot binaries.
const BINARY_SNIFF_BYTES: usize = 8 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContents {
    /// Absolute path, symlinks resolved.
    path: String,
    /// Path for the panel header, with home shortened to `~`.
    display: String,
    text: String,
    /// True when the file is too big for syntax highlighting.
    plain: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ReadErrorKind {
    NotFound,
    NotAFile,
    OutsideProject,
    TooLarge,
    Binary,
    Io,
}

#[derive(Debug, Serialize)]
pub struct ReadError {
    kind: ReadErrorKind,
    /// Ready to show to the user.
    message: String,
}

impl ReadError {
    fn new(kind: ReadErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

/// Resolves what the user typed against the shell's current folder, expanding `~`.
fn resolve(input: &str, cwd: &Path, home: &Path) -> PathBuf {
    match input.strip_prefix('~') {
        Some("") => home.to_path_buf(),
        Some(rest) if rest.starts_with('/') => home.join(&rest[1..]),
        _ => cwd.join(input),
    }
}

fn read(
    input: &str,
    cwd: &Path,
    root: &Path,
    home: &Path,
    allow_outside: bool,
) -> Result<FileContents, ReadError> {
    let shown = |path: &Path| cwd::display(path, home);
    let requested = resolve(input, cwd, home);

    let path = requested.canonicalize().map_err(|_| {
        ReadError::new(
            ReadErrorKind::NotFound,
            format!("{}: no such file", shown(&requested)),
        )
    })?;
    let meta = fs::metadata(&path)
        .map_err(|e| ReadError::new(ReadErrorKind::Io, format!("{}: {e}", shown(&path))))?;
    if !meta.is_file() {
        return Err(ReadError::new(
            ReadErrorKind::NotAFile,
            format!("{}: not a file", shown(&path)),
        ));
    }

    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    if !allow_outside && !path.starts_with(&root) {
        return Err(ReadError::new(
            ReadErrorKind::OutsideProject,
            format!(
                "{} is outside {}. Use `view -f {input}` to open it anyway.",
                shown(&path),
                shown(&root)
            ),
        ));
    }

    if meta.len() > MAX_BYTES {
        return Err(ReadError::new(
            ReadErrorKind::TooLarge,
            format!(
                "{}: {} MB is over the {} MB limit",
                shown(&path),
                meta.len() / (1024 * 1024),
                MAX_BYTES / (1024 * 1024)
            ),
        ));
    }

    let bytes = fs::read(&path)
        .map_err(|e| ReadError::new(ReadErrorKind::Io, format!("{}: {e}", shown(&path))))?;
    if bytes.iter().take(BINARY_SNIFF_BYTES).any(|&b| b == 0) {
        return Err(ReadError::new(
            ReadErrorKind::Binary,
            format!("{}: binary file", shown(&path)),
        ));
    }

    Ok(FileContents {
        display: shown(&path),
        path: path.to_string_lossy().into_owned(),
        text: String::from_utf8_lossy(&bytes).into_owned(),
        plain: meta.len() > PLAIN_TEXT_ABOVE,
    })
}

/// Reads a text file for the editor panel. `path` is relative to the shell's `cwd`.
/// Async so a slow disk can't freeze the UI.
#[tauri::command]
pub async fn read_file(
    cwd: String,
    path: String,
    allow_outside: bool,
    window: WebviewWindow,
    dirs: State<'_, Dirs>,
) -> Result<FileContents, ReadError> {
    let root = dirs.launch(window.label());
    read(&path, Path::new(&cwd), &root, &dirs.home, allow_outside)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `<tmp>/<name>/project/{notes.md, data.bin}` and `<tmp>/<name>/outside.txt`.
    /// Returns (home, project); the project folder is also the launch folder.
    fn fixture(name: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("agent-terminal-files-{name}"));
        let _ = fs::remove_dir_all(&base);
        let project = base.join("project");
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("notes.md"), "# hi\n").unwrap();
        fs::write(project.join("data.bin"), [1, 0, 2]).unwrap();
        fs::write(base.join("outside.txt"), "x").unwrap();
        (base, project)
    }

    fn kind(result: Result<FileContents, ReadError>) -> ReadErrorKind {
        result.unwrap_err().kind
    }

    #[test]
    fn reads_a_text_file_relative_to_cwd() {
        let (home, project) = fixture("text");
        let file = read("notes.md", &project, &project, &home, false).unwrap();
        assert_eq!(file.text, "# hi\n");
        assert_eq!(file.display, "~/project/notes.md");
        assert!(!file.plain);
    }

    #[test]
    fn expands_home() {
        let (home, project) = fixture("home");
        assert!(read("~/project/notes.md", &project, &project, &home, false).is_ok());
    }

    #[test]
    fn refuses_missing_folders_and_binaries() {
        let (home, project) = fixture("refuse");
        assert_eq!(
            kind(read("nope.txt", &project, &project, &home, false)),
            ReadErrorKind::NotFound
        );
        assert_eq!(
            kind(read(".", &project, &project, &home, false)),
            ReadErrorKind::NotAFile
        );
        assert_eq!(
            kind(read("data.bin", &project, &project, &home, false)),
            ReadErrorKind::Binary
        );
    }

    #[test]
    fn asks_before_reading_outside_the_project() {
        let (home, project) = fixture("outside");
        assert_eq!(
            kind(read("../outside.txt", &project, &project, &home, false)),
            ReadErrorKind::OutsideProject
        );
        assert!(read("../outside.txt", &project, &project, &home, true).is_ok());
    }
}
