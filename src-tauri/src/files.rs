//! Reading and saving files for the editor panel.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::cwd::{self, Dirs};
use tauri::WebviewWindow;

/// Larger files are refused: the whole file is sent to the webview in one message.
const MAX_BYTES: u64 = 50 * 1024 * 1024;
/// Above this, syntax highlighting is turned off to keep scrolling smooth.
const PLAIN_TEXT_ABOVE: u64 = 5 * 1024 * 1024;
/// How much of the start of a file is checked for NUL bytes to spot binaries.
const BINARY_SNIFF_BYTES: usize = 8 * 1024;
/// Images the editor panel shows as a picture. Keep in step with `assetProtocol.scope` in
/// tauri.conf.json, which lets the page load them.
const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "svg"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContents {
    /// Absolute path, symlinks resolved.
    path: String,
    /// Path for the panel header, with home shortened to `~`.
    display: String,
    text: String,
    /// True when the file is too big for syntax highlighting.
    plain: bool,
    /// True for an image: the page shows the file itself and `text` is empty.
    image: bool,
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| IMAGE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FileErrorKind {
    NotFound,
    NotAFile,
    OutsideProject,
    TooLarge,
    Binary,
    /// The file changed on disk since the editor loaded it.
    Conflict,
    Io,
}

#[derive(Debug, Serialize)]
pub struct FileError {
    kind: FileErrorKind,
    /// Ready to show to the user.
    message: String,
}

impl FileError {
    fn new(kind: FileErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

/// Resolves what the user typed against the shell's current folder, expanding `~`.
pub(crate) fn resolve(input: &str, cwd: &Path, home: &Path) -> PathBuf {
    match input.strip_prefix('~') {
        Some("") => home.to_path_buf(),
        Some(rest) if rest.starts_with('/') => home.join(&rest[1..]),
        _ => cwd.join(input),
    }
}

fn read(
    input: &str,
    cwd: &Path,
    root: &Path,
    home: &Path,
    allow_outside: bool,
) -> Result<FileContents, FileError> {
    let shown = |path: &Path| cwd::display(path, home);
    let requested = resolve(input, cwd, home);

    let path = requested.canonicalize().map_err(|_| {
        FileError::new(
            FileErrorKind::NotFound,
            format!("{}: no such file", shown(&requested)),
        )
    })?;
    let meta = fs::metadata(&path)
        .map_err(|e| FileError::new(FileErrorKind::Io, format!("{}: {e}", shown(&path))))?;
    if !meta.is_file() {
        return Err(FileError::new(
            FileErrorKind::NotAFile,
            format!("{}: not a file", shown(&path)),
        ));
    }

    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    if !allow_outside && !path.starts_with(&root) {
        return Err(FileError::new(
            FileErrorKind::OutsideProject,
            format!(
                "{} is outside {}. Add `-f` to open it anyway.",
                shown(&path),
                shown(&root)
            ),
        ));
    }

    // The page loads images itself (asset protocol), so their bytes aren't sent here.
    if is_image(&path) {
        return Ok(FileContents {
            display: shown(&path),
            path: path.to_string_lossy().into_owned(),
            text: String::new(),
            plain: false,
            image: true,
        });
    }

    if meta.len() > MAX_BYTES {
        return Err(FileError::new(
            FileErrorKind::TooLarge,
            format!(
                "{}: {} MB is over the {} MB limit",
                shown(&path),
                meta.len() / (1024 * 1024),
                MAX_BYTES / (1024 * 1024)
            ),
        ));
    }

    let bytes = fs::read(&path)
        .map_err(|e| FileError::new(FileErrorKind::Io, format!("{}: {e}", shown(&path))))?;
    if bytes.iter().take(BINARY_SNIFF_BYTES).any(|&b| b == 0) {
        return Err(FileError::new(
            FileErrorKind::Binary,
            format!("{}: binary file", shown(&path)),
        ));
    }

    Ok(FileContents {
        display: shown(&path),
        path: path.to_string_lossy().into_owned(),
        text: String::from_utf8_lossy(&bytes).into_owned(),
        plain: meta.len() > PLAIN_TEXT_ABOVE,
        image: false,
    })
}

/// Saves `text` to `path` (an absolute path the editor loaded). When `base` is given and
/// the file on disk no longer matches it, nothing is written and the error is `Conflict`.
fn write(path: &Path, text: &str, base: Option<&str>, home: &Path) -> Result<(), FileError> {
    let shown = cwd::display(path, home);
    let io = |e: std::io::Error| FileError::new(FileErrorKind::Io, format!("{shown}: {e}"));

    let meta = fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            FileError::new(FileErrorKind::NotFound, format!("{shown}: deleted on disk"))
        }
        _ => io(e),
    })?;
    if !meta.is_file() {
        return Err(FileError::new(
            FileErrorKind::NotAFile,
            format!("{shown}: not a file"),
        ));
    }
    let current = fs::read(path).map_err(io)?;
    // The editor shows invalid UTF-8 as U+FFFD; saving would silently corrupt those bytes.
    let Ok(current) = std::str::from_utf8(&current) else {
        return Err(FileError::new(
            FileErrorKind::Io,
            format!("{shown}: not UTF-8 text, so it can't be saved safely"),
        ));
    };
    if base.is_some_and(|base| base != current) {
        return Err(FileError::new(
            FileErrorKind::Conflict,
            format!("{shown} changed on disk"),
        ));
    }

    // Write a temporary file next to it, then rename over it: a crash or full disk
    // never leaves a half-written file. Keeps the original permissions.
    let dir = path
        .parent()
        .ok_or_else(|| io(std::io::ErrorKind::InvalidInput.into()))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let temp = dir.join(format!(".{name}.agent-terminal-{}.tmp", std::process::id()));
    let result = (|| {
        let mut file = File::create(&temp)?;
        file.write_all(text.as_bytes())?;
        file.set_permissions(meta.permissions())?;
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(io)
}

/// Saves a file from the editor panel. `path` is the absolute path `read_file` returned
/// (symlinks resolved, so the link's target is what gets written).
#[tauri::command]
pub async fn write_file(
    path: String,
    text: String,
    base: Option<String>,
    dirs: State<'_, Dirs>,
) -> Result<(), FileError> {
    let path = Path::new(&path);
    if !path.is_absolute() {
        return Err(FileError::new(
            FileErrorKind::Io,
            format!("{}: not an absolute path", path.display()),
        ));
    }
    write(path, &text, base.as_deref(), &dirs.home)
}

/// Image types a paste may save, by file extension.
const PASTE_EXTENSIONS: [&str; 4] = ["png", "jpg", "gif", "webp"];
/// Pasted images get the first free name of `image.png`, `image-1.png`, `image-2.png`, …
const MAX_IMAGE_NAMES: usize = 1000;

/// Decodes `%XX` escapes (as `encodeURIComponent` writes them). `None` if malformed.
fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Writes `bytes` into `dir` under the first free image name and returns that name.
/// Never overwrites: each name is claimed with an exclusive create.
fn save_image_in(dir: &Path, extension: &str, bytes: &[u8]) -> io::Result<String> {
    for n in 0..MAX_IMAGE_NAMES {
        let name = match n {
            0 => format!("image.{extension}"),
            n => format!("image-{n}.{extension}"),
        };
        let path = dir.join(&name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                let written = file.write_all(bytes).and_then(|()| file.sync_all());
                if written.is_err() {
                    let _ = fs::remove_file(&path);
                }
                return written.map(|()| name);
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
            Err(err) => return Err(err),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "too many image files in this folder",
    ))
}

/// Saves an image pasted into the editor next to the open file. The body is the raw
/// image; the `x-doc` header is the file's absolute path (percent-encoded) and `x-ext`
/// the image type. Returns the new image's file name.
#[tauri::command]
pub async fn save_image(request: tauri::ipc::Request<'_>) -> Result<String, FileError> {
    let invalid = |what: &str| FileError::new(FileErrorKind::Io, format!("paste: {what}"));
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(percent_decode)
    };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(invalid("expected raw image bytes"));
    };
    if bytes.is_empty() || bytes.len() as u64 > MAX_BYTES {
        return Err(invalid("the image is empty or too large"));
    }
    let extension = header("x-ext")
        .filter(|ext| PASTE_EXTENSIONS.contains(&ext.as_str()))
        .ok_or_else(|| invalid("unsupported image type"))?;
    let doc = header("x-doc")
        .map(PathBuf::from)
        .filter(|doc| doc.is_absolute())
        .ok_or_else(|| invalid("missing file path"))?;
    let dir = doc.parent().ok_or_else(|| invalid("missing file path"))?;
    save_image_in(dir, &extension, bytes).map_err(|err| {
        FileError::new(
            FileErrorKind::Io,
            format!("Couldn't save the pasted image: {err}"),
        )
    })
}

/// Reads a text file for the editor panel. `path` is relative to the shell's `cwd`.
/// Async so a slow disk can't freeze the UI.
#[tauri::command]
pub async fn read_file(
    cwd: String,
    path: String,
    allow_outside: bool,
    window: WebviewWindow,
    dirs: State<'_, Dirs>,
) -> Result<FileContents, FileError> {
    let root = dirs.launch(window.label());
    read(&path, Path::new(&cwd), &root, &dirs.home, allow_outside)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `<tmp>/<name>/project/{notes.md, data.bin}` and `<tmp>/<name>/outside.txt`.
    /// Returns (home, project); the project folder is also the launch folder.
    fn fixture(name: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("agent-terminal-files-{name}"));
        let _ = fs::remove_dir_all(&base);
        let project = base.join("project");
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("notes.md"), "# hi\n").unwrap();
        fs::write(project.join("data.bin"), [1, 0, 2]).unwrap();
        fs::write(project.join("shot.PNG"), [0x89, b'P', b'N', b'G', 0]).unwrap();
        fs::write(base.join("outside.txt"), "x").unwrap();
        (base, project)
    }

    fn kind(result: Result<FileContents, FileError>) -> FileErrorKind {
        result.unwrap_err().kind
    }

    #[test]
    fn reads_a_text_file_relative_to_cwd() {
        let (home, project) = fixture("text");
        let file = read("notes.md", &project, &project, &home, false).unwrap();
        assert_eq!(file.text, "# hi\n");
        assert_eq!(file.display, "~/project/notes.md");
        assert!(!file.plain);
    }

    #[test]
    fn marks_images_instead_of_refusing_them_as_binary() {
        let (home, project) = fixture("image");
        let file = read("shot.PNG", &project, &project, &home, false).unwrap();
        assert!(file.image);
        assert!(file.text.is_empty());
        assert!(
            !read("notes.md", &project, &project, &home, false)
                .unwrap()
                .image
        );
        assert_eq!(
            kind(read("data.bin", &project, &project, &home, false)),
            FileErrorKind::Binary
        );
    }

    #[test]
    fn expands_home() {
        let (home, project) = fixture("home");
        assert!(read("~/project/notes.md", &project, &project, &home, false).is_ok());
    }

    #[test]
    fn refuses_missing_folders_and_binaries() {
        let (home, project) = fixture("refuse");
        assert_eq!(
            kind(read("nope.txt", &project, &project, &home, false)),
            FileErrorKind::NotFound
        );
        assert_eq!(
            kind(read(".", &project, &project, &home, false)),
            FileErrorKind::NotAFile
        );
        assert_eq!(
            kind(read("data.bin", &project, &project, &home, false)),
            FileErrorKind::Binary
        );
    }

    #[test]
    fn asks_before_reading_outside_the_project() {
        let (home, project) = fixture("outside");
        assert_eq!(
            kind(read("../outside.txt", &project, &project, &home, false)),
            FileErrorKind::OutsideProject
        );
        assert!(read("../outside.txt", &project, &project, &home, true).is_ok());
    }

    #[test]
    fn writes_keeping_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let (home, project) = fixture("write");
        let file = project.join("notes.md");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        let base = fs::read_to_string(&file).unwrap();
        write(&file, "saved", Some(&base), &home).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "saved");
        let mode = fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o640);
        let leftovers = fs::read_dir(&project)
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .ends_with(".tmp")
            })
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn refuses_to_overwrite_changes_on_disk() {
        let (home, project) = fixture("conflict");
        let file = project.join("notes.md");
        let err = write(&file, "mine", Some("what I loaded"), &home).unwrap_err();
        assert_eq!(err.kind, FileErrorKind::Conflict);
        assert_ne!(fs::read_to_string(&file).unwrap(), "mine");
        // Without a base ("keep mine"), it overwrites.
        write(&file, "mine", None, &home).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "mine");
    }

    #[test]
    fn decodes_percent_escapes() {
        assert_eq!(
            percent_decode("%2FUsers%2Ffil%2Fmy%20notes.md").as_deref(),
            Some("/Users/fil/my notes.md")
        );
        assert_eq!(percent_decode("caf%C3%A9").as_deref(), Some("café"));
        assert_eq!(percent_decode("bad%2"), None);
        assert_eq!(percent_decode("bad%zz"), None);
    }

    #[test]
    fn saves_pasted_images_under_free_names() {
        let (_, project) = fixture("images");
        assert_eq!(save_image_in(&project, "png", b"one").unwrap(), "image.png");
        assert_eq!(
            save_image_in(&project, "png", b"two").unwrap(),
            "image-1.png"
        );
        assert_eq!(
            save_image_in(&project, "jpg", b"three").unwrap(),
            "image.jpg"
        );
        assert_eq!(fs::read(project.join("image.png")).unwrap(), b"one");
        assert_eq!(fs::read(project.join("image-1.png")).unwrap(), b"two");
    }

    #[test]
    fn refuses_files_that_are_not_utf8() {
        let (home, project) = fixture("latin1");
        let file = project.join("latin1.txt");
        fs::write(&file, [b'c', b'a', b'f', 0xe9]).unwrap();
        let err = write(&file, "x", None, &home).unwrap_err();
        assert_eq!(err.kind, FileErrorKind::Io);
        assert_eq!(fs::read(&file).unwrap(), [b'c', b'a', b'f', 0xe9]);
    }
}
