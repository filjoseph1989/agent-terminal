//! GitButler branch colours for the editor panel: which applied GitButler branch last
//! changed each line of a file. Lines come from `git blame` (working tree), and each
//! branch's commits from `but status --json`; lines from commits already on the target
//! branch, or not committed yet, belong to no branch.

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
struct Stack {
    branches: Vec<Branch>,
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
fn parse_status(json: &str) -> Option<Vec<(String, Vec<String>)>> {
    let status: Status = serde_json::from_str(json).ok()?;
    Some(
        status
            .stacks
            .into_iter()
            .flat_map(|stack| stack.branches)
            .map(|branch| {
                let ids = branch.commits.into_iter().map(|c| c.commit_id).collect();
                (branch.name, ids)
            })
            .collect(),
    )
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
fn assign(
    branches: Vec<(String, Vec<String>)>,
    blame: &HashMap<&str, Vec<u32>>,
) -> Vec<BranchLines> {
    branches
        .into_iter()
        .filter_map(|(branch, commits)| {
            let mut lines: Vec<u32> = commits
                .iter()
                .filter_map(|id| blame.get(id.as_str()))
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
    let branches = parse_status(&but_status(Path::new(root.trim()))?)?;
    // Untracked files have no blame: no branch has them yet.
    let Some(porcelain) = git::git(dir, &["blame", "--porcelain", "--", name]) else {
        return Some(Vec::new());
    };
    Some(assign(branches, &parse_blame(&porcelain)))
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
            parse_status(json).unwrap(),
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
            assign(branches, &blame),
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
    fn ignores_content_lines_that_look_like_headers() {
        // Content lines start with a tab, so they never parse as headers.
        let porcelain = format!("{A} 1 1 1\n\t{B} 2 2\n");
        let blame = parse_blame(&porcelain);
        assert_eq!(blame.len(), 1);
        assert_eq!(blame[A], [1]);
    }
}
