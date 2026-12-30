//! Opening app windows. Every window is created here (none come from `tauri.conf.json`),
//! each with its own launch folder, shell and Claude session.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::window::Color;
use tauri::{AppHandle, Manager, Theme, WebviewUrl, WebviewWindowBuilder};

use crate::cwd::{self, Dirs};
use crate::settings::{self, ThemeSetting};

const APP_NAME: &str = "Agent Terminal";
/// Labels are `main-1`, `main-2`…; `capabilities/default.json` grants `main-*`.
const LABEL_PREFIX: &str = "main-";
/// `--canvas` in styles.css for each theme, so a new window doesn't flash another colour.
const DARK_BACKGROUND: Color = Color(0x1b, 0x20, 0x29, 0xff);
const LIGHT_BACKGROUND: Color = Color(0xf3, 0xdc, 0xcb, 0xff);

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
        // Shown once its background matches the theme (for "system", known only then).
        .visible(false);
    // The page draws its own title bar (titleBar.ts) under the native window buttons; the
    // title above is still used by Mission Control and the Window menu.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    let window = match builder.build() {
        Ok(window) => window,
        Err(err) => {
            dirs.forget(&label);
            return Err(err);
        }
    };
    let light = match settings::theme(&dirs.home) {
        ThemeSetting::Light => true,
        ThemeSetting::Dark => false,
        ThemeSetting::System => window.theme().is_ok_and(|theme| theme == Theme::Light),
    };
    window.set_background_color(Some(background(light)))?;
    window.show()?;
    window.set_focus()
}

fn background(light: bool) -> Color {
    if light {
        LIGHT_BACKGROUND
    } else {
        DARK_BACKGROUND
    }
}

/// Keeps the window's own background on the page's theme after it changes (shown while
/// resizing and before the page draws).
#[tauri::command]
pub fn set_window_theme(window: tauri::WebviewWindow, light: bool) -> Result<(), String> {
    window
        .set_background_color(Some(background(light)))
        .map_err(|err| err.to_string())
}

/// The launch folder for a command line: `--cwd` if given, else home.
pub fn launch_dir<I: IntoIterator<Item = std::ffi::OsString>>(
    args: I,
    home: &std::path::Path,
) -> PathBuf {
    cwd::resolve(cwd::arg_value(args), home)
}
