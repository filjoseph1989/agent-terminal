//! Watches the file open in the editor panel, plus the git state that colors it.
//! Sends [`FILE_CHANGED_EVENT`] to the window when either changes.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, DebouncedEventBatch, Debouncer, new_debouncer};
use tauri::{Emitter, State, WebviewWindow};

use crate::git;
use crate::ipc::{FILE_CHANGED_EVENT, FileChanged};

const DEBOUNCE: Duration = Duration::from_millis(50);

/// One watcher per window, keyed by window label. Dropping a watcher stops it.
#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, Debouncer<RecommendedWatcher>>>);

impl Watchers {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Debouncer<RecommendedWatcher>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn remove(&self, window: &str) {
        self.lock().remove(window);
    }
}

/// True for changes to the file itself, or to git's index, HEAD or refs (commits,
/// staging, branch switches), which all change the colors.
fn affects(changed: &Path, file: &Path, git_dir: Option<&Path>) -> bool {
    changed == file
        || git_dir.is_some_and(|dir| {
            changed == dir.join("index")
                || changed == dir.join("HEAD")
                || changed.starts_with(dir.join("refs"))
        })
}

/// Starts watching `path` for this window, replacing any earlier watch.
#[tauri::command]
pub fn watch_file(
    window: WebviewWindow,
    watchers: State<'_, Watchers>,
    path: String,
) -> Result<(), String> {
    let file = PathBuf::from(&path);
    let dir = file
        .parent()
        .ok_or_else(|| format!("{path}: has no parent folder"))?
        .to_path_buf();
    let git_dir = git::git_dir(&dir);

    let key = window.label().to_string();
    let label = key.clone();
    let target = file.clone();
    let repo = git_dir.clone();
    let mut debouncer = new_debouncer(DEBOUNCE, move |result: DebounceEventResult| {
        let relevant = match result {
            Ok(DebouncedEventBatch::Events(events)) => events
                .iter()
                .any(|event| affects(&event.path, &target, repo.as_deref())),
            Ok(_) => true,
            Err(_) => false,
        };
        if relevant {
            // The window may have closed meanwhile.
            let _ = window.emit_to(
                &label,
                FILE_CHANGED_EVENT,
                FileChanged { path: path.clone() },
            );
        }
    })
    .map_err(|e| e.to_string())?;

    // Watch the folder, not the file: editors often save by replacing the file.
    debouncer
        .watcher()
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    if let Some(git_dir) = &git_dir {
        // Best effort: without these, colors still refresh when the file itself changes.
        let _ = debouncer
            .watcher()
            .watch(git_dir, RecursiveMode::NonRecursive);
        let _ = debouncer
            .watcher()
            .watch(&git_dir.join("refs"), RecursiveMode::Recursive);
    }

    watchers.lock().insert(key, debouncer);
    Ok(())
}

#[tauri::command]
pub fn unwatch_file(window: WebviewWindow, watchers: State<'_, Watchers>) {
    watchers.remove(window.label());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reacts_to_the_file_and_git_state_only() {
        let file = Path::new("/repo/src/a.rs");
        let git = Some(Path::new("/repo/.git"));
        assert!(affects(file, file, git));
        assert!(affects(Path::new("/repo/.git/index"), file, git));
        assert!(affects(Path::new("/repo/.git/HEAD"), file, git));
        assert!(affects(Path::new("/repo/.git/refs/heads/main"), file, git));
        assert!(!affects(Path::new("/repo/src/b.rs"), file, git));
        assert!(!affects(Path::new("/repo/.git/index.lock"), file, git));
        assert!(!affects(Path::new("/repo/.git/index"), file, None));
    }
}
