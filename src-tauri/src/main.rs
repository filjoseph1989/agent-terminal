// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `claude` runs this executable as a hook (see hook.rs); skip starting the app then.
    if std::env::args().nth(1).as_deref() == Some(agent_terminal_lib::HOOK_FLAG) {
        agent_terminal_lib::forward_hook();
        return;
    }
    agent_terminal_lib::run()
}
