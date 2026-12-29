//! A local crash log: Rust panics (with a backtrace) and uncaught errors from the page
//! are appended to `crash.log` in the app's log folder (`~/Library/Logs/<identifier>`
//! on macOS). Nothing is sent anywhere; the page offers to open the file after a crash.

use std::backtrace::Backtrace;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::panic;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

const FILE_NAME: &str = "crash.log";
/// Past this size the log moves to `crash.log.1` (replacing an older one) and starts over.
const MAX_BYTES: u64 = 1024 * 1024;
/// Longest page error kept, in bytes.
const MAX_MESSAGE: usize = 8 * 1024;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

/// `YYYY-MM-DD HH:MM:SS UTC` for seconds since the Unix epoch.
fn format_utc(secs: u64) -> String {
    let days = i64::try_from(secs / 86_400).unwrap_or(0);
    let rest = secs % 86_400;
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC",
        rest / 3_600,
        rest % 3_600 / 60,
        rest % 60
    )
}

fn now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    format_utc(secs)
}

/// Cuts `text` to at most `max` bytes, on a character boundary.
fn truncate(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Appends one entry to the log at `path`, rotating it first when it's too big.
fn append_to(path: &Path, kind: &str, body: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    if fs::metadata(path).is_ok_and(|meta| meta.len() > MAX_BYTES) {
        fs::rename(path, path.with_extension("log.1"))?;
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "[{}] {kind}\n{}\n", now(), body.trim_end())
}

fn append(kind: &str, body: &str) {
    if let Some(path) = LOG_PATH.get() {
        // Logging must never cause a second failure.
        let _ = append_to(path, kind, body);
    }
}

/// Logs panics to `dir/crash.log`, then lets the default hook print them as before.
pub fn install(dir: PathBuf) {
    if LOG_PATH.set(dir.join(FILE_NAME)).is_err() {
        return;
    }
    let default_hook = panic::take_hook();
    panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("unnamed");
        append(
            &format!("panic in thread '{name}'"),
            &format!("{info}\n{}", Backtrace::force_capture()),
        );
        default_hook(info);
    }));
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashLogInfo {
    pub path: String,
    /// Bytes in the log; it grows with every entry, so the page can spot new ones.
    pub size: u64,
}

/// Where the log is and how big it is, creating an empty one so it can be opened.
#[tauri::command]
pub fn crash_log_info() -> Result<CrashLogInfo, String> {
    let path = LOG_PATH.get().ok_or("no crash log folder")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    Ok(CrashLogInfo {
        path: path.to_string_lossy().into_owned(),
        size,
    })
}

/// An uncaught error from the page (message and stack).
#[tauri::command]
pub fn log_page_error(message: String) {
    append("page error", truncate(&message, MAX_MESSAGE));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_utc_dates() {
        assert_eq!(format_utc(0), "1970-01-01 00:00:00 UTC");
        assert_eq!(format_utc(951_782_400), "2000-02-29 00:00:00 UTC");
        assert_eq!(format_utc(1_798_551_045), "2026-12-29 13:30:45 UTC");
    }

    #[test]
    fn truncates_on_a_character_boundary() {
        assert_eq!(truncate("short", 10), "short");
        assert_eq!(truncate("héllo", 2), "h");
        assert_eq!(truncate("héllo", 3), "hé");
    }

    #[test]
    fn appends_entries_and_rotates_a_big_log() {
        let dir = std::env::temp_dir().join("agent-terminal-crash-log");
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join(FILE_NAME);

        append_to(&path, "page error", "boom\n").unwrap();
        append_to(&path, "panic in thread 'main'", "oops").unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("] page error\nboom\n\n["));
        assert!(text.ends_with("] panic in thread 'main'\noops\n\n"));

        fs::write(&path, vec![b'x'; usize::try_from(MAX_BYTES).unwrap() + 1]).unwrap();
        append_to(&path, "page error", "after").unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("after"));
        assert!(path.with_extension("log.1").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
