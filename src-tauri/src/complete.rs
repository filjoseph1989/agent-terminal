//! File path completion for the prompt line.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::State;

use crate::cwd::Dirs;

const MAX_CANDIDATES: usize = 200;

/// Splits `partial` into the folder part (kept as typed) and the name prefix.
fn split(partial: &str) -> (&str, &str) {
    match partial.rfind('/') {
        Some(i) => partial.split_at(i + 1),
        None => ("", partial),
    }
}

/// Resolves the typed folder part against `cwd`, expanding a leading `~`.
fn resolve_dir(dir_part: &str, cwd: &Path, home: &Path) -> PathBuf {
    if dir_part == "~/" {
        home.to_path_buf()
    } else if let Some(rest) = dir_part.strip_prefix("~/") {
        home.join(rest)
    } else {
        cwd.join(dir_part)
    }
}

/// Returns completions for `partial`, each a full replacement for it.
/// Folders end in `/`. Hidden files are only offered when the prefix starts with `.`.
pub fn complete(partial: &str, cwd: &Path, home: &Path) -> Vec<String> {
    let (dir_part, prefix) = split(partial);
    let Ok(entries) = fs::read_dir(resolve_dir(dir_part, cwd, home)) else {
        return Vec::new();
    };
    let show_hidden = prefix.starts_with('.');

    let mut candidates: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            if !name.starts_with(prefix) || (name.starts_with('.') && !show_hidden) {
                return None;
            }
            // `metadata` follows symlinks, so a link to a folder completes as a folder.
            let is_dir = fs::metadata(entry.path()).is_ok_and(|m| m.is_dir());
            Some(format!("{dir_part}{name}{}", if is_dir { "/" } else { "" }))
        })
        .collect();
    candidates.sort();
    candidates.truncate(MAX_CANDIDATES);
    candidates
}

#[tauri::command]
pub fn complete_path(cwd: String, partial: String, dirs: State<'_, Dirs>) -> Vec<String> {
    complete(&partial, Path::new(&cwd), &dirs.home)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh folder with: `alpha.txt`, `alpine/`, `beta.md`, `.hidden`.
    fn fixture(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("agent-terminal-complete-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("alpine")).unwrap();
        for file in ["alpha.txt", "beta.md", ".hidden", "alpine/inner.rs"] {
            fs::write(dir.join(file), "").unwrap();
        }
        dir
    }

    #[test]
    fn completes_names_in_cwd() {
        let dir = fixture("cwd");
        assert_eq!(complete("al", &dir, &dir), ["alpha.txt", "alpine/"]);
        assert_eq!(complete("b", &dir, &dir), ["beta.md"]);
        assert!(complete("zzz", &dir, &dir).is_empty());
    }

    #[test]
    fn keeps_the_typed_folder_part() {
        let dir = fixture("folder");
        assert_eq!(complete("alpine/i", &dir, &dir), ["alpine/inner.rs"]);
        assert_eq!(
            complete("~/alpine/", Path::new("/"), &dir),
            ["~/alpine/inner.rs"]
        );
    }

    #[test]
    fn hides_dotfiles_unless_asked() {
        let dir = fixture("hidden");
        assert!(!complete("", &dir, &dir).contains(&".hidden".to_string()));
        assert_eq!(complete(".h", &dir, &dir), [".hidden"]);
    }
}
