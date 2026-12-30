//! The agent pane: the unmodified `claude` CLI running in a PTY, signed in with the user's
//! own account through Anthropic's login. See PLAN.md §3.3 for why.
//!
//! The app never reads or stores Claude credentials. It only adds hooks (through
//! `--settings`, so the user's `~/.claude` files are untouched) and strips API keys from
//! the environment so usage goes to the signed-in account.

use std::fs;
use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::ipc::Channel;
use tauri::{Manager, State, WebviewWindow};

use crate::cwd::Dirs;
use crate::hook::{HOOK_FLAG, HookServer, PTY_ENV, SOCKET_ENV};
use crate::ipc::PtyId;
use crate::pty::PtyManager;

const SETTINGS_FILE: &str = "claude-settings.json";
/// These would make `claude` bill an API account instead of the signed-in subscription.
const API_KEY_VARS: [&str; 2] = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
/// Hook events the app listens to. Each runs `<app> --hook`, which prints nothing.
/// Hooks only run once the folder is trusted, so the first event (`SessionStart`) also
/// tells the app that `claude` is past its startup questions and ready for input.
const HOOK_EVENTS: [&str; 5] = [
    "SessionStart",
    "UserPromptSubmit",
    "Stop",
    "PermissionRequest",
    "Notification",
];
const HOOK_TIMEOUT_SECS: u32 = 5;

/// Quotes `text` for a POSIX shell command line.
fn shell_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

fn settings(hook_command: &str) -> Value {
    let group = json!([{
        "hooks": [{ "type": "command", "command": hook_command, "timeout": HOOK_TIMEOUT_SECS }]
    }]);
    let hooks: serde_json::Map<String, Value> = HOOK_EVENTS
        .iter()
        .map(|event| ((*event).to_string(), group.clone()))
        .collect();
    json!({ "hooks": hooks })
}

fn write_settings(dir: &Path, hook_command: &str) -> Result<std::path::PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(SETTINGS_FILE);
    let text = serde_json::to_string_pretty(&settings(hook_command)).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path)
}

/// The folder Claude Code keeps a project's sessions in: the path with every character
/// other than a letter or digit turned into `-` (`/Users/me/my.app` → `-Users-me-my-app`).
fn sessions_dir(config: &Path, project: &Path) -> PathBuf {
    let name: String = project
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    config.join("projects").join(name)
}

/// Whether `dir` holds a session transcript (`*.jsonl`). Only file names are looked at.
fn has_session_file(dir: &Path) -> bool {
    fs::read_dir(dir).is_ok_and(|entries| {
        entries
            .flatten()
            .any(|entry| entry.path().extension().is_some_and(|ext| ext == "jsonl"))
    })
}

/// Whether Claude Code has an earlier session for the folder `cwd`, so
/// `claude --continue` has something to continue. Reads only folder listings, never
/// session contents or credentials.
#[tauri::command]
pub fn has_claude_session(cwd: String, dirs: State<'_, Dirs>) -> bool {
    let config = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| dirs.home.join(".claude"));
    // `claude` names the folder after its real working directory, symlinks resolved.
    let Ok(project) = fs::canonicalize(&cwd) else {
        return false;
    };
    has_session_file(&sessions_dir(&config, &project))
}

/// How to start `claude`: in which folder, whether to continue the last session there,
/// and the user's extra flags from the settings file.
#[derive(Deserialize)]
pub struct AgentStart {
    cwd: String,
    resume: bool,
    #[serde(default)]
    args: Vec<String>,
}

/// The app's own `--settings` carries the hooks; a second one from the user could drop them.
const RESERVED_FLAG: &str = "--settings";

/// The shell command that starts `claude`: extra flags quoted, the hooks' settings last.
fn claude_command(start: &AgentStart, settings_path: &Path) -> Result<String, String> {
    let mut command = format!("unset {}; exec claude", API_KEY_VARS.join(" "));
    if start.resume {
        command.push_str(" --continue");
    }
    for arg in &start.args {
        if arg == RESERVED_FLAG || arg.starts_with(&format!("{RESERVED_FLAG}=")) {
            return Err(format!("{RESERVED_FLAG} is set by the app"));
        }
        command.push(' ');
        command.push_str(&shell_quote(arg));
    }
    command.push_str(" --settings ");
    command.push_str(&shell_quote(&settings_path.to_string_lossy()));
    Ok(command)
}

/// Starts `claude` in `start.cwd` (the shell's current folder; the window's folder if it
/// isn't a folder), with `--continue` when `start.resume` and the user's flags, inside the user's login shell
/// so their PATH (nvm, Homebrew…) applies. If `claude` is missing the shell exits with
/// status 127.
#[tauri::command]
pub fn agent_spawn(
    window: WebviewWindow,
    manager: State<'_, PtyManager>,
    dirs: State<'_, Dirs>,
    start: AgentStart,
    cols: u16,
    rows: u16,
    on_data: Channel,
) -> Result<PtyId, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let hook_command = format!("{} {HOOK_FLAG}", shell_quote(&exe.to_string_lossy()));
    let cache = window.path().app_cache_dir().map_err(|e| e.to_string())?;
    let settings_path = write_settings(&cache, &hook_command)?;
    let hooks = window
        .try_state::<HookServer>()
        .ok_or("the hook server isn't running, so the app can't follow Claude")?;

    let command = claude_command(&start, &settings_path)?;
    let id = manager.allocate_id();
    let shell = CommandBuilder::new_default_prog().get_shell();
    let mut cmd = CommandBuilder::new(shell);
    // The user's .zshrc may export an API key again, so unset it inside the shell too.
    cmd.args(["-lic", &command]);
    let cwd = Path::new(&start.cwd);
    if cwd.is_absolute() && cwd.is_dir() {
        cmd.cwd(cwd);
    } else {
        cmd.cwd(dirs.launch(window.label()));
    }
    for var in API_KEY_VARS {
        cmd.env_remove(var);
    }
    cmd.env(SOCKET_ENV, &hooks.socket);
    cmd.env(PTY_ENV, id.to_string());

    manager.start(&window, id, cmd, (cols, rows), on_data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_for_the_shell() {
        assert_eq!(
            shell_quote("/Applications/Agent Terminal.app"),
            "'/Applications/Agent Terminal.app'"
        );
        assert_eq!(shell_quote("it's"), r"'it'\''s'");
    }

    #[test]
    fn quotes_extra_flags_and_keeps_the_hooks_settings() {
        let start = |args: &[&str]| AgentStart {
            cwd: "/".into(),
            resume: true,
            args: args.iter().map(|arg| (*arg).to_string()).collect(),
        };
        let path = Path::new("/c/settings.json");
        let command = claude_command(&start(&["--model", "opus; rm -rf ~"]), path).unwrap();
        assert!(command.ends_with(
            "exec claude --continue '--model' 'opus; rm -rf ~' --settings '/c/settings.json'"
        ));
        assert!(claude_command(&start(&["--settings", "x"]), path).is_err());
        assert!(claude_command(&start(&["--settings=x"]), path).is_err());
    }

    #[test]
    fn finds_sessions_by_claude_folder_name() {
        let base = std::env::temp_dir().join("agent-terminal-sessions");
        let _ = fs::remove_dir_all(&base);
        let project = Path::new("/Users/me/my.app");
        let dir = sessions_dir(&base, project);
        assert!(dir.ends_with("projects/-Users-me-my-app"));
        assert!(!has_session_file(&dir));
        fs::create_dir_all(dir.join("memory")).unwrap();
        assert!(!has_session_file(&dir));
        fs::write(dir.join("abc.jsonl"), "").unwrap();
        assert!(has_session_file(&dir));
    }

    #[test]
    fn settings_register_every_hook_event() {
        let value = settings("'/x/agent-terminal' --hook");
        for event in HOOK_EVENTS {
            let handler = &value["hooks"][event][0]["hooks"][0];
            assert_eq!(handler["type"], "command");
            assert_eq!(handler["command"], "'/x/agent-terminal' --hook");
            assert_eq!(handler["timeout"], HOOK_TIMEOUT_SECS);
        }
    }
}
