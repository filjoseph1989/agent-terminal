//! Installs the zsh shell integration (see `shell-integration/zsh/`) without touching the
//! user's own dotfiles: zsh is pointed at our folder through `ZDOTDIR`, and our files load
//! the user's real ones before adding the integration.

use std::path::Path;
use std::{fs, io};

use portable_pty::CommandBuilder;

const ZSH_FILES: [(&str, &str); 4] = [
    (
        ".zshenv",
        include_str!("../shell-integration/zsh/zshenv.zsh"),
    ),
    (
        ".zprofile",
        include_str!("../shell-integration/zsh/zprofile.zsh"),
    ),
    (".zshrc", include_str!("../shell-integration/zsh/zshrc.zsh")),
    (
        "integration.zsh",
        include_str!("../shell-integration/zsh/integration.zsh"),
    ),
];

fn is_zsh(shell: &str) -> bool {
    Path::new(shell)
        .file_name()
        .is_some_and(|name| name == "zsh")
}

/// Writes the integration files to `cache_dir` and sets up `cmd` to load them.
/// Returns `false` (and changes nothing) when the shell isn't zsh.
pub fn apply(cmd: &mut CommandBuilder, cache_dir: &Path) -> io::Result<bool> {
    if !is_zsh(&cmd.get_shell()) {
        return Ok(false);
    }

    let dir = cache_dir.join("shell-integration").join("zsh");
    fs::create_dir_all(&dir)?;
    for (name, contents) in ZSH_FILES {
        fs::write(dir.join(name), contents)?;
    }

    // Where the user's own dotfiles live: their ZDOTDIR if set, otherwise home.
    let user_zdotdir = std::env::var_os("ZDOTDIR")
        .or_else(|| std::env::var_os("HOME"))
        .unwrap_or_default();
    cmd.env("AGENT_TERMINAL_USER_ZDOTDIR", user_zdotdir);
    cmd.env("AGENT_TERMINAL_INTEGRATION_DIR", &dir);
    cmd.env("ZDOTDIR", &dir);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_zsh_by_file_name() {
        assert!(is_zsh("/bin/zsh"));
        assert!(is_zsh("/opt/homebrew/bin/zsh"));
        assert!(!is_zsh("/bin/bash"));
        assert!(!is_zsh("/usr/local/bin/zsh-wrapper"));
    }
}
