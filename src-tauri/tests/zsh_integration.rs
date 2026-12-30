//! Runs `shell-integration/zsh/integration.zsh` in a real zsh (skipped where there's
//! none) and checks the prompt hooks the app relies on.

use std::process::Command;

const SCRIPT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/shell-integration/zsh/integration.zsh"
);

const ERASE_ONE_ROW: &str = "\x1b[1A\r\x1b[J";

/// Sources the script in an interactive zsh (its line editor loaded, as when zshrc
/// runs in a terminal) and returns what `code` prints, or `None` without zsh.
fn zsh(code: &str) -> Option<String> {
    let script = format!("zmodload zsh/zle; source \"$1\"; COLUMNS=20; {code}");
    let output = Command::new("zsh")
        .args(["-f", "-i", "-c", &script, "zsh", SCRIPT])
        .output()
        .ok()?;
    assert!(output.status.success(), "zsh failed: {code}");
    Some(String::from_utf8(output.stdout).expect("utf-8 output"))
}

/// What `__at_erase_plain_cd` prints for the command line `command`.
fn erase(command: &str) -> Option<String> {
    zsh(&format!("__at_erase_plain_cd '{command}'"))
}

#[test]
fn waiting_prompt_is_empty() {
    if let Some(out) = zsh("__at_precmd_last >/dev/null; print -rn -- \"[$PROMPT]\"") {
        assert_eq!(out, "[]");
    }
}

#[test]
fn a_command_gets_its_chevron_once_it_runs() {
    if let Some(out) = zsh("zstyle -L zle-line-finish widgets") {
        assert!(out.contains("__at_line_finish"), "{out}");
    }
}

#[test]
fn erases_the_echoed_line_of_a_plain_cd() {
    for command in ["cd", "cd -- /tmp", "  cd foo"] {
        if let Some(out) = erase(command) {
            assert_eq!(out, ERASE_ONE_ROW, "{command}");
        }
    }
}

#[test]
fn erases_every_row_of_a_cd_that_wrapped() {
    if let Some(out) = erase("cd -- /a/very/long/path/that/wraps") {
        assert_eq!(out, "\x1b[2A\r\x1b[J");
    }
}

#[test]
fn keeps_the_echoed_line_of_other_commands() {
    for command in ["cdx", "ls", "cd a; ls", "cd $(pwd)", "cd a | cat"] {
        if let Some(out) = erase(command) {
            assert_eq!(out, "", "{command}");
        }
    }
}
