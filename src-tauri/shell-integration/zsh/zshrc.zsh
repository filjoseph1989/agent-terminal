# Agent Terminal: load the user's .zshrc, then the shell integration (see .zshenv).
# ZDOTDIR stays on the user's folder from here, so zsh reads their .zlogin directly
# and nested shells behave normally.
ZDOTDIR=$AGENT_TERMINAL_USER_ZDOTDIR
# /etc/zshrc ran while ZDOTDIR pointed at our folder; keep history in the user's file.
[[ $HISTFILE == $AGENT_TERMINAL_INTEGRATION_DIR/* ]] && HISTFILE=$ZDOTDIR/.zsh_history
[[ -r $ZDOTDIR/.zshrc ]] && builtin source "$ZDOTDIR/.zshrc"
builtin source "$AGENT_TERMINAL_INTEGRATION_DIR/integration.zsh"
