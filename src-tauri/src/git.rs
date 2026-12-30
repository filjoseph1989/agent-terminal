//! Git change information for the editor panel. Shells out to the `git` CLI, so results
//! match what the user sees in their terminal (and GitButler's plain git repo underneath).

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::State;

use crate::cwd::{self, Dirs};
use crate::login_path;

/// 1-based line numbers of uncommitted changes, compared with `HEAD`.
#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChangeMarkers {
    pub added: Vec<u32>,
    pub modified: Vec<u32>,
    /// Lines that have deleted lines right after them; `0` means before the first line.
    pub deleted_after: Vec<u32>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    /// Path relative to the repo root.
    pub display: String,
    /// Two-letter `git status --porcelain` code, e.g. ` M`, `A `, `??`.
    pub status: String,
}

/// Runs git in `dir`; returns stdout when it succeeds.
pub fn git(dir: &Path, args: &[&str]) -> Option<String> {
    let mut command = Command::new("git");
    // Never take optional locks (e.g. `status` refreshing the index): we run in the
    // background, and an index write would trigger our own watcher again.
    command.env("GIT_OPTIONAL_LOCKS", "0");
    if let Some(path) = login_path::get() {
        command.env("PATH", path);
    }
    let output = command.arg("-C").arg(dir).args(args).output().ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The repository's `.git` folder (works for worktrees too), symlinks resolved.
pub fn git_dir(dir: &Path) -> Option<PathBuf> {
    let out = git(dir, &["rev-parse", "--absolute-git-dir"])?;
    PathBuf::from(out.trim()).canonicalize().ok()
}

/// Parses `12,3` or `12` from a hunk header into (start, count).
fn parse_range(range: &str) -> Option<(u32, u32)> {
    match range.split_once(',') {
        Some((start, count)) => Some((start.parse().ok()?, count.parse().ok()?)),
        None => Some((range.parse().ok()?, 1)),
    }
}

/// Turns `git diff -U0` output into line markers.
pub fn parse_hunks(diff: &str) -> ChangeMarkers {
    let mut markers = ChangeMarkers::default();
    for line in diff.lines() {
        let Some(header) = line.strip_prefix("@@ -") else {
            continue;
        };
        let mut parts = header.split_whitespace();
        let (Some(old), Some(new)) = (parts.next(), parts.next()) else {
            continue;
        };
        let (Some((_, old_count)), Some((new_start, new_count))) = (
            parse_range(old),
            new.strip_prefix('+').and_then(parse_range),
        ) else {
            continue;
        };

        let lines = new_start..new_start + new_count;
        match (old_count, new_count) {
            (0, _) => markers.added.extend(lines),
            (_, 0) => markers.deleted_after.push(new_start),
            _ => markers.modified.extend(lines),
        }
    }
    markers
}

fn all_added(file: &Path) -> ChangeMarkers {
    let lines = fs::read_to_string(file).map_or(0, |text| text.lines().count());
    ChangeMarkers {
        added: (1..=u32::try_from(lines).unwrap_or(u32::MAX)).collect(),
        ..ChangeMarkers::default()
    }
}

/// Markers for `file`, or `None` when it isn't inside a git repository.
pub fn markers(file: &Path) -> Option<ChangeMarkers> {
    let dir = file.parent()?;
    let name = file.file_name()?.to_str()?;
    git(dir, &["rev-parse", "--is-inside-work-tree"])?;

    if git(dir, &["ls-files", "--error-unmatch", "--", name]).is_none() {
        // Untracked: everything is new, unless git ignores the file.
        let ignored = git(dir, &["check-ignore", "-q", "--", name]).is_some();
        return Some(if ignored {
            ChangeMarkers::default()
        } else {
            all_added(file)
        });
    }
    if git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_none() {
        // Tracked in a repo with no commits yet.
        return Some(all_added(file));
    }

    let diff = git(
        dir,
        &[
            "diff",
            "-U0",
            "--no-color",
            "--no-ext-diff",
            "HEAD",
            "--",
            name,
        ],
    )?;
    Some(parse_hunks(&diff))
}

/// Parses `git status --porcelain=v1 -z` output.
pub fn parse_status(output: &str, root: &Path) -> Vec<ChangedFile> {
    let mut files = Vec::new();
    let mut entries = output.split('\0').filter(|entry| !entry.is_empty());
    while let Some(entry) = entries.next() {
        let (Some(status), Some(path)) = (entry.get(..2), entry.get(3..)) else {
            continue;
        };
        // Renames and copies are followed by the original path, which we skip.
        if status.starts_with(['R', 'C']) {
            entries.next();
        }
        files.push(ChangedFile {
            path: root.join(path).to_string_lossy().into_owned(),
            display: path.to_string(),
            status: status.to_string(),
        });
    }
    files
}

#[tauri::command]
pub async fn git_markers(path: String) -> Option<ChangeMarkers> {
    markers(Path::new(&path))
}

/// `git status` arguments: the whole repository, where a new folder shows as one entry;
/// or every file inside `folder` (relative to the repository root), one by one.
fn status_args(folder: Option<&str>) -> Vec<&str> {
    let mut args = vec!["status", "--porcelain=v1", "-z"];
    if let Some(folder) = folder {
        args.extend(["--untracked-files=all", "--", folder]);
    }
    args
}

/// Uncommitted files in the repository containing `cwd`, or only those inside `folder`.
#[tauri::command]
pub async fn git_changed_files(
    cwd: String,
    folder: Option<String>,
    dirs: State<'_, Dirs>,
) -> Result<Vec<ChangedFile>, String> {
    let dir = Path::new(&cwd);
    let not_a_repo = || {
        format!(
            "{} isn't inside a git repository. Go into a project folder to see its changes.",
            cwd::display(dir, &dirs.home)
        )
    };
    let root = git(dir, &["rev-parse", "--show-toplevel"]).ok_or_else(not_a_repo)?;
    let root = PathBuf::from(root.trim());
    let status = git(&root, &status_args(folder.as_deref())).ok_or_else(not_a_repo)?;
    Ok(parse_status(&status, &root))
}

/// At most this many files go to the ⌘K palette; huge repos are cut short.
const MAX_PROJECT_FILES: usize = 20_000;

/// Splits `git ls-files -z` output into paths, at most `limit` of them.
fn parse_file_list(out: &str, limit: usize) -> Vec<String> {
    out.split('\0')
        .filter(|path| !path.is_empty())
        .take(limit)
        .map(str::to_owned)
        .collect()
}

/// Files under `cwd` for the ⌘K palette, relative to it: tracked plus untracked ones git
/// doesn't ignore. Empty outside a git repository.
#[tauri::command]
pub async fn project_files(cwd: String) -> Vec<String> {
    git(
        Path::new(&cwd),
        &[
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "-z",
        ],
    )
    .map(|out| parse_file_list(&out, MAX_PROJECT_FILES))
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_the_file_list_and_caps_it() {
        assert_eq!(
            parse_file_list("a.md\0src/b.ts\0", 10),
            ["a.md", "src/b.ts"]
        );
        assert_eq!(parse_file_list("a\0b\0c\0", 2), ["a", "b"]);
        assert!(parse_file_list("", 10).is_empty());
    }

    #[test]
    fn parses_added_modified_and_deleted_hunks() {
        let diff = "\
diff --git a/f b/f
--- a/f
+++ b/f
@@ -0,0 +1,2 @@
+new
+new
@@ -5 +7 @@ fn main() {
-old
+changed
@@ -9,2 +10,0 @@
-gone
-gone
@@ -20,1 +20,3 @@
-a
+b
+c
+d
";
        assert_eq!(
            parse_hunks(diff),
            ChangeMarkers {
                added: vec![1, 2],
                modified: vec![7, 20, 21, 22],
                deleted_after: vec![10],
            }
        );
    }

    #[test]
    fn deletion_at_the_top_is_line_zero() {
        assert_eq!(parse_hunks("@@ -1 +0,0 @@\n-x\n").deleted_after, vec![0]);
    }

    #[test]
    fn ignores_garbage() {
        assert_eq!(
            parse_hunks("@@ -x +y @@\nnot a diff"),
            ChangeMarkers::default()
        );
    }

    #[test]
    fn lists_a_folder_file_by_file() {
        assert_eq!(status_args(None), ["status", "--porcelain=v1", "-z"]);
        assert_eq!(
            status_args(Some("src/new/")),
            [
                "status",
                "--porcelain=v1",
                "-z",
                "--untracked-files=all",
                "--",
                "src/new/"
            ]
        );
    }

    #[test]
    fn parses_porcelain_status_with_renames() {
        let out = " M src/a.rs\0?? new file.txt\0R  b.rs\0old b.rs\0";
        let files = parse_status(out, Path::new("/repo"));
        let summary: Vec<_> = files
            .iter()
            .map(|f| (f.status.as_str(), f.display.as_str(), f.path.as_str()))
            .collect();
        assert_eq!(
            summary,
            [
                (" M", "src/a.rs", "/repo/src/a.rs"),
                ("??", "new file.txt", "/repo/new file.txt"),
                ("R ", "b.rs", "/repo/b.rs"),
            ]
        );
    }

    #[test]
    fn marks_untracked_and_changed_lines_in_a_real_repo() {
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join("agent-terminal-git-markers");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let run = |args: &[&str]| git(&dir, args).expect("git command failed");
        run(&["init", "-q"]);
        run(&["config", "user.email", "test@example.com"]);
        run(&["config", "user.name", "Test"]);
        run(&["config", "commit.gpgsign", "false"]);

        let file = dir.join("a.txt");
        fs::write(&file, "one\ntwo\nthree\n").unwrap();
        assert_eq!(markers(&file).unwrap().added, [1, 2, 3]);

        run(&["add", "a.txt"]);
        run(&["commit", "-q", "-m", "init"]);
        assert_eq!(markers(&file).unwrap(), ChangeMarkers::default());

        fs::write(&file, "one\nTWO\nthree\nfour\n").unwrap();
        let changed = markers(&file).unwrap();
        assert_eq!((changed.modified, changed.added), (vec![2], vec![4]));

        assert!(markers(Path::new("/")).is_none());
    }
}
