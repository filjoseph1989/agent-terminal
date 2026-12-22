//! Folder listings for the app's own `ls`: every entry's name and kind (hidden ones and
//! `..` included), so the webview can draw a clean, clickable list, one name per line.

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::cwd::{self, Dirs};
use crate::files::resolve;

/// Huge folders are cut off here; the listing says how many were left out.
const MAX_ENTRIES: usize = 5_000;

#[derive(Debug, Serialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    Dir,
    File,
    /// A file with an execute bit.
    Executable,
    /// Anything else: sockets, pipes, devices, broken symlinks.
    Other,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    /// Absolute path, through the folder as typed (symlinks kept), so `cd` lands there.
    path: String,
    /// What the entry is, after following a symlink: decides what a click does.
    kind: EntryKind,
    symlink: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    /// What the user typed, for headers and errors.
    target: String,
    entries: Vec<Entry>,
    /// Entries left out past [`MAX_ENTRIES`].
    omitted: usize,
    /// Set when the target can't be listed; ready to show.
    error: Option<String>,
}

/// Removes `.` and applies `..` without touching the disk, like the shell's logical `cd`,
/// so a symlinked folder keeps its name in the paths we hand back.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

fn kind_of(path: &Path) -> EntryKind {
    match fs::metadata(path) {
        Ok(meta) if meta.is_dir() => EntryKind::Dir,
        Ok(meta) if meta.is_file() && meta.mode() & 0o111 != 0 => EntryKind::Executable,
        Ok(meta) if meta.is_file() => EntryKind::File,
        _ => EntryKind::Other,
    }
}

/// Describes `path`, or `None` if it vanished meanwhile.
fn entry(name: String, path: &Path) -> Option<Entry> {
    let meta = fs::symlink_metadata(path).ok()?;
    Some(Entry {
        name,
        path: path.to_string_lossy().into_owned(),
        kind: kind_of(path),
        symlink: meta.file_type().is_symlink(),
    })
}

/// Lists `target` (relative to `cwd`, `~` expanded): `..` first, then every entry,
/// hidden ones included. A file target lists just that file, like `ls file`.
fn list(target: &str, cwd: &Path, home: &Path) -> Listing {
    let path = normalize(&resolve(target, cwd, home));
    let mut listing = Listing {
        target: target.to_string(),
        entries: Vec::new(),
        omitted: 0,
        error: None,
    };
    let shown = || cwd::display(&path, home);

    match fs::metadata(&path) {
        Err(_) => listing.error = Some(format!("{}: no such file or folder", shown())),
        Ok(meta) if !meta.is_dir() => {
            listing.entries.extend(entry(target.to_string(), &path));
        }
        Ok(_) => match fs::read_dir(&path) {
            Err(err) => listing.error = Some(format!("{}: {err}", shown())),
            Ok(read) => {
                // `..` to go up a folder; `.` is left out, clicking it would do nothing.
                let parent = normalize(&path.join(".."));
                listing.entries.extend(entry("..".into(), &parent));
                for item in read.flatten() {
                    if listing.entries.len() == MAX_ENTRIES {
                        listing.omitted += 1;
                        continue;
                    }
                    let name = item.file_name().to_string_lossy().into_owned();
                    listing.entries.extend(entry(name, &item.path()));
                }
            }
        },
    }
    listing
}

/// Lists each of `targets` (the folder the shell is in when empty).
#[tauri::command]
pub async fn list_dir(
    cwd: String,
    targets: Vec<String>,
    dirs: State<'_, Dirs>,
) -> Result<Vec<Listing>, ()> {
    let targets = if targets.is_empty() {
        vec![".".to_string()]
    } else {
        targets
    };
    let cwd = Path::new(&cwd);
    Ok(targets
        .iter()
        .map(|target| list(target, cwd, &dirs.home))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};

    fn fixture(name: &str) -> PathBuf {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("agent-terminal-listing-{name}"));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("src")).unwrap();
        fs::write(base.join("README.md"), "hi").unwrap();
        fs::write(base.join(".env"), "x").unwrap();
        fs::write(base.join("run.sh"), "#!/bin/sh").unwrap();
        fs::set_permissions(base.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        symlink(base.join("src"), base.join("link")).unwrap();
        base
    }

    fn find<'a>(listing: &'a Listing, name: &str) -> &'a Entry {
        listing.entries.iter().find(|e| e.name == name).unwrap()
    }

    #[test]
    fn lists_every_entry_with_its_kind() {
        let base = fixture("details");
        let listing = list(".", &base, &base);
        assert_eq!(listing.error, None);
        let mut all: Vec<_> = listing.entries.iter().map(|e| e.name.as_str()).collect();
        all.sort_unstable();
        assert_eq!(all, ["..", ".env", "README.md", "link", "run.sh", "src"]);

        assert_eq!(find(&listing, "README.md").kind, EntryKind::File);
        assert_eq!(find(&listing, "run.sh").kind, EntryKind::Executable);

        let link = find(&listing, "link");
        assert_eq!((link.kind, link.symlink), (EntryKind::Dir, true));
        assert_eq!(link.path, base.join("link").to_string_lossy());

        let up = find(&listing, "..");
        assert_eq!(up.kind, EntryKind::Dir);
        assert_eq!(up.path, base.parent().unwrap().to_string_lossy());
    }

    #[test]
    fn normalizes_like_cd() {
        assert_eq!(normalize(Path::new("/a/./b/../c")), Path::new("/a/c"));
        assert_eq!(normalize(Path::new("/a/b/.")), Path::new("/a/b"));
    }

    #[test]
    fn lists_a_file_or_reports_a_missing_target() {
        let base = fixture("targets");
        let file = list("README.md", &base, &base);
        assert_eq!(file.entries.len(), 1);
        assert_eq!(file.entries[0].name, "README.md");
        let missing = list("nope", &base, &base);
        assert!(missing.error.unwrap().contains("no such file"));
    }
}
