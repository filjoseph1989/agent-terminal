//! Closing windows and quitting without losing unsaved editor changes.
//!
//! The close button, ⌘W and the app's own Quit item (⌘Q) don't close a window at once:
//! the page is asked to save first (`SAVE_EVENT`) and answers with `close_ready`. If it
//! can't save, it keeps the window open and warns; the next close goes through. A page
//! that never answers (hung) is closed anyway after `ANSWER_TIMEOUT`.
//!
//! macOS's standard Quit item ends the app without asking anyone, so `app_menu` swaps it
//! for one that goes through the same path.

use std::collections::HashSet;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use tauri::menu::{Menu, MenuEvent, MenuItem};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};

/// Sent to a window that is about to close; the page saves and calls `close_ready`.
const SAVE_EVENT: &str = "save-before-close";
const QUIT_ID: &str = "quit";
/// How long a page gets to answer before its window is closed regardless.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(10);

/// Windows asked to save that haven't answered yet.
#[derive(Default)]
pub struct Closing {
    waiting: Mutex<HashSet<String>>,
}

impl Closing {
    /// Records that `label` was asked; false if it already was (a second click while saving).
    fn start(&self, label: &str) -> bool {
        lock(&self.waiting).insert(label.to_owned())
    }

    /// Records the answer; false if `label` wasn't waiting (e.g. the timeout came first).
    fn finish(&self, label: &str) -> bool {
        lock(&self.waiting).remove(label)
    }
}

fn lock(waiting: &Mutex<HashSet<String>>) -> std::sync::MutexGuard<'_, HashSet<String>> {
    // The set stays valid even if a holder panicked.
    waiting
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Asks `window`'s page to save before it closes (close button, ⌘W, Quit).
pub fn request_close<R: Runtime>(window: &WebviewWindow<R>) {
    let closing = window.state::<Closing>();
    let label = window.label().to_owned();
    if !closing.start(&label) {
        return;
    }
    if window.emit_to(&label, SAVE_EVENT, ()).is_err() {
        closing.finish(&label);
        destroy(window);
        return;
    }
    let app = window.app_handle().clone();
    thread::spawn(move || {
        thread::sleep(ANSWER_TIMEOUT);
        if !app.state::<Closing>().finish(&label) {
            return;
        }
        if let Some(window) = app.get_webview_window(&label) {
            destroy(&window);
        }
    });
}

/// The page's answer to `SAVE_EVENT`: close the window, or keep it (`keep`: changes it
/// couldn't save, now shown as a warning). A kept window also keeps the app running.
#[tauri::command]
pub fn close_ready(window: WebviewWindow, keep: bool) {
    if window.state::<Closing>().finish(window.label()) && !keep {
        destroy(&window);
    }
}

/// Quit: asks every window to save and close; the app ends with the last one.
fn quit<R: Runtime>(app: &AppHandle<R>) {
    let windows = app.webview_windows();
    if windows.is_empty() {
        app.exit(0);
        return;
    }
    for window in windows.values() {
        request_close(window);
    }
}

/// Closes the window without asking again (`destroy` skips `CloseRequested`).
fn destroy<R: Runtime>(window: &WebviewWindow<R>) {
    if let Err(err) = window.destroy() {
        eprintln!("agent-terminal: could not close {}: {err}", window.label());
    }
}

/// The standard menu, with Quit (⌘Q) replaced by one that saves first.
pub fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    #[cfg(target_os = "macos")]
    if let Some(app_menu) = menu.items()?.first().and_then(|item| item.as_submenu()) {
        // The standard app menu ends with the predefined Quit item.
        let last = app_menu.items()?.len().saturating_sub(1);
        app_menu.remove_at(last)?;
        let name = &app.package_info().name;
        app_menu.append(&MenuItem::with_id(
            app,
            QUIT_ID,
            format!("Quit {name}"),
            true,
            Some("CmdOrCtrl+Q"),
        )?)?;
    }
    Ok(menu)
}

/// Menu clicks: only the Quit item is ours.
pub fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    if event.id() == QUIT_ID {
        quit(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_is_asked_once_and_answers_once() {
        let closing = Closing::default();
        assert!(closing.start("main-1"));
        assert!(!closing.start("main-1"));
        assert!(closing.finish("main-1"));
        assert!(!closing.finish("main-1"));
    }

    #[test]
    fn an_answer_after_the_timeout_is_ignored() {
        let closing = Closing::default();
        closing.start("main-1");
        assert!(closing.finish("main-1")); // the timeout
        assert!(!closing.finish("main-1")); // the late answer
    }
}
