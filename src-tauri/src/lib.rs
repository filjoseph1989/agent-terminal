mod cwd;

use tauri::Manager;

const APP_NAME: &str = "Agent Terminal";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let home = app.path().home_dir()?;
            let cwd = cwd::resolve(cwd::arg_value(std::env::args_os().skip(1)), &home);

            let window = app
                .get_webview_window("main")
                .ok_or("main window not found")?;
            window.set_title(&format!("{APP_NAME}: {}", cwd::display(&cwd, &home)))?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
