mod complete;
mod cwd;
mod files;
mod ipc;
mod pty;
mod shell_integration;

use tauri::{Manager, RunEvent, WindowEvent};

use cwd::Dirs;
use pty::PtyManager;

const APP_NAME: &str = "Agent Terminal";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PtyManager::default())
        .setup(|app| {
            let home = app.path().home_dir()?;
            let cwd = cwd::resolve(cwd::arg_value(std::env::args_os().skip(1)), &home);

            let window = app
                .get_webview_window("main")
                .ok_or("main window not found")?;
            window.set_title(&format!("{APP_NAME}: {}", cwd::display(&cwd, &home)))?;

            app.manage(Dirs { launch: cwd, home });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                window.state::<PtyManager>().kill_window(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            cwd::app_info,
            complete::complete_path,
            files::read_file,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<PtyManager>().kill_all();
            }
        });
}
