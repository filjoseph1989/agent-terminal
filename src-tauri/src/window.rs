//! Opening app windows. Every window is created here (none come from `tauri.conf.json`),
//! each with its own launch folder, shell and Claude session.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::cwd::{self, Dirs};

const APP_NAME: &str = "Agent Terminal";
/// Labels are `main-1`, `main-2`…; `capabilities/default.json` grants `main-*`.
const LABEL_PREFIX: &str = "main-";
/// Matches `--canvas` (dark theme) in styles.css, so a new window doesn't flash white.
const BACKGROUND: Color = Color(0x1b, 0x20, 0x29, 0xff);

static NEXT_WINDOW: AtomicU32 = AtomicU32::new(1);

/// Opens a new window whose shell and Claude session start in `launch`.
pub fn open(app: &AppHandle, launch: PathBuf) -> tauri::Result<()> {
    let label = format!(
        "{LABEL_PREFIX}{}",
        NEXT_WINDOW.fetch_add(1, Ordering::Relaxed)
    );
    let dirs = app.state::<Dirs>();
    let title = format!("{APP_NAME}: {}", cwd::display(&launch, &dirs.home));
    // Recorded before the page loads, because the page asks for it at startup.
    dirs.set_launch(&label, launch);

    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::default())
        .title(title)
        .inner_size(1100.0, 720.0)
        .min_inner_size(480.0, 320.0)
        .background_color(BACKGROUND);
    // The page draws its own title bar (titleBar.ts) under the native window buttons; the
    // title above is still used by Mission Control and the Window menu.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    let window = builder.build();
    if window.is_err() {
        dirs.forget(&label);
    }
    window.map(|_| ())
}

/// The launch folder for a command line: `--cwd` if given, else home.
pub fn launch_dir<I: IntoIterator<Item = std::ffi::OsString>>(
    args: I,
    home: &std::path::Path,
) -> PathBuf {
    cwd::resolve(cwd::arg_value(args), home)
}
