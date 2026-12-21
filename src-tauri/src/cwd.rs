//! The folder each window opens in, taken from `--cwd <path>`.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::Serialize;
use tauri::{State, WebviewWindow};

const FLAG: &str = "--cwd";

/// The home folder and each window's launch folder. Managed as Tauri state.
pub struct Dirs {
    pub home: PathBuf,
    launch: Mutex<HashMap<String, PathBuf>>,
}

impl Dirs {
    pub fn new(home: PathBuf) -> Self {
        Self {
            home,
            launch: Mutex::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, PathBuf>> {
        self.launch.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Records the folder a window opens in. Call before the window loads its page.
    pub fn set_launch(&self, window: &str, dir: PathBuf) {
        self.lock().insert(window.to_string(), dir);
    }

    /// The folder `window` opened in (home if unknown).
    pub fn launch(&self, window: &str) -> PathBuf {
        self.lock()
            .get(window)
            .cloned()
            .unwrap_or_else(|| self.home.clone())
    }

    pub fn forget(&self, window: &str) {
        self.lock().remove(window);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    launch_dir: String,
    home: String,
}

#[tauri::command]
pub fn app_info(window: WebviewWindow, dirs: State<'_, Dirs>) -> AppInfo {
    AppInfo {
        launch_dir: dirs.launch(window.label()).to_string_lossy().into_owned(),
        home: dirs.home.to_string_lossy().into_owned(),
    }
}

/// Finds `--cwd <path>` or `--cwd=<path>` in the program arguments.
/// The last occurrence wins, like most CLI tools.
pub fn arg_value<I>(args: I) -> Option<PathBuf>
where
    I: IntoIterator<Item = OsString>,
{
    let mut args = args.into_iter();
    let mut found = None;

    while let Some(arg) = args.next() {
        if arg == FLAG {
            if let Some(value) = args.next() {
                found = Some(PathBuf::from(value));
            }
        } else if let Some(value) = arg
            .to_str()
            .and_then(|s| s.strip_prefix(FLAG)?.strip_prefix('='))
        {
            found = Some(PathBuf::from(value));
        }
    }

    found
}

/// Turns the requested path into an absolute directory.
/// Falls back to `home` when no path was given or it isn't a directory.
pub fn resolve(requested: Option<PathBuf>, home: &Path) -> PathBuf {
    let Some(path) = requested else {
        return home.to_path_buf();
    };

    match path.canonicalize() {
        Ok(dir) if dir.is_dir() => dir,
        _ => {
            eprintln!(
                "agent-terminal: --cwd {} is not a directory, using {}",
                path.display(),
                home.display()
            );
            home.to_path_buf()
        }
    }
}

/// Formats a path for display, shortening the home folder to `~`.
pub fn display(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".to_string(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    #[test]
    fn arg_value_reads_separate_and_equals_forms() {
        assert_eq!(arg_value(args(&["--cwd", "/tmp"])), Some("/tmp".into()));
        assert_eq!(arg_value(args(&["--cwd=/tmp"])), Some("/tmp".into()));
    }

    #[test]
    fn arg_value_ignores_missing_or_unrelated_flags() {
        assert_eq!(arg_value(args(&[])), None);
        assert_eq!(arg_value(args(&["--cwd"])), None);
        assert_eq!(arg_value(args(&["--cwdx=/tmp", "--other"])), None);
    }

    #[test]
    fn arg_value_last_one_wins() {
        assert_eq!(
            arg_value(args(&["--cwd", "/a", "--cwd=/b"])),
            Some("/b".into())
        );
    }

    #[test]
    fn resolve_falls_back_to_home() {
        let home = Path::new("/home/me");
        assert_eq!(resolve(None, home), home);
        assert_eq!(resolve(Some("/definitely/not/here".into()), home), home);
    }

    #[test]
    fn resolve_returns_absolute_directory() {
        let tmp = std::env::temp_dir().canonicalize().unwrap();
        assert_eq!(resolve(Some(tmp.clone()), Path::new("/home/me")), tmp);
    }

    #[test]
    fn display_shortens_home() {
        let home = Path::new("/Users/me");
        assert_eq!(display(Path::new("/Users/me"), home), "~");
        assert_eq!(display(Path::new("/Users/me/Fil/app"), home), "~/Fil/app");
        assert_eq!(display(Path::new("/tmp"), home), "/tmp");
        assert_eq!(display(Path::new("/Users/meow"), home), "/Users/meow");
    }
}
