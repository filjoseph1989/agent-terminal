mod cwd;

use tauri::Manager;

const APP_NAME: &str = "Agent Terminal";

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let home = app.path().home_dir()?;
            let cwd = cwd::resolve(cwd::arg_value(std::env::args_os().skip(1)), &home);

            let window = app
                .get_webview_window("main")
                .ok_or("main window not found")?;
            window.set_title(&format!("{APP_NAME}: {}", cwd::display(&cwd, &home)))?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![greet])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
