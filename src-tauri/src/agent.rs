//! The agent pane: the unmodified `claude` CLI running in a PTY, signed in with the user's
//! own account through Anthropic's login. See PLAN.md §3.3 for why.
//!
//! The app never reads or stores Claude credentials. It only adds hooks (through
//! `--settings`, so the user's `~/.claude` files are untouched) and strips API keys from
//! the environment so usage goes to the signed-in account.

use std::fs;
use std::path::Path;

use portable_pty::CommandBuilder;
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

/// Starts `claude` in `cwd` (the shell's current folder; the window's folder if `cwd`
/// isn't a folder), inside the user's login shell so their PATH (nvm, Homebrew…) applies.
/// If `claude` is missing the shell exits with status 127.
#[tauri::command]
pub fn agent_spawn(
    window: WebviewWindow,
    manager: State<'_, PtyManager>,
    dirs: State<'_, Dirs>,
    cwd: String,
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

    let id = manager.allocate_id();
    let shell = CommandBuilder::new_default_prog().get_shell();
    let mut cmd = CommandBuilder::new(shell);
    // The user's .zshrc may export an API key again, so unset it inside the shell too.
    cmd.args([
        "-lic",
        &format!(
            "unset {}; exec claude --settings {}",
            API_KEY_VARS.join(" "),
            shell_quote(&settings_path.to_string_lossy())
        ),
    ]);
    let cwd = Path::new(&cwd);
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
