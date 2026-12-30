mod agent;
mod clipboard;
mod closing;
mod complete;
mod crash_log;
mod cwd;
mod files;
mod git;
mod gitbutler;
mod hook;
mod ipc;
mod listing;
mod login_path;
mod pty;
mod settings;
mod shell_integration;
mod watch;
mod window;

use std::ffi::OsString;

use tauri::{Manager, RunEvent, WindowEvent};

use closing::Closing;

use cwd::Dirs;
pub use hook::HOOK_FLAG;
use hook::HookServer;
use pty::PtyManager;
use watch::Watchers;

/// Entry point for hook mode: forwards a Claude Code hook event to the running app.
pub fn forward_hook() {
    hook::forward_stdin();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must come first: a second launch hands its folder to this process and exits.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let home = app.state::<Dirs>().home.clone();
            let launch = window::launch_dir(args.into_iter().skip(1).map(OsString::from), &home);
            if let Err(err) = window::open(app, launch) {
                eprintln!("agent-terminal: could not open a window: {err}");
            }
        }))
        // Opens http(s), mailto and tel links from the terminal (capabilities/default.json).
        .plugin(tauri_plugin_opener::init())
        .manage(PtyManager::default())
        .manage(Watchers::default())
        .manage(Closing::default())
        .menu(closing::app_menu)
        .on_menu_event(closing::on_menu_event)
        .setup(|app| {
            if let Ok(dir) = app.path().app_log_dir() {
                crash_log::install(dir);
            }
            login_path::resolve_in_background();
            let home = app.path().home_dir()?;
            let launch = window::launch_dir(std::env::args_os().skip(1), &home);
            app.manage(Dirs::new(home));
            app.manage(HookServer::start(app.handle().clone())?);
            window::open(app.handle(), launch)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Saves unsaved editor changes first (closing.rs).
            WindowEvent::CloseRequested { api, .. } => {
                if let Some(webview) = window.app_handle().get_webview_window(window.label()) {
                    api.prevent_close();
                    closing::request_close(&webview);
                }
            }
            WindowEvent::Destroyed => {
                window.state::<PtyManager>().kill_window(window.label());
                window.state::<Watchers>().remove(window.label());
                window.state::<Dirs>().forget(window.label());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            cwd::app_info,
            clipboard::copy_text,
            closing::close_ready,
            closing::close_window,
            crash_log::crash_log_info,
            crash_log::log_page_error,
            complete::complete_path,
            files::read_file,
            files::write_file,
            files::save_image,
            listing::list_dir,
            settings::ensure_settings,
            window::set_window_theme,
            git::git_markers,
            gitbutler::git_branch_lines,
            git::git_changed_files,
            git::project_files,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            agent::agent_spawn,
            agent::has_claude_session,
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
