//! GitButler branch colours for the editor panel: which applied GitButler branch last
//! changed each line of a file. Lines come from `git blame` (working tree), and each
//! branch's commits from `but status --json`; lines from commits already on the target
//! branch belong to no branch. Lines not committed yet belong to the stack the file's
//! changes are assigned to (its top branch), if they're all assigned to one; else to none.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::git;
use crate::login_path;

/// The lines one branch changed, 1-based, in the file as it is now.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BranchLines {
    pub branch: String,
    pub lines: Vec<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    stacks: Vec<Stack>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stack {
    #[serde(default)]
    assigned_changes: Vec<Change>,
    branches: Vec<Branch>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    file_path: String,
}

/// `git blame`'s id for lines not committed yet.
const UNCOMMITTED: &str = "0000000000000000000000000000000000000000";

/// The applied branches with their commits, and which branch each file's uncommitted
/// changes are assigned to (repo-relative paths).
#[derive(Debug, PartialEq, Eq)]
struct Workspace {
    branches: Vec<(String, Vec<String>)>,
    assigned: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Branch {
    name: String,
    commits: Vec<Commit>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    commit_id: String,
}

/// Applied branches, in `but status` order, each with its commit ids.
fn parse_status(json: &str) -> Option<Workspace> {
    let status: Status = serde_json::from_str(json).ok()?;
    let mut branches = Vec::new();
    // `None` once a file's changes are split over more than one stack.
    let mut assigned: HashMap<String, Option<String>> = HashMap::new();
    for stack in status.stacks {
        // The top branch is listed first; new commits from the changes would go there.
        if let Some(top) = stack.branches.first() {
            for change in &stack.assigned_changes {
                assigned
                    .entry(change.file_path.clone())
                    .and_modify(|owner| {
                        if owner.as_deref() != Some(top.name.as_str()) {
                            *owner = None;
                        }
                    })
                    .or_insert_with(|| Some(top.name.clone()));
            }
        }
        branches.extend(stack.branches.into_iter().map(|branch| {
            let ids = branch.commits.into_iter().map(|c| c.commit_id).collect();
            (branch.name, ids)
        }));
    }
    let assigned = assigned
        .into_iter()
        .filter_map(|(path, owner)| owner.map(|owner| (path, owner)))
        .collect();
    Some(Workspace { branches, assigned })
}

/// Final line numbers for each commit in `git blame --porcelain` output.
fn parse_blame(porcelain: &str) -> HashMap<&str, Vec<u32>> {
    let mut lines: HashMap<&str, Vec<u32>> = HashMap::new();
    for line in porcelain.lines() {
        // Header lines: `<sha> <original line> <final line> [<group size>]`.
        let mut fields = line.split(' ');
        let (Some(sha), Some(_), Some(fin)) = (fields.next(), fields.next(), fields.next()) else {
            continue;
        };
        if sha.len() != 40 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        if let Ok(number) = fin.parse() {
            lines.entry(sha).or_default().push(number);
        }
    }
    lines
}

/// Each branch that changed lines of the file, in `branches` order.
/// Each branch's lines: from its commits, plus the uncommitted ones when the file's
/// changes are assigned to it (`uncommitted_owner`).
fn assign(
    branches: Vec<(String, Vec<String>)>,
    blame: &HashMap<&str, Vec<u32>>,
    uncommitted_owner: Option<&str>,
) -> Vec<BranchLines> {
    branches
        .into_iter()
        .filter_map(|(branch, commits)| {
            let owns_uncommitted = uncommitted_owner == Some(branch.as_str());
            let mut lines: Vec<u32> = commits
                .iter()
                .map(String::as_str)
                .chain(owns_uncommitted.then_some(UNCOMMITTED))
                .filter_map(|id| blame.get(id))
                .flatten()
                .copied()
                .collect();
            lines.sort_unstable();
            (!lines.is_empty()).then_some(BranchLines { branch, lines })
        })
        .collect()
}

/// Runs `but status --json` in `root`.
fn but_status(root: &Path) -> Option<String> {
    let mut command = Command::new("but");
    if let Some(path) = login_path::get() {
        command.env("PATH", path);
    }
    let output = command
        .arg("-C")
        .arg(root)
        .args(["status", "--json"])
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Branch lines for `file`, or `None` outside a GitButler project (or without `but`).
pub fn branch_lines(file: &Path) -> Option<Vec<BranchLines>> {
    let dir = file.parent()?;
    let name = file.file_name()?.to_str()?;
    // GitButler keeps its project state in `.git/gitbutler`.
    if !git::git_dir(dir)?.join("gitbutler").is_dir() {
        return None;
    }
    let root = git::git(dir, &["rev-parse", "--show-toplevel"])?;
    let workspace = parse_status(&but_status(Path::new(root.trim()))?)?;
    // The file as `but status` names it: relative to the repository root.
    let prefix = git::git(dir, &["rev-parse", "--show-prefix"]).unwrap_or_default();
    let relative = format!("{}{name}", prefix.trim());
    // Untracked files have no blame: no branch has them yet.
    let Some(porcelain) = git::git(dir, &["blame", "--porcelain", "--", name]) else {
        return Some(Vec::new());
    };
    Some(assign(
        workspace.branches,
        &parse_blame(&porcelain),
        workspace.assigned.get(&relative).map(String::as_str),
    ))
}

#[tauri::command]
pub async fn git_branch_lines(path: String) -> Option<Vec<BranchLines>> {
    branch_lines(Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const BASE: &str = "cccccccccccccccccccccccccccccccccccccccc";

    #[test]
    fn reads_branches_and_commits_from_but_status() {
        let json = r#"{"uncommittedChanges":[],"stacks":[
            {"cliId":"g0","assignedChanges":[],"branches":[
                {"name":"top","commits":[{"commitId":"aaa","message":"x"}]},
                {"name":"bottom","commits":[]}]},
            {"branches":[{"name":"other","commits":[{"commitId":"bbb"},{"commitId":"ccc"}]}]}]}"#;
        assert_eq!(
            parse_status(json).unwrap().branches,
            [
                ("top".to_string(), vec!["aaa".to_string()]),
                ("bottom".to_string(), vec![]),
                (
                    "other".to_string(),
                    vec!["bbb".to_string(), "ccc".to_string()]
                ),
            ]
        );
        assert!(parse_status("not json").is_none());
    }

    #[test]
    fn assigns_blamed_lines_to_the_branch_owning_the_commit() {
        let porcelain = format!(
            "{A} 1 1 2\nauthor x\n\tone\n{A} 2 2\n\ttwo\n{BASE} 3 3 1\n\tthree\n\
             0000000000000000000000000000000000000000 4 4 1\n\tfour\n{B} 9 5 1\n\tfive\n"
        );
        let blame = parse_blame(&porcelain);
        let branches = vec![
            ("first".to_string(), vec![A.to_string()]),
            ("empty".to_string(), vec!["dddd".to_string()]),
            ("second".to_string(), vec![B.to_string()]),
        ];
        assert_eq!(
            assign(branches, &blame, None),
            [
                BranchLines {
                    branch: "first".into(),
                    lines: vec![1, 2]
                },
                BranchLines {
                    branch: "second".into(),
                    lines: vec![5]
                },
            ]
        );
    }

    #[test]
    fn reads_which_stack_each_file_is_assigned_to() {
        let json = r#"{"stacks":[
            {"assignedChanges":[{"filePath":"a.rs"},{"filePath":"both.rs"}],
             "branches":[{"name":"top","commits":[]},{"name":"bottom","commits":[]}]},
            {"assignedChanges":[{"filePath":"b.rs"},{"filePath":"both.rs"}],
             "branches":[{"name":"other","commits":[]}]}]}"#;
        let assigned = parse_status(json).unwrap().assigned;
        assert_eq!(assigned.len(), 2);
        assert_eq!(assigned["a.rs"], "top");
        assert_eq!(assigned["b.rs"], "other");
    }

    #[test]
    fn gives_uncommitted_lines_to_the_assigned_branch() {
        let porcelain =
            format!("{A} 1 1 1\n\tone\n{UNCOMMITTED} 2 2 2\n\ttwo\n{UNCOMMITTED} 3 3\n\tthree\n");
        let blame = parse_blame(&porcelain);
        let branches = || {
            vec![
                ("first".to_string(), vec![A.to_string()]),
                ("second".to_string(), vec![]),
            ]
        };
        let lines = |owner| {
            assign(branches(), &blame, owner)
                .into_iter()
                .map(|found| (found.branch, found.lines))
                .collect::<Vec<_>>()
        };
        assert_eq!(lines(None), [("first".to_string(), vec![1])]);
        assert_eq!(
            lines(Some("second")),
            [
                ("first".to_string(), vec![1]),
                ("second".to_string(), vec![2, 3])
            ]
        );
        assert_eq!(lines(Some("first")), [("first".to_string(), vec![1, 2, 3])]);
    }

    #[test]
    fn ignores_content_lines_that_look_like_headers() {
        // Content lines start with a tab, so they never parse as headers.
        let porcelain = format!("{A} 1 1 1\n\t{B} 2 2\n");
        let blame = parse_blame(&porcelain);
        assert_eq!(blame.len(), 1);
        assert_eq!(blame[A], [1]);
    }
}
