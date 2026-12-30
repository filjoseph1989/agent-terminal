# Agent Terminal

A macOS terminal with Claude built in. You type everything on one prompt line: shell commands run in your real zsh, built-in commands open a fast editor panel, and plain English goes to Claude.

Claude is the unmodified `claude` CLI (Claude Code), running in its own pane and signed in with your own Claude account. The app never reads or stores Claude credentials.

Built with Tauri 2 (Rust) and TypeScript, using xterm.js and CodeMirror 6.

## Features

### Prompt line

- **One input, three destinations.** Each line is routed to the shell, a built-in or Claude. A badge shows where it will go before you press Enter.
  - `!cmd` always runs in the shell; `?text` or `@claude text` always goes to Claude.
  - Known commands, shell builtins and paths (`./x`) go to the shell; other text goes to Claude.
  - A sentence that merely starts with a command word ("open a pull request for this", "make the button blue") still goes to Claude: three or more words, nothing shell-like, and everyday English or a `?` at the end.
  - `yes` on its own (or "yes please") is an answer for Claude, not the `yes` command that prints `y` forever. Piped, like `yes | rm -i *`, it still runs in the shell; `!yes` always does.
  - **Ctrl+Space** cycles the mode: auto → shell → agent. `mode shell|agent|auto` sets it.
- **History:** ↑ / ↓ step through earlier lines, saved per launch folder.
- **⌘K command palette:** type a few letters to find an action (new Claude session, show changes, mode, text size…, each with its shortcut), a recently opened file, or any file in the project (git-tracked and untracked, not ignored). ↑ / ↓ to pick, Enter to run or open, Esc to close.
- **Tab completion** for paths; candidates are listed above the prompt.
- **Status at a glance:** the current folder in the title bar, a red `✗ code` after a failed command, and Claude's state (`● Claude working…`, `● Claude needs you`).
- **Interactive programs just work:** while a command runs (vim, less, top, ssh), keys go straight to it; the prompt line comes back when it exits.

### Terminal

- Your real zsh login shell in a PTY, with your own `~/.zshrc`, aliases, functions and nvm. It's rendered with WebGL, and shell integration (prompt, command and folder tracking) is injected without touching your zsh config.
- Each command in the scrollback has a dim `❯` in front of it.
- **Clickable `ls`:** `..`, folders and files, each with its [Catppuccin](https://github.com/catppuccin/vscode-icons) file icon (special folders like `src/` and `.git/`, files by name and type; dotfiles dimmed and listed first in each group). Each list replaces the previous one on a clean screen. Click a folder, or type a plain `cd <folder>`, to go into it and list it; click a file to open it in the editor. The file open in the editor is marked in the list with an accent-coloured band. Pipes, globs and flags like `-t` run the real `ls`.
- **Clickable `diff`:** with no arguments, lists uncommitted files with their git status; click through them one by one. A new folder shows as one blue entry, like `src/new/`; click it to list the files inside.
- **Right-click a name** in the `ls` or `diff` list for **Copy Full Path** or **Copy Relative Path** (from the current folder), alongside the usual Copy. On a folder, **Open in Split Right** / **Open in Split Down** opens a new pane beside or below that list's pane, starting in that folder and listing it.
- ⌘-click opens web links in your browser.
- `clear` clears the screen.

### Split panes

- **⌘D** opens a new shell in a new column to the right of the active pane, **⌘⇧D** below it in the same column. The new shell starts in the active pane's folder. In the editor, ⌘D keeps its usual job (select the next match), so split from the terminal or the prompt line, or with the ⌘K palette.
- **The active pane** is the one the prompt line types into; `ls`, `diff`, Tab completion and the title bar follow it, and the other panes are dimmed. Click a pane, or use **⌥⌘ + arrow keys**, to make it active.
- **Two columns** share the window equally. **From three on**, each column is half the visible width and the row slides left and right: swipe sideways on the trackpad or ⇧-scroll, and it snaps to a column edge. Moving to a pane (a click, ⌥⌘ + arrows, or a new pane) slides it fully into view. Dots under the panes show which columns are in view (the active one in the accent colour; click one to go there), and the edge with more panes fades out.
- **Resize** by dragging a divider. With one or two columns it moves space between the two panes; while the row slides, it sets the width of the column on its left (a quarter of the view up to all of it), and the columns after it move along.
- **⌘W** or `exit` closes the active pane, and the pane beside it takes its space. On the last pane, ⌘W closes the window, saving unsaved edits first. **Close Window** is on **⌘⇧W** in the menu.
- The Claude pane and the editor are shared by all panes, and the file open in the editor is marked in every pane's lists.
- **The layout is remembered** per launch folder: the next window opened there reopens the same columns and stacked panes, with their sizes, each pane's folder and the active pane. A folder that no longer exists opens in the launch folder instead.

### Editor panel

- `view <file>[:line]` opens it read-only; `edit <file>[:line]` opens it editable. `-f` allows files outside the launch folder. `close` or Esc closes it. The panel is resizable.
- Syntax highlighting for most languages (loaded on demand); files above 5 MB open without highlighting. Binary files and files over 50 MB can't be opened.
- A yellow `●` in the header marks unsaved edits. If they can't be saved, the first Esc only warns and a second Esc discards them; another file can't be opened until then.
- **Git change colours:** added and modified lines are tinted, with deletion markers in the gutter, refreshed live as the file changes.
- **GitButler branch colours:** in a GitButler project, a thin coloured bar left of the line numbers marks each line an applied branch changed (its commits that aren't on the target branch yet), one colour per branch. Hover a bar for the branch name; the editor header lists the branches with their colours. Uncommitted lines get their branch's colour too when the file's changes are assigned to one stack (in the GitButler app), and otherwise just the green and yellow change colours.
- **Autosave** 1 second after you stop typing, and before closing, opening another file or switching apps. ⌘S saves at once.
- **Nothing lost on quit:** the close button, ⌘W on the last pane, ⌘⇧W and ⌘Q save unsaved edits first. If they can't be saved (a conflict or an error), the window stays open with a warning; closing again discards them.
- **Safe saves:** atomic writes that keep permissions and CRLF line endings, and a refusal to save non-UTF-8 files. If the file changes on disk while you have unsaved edits, a banner offers **Reload** or **Keep mine**.
- **Markdown** files open rendered, with a **Preview / Edit** switch: tables, task lists, code, local images, links that open in your browser or the editor, and `#anchor` scrolling. The HTML is sanitized.
- **Images** (PNG, JPG, GIF, WebP, SVG in your home folder) open as a picture, fitted to the panel on a checkerboard, with their size in the header. They reload when the file changes.
- **Paste a screenshot** into a Markdown file: the image is saved next to the file (`image.png`, `image-1.png`, …) and `![alt text](image.png)` is inserted.

### Claude

- **⌘J** shows or hides the Claude pane, starting `claude` on first use in the folder you are in. Plain-English lines from the prompt are pasted into it.
- While Claude starts, the pane gets the keys so you can answer its own questions (like "Trust this folder?"); your message is sent once Claude is ready.
- Claude asks for permission in its own interface. When it does, the pane comes into view and takes the keys.
- **Edit preview:** when Claude asks to edit a file, the editor shows the proposed change as a diff before you approve. Answering yes shows the real file; no returns to the file as it is on disk.
- When Claude finishes, the keys go back to the prompt line.
- **Continue or start new:** if the folder has an earlier Claude session, the prompt line asks whether to continue it (Enter, `claude --continue`) or start a new one (N). Esc (or Cancel) starts neither and puts your message back in the prompt, to edit or run as a command. With no earlier session, Claude just starts.
- Quitting Claude (`/exit`, Ctrl+D) closes its pane; if it fails to start, the pane stays open to show why.
- Ctrl+C on an empty prompt interrupts Claude. `clear-agent` always starts a new session.
- **Usage** (button at the right of the title bar, or ⌘K → Show Claude usage) runs Claude Code's `/usage` in the Claude pane, starting Claude if needed, to show your plan's usage and limits. The app only types the command; it never reads your Claude credentials.
- `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from Claude's environment, so usage goes to your signed-in account. Hooks are passed with `--settings`, so `~/.claude` is never modified.

### App

- `agent-terminal [folder]` opens a window in that folder (default: the current one). Each window has its own shell and Claude session, all in one running app.
- The title bar shows the current folder on the right, with its folder and file counts after `ls`.
- **Crash log:** Rust panics (with a backtrace) and uncaught errors in the window are appended to `~/Library/Logs/com.fil.agentterminal/crash.log` (moved to `crash.log.1` past 1 MB). It stays on your Mac. After a session that logged something, the next window says so; ⌘K → Open crash log shows it.
- Each new window opens with a short welcome: a greeting for the time of day, the version and a few tips.
- ⌘+ / ⌘− / ⌘0 change the text size in every window.
- **Settings** in `~/.config/agent-terminal/settings.json` (⌘, opens it in the editor; created on first launch). Saving applies them to every window; a bad value is reported and falls back to its default.

  ```json
  {
    "theme": "dark",
    "fontFamily": "JetBrains Mono",
    "fontSize": 13,
    "claudeArgs": ["--model", "opus"],
    "columnWidth": 0.5,
    "keybindings": { "splitRight": "cmd+e", "switchMode": "cmd+;" }
  }
  ```

  - `theme`: `"dark"` (dark cards on slate, blue accents), `"light"` (white cards on a soft peach background, orange accent), or `"system"` to follow macOS. In both, the terminal panes, editor, Claude pane and prompt line are rounded cards with small gaps between them (where the prompt line and the cards above it face each other, the corners are square); drag a gap to resize.
  - `fontFamily`: any installed font, for the terminals and editor (falls back to JetBrains Mono, then Menlo).
  - `fontSize`: 9–28, the starting size and where ⌘0 goes back to.
  - `claudeArgs`: extra flags for `claude`, one word per item, e.g. `["--model", "opus"]`. They apply the next time Claude starts (`clear-agent` restarts it). `--settings` is left out, because the app passes its own for the hooks.
  - `columnWidth`: 0.25–1, how much of the view a new column takes once the row slides (three or more columns). Open columns keep their width.
  - `keybindings`: new keys for the shortcuts below, written like `"cmd+shift+d"` (modifiers `cmd`, `ctrl`, `alt` or `opt`, `shift`; each needs `cmd` or `ctrl`). List only the ones you change. The actions are `toggleClaude`, `commandPalette`, `openSettings`, `splitRight`, `splitDown`, `switchMode`, `paneLeft`, `paneRight`, `paneUp` and `paneDown`. A key that's already taken is reported. Text size, ⌘W, ⌘⇧W and ⌘Q can't be changed. The ⌘K palette shows the current keys.

- Starts in under a second; the app is about 5 MB.

## Keyboard shortcuts

The defaults; the settings file's `keybindings` can change the ones that have an action name there.

| Key          | What it does                                             |
| ------------ | -------------------------------------------------------- |
| ↑ / ↓        | Command history (per launch folder)                      |
| Tab          | Completes paths, including after `view` and `edit`       |
| Ctrl+C       | Clears the line; on an empty line, interrupts Claude     |
| Ctrl+Space   | Cycles the mode: auto → shell → agent                    |
| Option       | Works as Meta                                            |
| ⌘J           | Shows or hides the Claude pane                           |
| ⌘K           | Command palette: actions, recent files and project files |
| ⌘,           | Opens the settings file                                  |
| ⌘F           | Searches inside the open file                            |
| ⌘S           | Saves the file you're editing                            |
| Esc          | Closes the editor panel                                  |
| ⌘+ / ⌘− / ⌘0 | Text size bigger, smaller or back to the settings size   |
| ⌘-click      | Opens a web, mailto or tel link in your browser          |
| ⌘D / ⌘⇧D     | Splits the active pane right / down (not in the editor)  |
| ⌥⌘ + arrows  | Moves to the pane in that direction                      |
| ⌘W           | Closes the active pane, or the window on the last pane   |
| ⌘⇧W / ⌘Q     | Closes the window / quits, saving unsaved edits first    |

## Install

```bash
pnpm install
pnpm tauri build
rm -rf "/Applications/Agent Terminal.app"
cp -R "src-tauri/target/release/bundle/macos/Agent Terminal.app" /Applications/
mkdir -p ~/.local/bin
ln -sf "$PWD/bin/agent-terminal" ~/.local/bin/agent-terminal   # ~/.local/bin must be on your PATH
```

The app isn't signed, so the first launch may need right-click → Open. To update, rebuild and repeat the `rm` and `cp` lines.

## Development

Needs Rust, Node, pnpm and the `claude` CLI (signed in).

| Command          | What it does                                                      |
| ---------------- | ----------------------------------------------------------------- |
| `pnpm tauri dev` | Runs the app with hot reload                                      |
| `pnpm check`     | Type check, lint, format check, and the TypeScript and Rust tests |
| `pnpm format`    | Formats the code with Prettier                                    |

## Not built yet

- More settings (extra `claude` flags, keybindings)

## Known issues

- macOS uses Ctrl+Space to switch keyboard input sources, so the mode hotkey may not work. Give `switchMode` another key in the settings file, turn that shortcut off in System Settings, or use `mode shell` / `mode agent`.
- Prompt themes such as Powerlevel10k may still draw their own prompt in the scrollback.

## Credits

File icons: [Catppuccin for VSCode Icons](https://github.com/catppuccin/vscode-icons) (Mocha), MIT licensed. The bundled subset and its license are in `src/icons/catppuccin/`.
