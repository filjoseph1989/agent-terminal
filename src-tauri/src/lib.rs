mod agent;
mod complete;
mod cwd;
mod files;
mod git;
mod hook;
mod ipc;
mod pty;
mod shell_integration;
mod watch;

use tauri::{Manager, RunEvent, WindowEvent};

use cwd::Dirs;
pub use hook::HOOK_FLAG;
use hook::HookServer;
use pty::PtyManager;
use watch::Watchers;

const APP_NAME: &str = "Agent Terminal";

/// Entry point for hook mode: forwards a Claude Code hook event to the running app.
pub fn forward_hook() {
    hook::forward_stdin();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PtyManager::default())
        .manage(Watchers::default())
        .setup(|app| {
            let home = app.path().home_dir()?;
            let cwd = cwd::resolve(cwd::arg_value(std::env::args_os().skip(1)), &home);

            let window = app
                .get_webview_window("main")
                .ok_or("main window not found")?;
            window.set_title(&format!("{APP_NAME}: {}", cwd::display(&cwd, &home)))?;

            app.manage(Dirs { launch: cwd, home });
            app.manage(HookServer::start(app.handle().clone())?);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                window.state::<PtyManager>().kill_window(window.label());
                window.state::<Watchers>().remove(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            cwd::app_info,
            complete::complete_path,
            files::read_file,
            git::git_markers,
            git::git_changed_files,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            agent::agent_spawn,
            watch::watch_file,
            watch::unwatch_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<PtyManager>().kill_all();
                if let Some(hooks) = app.try_state::<HookServer>() {
                    hooks.shutdown();
                }
            }
        });
}
